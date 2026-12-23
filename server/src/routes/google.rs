//! Logg inn med Google (OpenID Connect, kodeflyt med PKCE).
//!
//! Google sier bare hvem personen er. Kontoen, rollene og tofaktor er våre:
//! - En ukjent Google-konto slipper ikke inn, og det lages aldri en ny konto.
//! - Koblingen gjøres innlogget fra Min konto, og følger den faste id-en (`sub`), ikke e-posten. Ellers kunne den som
//!   får tak i en e-postadresse, overta kontoen her.
//! - Har kontoen tofaktor, må koden skrives som ved passord.

use std::{sync::LazyLock, time::Duration};

use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
    response::Redirect,
};
use axum_extra::extract::{
    CookieJar,
    cookie::{Cookie, SameSite},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{
    auth::{LoginResponse, UserDto, check_totp, confirm_identity, start_session},
    passnokkel::address,
};
use crate::{
    app::AppState,
    audit,
    auth::{Client, CurrentUser, new_token, pending::Pending},
    config::Config,
    db::{anon_tx, scoped_tx},
    error::{AppError, AppResult, ErrorBody},
};

const PROVIDER: &str = "google";
/// Binder svaret fra Google til nettleseren som spurte.
const COOKIE: &str = "sd_google";

pub(super) struct Setup<'a> {
    client_id: &'a str,
    client_secret: &'a str,
    redirect_uri: String,
}

/// Oppsettet, eller `None` når Google ikke er i bruk.
pub(super) fn setup(cfg: &Config) -> Option<Setup<'_>> {
    let sett = |v: &'_ Option<String>| v.as_deref().map(str::trim).filter(|v| !v.is_empty()).is_some();
    if !sett(&cfg.google_client_id) || !sett(&cfg.google_client_secret) {
        return None;
    }
    Some(Setup {
        client_id: cfg.google_client_id.as_deref()?.trim(),
        client_secret: cfg.google_client_secret.as_deref()?.trim(),
        redirect_uri: format!(
            "{}/api/auth/google/tilbake",
            address(cfg)?.origin().ascii_serialization()
        ),
    })
}

fn off() -> AppError {
    AppError::BadRequest("Innlogging med Google er ikke slått på her".into())
}

#[derive(Clone)]
enum Purpose {
    /// Logg inn, og gå så til denne siden.
    Login(String),
    /// Koble Google-kontoen til denne brukeren.
    Link(Uuid),
}

struct Asked {
    purpose: Purpose,
    nonce: String,
    verifier: String,
}

static ASKED: LazyLock<Pending<String, Asked>> = LazyLock::new(Default::default);
/// Google har sagt hvem det er, men kontoen har tofaktor og venter på koden.
static NEEDS_CODE: LazyLock<Pending<String, Uuid>> = LazyLock::new(Default::default);

fn cookie(state: &AppState, value: String) -> Cookie<'static> {
    Cookie::build((COOKIE, value))
        .http_only(true)
        .secure(state.cfg.cookie_secure)
        .same_site(SameSite::Lax)
        .path("/api/auth/google")
        .max_age(time::Duration::minutes(5))
        .build()
}

fn clear(jar: CookieJar) -> CookieJar {
    jar.remove(Cookie::build(COOKIE).path("/api/auth/google"))
}

/// Adressen hos Google, og cookien som hører til.
fn ask(state: &AppState, jar: CookieJar, purpose: Purpose) -> AppResult<(CookieJar, String)> {
    let setup = setup(&state.cfg).ok_or_else(off)?;
    let (key, nonce, verifier) = (new_token(), new_token(), new_token());
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let url = reqwest::Url::parse_with_params(
        &state.cfg.google_auth_url,
        [
            ("client_id", setup.client_id),
            ("redirect_uri", &setup.redirect_uri),
            ("response_type", "code"),
            ("scope", "openid email"),
            ("state", &key),
            ("nonce", &nonce),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
            ("prompt", "select_account"),
        ],
    )
    .map_err(|e| AppError::Other(e.into()))?;
    ASKED.put(
        key.clone(),
        Asked {
            purpose,
            nonce,
            verifier,
        },
    );
    Ok((jar.add(cookie(state, key)), url.into()))
}

