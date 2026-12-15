//! Lenke for nytt passord. Administrator eller driftsleder lager lenken til et medlem som har glemt
//! passordet og sender den selv. Lenken virker én gang i [`GYLDIG_TIMER`] timer. Bare kontoer som
//! ikke har tilgang til andre bedrifter kan få lenke, så en leder ikke kan overta en konto som også
//! brukes andre steder.

use std::time::Duration;

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use axum_extra::extract::CookieJar;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use super::{
    auth::{LoginResponse, UserDto, session_cookie},
    leads::{Treff, client_ip, limit},
};
use crate::{
    app::AppState,
    audit,
    auth::{self, Client, OrgContext, hash_password, hash_token, new_token},
    db, epost,
    error::{AppError, AppResult, ErrorBody},
    roles::Role,
};

const GYLDIG_TIMER: i32 = 48;
/// Lenker personen ber om selv på e-post er kortere.
const GLEMT_GYLDIG_MIN: i32 = 60;
/// Høyst så mange e-poster per konto i timen.
const GLEMT_MAKS_PER_TIME: i64 = 3;
const MIN_PASSORD: usize = 8;

static TREFF: Treff = std::sync::LazyLock::new(Default::default);
const PER_IP: (usize, Duration) = (20, Duration::from_secs(10 * 60));
const TOTALT: (usize, Duration) = (500, Duration::from_secs(60 * 60));

#[derive(Serialize, ToSchema)]
pub struct CreatedPasswordLink {
    /// Tokenet i lenken `/nytt-passord/{token}`. Vises bare nå.
    pub token: String,
    pub expires_at: DateTime<Utc>,
}

#[derive(Serialize, ToSchema)]
pub struct PublicPasswordLink {
    pub name: String,
    pub email: String,
    pub organization_name: String,
}

#[derive(Deserialize, ToSchema)]
pub struct NewPasswordInput {
    pub password: String,
    #[serde(default)]
    pub client: Client,
}

