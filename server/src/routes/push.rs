//! Mobilappen registrerer telefonens push-token etter innlogging og fjerner det ved utlogging.

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::Deserialize;
use utoipa::ToSchema;

use crate::{
    app::AppState,
    auth::CurrentUser,
    error::{AppError, AppResult, ErrorBody},
};

#[derive(Deserialize, ToSchema, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum Platform {
    Ios,
    Android,
}

#[derive(Deserialize, ToSchema)]
pub struct PushTokenInput {
    /// Expo-token, `ExponentPushToken[...]`.
    pub token: String,
    pub platform: Platform,
}

fn valid(token: &str) -> bool {
    (10..=200).contains(&token.len())
        && (token.starts_with("ExponentPushToken[") || token.starts_with("ExpoPushToken["))
        && token.ends_with(']')
}

/// Registrer telefonen for push-varsler. Et token som var registrert på en annen bruker
/// (noen andre logget inn på samme telefon før) flyttes til deg.
#[utoipa::path(put, operation_id = "push_register", path = "/api/push", tag = "innlogging",
    request_body = PushTokenInput,
    responses((status = 204), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody)))]
pub async fn register(
    State(state): State<AppState>,
    user: CurrentUser,
    Json(input): Json<PushTokenInput>,
) -> AppResult<StatusCode> {
    let token = input.token.trim();
    if !valid(token) {
        return Err(AppError::BadRequest("Ugyldig push-token".into()));
    }
    let platform = match input.platform {
        Platform::Ios => "ios",
        Platform::Android => "android",
    };
    sqlx::query!(
        r#"INSERT INTO push_tokens (token, user_id, platform) VALUES ($1, $2, $3)
           ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, updated_at = now()"#,
        token,
        user.id,
        platform,
    )
    .execute(&state.pool)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Slutt å sende push til denne telefonen (ved utlogging).
#[utoipa::path(delete, operation_id = "push_unregister", path = "/api/push/{token}", tag = "innlogging",
    params(("token" = String, Path)),
    responses((status = 204), (status = 401, body = ErrorBody)))]
pub async fn unregister(
    State(state): State<AppState>,
    user: CurrentUser,
    Path(token): Path<String>,
) -> AppResult<StatusCode> {
    sqlx::query!(
        "DELETE FROM push_tokens WHERE token = $1 AND user_id = $2",
        token,
        user.id
    )
    .execute(&state.pool)
    .await?;
    Ok(StatusCode::NO_CONTENT)
}
