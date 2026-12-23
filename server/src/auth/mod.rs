//! Egen innlogging. Kontoen og rollene ligger alltid hos oss; Microsoft og Apple
//! kommer senere som andre måter å bevise hvem du er (OpenID Connect).
//!
//! Økter: et tilfeldig token gis til klienten (HttpOnly-cookie på web, Bearer-token på mobil).
//! Bare SHA-256 av tokenet lagres, så en lekket database gir ingen gyldige økter.

mod extract;
mod password;
pub mod pending;
mod platform;
pub mod totp;

pub use extract::{CurrentUser, OrgContext, SUPPORT_MODE_HEADER, Support};
pub use password::{hash_password, verify_password};
pub use platform::{PlatformAdmin, is_platform_admin};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{Duration, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use utoipa::ToSchema;
use uuid::Uuid;

pub const SESSION_COOKIE: &str = "sd_session";
pub const ORG_HEADER: &str = "x-org-id";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema, Default)]
#[serde(rename_all = "snake_case")]
pub enum Client {
    #[default]
    Web,
    /// Mobilappen får lengre økt, så feltarbeideren slipper å logge inn ute i snøværet.
    Mobil,
}

impl Client {
    fn as_str(self) -> &'static str {
        match self {
            Client::Web => "web",
            Client::Mobil => "mobil",
        }
    }

    pub fn lifetime(self) -> Duration {
        match self {
            Client::Web => Duration::days(30),
            Client::Mobil => Duration::days(180),
        }
    }
}

pub fn hash_token(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

pub(crate) fn new_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Plattform-administratoren logger inn på nytt hver dag, med tofaktor.
pub const PLATFORM_SESSION: Duration = Duration::hours(12);

/// Lager en ny økt og returnerer tokenet. Tokenet vises bare denne ene gangen.
pub async fn create_session(pool: &PgPool, user_id: Uuid, client: Client, lifetime: Duration) -> sqlx::Result<String> {
    let token = new_token();
    let expires = Utc::now() + lifetime;
    sqlx::query!(
        "INSERT INTO sessions (user_id, token_hash, client, expires_at) VALUES ($1, $2, $3, $4)",
        user_id,
        hash_token(&token),
        client.as_str(),
        expires,
    )
    .execute(pool)
    .await?;
    Ok(token)
}

pub async fn delete_session(pool: &PgPool, token: &str) -> sqlx::Result<()> {
    sqlx::query!("DELETE FROM sessions WHERE token_hash = $1", hash_token(token))
        .execute(pool)
        .await?;
    Ok(())
}
