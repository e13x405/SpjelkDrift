use axum::{
    Json,
    extract::{Path, State},
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    modules::Module,
    roles::Role,
};

#[derive(Serialize, ToSchema)]
pub struct ModuleStatus {
    pub module: Module,
    pub name: &'static str,
    pub enabled: bool,
}

#[derive(Serialize, ToSchema)]
pub struct OrgResponse {
    pub id: Uuid,
    pub name: String,
    pub role: Role,
    pub modules: Vec<ModuleStatus>,
    /// Serveren kan sende e-post (invitasjoner, svar til kunder).
    pub email_enabled: bool,
}

fn module_list(ctx: &OrgContext) -> Vec<ModuleStatus> {
    Module::ALL
        .into_iter()
        .map(|m| ModuleStatus {
            module: m,
            name: m.name(),
            enabled: ctx.has_module(m),
        })
        .collect()
}

/// Organisasjonen i `X-Org-Id`, med din rolle og hvilke moduler som er på.
#[utoipa::path(get, path = "/api/org", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = OrgResponse), (status = 403, body = ErrorBody)))]
pub async fn get_org(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<OrgResponse>> {
    let mut tx = ctx.begin(&state.pool).await?;
    let name = sqlx::query_scalar!("SELECT name FROM organizations WHERE id = $1", ctx.org_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(OrgResponse {
        id: ctx.org_id,
        name,
        role: ctx.role,
        modules: module_list(&ctx),
        email_enabled: crate::epost::enabled(),
    }))
}

#[derive(Deserialize, ToSchema)]
pub struct SetModuleRequest {
    pub enabled: bool,
}

/// Slå en modul av eller på. Bare administrator.
#[utoipa::path(put, path = "/api/org/modules/{module}", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("module" = Module, Path)),
    request_body = SetModuleRequest,
    responses((status = 200, body = [ModuleStatus]), (status = 403, body = ErrorBody)))]
pub async fn set_module(
    State(state): State<AppState>,
    mut ctx: OrgContext,
    Path(module): Path<String>,
    Json(req): Json<SetModuleRequest>,
) -> AppResult<Json<Vec<ModuleStatus>>> {
    ctx.require_admin()?;
    let module = Module::parse(&module).ok_or(AppError::NotFound)?;
    let before = ctx.has_module(module);

    let mut tx = ctx.begin(&state.pool).await?;
    sqlx::query!(
        r#"INSERT INTO organization_modules (organization_id, module, enabled)
           VALUES ($1, $2, $3)
           ON CONFLICT (organization_id, module) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()"#,
        ctx.org_id,
        module.key(),
        req.enabled,
    )
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        audit::Entry {
            org_id: ctx.org_id,
            user_id: ctx.user.id,
            action: "module.set",
            entity: "module",
            entity_id: module.key().to_string(),
            before: Some(json!({ "enabled": before })),
            after: Some(json!({ "enabled": req.enabled })),
        },
    )
    .await?;
    tx.commit().await?;

    ctx.modules.retain(|m| *m != module);
    if req.enabled {
        ctx.modules.push(module);
    }
    Ok(Json(module_list(&ctx)))
}

#[derive(Serialize, ToSchema)]
pub struct OrgUser {
    pub id: Uuid,
    pub name: String,
    pub role: Role,
}

#[derive(Serialize, ToSchema)]
pub struct OrgColleague {
    pub id: Uuid,
    pub name: String,
    pub role: Role,
    pub phone: Option<String>,
}

/// Kollegene med telefonnummer, ledere først. Du er selv med. Innleide og lesere kan være utenfor bedriften og
/// får bare seg selv, og SpjelkDrift-support får ingen.
#[utoipa::path(get, operation_id = "org_colleagues", path = "/api/org/kolleger", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [OrgColleague]), (status = 403, body = ErrorBody)))]
pub async fn colleagues(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<OrgColleague>>> {
    ctx.require_staff()?;
    if ctx.support.is_some() {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let rows = sqlx::query!(
        r#"SELECT u.id, u.name, m.role, m.phone
             FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = $1 AND m.role <> 'kunde' AND u.disabled_at IS NULL
              AND ($2 OR u.id = $3)
            ORDER BY m.role NOT IN ('administrator', 'driftsleder'), u.name"#,
        ctx.org_id,
        ctx.role.sees_colleagues(),
        ctx.user.id,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    rows.into_iter()
        .map(|r| {
            Ok(OrgColleague {
                id: r.id,
                name: r.name,
                role: Role::parse(&r.role)
                    .ok_or_else(|| AppError::Other(anyhow::anyhow!("ukjent rolle i databasen: {}", r.role)))?,
                phone: r.phone,
            })
        })
        .collect::<AppResult<Vec<_>>>()
        .map(Json)
}

/// Ansatte og innleide i organisasjonen (ikke privatkunder), til valg av ansvarlig på oppgaver og avvik.
#[utoipa::path(get, operation_id = "org_users", path = "/api/org/brukere", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [OrgUser]), (status = 403, body = ErrorBody)))]
pub async fn users(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<OrgUser>>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let rows = sqlx::query!(
        r#"SELECT u.id, u.name, m.role
             FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = $1 AND m.role <> 'kunde' AND u.disabled_at IS NULL
            ORDER BY u.name"#,
        ctx.org_id,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    rows.into_iter()
        .map(|r| {
            Ok(OrgUser {
                id: r.id,
                name: r.name,
                role: Role::parse(&r.role)
                    .ok_or_else(|| AppError::Other(anyhow::anyhow!("ukjent rolle i databasen: {}", r.role)))?,
            })
        })
        .collect::<AppResult<Vec<_>>>()
        .map(Json)
}
