//! Bilder på oppgaver, avvik og det andre feltarbeideren melder. Appen sender bildet som rå bytes (JPEG, PNG, WebP eller HEIC) med en id
//! den har laget selv, så et bilde som sendes på nytt etter dårlig dekning ikke blir lagret to ganger.

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{Path, Query, State},
    http::header,
    response::IntoResponse,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{avvik, can_work, oppgaver};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
};

/// Største bilde. Appen skalerer ned før opplasting, så dette er god margin.
pub const MAX_IMAGE_BYTES: usize = 10 * 1024 * 1024;

#[derive(Serialize, ToSchema)]
pub struct Image {
    pub id: Uuid,
    pub content_type: String,
    pub size_bytes: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct UploadQuery {
    /// Id laget av appen. Samme id sendt to ganger lagres én gang.
    pub id: Uuid,
}

/// Finner bildetypen ut fra de første bytene, så vi ikke stoler blindt på Content-Type.
pub(super) fn sniff(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if data.len() > 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        Some("image/webp")
    } else if data.len() > 12 && &data[4..8] == b"ftyp" && matches!(&data[8..12], b"heic" | b"heix" | b"mif1" | b"heim")
    {
        Some("image/heic")
    } else {
        None
    }
}

pub(crate) async fn store(
    tx: &mut Tx,
    ctx: &OrgContext,
    entity: &'static str,
    entity_id: Uuid,
    id: Uuid,
    body: Body,
) -> AppResult<Image> {
    let data = to_bytes(body, MAX_IMAGE_BYTES)
        .await
        .map_err(|_| AppError::BadRequest("Bildet er for stort. Maks 10 MB.".into()))?;
    let content_type = sniff(&data).ok_or_else(|| AppError::BadRequest("Filen er ikke et bilde".into()))?;
    let ext = content_type.trim_start_matches("image/").replace("jpeg", "jpg");
    let inserted = sqlx::query_scalar!(
        r#"INSERT INTO files (id, organization_id, entity, entity_id, kind, filename, content_type, size_bytes, sha256,
                              data, created_by)
           VALUES ($1, $2, $3, $4, 'bilde', $5, $6, $7, $8, $9, $10)
           ON CONFLICT (id) DO NOTHING
           RETURNING id"#,
        id,
        ctx.org_id,
        entity,
        entity_id,
        format!("bilde-{id}.{ext}"),
        content_type,
        data.len() as i32,
        Sha256::digest(&data).to_vec(),
        &data[..],
        ctx.user.id,
    )
    .fetch_optional(&mut **tx)
    .await?;
    let image = sqlx::query_as!(
        Image,
        "SELECT id, content_type, size_bytes, created_at FROM files WHERE id = $1 AND entity = $2 AND entity_id = $3",
        id,
        entity,
        entity_id,
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or_else(|| AppError::Conflict("Id-en er brukt på et annet bilde".into()))?;
    if inserted.is_some() {
        audit::record(
            tx,
            ctx.audit(
                "file.create",
                "file",
                id,
                None::<&()>,
                Some(&serde_json::json!({ "entity": entity, "entity_id": entity_id, "size_bytes": image.size_bytes })),
            ),
        )
        .await?;
    }
    Ok(image)
}

/// Legg et bilde på en oppgave.
#[utoipa::path(post, operation_id = "oppgaver_add_image", path = "/api/oppgaver/{id}/bilder", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), UploadQuery),
    request_body(content = Vec<u8>, content_type = "image/jpeg"),
    responses((status = 200, body = Image), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn add_to_task(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(task_id): Path<Uuid>,
    Query(q): Query<UploadQuery>,
    body: Body,
) -> AppResult<Json<Image>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    oppgaver::fetch_visible(&mut tx, &ctx, task_id).await?;
    let image = store(&mut tx, &ctx, "task", task_id, q.id, body).await?;
    tx.commit().await?;
    Ok(Json(image))
}

/// Legg et bilde på et avvik.
#[utoipa::path(post, operation_id = "avvik_add_image", path = "/api/avvik/{id}/bilder", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), UploadQuery),
    request_body(content = Vec<u8>, content_type = "image/jpeg"),
    responses((status = 200, body = Image), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn add_to_deviation(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(deviation_id): Path<Uuid>,
    Query(q): Query<UploadQuery>,
    body: Body,
) -> AppResult<Json<Image>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    avvik::fetch_visible(&mut tx, &ctx, deviation_id).await?;
    let image = store(&mut tx, &ctx, "deviation", deviation_id, q.id, body).await?;
    tx.commit().await?;
    Ok(Json(image))
}

/// Hent et bilde fra en oppgave, et avvik eller en tur brukeren ser.
#[utoipa::path(get, operation_id = "bilder_get", path = "/api/bilder/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 200, content_type = "image/jpeg", body = Vec<u8>), (status = 404, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<impl IntoResponse> {
    let mut tx = ctx.begin(&state.pool).await?;
    let f = sqlx::query!(
        "SELECT entity, entity_id, content_type, data FROM files WHERE id = $1 AND entity IN ('task', 'deviation', 'incident', 'maintenance_need', 'trip')",
        id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    // Samme tilgang som til det bildet hører til.
    if f.entity == "task" {
        oppgaver::fetch_visible(&mut tx, &ctx, f.entity_id).await?;
    } else if f.entity == "incident" {
        crate::routes::hms::fetch_visible(&mut tx, &ctx, f.entity_id).await?;
    } else if f.entity == "maintenance_need" {
        crate::routes::behov::fetch_one(&mut tx, &ctx, f.entity_id).await?;
    } else if f.entity == "trip" {
        crate::routes::sesongdrift::turer::load_visible(&mut tx, &ctx, f.entity_id).await?;
    } else {
        avvik::fetch_visible(&mut tx, &ctx, f.entity_id).await?;
    }
    tx.commit().await?;
    Ok((
        [
            (header::CONTENT_TYPE, f.content_type),
            (header::CACHE_CONTROL, "private, max-age=86400, immutable".to_string()),
        ],
        f.data,
    ))
}

#[cfg(test)]
mod tests {
    #[test]
    fn kjenner_igjen_bildetyper() {
        assert_eq!(super::sniff(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
        assert_eq!(super::sniff(b"\x89PNG\r\n\x1a\nxxxx"), Some("image/png"));
        assert_eq!(super::sniff(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(super::sniff(b"\0\0\0\x18ftypheic\0\0"), Some("image/heic"));
        assert_eq!(super::sniff(b"%PDF-1.7"), None);
    }
}
