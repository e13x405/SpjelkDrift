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
    db,
    error::{AppError, AppResult, ErrorBody},
    roles::Role,
};

const GYLDIG_TIMER: i32 = 48;
const MIN_PASSORD: usize = 10;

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
        r#"SELECT p.id, p.user_id, u.name, u.email::text AS "email!", o.name AS organization_name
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
    if !bare_her {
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
    sqlx::query!("UPDATE users SET password_hash = $2 WHERE id = $1", f.user_id, hash)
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
