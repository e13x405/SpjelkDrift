//! Passnøkler (WebAuthn): logg inn med Face ID, Touch ID, Windows Hello eller en sikkerhetsnøkkel.
//!
//! En passnøkkel krever alltid at enheten har kjent igjen personen (ansikt, finger eller PIN), og virker bare på vårt
//! domene. Den er derfor to faktorer i seg selv, og kontoer med tofaktor slipper koden når de bruker den. Passordet
//! virker som før.
//!
//! Domenet kommer fra `INNLOGGING_URL` (eller `APP_URL`). Uten https er alt her slått av, og klientene viser ingen knapp.

use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use axum_extra::extract::CookieJar;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use utoipa::ToSchema;
use uuid::Uuid;
use webauthn_rs::prelude::{
    CredentialID, DiscoverableAuthentication, Passkey, PasskeyRegistration, PublicKeyCredential,
    RegisterPublicKeyCredential, Url, Webauthn, WebauthnBuilder,
};

use super::auth::{LoginResponse, UserDto, confirm_identity, start_session};
use crate::{
    app::AppState,
    audit,
    auth::{Client, CurrentUser},
    config::Config,
    db::scoped_tx,
    error::{AppError, AppResult, ErrorBody},
};

/// Adressen passnøklene er bundet til, eller `None` når de er av.
fn address(cfg: &Config) -> Option<Url> {
    let sett = |v: &Option<String>| v.as_deref().map(str::trim).filter(|v| !v.is_empty()).map(String::from);
    let url = Url::parse(&sett(&cfg.innlogging_url).or_else(|| sett(&cfg.app_url))?).ok()?;
    let domene = url.domain()?;
    (url.scheme() == "https" || domene == "localhost").then_some(url)
}

fn webauthn(cfg: &Config) -> AppResult<Webauthn> {
    let url = address(cfg).ok_or_else(|| AppError::BadRequest("Passnøkler er ikke slått på her".into()))?;
    let domene = url.domain().unwrap_or_default().to_string();
    WebauthnBuilder::new(&domene, &url)
        .and_then(|b| b.rp_name("SpjelkDrift").build())
        .map_err(|e| AppError::Other(anyhow::anyhow!("passnøkkel-oppsettet: {e}")))
}

/// Det som venter på svar fra enheten. Holdes i minnet, som tellingen av feilede innlogginger: en omstart betyr bare
/// at man må trykke én gang til.
enum Waiting {
    Login(DiscoverableAuthentication),
    Register(Uuid, PasskeyRegistration),
}

static WAITING: LazyLock<Mutex<HashMap<Uuid, (Instant, Waiting)>>> = LazyLock::new(Default::default);
const GYLDIG: Duration = Duration::from_secs(5 * 60);
/// Hvem som helst kan be om å logge inn, så listen kan ikke få vokse fritt.
const MAKS_VENTER: usize = 10_000;

fn park(w: Waiting) -> Uuid {
    let mut map = WAITING.lock().unwrap_or_else(|e| e.into_inner());
    if map.len() >= MAKS_VENTER {
        map.retain(|_, (t, _)| t.elapsed() < GYLDIG);
        if map.len() >= MAKS_VENTER
            && let Some(eldst) = map.iter().min_by_key(|(_, (t, _))| *t).map(|(id, _)| *id)
        {
            map.remove(&eldst);
        }
    }
    let id = Uuid::new_v4();
    map.insert(id, (Instant::now(), w));
    id
}

/// Henter og fjerner, så hvert svar bare kan brukes én gang.
fn take(id: Uuid) -> Option<Waiting> {
    let (t, w) = WAITING.lock().unwrap_or_else(|e| e.into_inner()).remove(&id)?;
    (t.elapsed() < GYLDIG).then_some(w)
}

fn expired() -> AppError {
    AppError::BadRequest("Det gikk for lang tid. Prøv igjen.".into())
}

fn parse<T: DeserializeOwned>(v: Value) -> AppResult<T> {
    serde_json::from_value(v).map_err(|_| AppError::BadRequest("Ugyldig svar fra passnøkkelen".into()))
}

fn to_json(v: impl Serialize) -> AppResult<Value> {
    serde_json::to_value(v).map_err(|e| AppError::Other(e.into()))
}

#[derive(Serialize, ToSchema)]
pub struct LoginMethods {
    /// Adressen passnøkler virker på. Tom når de er av.
    pub passkey_url: Option<String>,
}

/// Hvilke måter å logge inn på som er satt opp, i tillegg til passord.
#[utoipa::path(get, operation_id = "auth_methods", path = "/api/auth/metoder", tag = "innlogging", security(()),
    responses((status = 200, body = LoginMethods)))]
pub async fn methods(State(state): State<AppState>) -> Json<LoginMethods> {
    Json(LoginMethods {
        passkey_url: address(&state.cfg).map(|u| u.origin().ascii_serialization()),
    })
}

