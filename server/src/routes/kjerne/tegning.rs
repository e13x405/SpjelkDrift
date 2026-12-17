//! Tegninger per etasje, plassering av enhetene på dem, og listen over endringer i bygget med «Angre».
//!
//! Enhetene står i meter. Etasjen husker hvordan tegningens piksler ligger i meterne (skala, rotasjon og
//! origo), så en ny tegning kan plasseres med to ankerpunkter uten at enhetene må plasseres på nytt.

use axum::{
    Json,
    body::Body,
    extract::{Path, Query, State},
    http::header,
    response::IntoResponse,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use super::{
    bilder::{self, Image, UploadQuery},
    bygget::{self, Drawing, ObjectEventKind, STANDARD_SKALA},
    check_place,
};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
};

/// Et punkt på den nye tegningen (piksler) og hvor det står i meter (fra den gamle tegningen eller en enhet).
#[derive(Deserialize, ToSchema, Clone, Copy)]
pub struct Anchor {
    pub px: f64,
    pub py: f64,
    pub x_m: f64,
    pub y_m: f64,
}

#[derive(Deserialize, ToSchema)]
pub struct DrawingInput {
    /// Bildet lastet opp med `POST /api/etasjer/{id}/tegning/fil`.
    pub file_id: Uuid,
    pub width_px: i32,
    pub height_px: i32,
    /// To punkter som binder den nye tegningen til meterne. Uten: første tegning får standard skala, og en ny
    /// tegning antas å vise det samme utsnittet som den gamle.
    #[serde(default)]
    pub anchors: Vec<Anchor>,
}

/// Skala, rotasjon og origo fra to ankerpunkter.
pub(crate) fn from_anchors(a: Anchor, b: Anchor) -> Option<(f64, f64, f64, f64)> {
    let (dpx, dpy) = (b.px - a.px, b.py - a.py);
    let (dmx, dmy) = (b.x_m - a.x_m, b.y_m - a.y_m);
    let lp = dpx.hypot(dpy);
    let lm = dmx.hypot(dmy);
    if lp < 1.0 || lm <= 0.0 || !lm.is_finite() {
        return None;
    }
    let s = lm / lp;
    let r = dmy.atan2(dmx) - dpy.atan2(dpx);
    let (sin, cos) = r.sin_cos();
    let ox = a.x_m - s * (cos * a.px - sin * a.py);
    let oy = a.y_m - s * (sin * a.px + cos * a.py);
    Some((s, r, ox, oy))
}

