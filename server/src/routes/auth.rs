use axum::{Json, extract::State, http::StatusCode};
use axum_extra::extract::{
    CookieJar,
    cookie::{Cookie, SameSite},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    auth::{self, Client, CurrentUser, SESSION_COOKIE, verify_password},
    db::scoped_tx,
    error::{AppError, AppResult, ErrorBody},
    roles::Role,
};

#[derive(Deserialize, ToSchema)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
    #[serde(default)]
    pub client: Client,
    /// Koden fra autentiseringsappen, for kontoer med tofaktor. Svaret er 401 `totp_required` når den mangler.
    #[serde(default)]
    pub totp: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct LoginResponse {
    /// Til mobilappen (lagres i sikker lagring). Web-appen bruker cookien og kan se bort fra den.
    pub token: String,
    pub user: UserDto,
}

#[derive(Serialize, ToSchema)]
pub struct UserDto {
    pub id: Uuid,
    pub email: String,
    pub name: String,
}

#[derive(Serialize, ToSchema)]
pub struct MembershipDto {
    pub organization_id: Uuid,
    pub organization_name: String,
    pub role: Role,
}

#[derive(Serialize, ToSchema)]
pub struct MeResponse {
    pub user: UserDto,
    /// Driver SpjelkDrift (driftsdashbordet). Ikke medlem av kundene.
    pub platform_admin: bool,
    pub organizations: Vec<MembershipDto>,
    /// Kontoen ble laget med midlertidig passord. Appen ber personen velge sitt eget før noe annet.
    pub must_change_password: bool,
}

// Brukes når e-posten ikke finnes, slik at svartiden ikke avslører hvilke e-poster som er registrert.
static DUMMY_HASH: std::sync::LazyLock<String> =
    std::sync::LazyLock::new(|| auth::hash_password("ikke-et-ekte-passord").expect("argon2"));

#[utoipa::path(post, path = "/api/auth/login", tag = "innlogging", security(()),
    request_body = LoginRequest,
    responses((status = 200, body = LoginResponse), (status = 401, body = ErrorBody), (status = 429, body = ErrorBody)))]
pub async fn login(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: axum::http::HeaderMap,
    Json(req): Json<LoginRequest>,
) -> AppResult<(CookieJar, Json<LoginResponse>)> {
    let keys = login_keys(&req.email, crate::routes::leads::client_ip(&headers));
    if too_many_failures(&keys) {
        return Err(AppError::TooManyRequests);
    }
    let row = sqlx::query!(
        "SELECT id, email::text AS \"email!\", name, password_hash, totp_secret, totp_last_step, platform_admin FROM users WHERE email = $1::text::citext AND disabled_at IS NULL",
        req.email.trim(),
    )
    .fetch_optional(&state.pool)
    .await?;

    let user = match row {
        Some(u) if verify_password(&req.password, u.password_hash.as_deref().unwrap_or(DUMMY_HASH.as_str())) => u,
        Some(_) => {
            record_failure(&keys);
            return Err(AppError::BadCredentials);
        }
        None => {
            let _ = verify_password(&req.password, &DUMMY_HASH);
            record_failure(&keys);
            return Err(AppError::BadCredentials);
        }
    };
    clear_failures(&keys[0].0);

    if let Some(secret) = user.totp_secret.as_deref()
        && !state.cfg.lokal_uten_tofaktor
    {
        check_totp(&state, user.id, secret, user.totp_last_step, req.totp.as_deref()).await?;
    }
    let lifetime = if user.platform_admin {
        auth::PLATFORM_SESSION
    } else {
        req.client.lifetime()
    };

    let token = auth::create_session(&state.pool, user.id, req.client, lifetime).await?;
    let cookie = session_cookie(&state, &token, lifetime);

    Ok((
        jar.add(cookie),
        Json(LoginResponse {
            token,
            user: UserDto {
                id: user.id,
                email: user.email,
                name: user.name,
            },
        }),
    ))
}

/// Feilede innlogginger per e-post og per IP-adresse, så passord ikke kan gjettes i stor skala. Holdes i
/// minnet: en omstart nullstiller tellingen, og det er godt nok for én server.
static LOGIN_FEIL: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, Vec<std::time::Instant>>>> =
    std::sync::LazyLock::new(Default::default);
const LOGIN_VINDU: std::time::Duration = std::time::Duration::from_secs(15 * 60);
/// Høyst 10 feil per e-post og 30 per IP-adresse per kvarter.
const LOGIN_MAKS_EPOST: usize = 10;
const LOGIN_MAKS_IP: usize = 30;