#[derive(Serialize, ToSchema)]
pub struct PasskeyChallenge {
    /// Sendes tilbake sammen med svaret fra enheten.
    pub id: Uuid,
    /// `publicKey`-valgene til `navigator.credentials`, i JSON-formen til WebAuthn.
    #[schema(value_type = Object)]
    pub options: Value,
}

/// Start innlogging med passnøkkel. Personen trenger ikke å skrive e-posten; enheten vet hvem det er.
#[utoipa::path(post, operation_id = "passkey_login_start", path = "/api/auth/passnokkel/start", tag = "innlogging",
    security(()),
    responses((status = 200, body = PasskeyChallenge), (status = 400, body = ErrorBody)))]
pub async fn login_start(State(state): State<AppState>) -> AppResult<Json<PasskeyChallenge>> {
    let (options, venter) = webauthn(&state.cfg)?
        .start_discoverable_authentication()
        .map_err(|e| AppError::Other(e.into()))?;
    Ok(Json(PasskeyChallenge {
        id: park(Waiting::Login(venter)),
        options: to_json(options.public_key)?,
    }))
}

#[derive(Deserialize, ToSchema)]
pub struct PasskeyLogin {
    /// Fra `start`.
    pub id: Uuid,
    /// Svaret fra enheten, i JSON-formen til WebAuthn.
    #[schema(value_type = Object)]
    pub credential: Value,
    #[serde(default)]
    pub client: Client,
}

/// Logg inn med svaret fra enheten.
#[utoipa::path(post, operation_id = "passkey_login_finish", path = "/api/auth/passnokkel", tag = "innlogging",
    security(()), request_body = PasskeyLogin,
    responses((status = 200, body = LoginResponse), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody)))]
pub async fn login_finish(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(req): Json<PasskeyLogin>,
) -> AppResult<(CookieJar, Json<LoginResponse>)> {
    let webauthn = webauthn(&state.cfg)?;
    let Some(Waiting::Login(venter)) = take(req.id) else {
        return Err(expired());
    };
    let svar: PublicKeyCredential = parse(req.credential)?;
    let (user_id, cred_id) = webauthn
        .identify_discoverable_authentication(&svar)
        .map_err(|_| AppError::UnknownPasskey)?;

    // Enheten sier hvem det er. RLS slipper bare gjennom nøklene til den personen, og signaturen sjekkes mot den.
    let mut tx = scoped_tx(&state.pool, user_id, None).await?;
    let rad = sqlx::query!(
        r#"SELECT p.id, p.data, u.email::text AS "email!", u.name, u.platform_admin
             FROM passkeys p JOIN users u ON u.id = p.user_id
            WHERE p.user_id = $1 AND p.credential_id = $2 AND u.disabled_at IS NULL
              FOR UPDATE OF p"#,
        user_id,
        cred_id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::UnknownPasskey)?;
    let mut nokkel: Passkey = serde_json::from_value(rad.data).map_err(|e| AppError::Other(e.into()))?;
    let resultat = webauthn
        .finish_discoverable_authentication_v2(&svar, venter, &nokkel)
        .map_err(|e| {
            tracing::warn!(error = %e, "passnøkkel avvist");
            AppError::UnknownPasskey
        })?;
    if !resultat.user_verified() {
        return Err(AppError::UnknownPasskey);
    }
    nokkel.update_credential(&resultat);
    sqlx::query!(
        "UPDATE passkeys SET data = $2, last_used_at = now() WHERE id = $1",
        rad.id,
        to_json(&nokkel)?,
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let user = UserDto {
        id: user_id,
        email: rad.email,
        name: rad.name,
    };
    start_session(&state, jar, user, rad.platform_admin, req.client).await
}

#[derive(Serialize, ToSchema)]
pub struct PasskeyDto {
    pub id: Uuid,
    /// Enheten den ble laget på.
    pub name: String,
    pub created_at: DateTime<Utc>,
    pub last_used_at: Option<DateTime<Utc>>,
}

/// Passnøklene mine.
#[utoipa::path(get, operation_id = "passkey_list", path = "/api/me/passnokler", tag = "innlogging",
    responses((status = 200, body = Vec<PasskeyDto>), (status = 401, body = ErrorBody)))]
pub async fn list(State(state): State<AppState>, user: CurrentUser) -> AppResult<Json<Vec<PasskeyDto>>> {
    let mut tx = scoped_tx(&state.pool, user.id, None).await?;
    let rader = sqlx::query_as!(
        PasskeyDto,
        "SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = $1 ORDER BY created_at",
        user.id,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rader))
}

#[derive(Deserialize, ToSchema)]
pub struct PasskeyRegisterStart {
    /// Passordet, som bekreftelse. Trengs bare når det er en stund siden innloggingen (svaret er da 403
    /// `password_required`).
    #[serde(default)]
    pub password: Option<String>,
}

