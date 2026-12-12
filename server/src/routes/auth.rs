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
    pub organizations: Vec<MembershipDto>,
}

// Brukes når e-posten ikke finnes, slik at svartiden ikke avslører hvilke e-poster som er registrert.
static DUMMY_HASH: std::sync::LazyLock<String> =
    std::sync::LazyLock::new(|| auth::hash_password("ikke-et-ekte-passord").expect("argon2"));

#[utoipa::path(post, path = "/api/auth/login", tag = "innlogging",
    request_body = LoginRequest,
    responses((status = 200, body = LoginResponse), (status = 401, body = ErrorBody)))]
pub async fn login(
    State(state): State<AppState>,
    jar: CookieJar,
    Json(req): Json<LoginRequest>,
) -> AppResult<(CookieJar, Json<LoginResponse>)> {
    let row = sqlx::query!(
        "SELECT id, email::text AS \"email!\", name, password_hash FROM users WHERE email = $1::text::citext AND disabled_at IS NULL",
        req.email.trim(),
    )
    .fetch_optional(&state.pool)
    .await?;

    let user = match row {
        Some(u) if verify_password(&req.password, u.password_hash.as_deref().unwrap_or(DUMMY_HASH.as_str())) => u,
        Some(_) => return Err(AppError::BadCredentials),
        None => {
            let _ = verify_password(&req.password, &DUMMY_HASH);
            return Err(AppError::BadCredentials);
        }
    };

    let token = auth::create_session(&state.pool, user.id, req.client).await?;
    let cookie = Cookie::build((SESSION_COOKIE, token.clone()))
        .http_only(true)
        .secure(state.cfg.cookie_secure)
        .same_site(SameSite::Lax)
        .path("/")
        .max_age(time_from_chrono(req.client.lifetime()))
        .build();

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
    tx.commit().await?;

    Ok(Json(MeResponse {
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