/// Bare sider hos oss. Alt annet blir til forsiden.
fn local_path(til: Option<String>) -> String {
    til.filter(|t| {
        t.starts_with('/') && !t.starts_with("//") && !t.contains('\\') && t.chars().all(|c| c.is_ascii_graphic())
    })
    .unwrap_or_else(|| "/".into())
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct GoogleStartQuery {
    /// Siden personen skal til etterpå.
    pub til: Option<String>,
}

/// Send nettleseren til Google for å logge inn.
#[utoipa::path(get, operation_id = "google_login_start", path = "/api/auth/google/start", tag = "innlogging",
    security(()), params(GoogleStartQuery),
    responses((status = 303), (status = 400, body = ErrorBody)))]
pub async fn login_start(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(q): Query<GoogleStartQuery>,
) -> AppResult<(CookieJar, Redirect)> {
    let (jar, url) = ask(&state, jar, Purpose::Login(local_path(q.til)))?;
    Ok((jar, Redirect::to(&url)))
}

#[derive(Deserialize)]
struct TokenResponse {
    id_token: String,
}

#[derive(Deserialize)]
struct Claims {
    iss: String,
    aud: String,
    sub: String,
    exp: i64,
    nonce: Option<String>,
    #[serde(default)]
    email: String,
}

/// Bytter koden mot en id-token og leser hvem det er. Tokenet kommer rett fra Google over TLS, så avsenderen er sikker
/// uten å sjekke signaturen i tillegg (OpenID Connect Core 3.1.3.7, punkt 6).
async fn who(state: &AppState, code: &str, asked: &Asked) -> anyhow::Result<Claims> {
    let setup = setup(&state.cfg).ok_or_else(|| anyhow::anyhow!("ikke satt opp"))?;
    let kropp = reqwest::Url::parse_with_params(
        "http://x",
        [
            ("grant_type", "authorization_code"),
            ("code", code),
            ("client_id", setup.client_id),
            ("client_secret", setup.client_secret),
            ("redirect_uri", &setup.redirect_uri),
            ("code_verifier", &asked.verifier),
        ],
    )?;
    let svar = reqwest::Client::new()
        .post(&state.cfg.google_token_url)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(kropp.query().unwrap_or_default().to_string())
        .timeout(Duration::from_secs(10))
        .send()
        .await?;
    // Feilsvaret fra Google sier hva som er galt med oppsettet, og inneholder ingen hemmeligheter.
    if !svar.status().is_success() {
        anyhow::bail!("Google svarte {}: {}", svar.status(), svar.text().await?);
    }
    let token: TokenResponse = svar.json().await?;
    let innhold = token
        .id_token
        .split('.')
        .nth(1)
        .ok_or_else(|| anyhow::anyhow!("ugyldig id-token"))?;
    let c: Claims = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(innhold.trim_end_matches('='))?)?;
    anyhow::ensure!(
        matches!(c.iss.as_str(), "https://accounts.google.com" | "accounts.google.com"),
        "feil utsteder"
    );
    anyhow::ensure!(c.aud == setup.client_id, "laget for en annen app");
    anyhow::ensure!(c.exp > chrono::Utc::now().timestamp(), "utløpt");
    anyhow::ensure!(
        c.nonce.as_deref() == Some(asked.nonce.as_str()),
        "hører til et annet forsøk"
    );
    anyhow::ensure!(!c.sub.is_empty() && c.sub.len() <= 255, "mangler id");
    Ok(c)
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct GoogleCallbackQuery {
    pub state: Option<String>,
    pub code: Option<String>,
    pub error: Option<String>,
}

const KONTO: &str = "/innstillinger/konto";

/// Google sender nettleseren hit. Svaret er alltid en side i web-appen.
#[utoipa::path(get, operation_id = "google_callback", path = "/api/auth/google/tilbake", tag = "innlogging",
    security(()), params(GoogleCallbackQuery), responses((status = 303)))]
