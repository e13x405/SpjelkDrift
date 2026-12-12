//! Objekter: ting på et sted som skal kontrolleres eller vedlikeholdes (brannslukker, sluk, lekeplass).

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
    kinds::{clean, required_name},
};

#[derive(Serialize, ToSchema)]
/// Heter `Objekt` fordi utoipa gjør navnet `Object` om til et tomt objekt i OpenAPI.
pub struct Objekt {
    pub id: Uuid,
    pub site_id: Uuid,
    pub site_name: String,
    pub name: String,
    pub category: Option<String>,
    pub location: Option<String>,
    pub note: Option<String>,
    pub archived: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct ObjectInput {
    pub site_id: Uuid,
    pub name: String,
    pub category: Option<String>,
    pub location: Option<String>,
    pub note: Option<String>,
    #[serde(default)]
    pub archived: bool,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Bare objekter på dette stedet.
    pub site_id: Option<Uuid>,
    /// Ta med arkiverte.
    #[serde(default)]
    pub arkiverte: bool,
}

async fn fetch(tx: &mut Tx, id: Option<Uuid>, site_id: Option<Uuid>, archived: bool) -> AppResult<Vec<Objekt>> {
    Ok(sqlx::query_as!(
        Objekt,
        r#"SELECT o.id, o.site_id, s.name AS site_name, o.name, o.category, o.location, o.note,
                  o.archived_at IS NOT NULL AS "archived!"
             FROM objects o JOIN sites s ON s.id = o.site_id
            WHERE ($1::uuid IS NULL OR o.id = $1)
              AND ($2::uuid IS NULL OR o.site_id = $2)
              AND ($3 OR o.archived_at IS NULL)
            ORDER BY s.name, o.name"#,
        id,
        site_id,
        archived,
    )
    .fetch_all(&mut **tx)
    .await?)
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<Objekt> {
    fetch(tx, Some(id), None, true).await?.pop().ok_or(AppError::NotFound)
}

/// Objekter i organisasjonen.
#[utoipa::path(get, operation_id = "objekter_list", path = "/api/objekter", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Objekt]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Objekt>>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, q.site_id, q.arkiverte).await?;
    tx.commit().await?;
    Ok(Json(list))
}

#[utoipa::path(post, operation_id = "objekter_create", path = "/api/objekter", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = ObjectInput,
    responses((status = 200, body = Objekt), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<ObjectInput>,
) -> AppResult<Json<Objekt>> {
    ctx.require_manager()?;
    let name = required_name(&input.name, "Objektet")?;
    let mut tx = ctx.begin(&state.pool).await?;
    super::check_place(&mut tx, Some(input.site_id), None).await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO objects (organization_id, site_id, name, category, location, note, archived_at)
           VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7 THEN now() END)
           RETURNING id"#,
        ctx.org_id,
        input.site_id,
        name,
        clean(input.category),
        clean(input.location),
        clean(input.note),
        input.archived,
    )
    .fetch_one(&mut *tx)
    .await?;
    let created = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("object.create", "object", id, None::<&()>, Some(&created)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

#[utoipa::path(put, operation_id = "objekter_update", path = "/api/objekter/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = ObjectInput,
    responses((status = 200, body = Objekt), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<ObjectInput>,
) -> AppResult<Json<Objekt>> {
    ctx.require_manager()?;
    let name = required_name(&input.name, "Objektet")?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    super::check_place(&mut tx, Some(input.site_id), None).await?;
    sqlx::query!(
        r#"UPDATE objects
              SET site_id = $2, name = $3, category = $4, location = $5, note = $6,
                  archived_at = CASE WHEN $7 THEN COALESCE(archived_at, now()) END
            WHERE id = $1"#,
        id,
        input.site_id,
        name,
        clean(input.category),
        clean(input.location),
        clean(input.note),
        input.archived,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("object.update", "object", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}
