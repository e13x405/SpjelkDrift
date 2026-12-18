//! Hurtiglenker på «I dag». Bedriften kan ha felles lenker (ledere), og hver ansatt kan ha egne. Visningen
//! kan slås av og på for hele bedriften (ledere) og for seg selv.

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
};

#[derive(Serialize, ToSchema)]
pub struct QuickLink {
    pub id: Uuid,
    pub label: String,
    pub url: String,
    /// Felles lenke for hele bedriften. Ellers min egen.
    pub shared: bool,
}

#[derive(Serialize, ToSchema)]
pub struct QuickLinks {
    /// Bedriften har hurtiglenker på.
    pub org_enabled: bool,
    /// Jeg har hurtiglenker på.
    pub me_enabled: bool,
    /// Jeg kan lage og slette felles lenker.
    pub can_manage: bool,
    /// Felles lenker først, så mine egne.
    pub links: Vec<QuickLink>,
}

async fn load(state: &AppState, ctx: &OrgContext) -> AppResult<QuickLinks> {
    let mut tx = ctx.begin(&state.pool).await?;
    let org_enabled = sqlx::query_scalar!(
        "SELECT quick_links_enabled FROM organizations WHERE id = $1",
        ctx.org_id
    )
    .fetch_one(&mut *tx)
    .await?;
    let me_enabled = sqlx::query_scalar!("SELECT enabled FROM quick_link_prefs WHERE user_id = $1", ctx.user.id)
        .fetch_optional(&mut *tx)
        .await?
        .unwrap_or(true);
    let links = sqlx::query!(
        r#"SELECT id, label, url, user_id FROM quick_links
            WHERE user_id IS NULL OR user_id = $1
            ORDER BY (user_id IS NOT NULL), sort_order, created_at"#,
        ctx.user.id
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|r| QuickLink {
        id: r.id,
        label: r.label,
        url: r.url,
        shared: r.user_id.is_none(),
    })
    .collect();
    tx.commit().await?;
    Ok(QuickLinks {
        org_enabled,
        me_enabled,
        can_manage: ctx.role.can_manage(),
        links,
    })
}

/// Hurtiglenkene mine og om de er slått på.
#[utoipa::path(get, operation_id = "hurtiglenker_list", path = "/api/hurtiglenker", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = QuickLinks), (status = 403, body = ErrorBody)))]
pub async fn list(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<QuickLinks>> {
    ctx.require_staff()?;
    Ok(Json(load(&state, &ctx).await?))
}

#[derive(Deserialize, ToSchema)]
pub struct NewQuickLink {
    pub label: String,
    /// Må begynne med http:// eller https://.
    pub url: String,
    /// Felles for hele bedriften. Bare ledere.
    #[serde(default)]
    pub shared: bool,
}

/// Legg til en hurtiglenke.
#[utoipa::path(post, operation_id = "hurtiglenker_create", path = "/api/hurtiglenker", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = NewQuickLink,
    responses((status = 200, body = QuickLink), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<NewQuickLink>,
) -> AppResult<Json<QuickLink>> {
    ctx.require_staff()?;
    if input.shared {
        ctx.require_manager()?;
    }
    let label = input.label.trim().to_string();
    let url = input.url.trim().to_string();
    if label.is_empty() || label.chars().count() > 60 {
        return Err(AppError::BadRequest("Navnet må være mellom 1 og 60 tegn".into()));
    }
    let lower = url.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) || url.chars().count() > 2000 {
        return Err(AppError::BadRequest(
            "Adressen må begynne med http:// eller https://".into(),
        ));
    }
    let owner = if input.shared { None } else { Some(ctx.user.id) };
    let mut tx = ctx.begin(&state.pool).await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO quick_links (organization_id, user_id, label, url, sort_order)
           VALUES ($1, $2, $3, $4,
                   (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM quick_links
                     WHERE user_id IS NOT DISTINCT FROM $2))
           RETURNING id"#,
        ctx.org_id,
        owner,
        label,
        url,
    )
    .fetch_one(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "quick_link.create",
            "quick_link",
            id,
            None::<&()>,
            Some(&serde_json::json!({ "label": label, "url": url, "shared": input.shared })),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(QuickLink {
        id,
        label,
        url,
        shared: input.shared,
    }))
}

/// Fjern en hurtiglenke. Egne lenker kan alle fjerne, felles lenker bare ledere.
#[utoipa::path(delete, operation_id = "hurtiglenker_delete", path = "/api/hurtiglenker/{id}", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let row = sqlx::query!("SELECT label, url, user_id FROM quick_links WHERE id = $1", id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    match row.user_id {
        None => ctx.require_manager()?,
        Some(u) if u == ctx.user.id => {}
        Some(_) => return Err(AppError::NotFound),
    }
    sqlx::query!("DELETE FROM quick_links WHERE id = $1", id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "quick_link.delete",
            "quick_link",
            id,
            Some(&serde_json::json!({ "label": row.label, "url": row.url })),
            None::<&()>,
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, ToSchema)]
pub struct QuickLinkSettings {
    /// Slå på eller av for hele bedriften. Bare ledere.
    pub org_enabled: Option<bool>,
    /// Slå på eller av for meg.
    pub me_enabled: Option<bool>,
}

/// Slå hurtiglenker av eller på, for bedriften eller for meg.
#[utoipa::path(put, operation_id = "hurtiglenker_settings", path = "/api/hurtiglenker/innstillinger", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = QuickLinkSettings,
    responses((status = 200, body = QuickLinks), (status = 403, body = ErrorBody)))]
pub async fn settings(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<QuickLinkSettings>,
) -> AppResult<Json<QuickLinks>> {
    ctx.require_staff()?;
    if input.org_enabled.is_some() {
        ctx.require_manager()?;
    }
    let mut tx = ctx.begin(&state.pool).await?;
    if let Some(v) = input.org_enabled {
        sqlx::query!(
            "UPDATE organizations SET quick_links_enabled = $2 WHERE id = $1",
            ctx.org_id,
            v
        )
        .execute(&mut *tx)
        .await?;
        audit::record(
            &mut tx,
            ctx.audit(
                "quick_link.org_enabled",
                "organization",
                ctx.org_id,
                None::<&()>,
                Some(&serde_json::json!({ "enabled": v })),
            ),
        )
        .await?;
    }
    if let Some(v) = input.me_enabled {
        sqlx::query!(
            r#"INSERT INTO quick_link_prefs (organization_id, user_id, enabled) VALUES ($1, $2, $3)
               ON CONFLICT (organization_id, user_id) DO UPDATE SET enabled = EXCLUDED.enabled"#,
            ctx.org_id,
            ctx.user.id,
            v
        )
        .execute(&mut *tx)
        .await?;
        audit::record(
            &mut tx,
            ctx.audit(
                "quick_link.me_enabled",
                "user",
                ctx.user.id,
                None::<&()>,
                Some(&serde_json::json!({ "enabled": v })),
            ),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(load(&state, &ctx).await?))
}