pub async fn callback(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(q): Query<GoogleCallbackQuery>,
) -> AppResult<(CookieJar, Redirect)> {
    let min = jar.get(COOKIE).map(|c| c.value().to_string());
    let jar = clear(jar);
    let asked = match (min, q.state) {
        (Some(min), Some(state)) if min == state => ASKED.take(&state),
        _ => None,
    };
    let Some(asked) = asked else {
        return Ok((jar, Redirect::to("/logg-inn?google=feil")));
    };
    let (feil, avbrutt) = match asked.purpose {
        Purpose::Login(_) => ("/logg-inn?google=feil", "/logg-inn"),
        Purpose::Link(_) => (
            "/innstillinger/konto?google=feil#sikkerhet",
            "/innstillinger/konto#sikkerhet",
        ),
    };
    let Some(code) = q.code else {
        let til = if q.error.as_deref() == Some("access_denied") {
            avbrutt
        } else {
            feil
        };
        return Ok((jar, Redirect::to(til)));
    };
    let c = match who(&state, &code, &asked).await {
        Ok(c) => c,
        Err(e) => {
            tracing::warn!(error = %e, "innlogging med Google feilet");
            return Ok((jar, Redirect::to(feil)));
        }
    };
    match asked.purpose {
        Purpose::Link(user_id) => {
            let status = if link(&state, user_id, &c).await? {
                "koblet"
            } else {
                "opptatt"
            };
            Ok((jar, Redirect::to(&format!("{KONTO}?google={status}#sikkerhet"))))
        }
        Purpose::Login(til) => login(&state, jar, &c, &til).await,
    }
}

struct Account {
    user: UserDto,
    platform_admin: bool,
    totp_secret: Option<String>,
    totp_last_step: Option<i64>,
}

async fn account(state: &AppState, user_id: Uuid) -> AppResult<Option<Account>> {
    let r = sqlx::query!(
        r#"SELECT email::text AS "email!", name, platform_admin, totp_secret, totp_last_step
             FROM users WHERE id = $1 AND disabled_at IS NULL"#,
        user_id,
    )
    .fetch_optional(&state.pool)
    .await?;
    Ok(r.map(|r| Account {
        user: UserDto {
            id: user_id,
            email: r.email,
            name: r.name,
        },
        platform_admin: r.platform_admin,
        totp_secret: r.totp_secret.filter(|_| !state.cfg.lokal_uten_tofaktor),
        totp_last_step: r.totp_last_step,
    }))
}

async fn login(state: &AppState, jar: CookieJar, c: &Claims, til: &str) -> AppResult<(CookieJar, Redirect)> {
    let ukjent = |jar| Ok((jar, Redirect::to("/logg-inn?google=ukjent")));
    let mut tx = anon_tx(&state.pool).await?;
    let user_id = sqlx::query_scalar!(r#"SELECT ekstern_bruker($1, $2) AS "id?""#, PROVIDER, c.sub)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    let Some(user_id) = user_id else { return ukjent(jar) };
    let Some(konto) = account(state, user_id).await? else {
        return ukjent(jar);
    };
    if konto.totp_secret.is_some() {
        let key = new_token();
        NEEDS_CODE.put(key.clone(), user_id);
        let mut url = reqwest::Url::parse("http://x/logg-inn?google=kode").map_err(|e| AppError::Other(e.into()))?;
        if til != "/" {
            url.query_pairs_mut().append_pair("til", til);
        }
        let sti = format!("/logg-inn?{}", url.query().unwrap_or_default());
        return Ok((jar.add(cookie(state, key)), Redirect::to(&sti)));
    }
    let (jar, _) = finish(state, jar, konto).await?;
    Ok((jar, Redirect::to(til)))
}

async fn finish(state: &AppState, jar: CookieJar, konto: Account) -> AppResult<(CookieJar, Json<LoginResponse>)> {
    let mut tx = scoped_tx(&state.pool, konto.user.id, None).await?;
    sqlx::query!(
        "UPDATE external_logins SET last_used_at = now() WHERE user_id = $1 AND provider = $2",
        konto.user.id,
        PROVIDER,
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    start_session(state, jar, konto.user, konto.platform_admin, Client::Web).await
}

#[derive(Deserialize, ToSchema)]
pub struct GoogleCode {
    /// Koden fra autentiseringsappen.
    pub totp: String,
}

/// Siste steg for kontoer med tofaktor: koden fra autentiseringsappen.
#[utoipa::path(post, operation_id = "google_login_code", path = "/api/auth/google/kode", tag = "innlogging",
    security(()), request_body = GoogleCode,
    responses((status = 200, body = LoginResponse), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 429, body = ErrorBody)))]
pub async fn login_code(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(req): Json<GoogleCode>,
) -> AppResult<(CookieJar, Json<LoginResponse>)> {
    let utlopt = || AppError::BadRequest("Det gikk for lang tid. Logg inn med Google på nytt.".into());
    let key = jar.get(COOKIE).map(|c| c.value().to_string()).ok_or_else(utlopt)?;
    // Feil kode skal kunne prøves på nytt, så den fjernes først når koden stemmer.
    let user_id = NEEDS_CODE.peek(&key).ok_or_else(utlopt)?;
    let konto = account(&state, user_id).await?.ok_or(AppError::Unauthorized)?;
    if let Some(secret) = konto.totp_secret.as_deref() {
        check_totp(&state, user_id, secret, konto.totp_last_step, Some(&req.totp)).await?;
    }
    NEEDS_CODE.take(&key).ok_or_else(utlopt)?;
    finish(&state, clear(jar), konto).await
}