/// Lag en lenke for nytt passord til et medlem. Eldre lenker til samme person slutter å virke.
#[utoipa::path(post, operation_id = "passord_link_create", path = "/api/org/medlemmer/{id}/passordlenke", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = CreatedPasswordLink), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<CreatedPasswordLink>> {
    ctx.require_manager()?;
    if id == ctx.user.id {
        return Err(AppError::BadRequest("Bytt ditt eget passord under Min konto".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let role = sqlx::query_scalar!(
        "SELECT role FROM memberships WHERE organization_id = $1 AND user_id = $2",
        ctx.org_id,
        id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    if Role::parse(&role) == Some(Role::Administrator) && !ctx.role.can_administer() {
        return Err(AppError::Forbidden);
    }
    let bare_her = sqlx::query_scalar!(r#"SELECT bare_medlem_her($1, $2) AS "ok!""#, id, ctx.org_id)
        .fetch_one(&mut *tx)
        .await?;
    if !bare_her {
        return Err(AppError::BadRequest(
            "Personen har tilgang til flere bedrifter. Be dem bytte passord under Min konto, eller kontakt SpjelkDrift.".into(),
        ));
    }
    sqlx::query!(
        "DELETE FROM password_resets WHERE organization_id = $1 AND user_id = $2 AND used_at IS NULL",
        ctx.org_id,
        id
    )
    .execute(&mut *tx)
    .await?;
    let token = new_token();
    let r = sqlx::query!(
        r#"INSERT INTO password_resets (organization_id, user_id, token_sha256, created_by, expires_at)
           VALUES ($1, $2, $3, $4, now() + make_interval(hours => $5))
           RETURNING id, expires_at"#,
        ctx.org_id,
        id,
        hash_token(&token),
        ctx.user.id,
        GYLDIG_TIMER,
    )
    .fetch_one(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "member.password_link",
            "user",
            id,
            None::<&()>,
            Some(&json!({ "link_id": r.id, "expires_at": r.expires_at })),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(CreatedPasswordLink {
        token,
        expires_at: r.expires_at,
    }))
}

struct Found {
    id: Uuid,
    self_service: bool,
    org_id: Uuid,
    user_id: Uuid,
    name: String,
    email: String,
    organization_name: String,
}

async fn open(state: &AppState, token: &str) -> AppResult<(db::Tx, Found)> {
    if token.len() > 64 {
        return Err(AppError::NotFound);
    }
    let hash = hash_token(token);
    let mut tx = db::anon_tx(&state.pool).await?;
    let org_id = sqlx::query_scalar!(r#"SELECT passordlenke_org($1) AS "org_id?""#, hash)
        .fetch_one(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    let mut tx = db::public_org_tx(&state.pool, org_id).await?;
    let r = sqlx::query!(
        r#"SELECT p.id, p.self_service, p.user_id, u.name, u.email::text AS "email!", o.name AS organization_name
             FROM password_resets p
             JOIN users u ON u.id = p.user_id AND u.disabled_at IS NULL
             JOIN organizations o ON o.id = p.organization_id
             JOIN memberships m ON m.user_id = p.user_id AND m.organization_id = p.organization_id
            WHERE p.token_sha256 = $1 AND p.used_at IS NULL AND p.expires_at > now()"#,
        hash,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    Ok((
        tx,
        Found {
            id: r.id,
            self_service: r.self_service,
            org_id,
            user_id: r.user_id,
            name: r.name,
            email: r.email,
            organization_name: r.organization_name,
        },
    ))
}

/// Hvem lenken gjelder. Offentlig, tokenet er nøkkelen.
#[utoipa::path(get, operation_id = "passord_link_get", path = "/api/nytt-passord/{token}", tag = "brukere",
    security(()), params(("token" = String, Path)),
    responses((status = 200, body = PublicPasswordLink), (status = 404, body = ErrorBody)))]
pub async fn public_get(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
) -> AppResult<Json<PublicPasswordLink>> {
    if limit(&TREFF, client_ip(&headers), PER_IP, TOTALT) {
        return Err(AppError::TooManyRequests);
    }
    let (tx, f) = open(&state, &token).await?;
    tx.commit().await?;
    Ok(Json(PublicPasswordLink {
        name: f.name,
        email: f.email,
        organization_name: f.organization_name,
    }))
}

/// Sett nytt passord med lenken. Alle økter for kontoen logges ut, og personen logges inn her.
#[utoipa::path(post, operation_id = "passord_link_use", path = "/api/nytt-passord/{token}", tag = "brukere",
    security(()), params(("token" = String, Path)),
    request_body = NewPasswordInput,
    responses((status = 200, body = LoginResponse), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn public_use(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<NewPasswordInput>,
) -> AppResult<(CookieJar, Json<LoginResponse>)> {
    if limit(&TREFF, client_ip(&headers), PER_IP, TOTALT) {
        return Err(AppError::TooManyRequests);
    }
    let n = input.password.chars().count();
    if n < MIN_PASSORD {
        return Err(AppError::BadRequest(format!(
            "Passordet må ha minst {MIN_PASSORD} tegn"
        )));
    }
    if n > 200 {
        return Err(AppError::BadRequest("Passordet er for langt".into()));
    }
    let (mut tx, f) = open(&state, &token).await?;
    // Sjekkes igjen her: personen kan ha blitt med i en annen bedrift etter at lenken ble laget.
    let bare_her = sqlx::query_scalar!(r#"SELECT bare_medlem_her($1, $2) AS "ok!""#, f.user_id, f.org_id)
        .fetch_one(&mut *tx)
        .await?;
    if !bare_her && !f.self_service {
        return Err(AppError::NotFound);
    }
    let used = sqlx::query!(
        "UPDATE password_resets SET used_at = now() WHERE id = $1 AND used_at IS NULL",
        f.id
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if used == 0 {
        return Err(AppError::NotFound);
    }
    let hash = hash_password(&input.password)?;
    sqlx::query!(
        "UPDATE users SET password_hash = $2, must_change_password = false WHERE id = $1",
        f.user_id,
        hash
    )
    .execute(&mut *tx)
    .await?;
    sqlx::query!("DELETE FROM sessions WHERE user_id = $1", f.user_id)
        .execute(&mut *tx)
        .await?;
    audit::record_public(
        &mut tx,
        f.org_id,
        "member.password_reset",
        "user",
        &f.user_id.to_string(),
        Some(json!({ "link_id": f.id })),
    )
    .await?;
    tx.commit().await?;

    let lifetime = input.client.lifetime();
    let session = auth::create_session(&state.pool, f.user_id, input.client, lifetime).await?;
    let cookie = session_cookie(&state, &session, lifetime);
    Ok((
        jar.add(cookie),
        Json(LoginResponse {
            token: session,
            user: UserDto {
                id: f.user_id,
                email: f.email,
                name: f.name,
            },
        }),
    ))
}

#[derive(Deserialize, ToSchema)]
pub struct ForgotInput {
    pub email: String,
}

#[derive(Serialize, ToSchema)]
pub struct ForgotResponse {
    /// Usann når serveren ikke kan sende e-post. Da må en leder lage lenken.
    pub email_enabled: bool,
}

/// «Glemt passord?»: sender en lenke for nytt passord på e-post hvis kontoen finnes. Svaret er det
/// samme uansett, så ingen kan finne ut hvilke e-poster som har konto.
#[utoipa::path(post, operation_id = "passord_forgot", path = "/api/auth/glemt-passord", tag = "innlogging",
    security(()), request_body = ForgotInput,
    responses((status = 200, body = ForgotResponse), (status = 429, body = ErrorBody)))]
pub async fn forgot(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<ForgotInput>,
) -> AppResult<Json<ForgotResponse>> {
    if limit(&TREFF, client_ip(&headers), PER_IP, TOTALT) {
        return Err(AppError::TooManyRequests);
    }
    let email_enabled = epost::enabled();
    let email = input.email.trim();
    if !email_enabled || email.is_empty() || email.len() > 254 {
        return Ok(Json(ForgotResponse { email_enabled }));
    }
    let mut tx = db::anon_tx(&state.pool).await?;
    let user = sqlx::query!(
        r#"SELECT id, name, email::text AS "email!" FROM users WHERE email = $1::text::citext"#,
        email
    )
    .fetch_optional(&mut *tx)
    .await?;
    let Some(user) = user else {
        return Ok(Json(ForgotResponse { email_enabled }));
    };
    let org_id = sqlx::query_scalar!(r#"SELECT glemt_passord_org($1) AS "org?""#, user.id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    let Some(org_id) = org_id else {
        return Ok(Json(ForgotResponse { email_enabled }));
    };
    let mut tx = db::public_org_tx(&state.pool, org_id).await?;
    let recent = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM password_resets
            WHERE user_id = $1 AND self_service AND created_at > now() - interval '1 hour'"#,
        user.id
    )
    .fetch_one(&mut *tx)
    .await?;
    if recent >= GLEMT_MAKS_PER_TIME {
        return Ok(Json(ForgotResponse { email_enabled }));
    }
    sqlx::query!(
        "DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL AND expires_at < now()",
        user.id
    )
    .execute(&mut *tx)
    .await?;
    let token = new_token();
    let id = sqlx::query_scalar!(
        r#"INSERT INTO password_resets (organization_id, user_id, token_sha256, expires_at, self_service)
           VALUES ($1, $2, $3, now() + make_interval(mins => $4), true)
           RETURNING id"#,
        org_id,
        user.id,
        hash_token(&token),
        GLEMT_GYLDIG_MIN,
    )
    .fetch_one(&mut *tx)
    .await?;
    let link = epost::link(&format!("/nytt-passord/{token}")).unwrap_or_default();
    epost::enqueue(
        &mut tx,
        Some(org_id),
        &epost::Epost {
            to: user.email,
            subject: "Nytt passord til SpjelkDrift".into(),
            body: format!(
                "Hei {}!\n\nNoen (forhåpentligvis du) ba om å få sette nytt passord. Lenken virker én gang \
                 den neste timen:\n\n{link}\n\nBa du ikke om dette, kan du se bort fra e-posten. \
                 Passordet ditt er ikke endret.",
                user.name
            ),
            from_name: None,
        },
    )
    .await?;
    audit::record_public(
        &mut tx,
        org_id,
        "member.password_forgot",
        "user",
        &user.id.to_string(),
        Some(json!({ "link_id": id })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(ForgotResponse { email_enabled }))
}
