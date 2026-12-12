//! Sjekklistemaler. En oppgave får en kopi av punktene, så endringer i malen ikke endrer historikken.

use std::collections::HashSet;

use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{ChecklistItemKind, required_name},
    modules::Module,
};

#[derive(Serialize, Deserialize, ToSchema, Clone, Debug)]
pub struct ChecklistItem {
    /// Stabil id for punktet (lages av klienten, for eksempel «p1»). Svar og avvik peker hit.
    pub id: String,
    pub text: String,
    pub kind: ChecklistItemKind,
}

#[derive(Serialize, ToSchema)]
pub struct ChecklistTemplate {
    pub id: Uuid,
    pub name: String,
    /// Modulen malen hører til. Tom = kjernen.
    pub module: Option<Module>,
    pub items: Vec<ChecklistItem>,
    pub archived: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct ChecklistTemplateInput {
    pub name: String,
    pub module: Option<Module>,
    pub items: Vec<ChecklistItem>,
    #[serde(default)]
    pub archived: bool,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Ta med arkiverte.
    #[serde(default)]
    pub arkiverte: bool,
}

/// Rydder og sjekker punktene: tekst må fylles ut, og id-ene må være unike.
pub(crate) fn check_items(items: Vec<ChecklistItem>) -> AppResult<Vec<ChecklistItem>> {
    if items.len() > 200 {
        return Err(AppError::BadRequest("En sjekkliste kan ha maks 200 punkter".into()));
    }
    let mut seen = HashSet::new();
    items
        .into_iter()
        .map(|i| {
            let id = i.id.trim().to_string();
            let text = i.text.trim().to_string();
            if id.is_empty() || id.len() > 64 || !seen.insert(id.clone()) {
                return Err(AppError::BadRequest("Hvert punkt må ha en unik id".into()));
            }
            if text.is_empty() {
                return Err(AppError::BadRequest("Alle punkter må ha tekst".into()));
            }
            Ok(ChecklistItem { id, text, kind: i.kind })
        })
        .collect()
}

pub(crate) fn items_from_db(v: serde_json::Value) -> AppResult<Vec<ChecklistItem>> {
    serde_json::from_value(v).map_err(|e| AppError::Other(anyhow::anyhow!("ugyldig sjekkliste i databasen: {e}")))
}

fn module_from_db(s: Option<String>) -> Option<Module> {
    s.and_then(|s| Module::ALL.into_iter().find(|m| m.key() == s))
}

pub(crate) async fn fetch(tx: &mut Tx, id: Option<Uuid>, archived: bool) -> AppResult<Vec<ChecklistTemplate>> {
    let rows = sqlx::query!(
        r#"SELECT id, name, module, items, archived_at IS NOT NULL AS "archived!"
             FROM checklist_templates
            WHERE ($1::uuid IS NULL OR id = $1) AND ($2 OR archived_at IS NULL)
            ORDER BY name"#,
        id,
        archived,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(ChecklistTemplate {
                id: r.id,
                name: r.name,
                module: module_from_db(r.module),
                items: items_from_db(r.items)?,
                archived: r.archived,
            })
        })
        .collect()
}

pub(crate) async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<ChecklistTemplate> {
    fetch(tx, Some(id), true).await?.pop().ok_or(AppError::NotFound)
}

/// Sjekklistemaler i organisasjonen.
#[utoipa::path(get, operation_id = "sjekklister_list", path = "/api/sjekklister", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [ChecklistTemplate]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<ChecklistTemplate>>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, q.arkiverte).await?;
    tx.commit().await?;
    Ok(Json(list))
}

#[utoipa::path(post, operation_id = "sjekklister_create", path = "/api/sjekklister", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = ChecklistTemplateInput,
    responses((status = 200, body = ChecklistTemplate), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<ChecklistTemplateInput>,
) -> AppResult<Json<ChecklistTemplate>> {
    ctx.require_manager()?;
    let name = required_name(&input.name, "Sjekklisten")?;
    let items = check_items(input.items)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO checklist_templates (organization_id, name, module, items, archived_at)
           VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END)
           RETURNING id"#,
        ctx.org_id,
        name,
        input.module.map(|m| m.key()),
        serde_json::to_value(&items).map_err(anyhow::Error::from)?,
        input.archived,
    )
    .fetch_one(&mut *tx)
    .await?;
    let created = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "checklist_template.create",
            "checklist_template",
            id,
            None::<&()>,
            Some(&created),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

#[utoipa::path(put, operation_id = "sjekklister_update", path = "/api/sjekklister/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = ChecklistTemplateInput,
    responses((status = 200, body = ChecklistTemplate), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<ChecklistTemplateInput>,
) -> AppResult<Json<ChecklistTemplate>> {
    ctx.require_manager()?;
    let name = required_name(&input.name, "Sjekklisten")?;
    let items = check_items(input.items)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!(
        r#"UPDATE checklist_templates
              SET name = $2, module = $3, items = $4, updated_at = now(),
                  archived_at = CASE WHEN $5 THEN COALESCE(archived_at, now()) END
            WHERE id = $1"#,
        id,
        name,
        input.module.map(|m| m.key()),
        serde_json::to_value(&items).map_err(anyhow::Error::from)?,
        input.archived,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "checklist_template.update",
            "checklist_template",
            id,
            Some(&before),
            Some(&after),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}