async fn floor_site(tx: &mut Tx, floor_id: Uuid) -> AppResult<Uuid> {
    let site = sqlx::query_scalar!("SELECT site_id FROM site_floors WHERE id = $1", floor_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(AppError::NotFound)?;
    check_place(tx, Some(site), None)
        .await
        .map_err(|_| AppError::NotFound)?;
    Ok(site)
}

/// Last opp et bilde av tegningen (PNG, JPEG eller WebP). PDF gjøres om til bilde i nettleseren først.
/// Tegningen tas i bruk med `PUT /api/etasjer/{id}/tegning`.
#[utoipa::path(post, operation_id = "tegning_upload", path = "/api/etasjer/{id}/tegning/fil", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), UploadQuery),
    request_body(content = Vec<u8>, content_type = "image/png"),
    responses((status = 200, body = Image), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn upload(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(floor_id): Path<Uuid>,
    Query(q): Query<UploadQuery>,
    body: Body,
) -> AppResult<Json<Image>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    floor_site(&mut tx, floor_id).await?;
    let image = bilder::store(&mut tx, &ctx, "floor", floor_id, q.id, body).await?;
    tx.commit().await?;
    Ok(Json(image))
}

/// Ta i bruk en tegning for etasjen, plassert med to ankerpunkter.
#[utoipa::path(put, operation_id = "tegning_set", path = "/api/etasjer/{id}/tegning", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = DrawingInput,
    responses((status = 200, body = Drawing), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn set(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(floor_id): Path<Uuid>,
    Json(input): Json<DrawingInput>,
) -> AppResult<Json<Drawing>> {
    ctx.require_manager()?;
    if !(1..=20_000).contains(&input.width_px) || !(1..=20_000).contains(&input.height_px) {
        return Err(AppError::BadRequest("Ugyldig størrelse på tegningen".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    floor_site(&mut tx, floor_id).await?;
    let file_ok = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM files WHERE id = $1 AND entity = 'floor' AND entity_id = $2) AS "x!""#,
        input.file_id,
        floor_id
    )
    .fetch_one(&mut *tx)
    .await?;
    if !file_ok {
        return Err(AppError::BadRequest("Fant ikke tegningen. Last den opp først.".into()));
    }
    let old = sqlx::query!(
        "SELECT drawing_file_id, drawing_width_px, drawing_m_per_px, drawing_rotation, drawing_origin_x_m, drawing_origin_y_m
           FROM site_floors WHERE id = $1",
        floor_id
    )
    .fetch_one(&mut *tx)
    .await?;
    let (s, r, ox, oy) = match input.anchors.as_slice() {
        [a, b] => from_anchors(*a, *b)
            .ok_or_else(|| AppError::BadRequest("Ankerpunktene må ligge et stykke fra hverandre".into()))?,
        [] => match (old.drawing_width_px, old.drawing_m_per_px) {
            // Samme utsnitt som før, bare en annen oppløsning.
            (Some(w), Some(s)) => (
                s * f64::from(w) / f64::from(input.width_px),
                old.drawing_rotation.unwrap_or(0.0),
                old.drawing_origin_x_m.unwrap_or(0.0),
                old.drawing_origin_y_m.unwrap_or(0.0),
            ),
            _ => (STANDARD_SKALA, 0.0, 0.0, 0.0),
        },
        _ => return Err(AppError::BadRequest("Gi to ankerpunkter, eller ingen".into())),
    };
    sqlx::query!(
        r#"UPDATE site_floors
              SET drawing_file_id = $2, drawing_width_px = $3, drawing_height_px = $4, drawing_m_per_px = $5,
                  drawing_rotation = $6, drawing_origin_x_m = $7, drawing_origin_y_m = $8
            WHERE id = $1"#,
        floor_id,
        input.file_id,
        input.width_px,
        input.height_px,
        s,
        r,
        ox,
        oy,
    )
    .execute(&mut *tx)
    .await?;
    let drawing = Drawing {
        file_id: input.file_id,
        width_px: input.width_px,
        height_px: input.height_px,
        m_per_px: s,
        rotation: r,
        origin_x_m: ox,
        origin_y_m: oy,
    };
    audit::record(
        &mut tx,
        ctx.audit(
            "floor.drawing",
            "site_floor",
            floor_id,
            Some(&serde_json::json!({ "file_id": old.drawing_file_id })),
            Some(&drawing),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(drawing))
}

/// Tegningen til etasjen, som bilde.
#[utoipa::path(get, operation_id = "tegning_get", path = "/api/etasjer/{id}/tegning", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, content_type = "image/png", body = Vec<u8>), (status = 404, body = ErrorBody)))]
pub async fn get(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(floor_id): Path<Uuid>,
) -> AppResult<impl IntoResponse> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    floor_site(&mut tx, floor_id).await?;
    let f = sqlx::query!(
        r#"SELECT f.id, f.content_type, f.data FROM site_floors s JOIN files f ON f.id = s.drawing_file_id
            WHERE s.id = $1"#,
        floor_id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok((
        [
            (header::CONTENT_TYPE, f.content_type),
            (header::CACHE_CONTROL, "private, max-age=300".to_string()),
            (header::ETAG, format!("\"{}\"", f.id)),
        ],
        f.data,
    ))
}

#[derive(Deserialize, ToSchema)]
pub struct PlacementInput {
    pub id: Uuid,
    /// Tom: ta enheten av tegningen.
    pub pos_x_m: Option<f64>,
    pub pos_y_m: Option<f64>,
}

#[derive(Deserialize, ToSchema)]
pub struct PlacementsInput {
    pub units: Vec<PlacementInput>,
    /// Rekkefølgen i listen blir rekkefølgen i runden (innen hver etasje).
    #[serde(default)]
    pub set_order: bool,
}

/// Plasser enheter på tegningen. Første plassering er ikke en flytting, så den står ikke i endringene.
#[utoipa::path(put, operation_id = "bygget_place", path = "/api/steder/{id}/bygget/plasseringer", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = PlacementsInput,
    responses((status = 200, body = bygget::Bygget), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn place(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(site_id): Path<Uuid>,
    Json(input): Json<PlacementsInput>,
) -> AppResult<Json<bygget::Bygget>> {
    ctx.require_manager()?;
    if input.units.len() > 2000 {
        return Err(AppError::BadRequest("For mange enheter på én gang".into()));
    }
    for u in &input.units {
        if u.pos_x_m.is_some() != u.pos_y_m.is_some()
            || [u.pos_x_m, u.pos_y_m]
                .into_iter()
                .flatten()
                .any(|v| !v.is_finite() || v.abs() > 10_000.0)
        {
            return Err(AppError::BadRequest("Ugyldig plassering".into()));
        }
    }
    let mut tx = ctx.begin(&state.pool).await?;
    check_place(&mut tx, Some(site_id), None).await?;
    let mut order: std::collections::HashMap<Option<Uuid>, i32> = std::collections::HashMap::new();
    for u in &input.units {
        let floor = sqlx::query_scalar!(
            "SELECT floor_id FROM objects WHERE id = $1 AND site_id = $2 AND archived_at IS NULL",
            u.id,
            site_id
        )
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::BadRequest("Enheten står ikke på stedet".into()))?;
        let n = order.entry(floor).or_default();
        *n += 1;
        sqlx::query!(
            "UPDATE objects SET pos_x_m = $2, pos_y_m = $3, round_order = CASE WHEN $4 THEN $5 ELSE round_order END WHERE id = $1",
            u.id,
            u.pos_x_m,
            u.pos_y_m,
            input.set_order,
            *n,
        )
        .execute(&mut *tx)
        .await?;
    }
    audit::record(
        &mut tx,
        ctx.audit(
            "site.building_place",
            "site",
            site_id,
            None::<&()>,
            Some(&serde_json::json!({ "units": input.units.len(), "set_order": input.set_order })),
        ),
    )
    .await?;
    let b = bygget::fetch(&mut tx, &ctx, site_id).await?;
    tx.commit().await?;
    Ok(Json(b))
}

#[derive(Serialize, ToSchema)]
pub struct SiteChange {
    pub id: Uuid,
    pub object_id: Uuid,
    pub object_name: String,
    pub kind: ObjectEventKind,
    pub note: Option<String>,
    pub floor_name: Option<String>,
    pub prev_floor_name: Option<String>,
    pub created_by_name: Option<String>,
    pub created_at: DateTime<Utc>,
    pub undone_at: Option<DateTime<Utc>>,
}

/// Endringer på enhetene i bygget, nyeste først (de siste 200). Enheter som antall-tabellen la til eller
/// tok bort er ikke med: det er det driftsleder selv gjorde, og det står i endringsloggen.
#[utoipa::path(get, operation_id = "bygget_changes", path = "/api/steder/{id}/bygget/endringer", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = [SiteChange]), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn changes(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(site_id): Path<Uuid>,
) -> AppResult<Json<Vec<SiteChange>>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    check_place(&mut tx, Some(site_id), None).await?;
    let rows = sqlx::query!(
        r#"SELECT e.id, e.object_id, o.name AS object_name, e.kind, e.note, f.name AS "floor_name?",
                  pf.name AS "prev_floor_name?", u.name AS "created_by_name?", e.created_at, e.undone_at
             FROM object_events e
             JOIN objects o ON o.id = e.object_id
             LEFT JOIN site_floors f ON f.id = e.floor_id
             LEFT JOIN site_floors pf ON pf.id = e.prev_floor_id
             LEFT JOIN users u ON u.id = e.created_by
            WHERE o.site_id = $1
              AND NOT (e.kind = 'lagt_til' AND e.note IS NULL)
              AND NOT (e.kind = 'fjernet' AND e.note IS NOT DISTINCT FROM 'Antallet ble satt ned')
            ORDER BY e.created_at DESC
            LIMIT 200"#,
        site_id
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(
        rows.into_iter()
            .map(|r| SiteChange {
                id: r.id,
                object_id: r.object_id,
                object_name: r.object_name,
                kind: ObjectEventKind::parse(&r.kind),
                note: r.note,
                floor_name: r.floor_name,
                prev_floor_name: r.prev_floor_name,
                created_by_name: r.created_by_name,
                created_at: r.created_at,
                undone_at: r.undone_at,
            })
            .collect(),
    ))
}

/// Angre en endring: fjernet kommer tilbake, flyttet flyttes tilbake, lagt til tas ut, og «finnes ikke»
/// lukker avviket som ble laget.
#[utoipa::path(post, operation_id = "bygget_undo", path = "/api/objekthendelser/{id}/angre", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = SiteChangeUndone), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody),
              (status = 409, body = ErrorBody)))]
