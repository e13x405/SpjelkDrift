//! Extractors som håndterene bruker for å vite hvem som spør.
//!
//! - [`CurrentUser`]: innlogget bruker, uansett organisasjon.
//! - [`OrgContext`]: innlogget bruker som jobber i organisasjonen i `X-Org-Id`-headeren,
//!   med rolle og påslåtte moduler. Gir 403 hvis brukeren ikke er medlem.
//!
//! Support: plattform-administratoren er ikke medlem, men slipper inn som administrator når
//! kundens administrator har gitt support-tilgang som gjelder nå. Da er alt bare lesing, med mindre
//! kunden har tillatt endring og supporten sender `X-Support-Modus: endre`. Hvert kall logges i
//! kundens endringslogg.

use axum::{
    extract::FromRequestParts,
    http::{Method, header::AUTHORIZATION, request::Parts},
};
use axum_extra::extract::CookieJar;
use sqlx::PgPool;
use uuid::Uuid;

use super::{ORG_HEADER, SESSION_COOKIE, hash_token};
use crate::{
    app::AppState,
    audit,
    db::{Tx, scoped_tx},
    error::{AppError, AppResult},
    modules::Module,
    roles::Role,
};

#[derive(Debug, Clone)]
pub struct CurrentUser {
    pub id: Uuid,
    pub email: String,
    pub name: String,
    pub session_token: String,
}

pub fn token_from_parts(parts: &Parts) -> Option<String> {
    if let Some(value) = parts.headers.get(AUTHORIZATION).and_then(|v| v.to_str().ok())
        && let Some(token) = value.strip_prefix("Bearer ")
    {
        return Some(token.trim().to_string());
    }
    CookieJar::from_headers(&parts.headers)
        .get(SESSION_COOKIE)
        .map(|c| c.value().to_string())
}

impl FromRequestParts<AppState> for CurrentUser {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> AppResult<Self> {
        let token = token_from_parts(parts).ok_or(AppError::Unauthorized)?;
        let row = sqlx::query!(
            r#"UPDATE sessions s
                  SET last_seen_at = now()
                 FROM users u
                WHERE s.token_hash = $1
                  AND s.expires_at > now()
                  AND u.id = s.user_id
                  AND u.disabled_at IS NULL
            RETURNING u.id, u.email::text AS "email!", u.name"#,
            hash_token(&token),
        )
        .fetch_optional(&state.pool)
        .await?
        .ok_or(AppError::Unauthorized)?;

        Ok(CurrentUser {
            id: row.id,
            email: row.email,
            name: row.name,
            session_token: token,
        })
    }
}

#[derive(Debug, Clone)]
pub struct OrgContext {
    pub user: CurrentUser,
    pub org_id: Uuid,
    pub role: Role,
    pub modules: Vec<Module>,
    /// Satt når dette er SpjelkDrift-support, ikke et medlem.
    pub support: Option<Support>,
}

#[derive(Debug, Clone, Copy)]
pub struct Support {
    /// Supporten har valgt endringsmodus, og kunden har tillatt det.
    pub write: bool,
}

pub const SUPPORT_MODE_HEADER: &str = "x-support-modus";

impl OrgContext {
    /// Transaksjon der databasen bare slipper gjennom denne organisasjonens rader.
    pub async fn begin(&self, pool: &PgPool) -> sqlx::Result<Tx> {
        scoped_tx(pool, self.user.id, Some(self.org_id)).await
    }

    pub fn has_module(&self, module: Module) -> bool {
        self.modules.contains(&module)
    }

    pub fn require_module(&self, module: Module) -> AppResult<()> {
        if self.has_module(module) {
            Ok(())
        } else {
            Err(AppError::ModuleDisabled(module))
        }
    }

    pub fn require_manager(&self) -> AppResult<()> {
        if self.role.can_manage() {
            Ok(())
        } else {
            Err(AppError::Forbidden)
        }
    }

    pub fn require_driver(&self) -> AppResult<()> {
        if self.role.can_drive() {
            Ok(())
        } else {
            Err(AppError::Forbidden)
        }
    }