fn login_keys(email: &str, ip: Option<std::net::IpAddr>) -> Vec<(String, usize)> {
    let mut keys = vec![(format!("e:{}", email.trim().to_lowercase()), LOGIN_MAKS_EPOST)];
    if let Some(ip) = ip {
        keys.push((format!("i:{ip}"), LOGIN_MAKS_IP));
    }
    keys
}

fn too_many_failures(keys: &[(String, usize)]) -> bool {
    let mut map = LOGIN_FEIL.lock().unwrap_or_else(|e| e.into_inner());
    map.retain(|_, v| {
        v.retain(|t| t.elapsed() < LOGIN_VINDU);
        !v.is_empty()
    });
    keys.iter().any(|(k, max)| map.get(k).is_some_and(|v| v.len() >= *max))
}

fn record_failure(keys: &[(String, usize)]) {
    let mut map = LOGIN_FEIL.lock().unwrap_or_else(|e| e.into_inner());
    for (k, _) in keys {
        map.entry(k.clone()).or_default().push(std::time::Instant::now());
    }
}

fn clear_failures(key: &str) {
    LOGIN_FEIL.lock().unwrap_or_else(|e| e.into_inner()).remove(key);
}

/// Høyst 5 feil koder per bruker per kvarter, så sekssifrede koder ikke kan gjettes.
static TOTP_FEIL: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<Uuid, Vec<std::time::Instant>>>> =
    std::sync::LazyLock::new(Default::default);
const TOTP_MAKS_FEIL: usize = 5;
const TOTP_VINDU: std::time::Duration = std::time::Duration::from_secs(15 * 60);

async fn check_totp(
    state: &AppState,
    user_id: Uuid,
    secret: &str,
    last_step: Option<i64>,
    code: Option<&str>,
) -> AppResult<()> {
    let code = code
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .ok_or(AppError::TotpRequired)?;
    {
        let mut feil = TOTP_FEIL.lock().unwrap_or_else(|e| e.into_inner());
        let liste = feil.entry(user_id).or_default();
        liste.retain(|t| t.elapsed() < TOTP_VINDU);
        if liste.len() >= TOTP_MAKS_FEIL {
            return Err(AppError::TooManyRequests);
        }
    }
    let Some(step) = auth::totp::verify(secret, code, chrono::Utc::now().timestamp(), last_step) else {
        TOTP_FEIL
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(user_id)
            .or_default()
            .push(std::time::Instant::now());
        return Err(AppError::BadTotp);
    };
    // Sperrer koden mot gjenbruk. Betingelsen tar to innlogginger med samme kode samtidig.
    let updated = sqlx::query!(
        "UPDATE users SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)",
        user_id,
        step,
    )
    .execute(&state.pool)
    .await?
    .rows_affected();
    if updated == 0 {
        return Err(AppError::BadTotp);
    }
    Ok(())
}

/// Øktcookien til web-appen.
pub(crate) fn session_cookie(state: &AppState, token: &str, lifetime: chrono::Duration) -> Cookie<'static> {
    Cookie::build((SESSION_COOKIE, token.to_string()))
        .http_only(true)
        .secure(state.cfg.cookie_secure)
        .same_site(SameSite::Lax)
        .path("/")
        .max_age(time_from_chrono(lifetime))
        .build()
}

fn time_from_chrono(d: chrono::Duration) -> time::Duration {
    time::Duration::seconds(d.num_seconds())
}

#[utoipa::path(post, path = "/api/auth/logout", tag = "innlogging",
    responses((status = 204)))]
pub async fn logout(
    State(state): State<AppState>,
    jar: CookieJar,
    user: CurrentUser,
) -> AppResult<(CookieJar, StatusCode)> {
    auth::delete_session(&state.pool, &user.session_token).await?;
    Ok((
        jar.remove(Cookie::build(SESSION_COOKIE).path("/")),
        StatusCode::NO_CONTENT,
    ))
}

/// Hvem er jeg, og hvilke organisasjoner er jeg med i?
#[utoipa::path(get, path = "/api/me", tag = "innlogging",
    responses((status = 200, body = MeResponse), (status = 401, body = ErrorBody)))]