/// Lagrer koblingen. `false` når Google-kontoen alt er koblet til en annen bruker.
async fn link(state: &AppState, user_id: Uuid, c: &Claims) -> AppResult<bool> {
    let mut tx = scoped_tx(&state.pool, user_id, None).await?;
    let eier = sqlx::query_scalar!(r#"SELECT ekstern_bruker($1, $2) AS "id?""#, PROVIDER, c.sub)
        .fetch_one(&mut *tx)
        .await?;
    if eier.is_some_and(|e| e != user_id) {
        return Ok(false);
    }
    // Én Google-konto per bruker: en ny erstatter den gamle.
    sqlx::query!(
        "DELETE FROM external_logins WHERE user_id = $1 AND provider = $2",
        user_id,
        PROVIDER
    )
    .execute(&mut *tx)
    .await?;
    let ny = sqlx::query!(
        "INSERT INTO external_logins (provider, subject, user_id, email) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
        PROVIDER,
        c.sub,
        user_id,
        c.email,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if ny == 0 {
        return Ok(false);
    }
    audit::record_platform(
        &mut tx,
        Some(user_id),
        "user.google_link",
        "user",
        &user_id.to_string(),
        None,
        Some(json!({ "email": c.email })),
    )
    .await?;
    tx.commit().await?;
    Ok(true)
}

#[derive(Serialize, ToSchema)]
pub struct GoogleStatus {
    /// Google-kontoen som er koblet til. Tom når ingen er det.
    pub email: Option<String>,
}

/// Er en Google-konto koblet til meg?
#[utoipa::path(get, operation_id = "google_status", path = "/api/me/google", tag = "innlogging",
    responses((status = 200, body = GoogleStatus), (status = 401, body = ErrorBody)))]
pub async fn status(State(state): State<AppState>, user: CurrentUser) -> AppResult<Json<GoogleStatus>> {
    let mut tx = scoped_tx(&state.pool, user.id, None).await?;
    let email = sqlx::query_scalar!(
        "SELECT email FROM external_logins WHERE user_id = $1 AND provider = $2",
        user.id,
        PROVIDER,
    )
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(GoogleStatus { email }))
}

#[derive(Deserialize, ToSchema)]
pub struct GoogleLinkStart {
    /// Passordet, som bekreftelse. Trengs bare når det er en stund siden innloggingen (svaret er da 403
    /// `password_required`).
    #[serde(default)]
    pub password: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct GoogleLink {
    /// Siden hos Google nettleseren skal til.
    pub url: String,
}

/// Start på å koble til en Google-konto.
#[utoipa::path(post, operation_id = "google_link_start", path = "/api/me/google/start", tag = "innlogging",
    request_body = GoogleLinkStart,
    responses((status = 200, body = GoogleLink), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody),
        (status = 403, body = ErrorBody), (status = 429, body = ErrorBody)))]
pub async fn link_start(
    State(state): State<AppState>,
    user: CurrentUser,
    jar: CookieJar,
    Json(req): Json<GoogleLinkStart>,
) -> AppResult<(CookieJar, Json<GoogleLink>)> {
    confirm_identity(&state, &user, req.password.as_deref()).await?;
    let (jar, url) = ask(&state, jar, Purpose::Link(user.id))?;
    Ok((jar, Json(GoogleLink { url })))
}

/// Koble fra Google-kontoen. Den kan ikke brukes til å logge inn mer.
#[utoipa::path(delete, operation_id = "google_unlink", path = "/api/me/google", tag = "innlogging",
    responses((status = 204), (status = 401, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn unlink(State(state): State<AppState>, user: CurrentUser) -> AppResult<StatusCode> {
    let mut tx = scoped_tx(&state.pool, user.id, None).await?;
    let email = sqlx::query_scalar!(
        "DELETE FROM external_logins WHERE user_id = $1 AND provider = $2 RETURNING email",
        user.id,
        PROVIDER,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    audit::record_platform(
        &mut tx,
        Some(user.id),
        "user.google_unlink",
        "user",
        &user.id.to_string(),
        Some(json!({ "email": email })),
        None,
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
