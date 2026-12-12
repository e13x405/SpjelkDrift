//! Plattform-administratoren (Emil): driver SpjelkDrift, men er ikke medlem av kundene.
//! Kontoen må ha tofaktor, og innloggingen krever koden (se `routes::auth::login`).

use axum::{extract::FromRequestParts, http::request::Parts};
use sqlx::PgPool;

use super::CurrentUser;
use crate::{
    app::AppState,
    db::{Tx, scoped_tx},
    error::{AppError, AppResult},
};

#[derive(Debug, Clone)]
pub struct PlatformAdmin {
    pub user: CurrentUser,
}

impl PlatformAdmin {
    /// Transaksjon uten valgt organisasjon. RLS slipper bare gjennom plattformdata
    /// (leads, oversikt over organisasjoner og medlemskap), ikke kundedata.
    pub async fn begin(&self, pool: &PgPool) -> sqlx::Result<Tx> {
        scoped_tx(pool, self.user.id, None).await
    }
}

pub async fn is_platform_admin(pool: &PgPool, user_id: uuid::Uuid) -> sqlx::Result<bool> {
    Ok(sqlx::query_scalar!(
        r#"SELECT platform_admin AND totp_secret IS NOT NULL AS "ok!" FROM users WHERE id = $1"#,
        user_id
    )
    .fetch_optional(pool)
    .await?
    .unwrap_or(false))
}

impl FromRequestParts<AppState> for PlatformAdmin {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> AppResult<Self> {
        let user = CurrentUser::from_request_parts(parts, state).await?;
        if !is_platform_admin(&state.pool, user.id).await? {
            return Err(AppError::Forbidden);
        }
        Ok(PlatformAdmin { user })
    }
}