pub async fn me(State(state): State<AppState>, user: CurrentUser) -> AppResult<Json<MeResponse>> {
    let mut tx = scoped_tx(&state.pool, user.id, None).await?;
    let rows = sqlx::query!(
        r#"SELECT o.id, o.name, m.role
             FROM memberships m JOIN organizations o ON o.id = m.organization_id
            WHERE m.user_id = $1
            ORDER BY o.name"#,
        user.id,
    )
    .fetch_all(&mut *tx)
    .await?;
    let must_change_password = sqlx::query_scalar!("SELECT must_change_password FROM users WHERE id = $1", user.id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    let platform_admin = auth::is_platform_admin(&state.pool, user.id).await?;

    Ok(Json(MeResponse {
        platform_admin,
        must_change_password,
        user: UserDto {
            id: user.id,
            email: user.email,
            name: user.name,
        },
        organizations: rows
            .into_iter()
            .filter_map(|r| {
                Some(MembershipDto {
                    organization_id: r.id,
                    organization_name: r.name,
                    role: Role::parse(&r.role)?,
                })
            })
            .collect(),
    }))
}

#[derive(Deserialize, ToSchema)]
pub struct PasswordChange {
    /// Passordet brukeren har nå.
    pub current: String,
    /// Det nye passordet, minst 8 tegn.
    pub new: String,
}

/// Minst like langt som ved invitasjon.
const MIN_PASSORD: usize = 8;

/// Bytter eget passord. Alle andre økter for brukeren logges ut; denne beholdes.
#[utoipa::path(put, operation_id = "auth_password", path = "/api/me/passord", tag = "innlogging",
    request_body = PasswordChange,
    responses((status = 204), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody)))]
pub async fn change_password(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(req): Json<PasswordChange>,
) -> AppResult<StatusCode> {
    if req.new.chars().count() < MIN_PASSORD {
        return Err(AppError::BadRequest(format!(
            "Det nye passordet må ha minst {MIN_PASSORD} tegn"
        )));
    }
    if req.new.chars().count() > 200 {
        return Err(AppError::BadRequest("Passordet er for langt".into()));
    }
    let mut tx = scoped_tx(&state.pool, user.id, None).await?;
    let hash = sqlx::query_scalar!("SELECT password_hash FROM users WHERE id = $1", user.id)
        .fetch_one(&mut *tx)
        .await?;
    if !verify_password(&req.current, hash.as_deref().unwrap_or(DUMMY_HASH.as_str())) {
        return Err(AppError::BadRequest("Passordet du har nå, er feil".into()));
    }
    let ny = auth::hash_password(&req.new)?;
    sqlx::query!(
        "UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1",
        user.id,
        ny
    )
    .execute(&mut *tx)
    .await?;
    let utlogget = sqlx::query!(
        "DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2",
        user.id,
        auth::hash_token(&user.session_token),
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    crate::audit::record_platform(
        &mut tx,
        Some(user.id),
        "user.password",
        "user",
        &user.id.to_string(),
        None,
        Some(serde_json::json!({ "andre_okter_logget_ut": utlogget })),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, ToSchema)]
pub struct DeleteAccount {
    /// Passordet, som bekreftelse.
    pub password: String,
}

/// Slett kontoen min. Navn, e-post og passord fjernes, og jeg tas ut av alle bedrifter. Det jeg har
/// registrert (timer, turer, oppgaver) blir stående hos bedriftene, merket «Slettet bruker».
#[utoipa::path(post, operation_id = "auth_delete_account", path = "/api/me/slett", tag = "innlogging",
    request_body = DeleteAccount,
    responses((status = 204), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody)))]
pub async fn delete_account(
    State(state): State<AppState>,
    user: CurrentUser,
    jar: CookieJar,
    Json(req): Json<DeleteAccount>,
) -> AppResult<(CookieJar, StatusCode)> {
    let mut tx = scoped_tx(&state.pool, user.id, None).await?;
    let hash = sqlx::query_scalar!("SELECT password_hash FROM users WHERE id = $1", user.id)
        .fetch_one(&mut *tx)
        .await?;
    if !verify_password(&req.password, hash.as_deref().unwrap_or(DUMMY_HASH.as_str())) {
        return Err(AppError::BadRequest("Passordet er feil".into()));
    }
    let result = sqlx::query_scalar!(r#"SELECT slett_egen_konto() AS "r!""#)
        .fetch_one(&mut *tx)
        .await?;
    match result.as_str() {
        "ok" => {}
        "eneste_admin" => {
            return Err(AppError::BadRequest(
                "Du er eneste administrator i en bedrift. Gi rollen til en annen først.".into(),
            ));
        }
        _ => return Err(AppError::BadRequest("Denne kontoen kan ikke slettes her".into())),
    }
    tx.commit().await?;
    Ok((
        jar.remove(Cookie::build(SESSION_COOKIE).path("/")),
        StatusCode::NO_CONTENT,
    ))
}
