//! Profilbilder. Alle kan legge inn sitt eget, og en leder kan gjøre det for folk i bedriften. Klientene henter én
//! liste over hvem som har bilde, og viser initialer for resten. Bildet følger personen, ikke bedriften.

use std::io::Cursor;

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::IntoResponse,
};
use image::{DynamicImage, ImageDecoder, ImageReader, codecs::jpeg::JpegEncoder, imageops::FilterType};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    roles::Role,
};

/// Største fil som kan lastes opp. Klientene beskjærer og krymper først, så dette er god margin.
const MAX_BYTES: usize = 10 * 1024 * 1024;
/// Største bilde som pakkes ut, så en liten fil ikke kan fylle minnet.
const MAX_PIXELS: u64 = 50_000_000;
/// Sidekanten på det som lagres. Skarpt på en telefon i 128 punkter.
const SIZE_PX: u32 = 384;

#[derive(Serialize, ToSchema)]
pub struct ProfilePhoto {
    pub user_id: Uuid,
    /// Ny hver gang bildet byttes. Sendes som `v` når bildet hentes.
    pub version: Uuid,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PhotoQuery {
    /// Versjonen fra listen. Med den kan bildet huskes av klienten.
    pub v: Option<Uuid>,
}

/// Kunder ser bare sitt eget bilde, ikke de ansattes.
fn can_see(ctx: &OrgContext, user_id: Uuid) -> bool {
    user_id == ctx.user.id || ctx.role.is_staff()
}

/// Navnet til den som får eller mister bildet, når den innloggede har lov til å endre det.
async fn require_edit(tx: &mut Tx, ctx: &OrgContext, user_id: Uuid) -> AppResult<String> {
    if user_id != ctx.user.id {
        ctx.require_manager()?;
    }
    let target = sqlx::query!(
        r#"SELECT u.name, m.role, bare_medlem_her(u.id, $1) AS "only_here!"
             FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = $1 AND m.user_id = $2"#,
        ctx.org_id,
        user_id,
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(AppError::NotFound)?;
    if user_id != ctx.user.id {
        if Role::parse(&target.role) == Some(Role::Administrator) && !ctx.role.can_administer() {
            return Err(AppError::Forbidden);
        }
        if !target.only_here {
            return Err(AppError::BadRequest(
                "Personen er med i flere bedrifter og må endre bildet selv, under Min konto.".into(),
            ));
        }
    }
    Ok(target.name)
}

/// Midten av bildet som en liten JPEG, riktig vei opp og uten metadata (telefonen kan legge posisjon i filen).
fn square_jpeg(data: &[u8]) -> Option<Vec<u8>> {
    let mut decoder = ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .ok()?
        .into_decoder()
        .ok()?;
    let (w, h) = decoder.dimensions();
    if u64::from(w) * u64::from(h) > MAX_PIXELS {
        return None;
    }
    let orientation = decoder.orientation().ok()?;
    let mut img = DynamicImage::from_decoder(decoder).ok()?;
    let side = img.width().min(img.height());
    img = img.crop_imm((img.width() - side) / 2, (img.height() - side) / 2, side, side);
    if side > SIZE_PX {
        img = img.resize_exact(SIZE_PX, SIZE_PX, FilterType::Triangle);
    }
    img.apply_orientation(orientation);
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, 85)
        .encode_image(&img.to_rgb8())
        .ok()?;
    Some(out)
}

/// Hvem i bedriften som har profilbilde. Kunder får bare sitt eget.
#[utoipa::path(get, operation_id = "profilbilder_list", path = "/api/org/profilbilder", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [ProfilePhoto]), (status = 403, body = ErrorBody)))]
pub async fn list(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<ProfilePhoto>>> {
    let mut tx = ctx.begin(&state.pool).await?;
    let mut photos = sqlx::query_as!(
        ProfilePhoto,
        "SELECT user_id, version FROM user_photos ORDER BY user_id"
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    photos.retain(|p| can_see(&ctx, p.user_id));
    Ok(Json(photos))
}

/// Hent profilbildet til en i bedriften.
#[utoipa::path(get, operation_id = "profilbilder_get", path = "/api/org/profilbilder/{user_id}", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("user_id" = Uuid, Path), PhotoQuery),
    responses((status = 200, content_type = "image/jpeg", body = Vec<u8>), (status = 404, body = ErrorBody)))]
pub async fn get(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(user_id): Path<Uuid>,
    Query(q): Query<PhotoQuery>,
) -> AppResult<impl IntoResponse> {
    if !can_see(&ctx, user_id) {
        return Err(AppError::NotFound);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let photo = sqlx::query!("SELECT version, data FROM user_photos WHERE user_id = $1", user_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    let cache = if q.v == Some(photo.version) {
        "private, max-age=86400, immutable"
    } else {
        "private, no-store"
    };
    Ok((
        [(header::CONTENT_TYPE, "image/jpeg"), (header::CACHE_CONTROL, cache)],
        photo.data,
    ))
}

/// Legg inn eller bytt profilbilde (JPEG eller PNG som rå body). Ditt eget, eller som leder for en i bedriften.
/// Midten av bildet brukes.
#[utoipa::path(put, operation_id = "profilbilder_put", path = "/api/org/profilbilder/{user_id}", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("user_id" = Uuid, Path)),
    request_body(content = Vec<u8>, content_type = "image/jpeg"),
    responses((status = 200, body = ProfilePhoto), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn put(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(user_id): Path<Uuid>,
    body: Body,
) -> AppResult<Json<ProfilePhoto>> {
    // Tilgangen sjekkes før bildet leses og pakkes ut.
    let mut tx = ctx.begin(&state.pool).await?;
    let name = require_edit(&mut tx, &ctx, user_id).await?;
    tx.commit().await?;

    let data = to_bytes(body, MAX_BYTES)
        .await
        .map_err(|_| AppError::BadRequest("Bildet er for stort. Maks 10 MB.".into()))?;
    let jpeg = tokio::task::spawn_blocking(move || square_jpeg(&data))
        .await
        .map_err(|e| AppError::Other(e.into()))?
        .ok_or_else(|| AppError::BadRequest("Klarte ikke å lese bildet. Bruk JPEG eller PNG.".into()))?;

    let mut tx = ctx.begin(&state.pool).await?;
    let photo = sqlx::query_as!(
        ProfilePhoto,
        r#"INSERT INTO user_photos (user_id, data) VALUES ($1, $2)
           ON CONFLICT (user_id) DO UPDATE
              SET data = excluded.data, version = gen_random_uuid(), updated_at = now()
           RETURNING user_id, version"#,
        user_id,
        &jpeg[..],
    )
    .fetch_one(&mut *tx)
    .await?;
    let after = json!({ "name": name, "size_bytes": jpeg.len() });
    audit::record(
        &mut tx,
        ctx.audit("member.photo", "user", user_id, None::<&()>, Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(photo))
}

/// Fjern profilbildet. Da vises initialene igjen.
#[utoipa::path(delete, operation_id = "profilbilder_delete", path = "/api/org/profilbilder/{user_id}", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("user_id" = Uuid, Path)),
    responses((status = 204), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn delete(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(user_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    let mut tx = ctx.begin(&state.pool).await?;
    let name = require_edit(&mut tx, &ctx, user_id).await?;
    let deleted = sqlx::query!("DELETE FROM user_photos WHERE user_id = $1", user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if deleted > 0 {
        let before = json!({ "name": name });
        audit::record(
            &mut tx,
            ctx.audit("member.photo_delete", "user", user_id, Some(&before), None::<&()>),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn midten_av_bildet_snus_og_krympes() {
        // Rødt felt øverst til venstre i midten av et bredt bilde. Retning 6 er telefonen på høykant: en kvart
        // omdreining med klokka, så feltet havner øverst til høyre.
        let mut src = image::RgbImage::from_pixel(1600, 800, image::Rgb([255, 255, 255]));
        for (x, y) in (400..800).flat_map(|x| (0..400).map(move |y| (x, y))) {
            src.put_pixel(x, y, image::Rgb([200, 0, 0]));
        }
        let mut jpeg = Vec::new();
        JpegEncoder::new(&mut jpeg).encode_image(&src).unwrap();
        let exif = b"Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0";
        let mut with_exif = vec![0xFF, 0xD8, 0xFF, 0xE1, 0, exif.len() as u8 + 2];
        with_exif.extend_from_slice(exif);
        with_exif.extend_from_slice(&jpeg[2..]);

        let out = square_jpeg(&with_exif).unwrap();
        let img = image::load_from_memory(&out).unwrap().to_rgb8();
        assert_eq!(img.dimensions(), (SIZE_PX, SIZE_PX));
        let q = SIZE_PX / 4;
        assert!(img.get_pixel(3 * q, q)[1] < 60, "feltet er øverst til høyre");
        assert!(img.get_pixel(q, q)[1] > 200);
        assert!(!out.windows(4).any(|w| w == b"Exif"));
        assert!(square_jpeg(b"%PDF-1.7").is_none());
    }
}
