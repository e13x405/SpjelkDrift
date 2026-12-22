//! Info til sjåføren om et sted: punkter i kartet (kummer, fartshumper, kanter, hvor snøen skal) og portkode.
//!
//! Punktene følger med stedet ([`super::steder::Site`]), så appen har dem uten dekning.
//! Portkoden gjør ikke det. Den hentes for seg, bare av dem som kjører eller leder, og verken koden eller
//! hvor lang den er føres i endringsloggen. Den er heller ikke med i eksport, rapporter eller på kundesiden.

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{SitePointKind, clean},
    modules::Module,
    vegdata::SAME_M,
};

#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct SitePoint {
    pub id: Uuid,
    pub kind: SitePointKind,
    pub lat: f64,
    pub lon: f64,
    pub note: Option<String>,
    pub created_by: Option<Uuid>,
    pub created_by_name: Option<String>,
    /// Id i Nasjonal vegdatabank når punktet er hentet derfra.
    pub nvdb_id: Option<i64>,
    /// Usant for punkter fra vegdatabanken som ingen har sett over.
    pub confirmed: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct SitePointInput {
    /// Laget av appen, så punktet kan sendes på nytt etter brudd i dekningen uten å bli to.
    pub id: Option<Uuid>,
    pub kind: SitePointKind,
    pub lat: f64,
    pub lon: f64,
    /// Kort forklaring, høyst 200 tegn.
    pub note: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct SiteAccessCode {
    pub site_id: Uuid,
    pub code: String,
}

#[derive(Deserialize, ToSchema)]
pub struct SiteAccessCodeInput {
    /// Tom fjerner koden.
    pub code: Option<String>,
}

fn check(input: SitePointInput) -> AppResult<(SitePointInput, Option<String>)> {
    if !(-90.0..=90.0).contains(&input.lat) || !(-180.0..=180.0).contains(&input.lon) {
        return Err(AppError::BadRequest("Ugyldig posisjon".into()));
    }
    let note = clean(input.note.clone());
    if note.as_ref().is_some_and(|n| n.chars().count() > 200) {
        return Err(AppError::BadRequest("Forklaringen kan ha høyst 200 tegn".into()));
    }
    Ok((input, note))
}

async fn site_exists(tx: &mut Tx, id: Uuid) -> AppResult<()> {
    sqlx::query_scalar!("SELECT id FROM sites WHERE id = $1", id)
        .fetch_optional(&mut **tx)
        .await?
        .map(|_| ())
        .ok_or(AppError::NotFound)
}

async fn fetch_point(tx: &mut Tx, site_id: Uuid, id: Uuid) -> AppResult<SitePoint> {
    let r = sqlx::query!(
        r#"SELECT p.id, p.kind, ST_Y(p.position) AS "lat!", ST_X(p.position) AS "lon!", p.note, p.created_by,
                  p.nvdb_id, p.confirmed, u.name AS "created_by_name?"
             FROM site_points p LEFT JOIN users u ON u.id = p.created_by
            WHERE p.id = $1 AND p.site_id = $2 AND NOT p.hidden"#,
        id,
        site_id,
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(AppError::NotFound)?;
    Ok(SitePoint {
        id: r.id,
        kind: SitePointKind::from_db(&r.kind)?,
        lat: r.lat,
        lon: r.lon,
        note: r.note,
        created_by: r.created_by,
        created_by_name: r.created_by_name,
        nvdb_id: r.nvdb_id,
        confirmed: r.confirmed,
    })
}

/// Lederen kan endre alle punkter. Sjåføren kan bare rette det hen selv har lagt inn.
fn require_owner(ctx: &OrgContext, point: &SitePoint) -> AppResult<()> {
    if ctx.role.can_manage() || point.created_by == Some(ctx.user.id) {
        Ok(())
    } else {
        Err(AppError::Forbidden)
    }
}

/// Merk noe på stedet. Sjåføren gjør det der hen står, lederen i kartet.
#[utoipa::path(post, operation_id = "steder_point_create", path = "/api/steder/{id}/punkter", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = SitePointInput,
    responses((status = 200, body = SitePoint), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(site_id): Path<Uuid>,
    Json(input): Json<SitePointInput>,
) -> AppResult<Json<SitePoint>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_driver()?;
    let (input, note) = check(input)?;
    let id = input.id.unwrap_or_else(Uuid::new_v4);
    let mut tx = ctx.begin(&state.pool).await?;
    site_exists(&mut tx, site_id).await?;
    let new = sqlx::query!(
        r#"INSERT INTO site_points (id, organization_id, site_id, kind, position, note, created_by)
           VALUES ($1, $2, $3, $4, ST_SetSRID(ST_MakePoint($5, $6), 4326), $7, $8)
           ON CONFLICT DO NOTHING"#,
        id,
        ctx.org_id,
        site_id,
        input.kind.as_str(),
        input.lon,
        input.lat,
        note,
        ctx.user.id,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected()
        > 0;
    if new {
        // Merkes det samme for hånd, er det punktet fra vegdatabanken til overs.
        sqlx::query!(
            r#"DELETE FROM site_points
                WHERE site_id = $1 AND kind = $2 AND nvdb_id IS NOT NULL AND NOT confirmed AND NOT hidden
                  AND ST_DWithin(position::geography, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, $5)"#,
            site_id,
            input.kind.as_str(),
            input.lon,
            input.lat,
            SAME_M,
        )
        .execute(&mut *tx)
        .await?;
    }
    let point = fetch_point(&mut tx, site_id, id).await?;
    if new {
        audit::record(
            &mut tx,
            ctx.audit("site.point_create", "site", site_id, None::<&()>, Some(&point)),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(point))
}

/// Flytt punktet, eller endre type og forklaring. Et punkt fra vegdatabanken er bekreftet når lederen har lagret det.
#[utoipa::path(put, operation_id = "steder_point_update", path = "/api/steder/{id}/punkter/{point_id}", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path), ("point_id" = Uuid, Path)),
    request_body = SitePointInput,
    responses((status = 200, body = SitePoint), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path((site_id, id)): Path<(Uuid, Uuid)>,
    Json(input): Json<SitePointInput>,
) -> AppResult<Json<SitePoint>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_driver()?;
    let (input, note) = check(input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_point(&mut tx, site_id, id).await?;
    require_owner(&ctx, &before)?;
    sqlx::query!(
        "UPDATE site_points SET kind = $2, position = ST_SetSRID(ST_MakePoint($3, $4), 4326), note = $5,
                confirmed = true WHERE id = $1",
        id,
        input.kind.as_str(),
        input.lon,
        input.lat,
        note,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_point(&mut tx, site_id, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("site.point_update", "site", site_id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

#[utoipa::path(delete, operation_id = "steder_point_delete", path = "/api/steder/{id}/punkter/{point_id}", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path), ("point_id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn delete(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path((site_id, id)): Path<(Uuid, Uuid)>,
) -> AppResult<StatusCode> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_driver()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_point(&mut tx, site_id, id).await?;
    require_owner(&ctx, &before)?;
    // Et punkt fra vegdatabanken skjules. Ble det slettet, ville det kommet tilbake ved neste henting.
    if before.nvdb_id.is_some() {
        sqlx::query!("UPDATE site_points SET hidden = true WHERE id = $1", id)
            .execute(&mut *tx)
            .await?;
    } else {
        sqlx::query!("DELETE FROM site_points WHERE id = $1", id)
            .execute(&mut *tx)
            .await?;
    }
    audit::record(
        &mut tx,
        ctx.audit("site.point_delete", "site", site_id, Some(&before), None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Vis punktene fra vegdatabanken som er skjult på stedet, igjen.
#[utoipa::path(post, operation_id = "steder_points_unhide", path = "/api/steder/{id}/punkter/vis-skjulte", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn unhide(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(site_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    site_exists(&mut tx, site_id).await?;
    let shown = sqlx::query!(
        "UPDATE site_points SET hidden = false WHERE site_id = $1 AND hidden",
        site_id
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if shown > 0 {
        let after = json!({ "shown": shown });
        audit::record(
            &mut tx,
            ctx.audit("site.points_unhide", "site", site_id, None::<&()>, Some(&after)),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Bare de som kjører eller leder får se koder. SpjelkDrift-support får det aldri, selv med tilgang.
fn require_codes(ctx: &OrgContext) -> AppResult<()> {
    ctx.require_module(Module::Sesongdrift)?;
    if ctx.support.is_some() {
        return Err(AppError::Forbidden);
    }
    ctx.require_driver()
}

/// Portkodene til stedene som er i bruk. Appen henter alle, så sjåføren har dem uten dekning.
#[utoipa::path(get, operation_id = "steder_codes", path = "/api/steder/portkoder", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [SiteAccessCode]), (status = 403, body = ErrorBody)))]
pub async fn codes(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<SiteAccessCode>>> {
    require_codes(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = sqlx::query_as!(
        SiteAccessCode,
        "SELECT a.site_id, a.code FROM site_access_codes a JOIN sites s ON s.id = a.site_id
          WHERE s.archived_at IS NULL ORDER BY s.name"
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Sett, bytt eller fjern portkoden. Endringsloggen sier bare at den ble endret.
#[utoipa::path(put, operation_id = "steder_code_set", path = "/api/steder/{id}/portkode", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = SiteAccessCodeInput,
    responses((status = 204), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn set_code(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<SiteAccessCodeInput>,
) -> AppResult<StatusCode> {
    require_codes(&ctx)?;
    ctx.require_manager()?;
    let code = clean(input.code);
    if code.as_ref().is_some_and(|c| c.chars().count() > 100) {
        return Err(AppError::BadRequest("Portkoden kan ha høyst 100 tegn".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    site_exists(&mut tx, id).await?;
    let before = sqlx::query_scalar!("SELECT code FROM site_access_codes WHERE site_id = $1", id)
        .fetch_optional(&mut *tx)
        .await?;
    if before == code {
        return Ok(StatusCode::NO_CONTENT);
    }
    if let Some(code) = &code {
        sqlx::query!(
            "INSERT INTO site_access_codes (site_id, organization_id, code) VALUES ($1, $2, $3)
             ON CONFLICT (site_id) DO UPDATE SET code = excluded.code, updated_at = now()",
            id,
            ctx.org_id,
            code,
        )
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query!("DELETE FROM site_access_codes WHERE site_id = $1", id)
            .execute(&mut *tx)
            .await?;
    }
    let status = |c: &Option<String>| json!({ "has_access_code": c.is_some() });
    audit::record(
        &mut tx,
        ctx.audit(
            "site.access_code",
            "site",
            id,
            Some(&status(&before)),
            Some(&status(&code)),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
