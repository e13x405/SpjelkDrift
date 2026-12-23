//! Bilder sjåføren tar på turen, f.eks. av en feilparkert bil eller en skade. De ligger på turen, med hva
//! det er, punktet i kartet og stedet det hører til. Sjåføren ser sine egne, ledelsen ser alle, og kunden ser dem bare i turrapporten når lederen tar dem med.

use std::io::Cursor;

use axum::{
    Json,
    body::Body,
    extract::{Path, Query, State},
    http::StatusCode,
};
use chrono::{DateTime, Utc};
use image::{DynamicImage, ImageDecoder, ImageReader, codecs::jpeg::JpegEncoder, imageops::FilterType};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::turer;
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::PhotoKind,
    modules::Module,
    routes::kjerne::bilder::{self, Image},
};

/// Lengste side på bilder i rapporten. Nok til å lese et skilt i halv sidebredde, uten at PDF-en blir tung.
const REPORT_MAX_PX: u32 = 1600;

/// Et bilde fra turen. Selve bildet hentes med `/api/bilder/{id}`.
#[derive(Serialize, ToSchema)]
pub struct TripPhoto {
    pub id: Uuid,
    /// Stedet bildet hører til. Null når det er tatt underveis.
    pub site_id: Option<Uuid>,
    /// Hva bildet viser. Null når sjåføren ikke har valgt.
    pub kind: Option<PhotoKind>,
    /// Der sjåføren satte nålen i kartet. Null på bilder fra eldre utgaver av appen.
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub taken_at: DateTime<Utc>,
    /// Lederen har merket avviket som ordnet.
    pub handled: bool,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct TripPhotoQuery {
    /// Id laget av appen. Samme id sendt to ganger lagres én gang.
    pub id: Uuid,
    /// Stedet bildet hører til. Uten sted blir bildet bare med i den interne rapporten.
    pub site_id: Option<Uuid>,
    /// Når bildet ble tatt, fra telefonen.
    pub at: Option<DateTime<Utc>>,
    /// Hva bildet viser.
    pub kind: Option<PhotoKind>,
    /// Punktet i kartet. Et punkt som ikke går an, blir borte, men bildet lagres.
    pub lat: Option<f64>,
    pub lon: Option<f64>,
}

pub(crate) async fn for_trip(tx: &mut Tx, trip_id: Uuid) -> AppResult<Vec<TripPhoto>> {
    let rows = sqlx::query!(
        "SELECT file_id, site_id, kind, lat, lon, taken_at, handled_at FROM trip_photos WHERE trip_id = $1
          ORDER BY taken_at, file_id",
        trip_id,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(TripPhoto {
                id: r.file_id,
                site_id: r.site_id,
                kind: r.kind.as_deref().map(PhotoKind::from_db).transpose()?,
                lat: r.lat,
                lon: r.lon,
                taken_at: r.taken_at,
                handled: r.handled_at.is_some(),
            })
        })
        .collect()
}