    pub fn require_staff(&self) -> AppResult<()> {
        if self.role.is_staff() {
            Ok(())
        } else {
            Err(AppError::Forbidden)
        }
    }

    /// Lager en rad til endringsloggen for denne brukeren og organisasjonen.
    pub fn audit<'a, B: serde::Serialize, A: serde::Serialize>(
        &self,
        action: &'a str,
        entity: &'a str,
        entity_id: impl ToString,
        before: Option<&B>,
        after: Option<&A>,
    ) -> crate::audit::Entry<'a> {
        crate::audit::Entry {
            org_id: self.org_id,
            user_id: self.user.id,
            action,
            entity,
            entity_id: entity_id.to_string(),
            before: before.and_then(|b| serde_json::to_value(b).ok()),
            after: after.and_then(|a| serde_json::to_value(a).ok()),
        }
    }

    pub fn require_admin(&self) -> AppResult<()> {
        if self.role.can_administer() {
            Ok(())
        } else {
            Err(AppError::Forbidden)
        }
    }
}

impl FromRequestParts<AppState> for OrgContext {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> AppResult<Self> {
        let user = CurrentUser::from_request_parts(parts, state).await?;
        let org_id = parts
            .headers
            .get(ORG_HEADER)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| Uuid::parse_str(v.trim()).ok())
            .ok_or_else(|| AppError::BadRequest("X-Org-Id mangler eller er ugyldig".into()))?;

        let mut tx = scoped_tx(&state.pool, user.id, Some(org_id)).await?;
        let member_role = sqlx::query_scalar!(
            "SELECT role FROM memberships WHERE organization_id = $1 AND user_id = $2",
            org_id,
            user.id,
        )
        .fetch_optional(&mut *tx)
        .await?
        .and_then(|r| Role::parse(&r));

        let (role, support) = match member_role {
            Some(role) => (role, None),
            None => (
                Role::Administrator,
                Some(support_access(&mut tx, parts, &user, org_id).await?),
            ),
        };

        let modules = sqlx::query_scalar!(
            "SELECT module FROM organization_modules WHERE organization_id = $1 AND enabled",
            org_id,
        )
        .fetch_all(&mut *tx)
        .await?
        .iter()
        .filter_map(|m| Module::parse(m))
        .collect();
        tx.commit().await?;

        Ok(OrgContext {
            user,
            org_id,
            role,
            modules,
            support,
        })
    }
}

/// Slipper plattform-administratoren inn hvis kunden har gitt support-tilgang, og logger kallet.
async fn support_access(tx: &mut Tx, parts: &Parts, user: &CurrentUser, org_id: Uuid) -> AppResult<Support> {
    let allow_write = sqlx::query_scalar!(
        r#"SELECT g.allow_write
             FROM support_grants g, users u
            WHERE g.organization_id = $1 AND g.revoked_at IS NULL AND g.expires_at > now()
              AND (g.support_user_id IS NULL OR g.support_user_id = u.id)
              AND u.id = $2 AND u.platform_admin AND u.totp_secret IS NOT NULL AND u.disabled_at IS NULL
            ORDER BY g.expires_at DESC
            LIMIT 1"#,
        org_id,
        user.id,
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(AppError::Forbidden)?;

    let wants_write = parts
        .headers
        .get(SUPPORT_MODE_HEADER)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("endre"));
    if wants_write && !allow_write {
        return Err(AppError::SupportReadOnly("Kunden har bare gitt lesetilgang".into()));
    }
    let safe = matches!(parts.method, Method::GET | Method::HEAD | Method::OPTIONS);
    if !wants_write && !safe {
        return Err(AppError::SupportReadOnly(
            "Du er inne med lesetilgang. Velg endringsmodus for å endre.".into(),
        ));
    }

    audit::record(
        tx,
        audit::Entry {
            org_id,
            user_id: user.id,
            action: if wants_write { "support.endre" } else { "support.les" },
            entity: "api",
            entity_id: format!("{} {}", parts.method, parts.uri.path()),
            before: None,
            after: None,
        },
    )
    .await?;
    Ok(Support { write: wants_write })
}