pub async fn undo(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<SiteChangeUndone>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let e = sqlx::query!(
        "SELECT object_id, kind, prev_floor_id, prev_pos_x_m, prev_pos_y_m, deviation_id, undone_at
           FROM object_events WHERE id = $1",
        id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    if e.undone_at.is_some() {
        return Err(AppError::Conflict("Endringen er allerede angret".into()));
    }
    let kind = ObjectEventKind::parse(&e.kind);
    match kind {
        ObjectEventKind::LagtTil | ObjectEventKind::Gjenopprettet => {
            sqlx::query!("UPDATE objects SET archived_at = now() WHERE id = $1", e.object_id)
                .execute(&mut *tx)
                .await?;
        }
        ObjectEventKind::Fjernet => {
            sqlx::query!("UPDATE objects SET archived_at = NULL WHERE id = $1", e.object_id)
                .execute(&mut *tx)
                .await?;
        }
        ObjectEventKind::Flyttet => {
            sqlx::query!(
                r#"UPDATE objects
                      SET floor_id = $2, pos_x_m = $3, pos_y_m = $4,
                          location = COALESCE((SELECT name FROM site_floors WHERE id = $2), location)
                    WHERE id = $1"#,
                e.object_id,
                e.prev_floor_id,
                e.prev_pos_x_m,
                e.prev_pos_y_m,
            )
            .execute(&mut *tx)
            .await?;
        }
        ObjectEventKind::FinnesIkke => {
            if let Some(d) = e.deviation_id {
                sqlx::query!(
                    r#"UPDATE deviations SET status = 'lukket', closed_at = now(), closed_by = $2,
                              closing_note = 'Meldt ved en feil'
                        WHERE id = $1 AND status = 'apen'"#,
                    d,
                    ctx.user.id
                )
                .execute(&mut *tx)
                .await?;
            }
        }
        ObjectEventKind::Byttet => {}
    }
    let undone_at = sqlx::query_scalar!(
        "UPDATE object_events SET undone_at = now() WHERE id = $1 RETURNING undone_at AS \"t!\"",
        id
    )
    .fetch_one(&mut *tx)
    .await?;
    let out = SiteChangeUndone { id, undone_at };
    audit::record(
        &mut tx,
        ctx.audit(
            "object.undo",
            "object",
            e.object_id,
            Some(&serde_json::json!({ "event_id": id, "kind": kind.key() })),
            Some(&out),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(out))
}

#[derive(Serialize, ToSchema)]
pub struct SiteChangeUndone {
    pub id: Uuid,
    pub undone_at: DateTime<Utc>,
}

#[cfg(test)]
mod tests {
    use super::{Anchor, from_anchors};

    fn til_meter(t: (f64, f64, f64, f64), px: f64, py: f64) -> (f64, f64) {
        let (s, r, ox, oy) = t;
        let (sin, cos) = r.sin_cos();
        (ox + s * (cos * px - sin * py), oy + s * (sin * px + cos * py))
    }

    #[test]
    fn to_ankerpunkter_gir_skala_rotasjon_og_origo() {
        // Ny tegning i dobbel oppløsning og dreid 90 grader.
        let a = Anchor {
            px: 100.0,
            py: 100.0,
            x_m: 2.0,
            y_m: 2.0,
        };
        let b = Anchor {
            px: 100.0,
            py: 300.0,
            x_m: 0.0,
            y_m: 2.0,
        };
        let t = from_anchors(a, b).unwrap();
        assert!((t.0 - 0.01).abs() < 1e-9);
        let (x, y) = til_meter(t, a.px, a.py);
        assert!((x - 2.0).abs() < 1e-9 && (y - 2.0).abs() < 1e-9);
        let (x, y) = til_meter(t, b.px, b.py);
        assert!((x - 0.0).abs() < 1e-9 && (y - 2.0).abs() < 1e-9);
        assert!(from_anchors(a, a).is_none());
    }
}