/// Legg et bilde på turen. Bare sjåføren selv. Går også etter at turen er avsluttet, når dekningen er tilbake.
#[utoipa::path(post, operation_id = "tur_add_image", path = "/api/sesongdrift/turer/{id}/bilder", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), TripPhotoQuery),
    request_body(content = Vec<u8>, content_type = "image/jpeg"),
    responses((status = 200, body = Image), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn add(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<TripPhotoQuery>,
    body: Body,
) -> AppResult<Json<Image>> {
    ctx.require_module(Module::Sesongdrift)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let trip = turer::load_own(&mut tx, &ctx, id).await?;
    let image = bilder::store(&mut tx, &ctx, "trip", trip.id, q.id, body).await?;
    // Finnes ikke stedet, beholdes bildet uten sted. Å avvise det ville slettet det fra telefonen.
    let site_id = match q.site_id {
        Some(s) => {
            sqlx::query_scalar!("SELECT id FROM sites WHERE id = $1", s)
                .fetch_optional(&mut *tx)
                .await?
        }
        None => None,
    };
    let now = Utc::now();
    let taken_at = q.at.unwrap_or(now).min(now).max(trip.started_at);
    let point = q
        .lat
        .zip(q.lon)
        .filter(|(lat, lon)| (-90.0..=90.0).contains(lat) && (-180.0..=180.0).contains(lon));
    sqlx::query!(
        r#"INSERT INTO trip_photos (file_id, organization_id, trip_id, site_id, taken_at, kind, lat, lon)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (file_id) DO NOTHING"#,
        q.id,
        ctx.org_id,
        trip.id,
        site_id,
        taken_at,
        q.kind.map(PhotoKind::as_str),
        point.map(|p| p.0),
        point.map(|p| p.1),
    )
    .execute(&mut *tx)
    .await?;
    if let Some(site_id) = site_id {
        // Et sted utenfor ruta skal stå på turen selv om GPS-en ikke så bilen der, så bildet har et sted å høre til.
        sqlx::query!(
            r#"INSERT INTO site_visits (organization_id, trip_id, site_id) VALUES ($1, $2, $3)
               ON CONFLICT (trip_id, site_id) DO NOTHING"#,
            ctx.org_id,
            trip.id,
            site_id,
        )
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(Json(image))
}

/// Slett et bilde fra en tur: sjåføren sine egne, ledelsen alle. Er det borte fra før, er det også greit, så
/// «Angre» i appen kan sendes uten å vite om bildet kom fram.
#[utoipa::path(delete, operation_id = "tur_delete_image", path = "/api/sesongdrift/bilder/{id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    ctx.require_module(Module::Sesongdrift)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let photo = sqlx::query!(
        "SELECT trip_id, site_id, kind, taken_at FROM trip_photos WHERE file_id = $1",
        id
    )
    .fetch_optional(&mut *tx)
    .await?;
    let Some(photo) = photo else {
        return Ok(StatusCode::NO_CONTENT);
    };
    turer::load_visible(&mut tx, &ctx, photo.trip_id).await?;
    sqlx::query!("DELETE FROM files WHERE id = $1 AND entity = 'trip'", id)
        .execute(&mut *tx)
        .await?;
    let before = json!({ "entity": "trip", "entity_id": photo.trip_id, "site_id": photo.site_id,
                         "kind": photo.kind, "taken_at": photo.taken_at });
    audit::record(
        &mut tx,
        ctx.audit("file.delete", "file", id, Some(&before), None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Et avvik fra en tur som ikke er ordnet.
#[derive(Serialize, ToSchema)]
pub struct OpenTripPhoto {
    /// Bildet hentes med `/api/bilder/{id}`.
    pub id: Uuid,
    pub trip_id: Uuid,
    pub user_name: String,
    pub site_name: Option<String>,
    pub kind: Option<PhotoKind>,
    /// Der sjåføren satte nålen. Flere bilder av samme avvik har samme punkt.
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub taken_at: DateTime<Utc>,
}

/// Avvikene ingen har ordnet, nyeste først. Bare for ledelsen. Bilder fra eldre utgaver av appen sier ikke hva de
/// viser, så de er ikke med. Høyst 100.
#[utoipa::path(get, operation_id = "tur_open_images", path = "/api/sesongdrift/avvik", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = Vec<OpenTripPhoto>), (status = 403, body = ErrorBody)))]
pub async fn open(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<OpenTripPhoto>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let rows = sqlx::query!(
        r#"SELECT p.file_id, p.trip_id, u.name AS user_name, s.name AS "site_name?", p.kind, p.lat, p.lon, p.taken_at
             FROM trip_photos p
             JOIN trips t ON t.id = p.trip_id
             JOIN users u ON u.id = t.user_id
             LEFT JOIN sites s ON s.id = p.site_id
            WHERE p.handled_at IS NULL AND (p.kind IS NOT NULL OR p.lat IS NOT NULL)
            ORDER BY p.taken_at DESC, p.file_id
            LIMIT 100"#
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let open = rows
        .into_iter()
        .map(|r| {
            Ok(OpenTripPhoto {
                id: r.file_id,
                trip_id: r.trip_id,
                user_name: r.user_name,
                site_name: r.site_name,
                kind: r.kind.as_deref().map(PhotoKind::from_db).transpose()?,
                lat: r.lat,
                lon: r.lon,
                taken_at: r.taken_at,
            })
        })
        .collect::<AppResult<_>>()?;
    Ok(Json(open))
}

#[derive(Deserialize, ToSchema)]
pub struct HandledInput {
    /// Usann åpner avviket igjen.
    pub handled: bool,
}

/// Lederen merker avviket som ordnet, eller åpner det igjen.
#[utoipa::path(put, operation_id = "tur_handle_image", path = "/api/sesongdrift/bilder/{id}/ordnet", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    request_body = HandledInput,
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn handle(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<HandledInput>,
) -> AppResult<StatusCode> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = sqlx::query_scalar!("SELECT handled_at FROM trip_photos WHERE file_id = $1 FOR UPDATE", id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?
        .is_some();
    // Har en annen leder svart først, står det svaret.
    if before != input.handled {
        sqlx::query!(
            r#"UPDATE trip_photos SET handled_at = CASE WHEN $2 THEN now() END, handled_by = CASE WHEN $2 THEN $3::uuid END
                WHERE file_id = $1"#,
            id,
            input.handled,
            ctx.user.id,
        )
        .execute(&mut *tx)
        .await?;
        let before = json!({ "handled": before });
        let after = json!({ "handled": input.handled });
        audit::record(
            &mut tx,
            ctx.audit("trip.photo_handled", "file", id, Some(&before), Some(&after)),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Gjør bildet klart for en PDF: riktig vei opp, passe stort og uten metadata. Telefonen kan legge posisjon og
/// modell i filen, og det skal ikke følge med til kunden. None når formatet ikke kan leses (f.eks. HEIC).
pub(super) fn for_report(data: &[u8]) -> Option<Vec<u8>> {
    let mut decoder = ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .ok()?
        .into_decoder()
        .ok()?;
    let orientation = decoder.orientation().ok()?;
    let mut img = DynamicImage::from_decoder(decoder).ok()?;
    if img.width().max(img.height()) > REPORT_MAX_PX {
        img = img.resize(REPORT_MAX_PX, REPORT_MAX_PX, FilterType::Triangle);
    }
    img.apply_orientation(orientation);
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, 82)
        .encode_image(&img.to_rgb8())
        .ok()?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bildet_snus_krympes_og_mister_metadata() {
        let mut jpeg = Vec::new();
        JpegEncoder::new(&mut jpeg)
            .encode_image(&image::RgbImage::new(2000, 1000))
            .unwrap();
        // EXIF med retning 6 (telefonen holdt på høykant), satt inn rett etter starten på filen.
        let exif = b"Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0";
        let mut with_exif = vec![0xFF, 0xD8, 0xFF, 0xE1, 0, exif.len() as u8 + 2];
        with_exif.extend_from_slice(exif);
        with_exif.extend_from_slice(&jpeg[2..]);

        let out = for_report(&with_exif).unwrap();
        let img = image::load_from_memory(&out).unwrap();
        assert_eq!((img.width(), img.height()), (800, 1600));
        assert!(!out.windows(4).any(|w| w == b"Exif"));
        assert!(for_report(b"\0\0\0\x18ftypheic\0\0").is_none());
    }
}
