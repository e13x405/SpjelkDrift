//! Ruter: steder i kjørerekkefølge.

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
    kinds::required_name,
    modules::Module,
};

#[derive(Serialize, ToSchema)]
pub struct Route {
    pub id: Uuid,
    pub name: String,
    /// Stedene i kjørerekkefølge.
    pub site_ids: Vec<Uuid>,
    pub archived: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct RouteInput {
    pub name: String,
    pub site_ids: Vec<Uuid>,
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

async fn fetch(tx: &mut Tx, id: Option<Uuid>, include_archived: bool) -> AppResult<Vec<Route>> {
    let rows = sqlx::query_as!(
        Route,
        r#"SELECT r.id, r.name,
                  COALESCE((SELECT array_agg(rs.site_id ORDER BY rs.position)
                              FROM route_sites rs WHERE rs.route_id = r.id), '{}') AS "site_ids!",
                  r.archived_at IS NOT NULL AS "archived!"
             FROM routes r
            WHERE ($1::uuid IS NULL OR r.id = $1)
              AND ($2 OR r.archived_at IS NULL)
            ORDER BY r.name"#,
        id,
        include_archived,
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows)
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<Route> {
    fetch(tx, Some(id), true).await?.pop().ok_or(AppError::NotFound)
}

fn check(input: &RouteInput) -> AppResult<String> {
    let mut seen = std::collections::HashSet::new();
    if !input.site_ids.iter().all(|id| seen.insert(*id)) {
        return Err(AppError::BadRequest("Et sted kan bare stå én gang i ruten".into()));
    }
    required_name(&input.name, "Ruten")
}

async fn set_sites(tx: &mut Tx, org_id: Uuid, route_id: Uuid, site_ids: &[Uuid]) -> AppResult<()> {
    sqlx::query!("DELETE FROM route_sites WHERE route_id = $1", route_id)
        .execute(&mut **tx)
        .await?;
    sqlx::query!(
        r#"INSERT INTO route_sites (organization_id, route_id, site_id, position)
           SELECT $1, $2, s.id, s.n::int FROM unnest($3::uuid[]) WITH ORDINALITY AS s(id, n)"#,
        org_id,
        route_id,
        site_ids,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[utoipa::path(get, operation_id = "ruter_list", path = "/api/sesongdrift/ruter", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Route]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Route>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, q.arkiverte).await?;
    tx.commit().await?;
    Ok(Json(list))
}

#[utoipa::path(post, operation_id = "ruter_create", path = "/api/sesongdrift/ruter", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = RouteInput,
    responses((status = 200, body = Route), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<RouteInput>,
) -> AppResult<Json<Route>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let name = check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let id = sqlx::query_scalar!(
        "INSERT INTO routes (organization_id, name, archived_at) VALUES ($1, $2, CASE WHEN $3 THEN now() END) RETURNING id",
        ctx.org_id,
        name,
        input.archived,
    )
    .fetch_one(&mut *tx)
    .await?;
    set_sites(&mut tx, ctx.org_id, id, &input.site_ids).await?;
    let created = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("route.create", "route", id, None::<&()>, Some(&created)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

#[utoipa::path(put, operation_id = "ruter_update", path = "/api/sesongdrift/ruter/{id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = RouteInput,
    responses((status = 200, body = Route), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<RouteInput>,
) -> AppResult<Json<Route>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let name = check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!(
        "UPDATE routes SET name = $2, archived_at = CASE WHEN $3 THEN COALESCE(archived_at, now()) END WHERE id = $1",
        id,
        name,
        input.archived,
    )
    .execute(&mut *tx)
    .await?;
    set_sites(&mut tx, ctx.org_id, id, &input.site_ids).await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("route.update", "route", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}