const MAKS_NOKLER: usize = 20;

/// Start på å legge til en passnøkkel.
#[utoipa::path(post, operation_id = "passkey_register_start", path = "/api/me/passnokler/start", tag = "innlogging",
    request_body = PasskeyRegisterStart,
    responses((status = 200, body = PasskeyChallenge), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 429, body = ErrorBody)))]
pub async fn register_start(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(req): Json<PasskeyRegisterStart>,
) -> AppResult<Json<PasskeyChallenge>> {
    let webauthn = webauthn(&state.cfg)?;
    confirm_identity(&state, &user, req.password.as_deref()).await?;

    let mut tx = scoped_tx(&state.pool, user.id, None).await?;
    let finnes: Vec<CredentialID> =
        sqlx::query_scalar!("SELECT credential_id FROM passkeys WHERE user_id = $1", user.id)
            .fetch_all(&mut *tx)
            .await?;
    tx.commit().await?;
    if finnes.len() >= MAKS_NOKLER {
        return Err(AppError::BadRequest(
            "Du har mange passnøkler. Fjern en du ikke bruker først.".into(),
        ));
    }
    let (valg, venter) = webauthn
        .start_passkey_registration(user.id, &user.email, &user.name, Some(finnes))
        .map_err(|e| AppError::Other(e.into()))?;
    let mut options = to_json(valg.public_key)?;
    // Nøkkelen må ligge på enheten med navnet på, ellers kan den ikke brukes uten å skrive e-posten først.
    options["authenticatorSelection"]["residentKey"] = json!("required");
    options["authenticatorSelection"]["requireResidentKey"] = json!(true);
    Ok(Json(PasskeyChallenge {
        id: park(Waiting::Register(user.id, venter)),
        options,
    }))
}

#[derive(Deserialize, ToSchema)]
pub struct PasskeyRegister {
    /// Fra `start`.
    pub id: Uuid,
    /// Svaret fra enheten, i JSON-formen til WebAuthn.
    #[schema(value_type = Object)]
    pub credential: Value,
    /// Hva den skal hete i listen, f.eks. «iPhone».
    pub name: String,
}

/// Lagre passnøkkelen enheten har laget.
#[utoipa::path(post, operation_id = "passkey_register_finish", path = "/api/me/passnokler", tag = "innlogging",
    request_body = PasskeyRegister,
    responses((status = 200, body = PasskeyDto), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 409, body = ErrorBody)))]
pub async fn register_finish(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(req): Json<PasskeyRegister>,
) -> AppResult<Json<PasskeyDto>> {
    let webauthn = webauthn(&state.cfg)?;
    let venter = match take(req.id) {
        Some(Waiting::Register(hvem, venter)) if hvem == user.id => venter,
        _ => return Err(expired()),
    };
    let svar: RegisterPublicKeyCredential = parse(req.credential)?;
    let nokkel = webauthn.finish_passkey_registration(&svar, &venter).map_err(|e| {
        tracing::warn!(error = %e, "ny passnøkkel avvist");
        AppError::BadRequest("Passnøkkelen ble ikke godtatt. Prøv igjen.".into())
    })?;
    let navn: String = req.name.trim().chars().take(60).collect();
    let navn = if navn.is_empty() { "Passnøkkel".into() } else { navn };

    let mut tx = scoped_tx(&state.pool, user.id, None).await?;
    let rad = sqlx::query_as!(
        PasskeyDto,
        r#"INSERT INTO passkeys (user_id, credential_id, data, name) VALUES ($1, $2, $3, $4)
           ON CONFLICT (credential_id) DO NOTHING
           RETURNING id, name, created_at, last_used_at"#,
        user.id,
        nokkel.cred_id().as_slice(),
        to_json(&nokkel)?,
        navn,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::Conflict("Passnøkkelen er allerede lagt til".into()))?;
    audit::record_platform(
        &mut tx,
        Some(user.id),
        "user.passkey_add",
        "user",
        &user.id.to_string(),
        None,
        Some(json!({ "passkey_id": rad.id, "name": rad.name })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(rad))
}

/// Fjern en passnøkkel. Den kan ikke brukes til å logge inn mer.
#[utoipa::path(delete, operation_id = "passkey_delete", path = "/api/me/passnokler/{id}", tag = "innlogging",
    params(("id" = Uuid, Path)),
    responses((status = 204), (status = 401, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, user: CurrentUser, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    let mut tx = scoped_tx(&state.pool, user.id, None).await?;
    let navn = sqlx::query_scalar!(
        "DELETE FROM passkeys WHERE id = $1 AND user_id = $2 RETURNING name",
        id,
        user.id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    audit::record_platform(
        &mut tx,
        Some(user.id),
        "user.passkey_remove",
        "user",
        &user.id.to_string(),
        Some(json!({ "passkey_id": id, "name": navn })),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
