//! FDV-dokumenter per sted: bruksanvisninger, tegninger, samsvarserklæringer og rapporter fra
//! fagkontroller. Et dokument kan høre til et objekt på stedet og ha en utløpsdato (for eksempel
//! en el-kontroll som gjelder i fem år), så driftsleder ser hva som snart må fornyes.
//!
//! Driftsleder laster opp og sletter. Ansatte som ser alle steder kan lese (feltarbeideren trenger
//! bruksanvisningen ute). Leverandører og kunder ser ikke dokumentene.

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::IntoResponse,
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{bilder, check_place};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    roles::Role,
    routes::filer::disposition,
};

pub const MAX_BYTES: usize = 10 * 1024 * 1024;

#[derive(Serialize, ToSchema)]
pub struct FdvDocument {
    pub id: Uuid,
    pub site_id: Uuid,
    pub site_name: String,
    pub object_id: Option<Uuid>,
    pub object_name: Option<String>,
    pub title: String,
    pub filename: String,
    /// Fri kategori, for eksempel «Bruksanvisning», «El-kontroll» eller «Tegning».
    pub category: Option<String>,
    pub valid_until: Option<NaiveDate>,
    pub content_type: String,
    pub size_bytes: i32,
    pub created_at: DateTime<Utc>,
    pub created_by_name: Option<String>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct UploadQuery {
    /// Filnavnet, med endelse (avgjør typen for Office-filer).
    pub filnavn: String,
    /// Visningsnavn. Standard: filnavnet uten endelse.
    pub tittel: Option<String>,
    pub kategori: Option<String>,
    pub objekt_id: Option<Uuid>,
    pub gyldig_til: Option<NaiveDate>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ExpiringQuery {
    /// Utløper innen så mange dager (også de som har gått ut). Standard 60.
    pub dager: Option<i32>,
}

#[derive(Deserialize, ToSchema)]
pub struct DocumentUpdate {
    pub title: String,
    pub category: Option<String>,
    pub object_id: Option<Uuid>,
    pub valid_until: Option<NaiveDate>,
}

/// Roller som får lese dokumentene.
fn can_read(role: Role) -> bool {
    role.is_staff() && role != Role::Leverandor
}

fn clean(s: Option<String>, max: usize) -> Option<String> {
    s.map(|s| s.trim().chars().take(max).collect::<String>())
        .filter(|s| !s.is_empty())
}

/// Typen ut fra innholdet, og for Office-filer (zip) ut fra endelsen.
fn content_type(data: &[u8], filename: &str) -> Option<&'static str> {
    if data.starts_with(b"%PDF-") {
        return Some("application/pdf");
    }
    if let Some(image) = bilder::sniff(data) {
        return Some(image);
    }
    if data.starts_with(b"PK\x03\x04") {
        let ext = filename.rsplit('.').next().unwrap_or_default().to_lowercase();
        return match ext.as_str() {
            "docx" => Some("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
            "xlsx" => Some("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
            "pptx" => Some("application/vnd.openxmlformats-officedocument.presentationml.presentation"),
            _ => None,
        };
    }
    None
}

async fn fetch(
    tx: &mut Tx,
    id: Option<Uuid>,
    site_id: Option<Uuid>,
    expiring_days: Option<i32>,
) -> AppResult<Vec<FdvDocument>> {
    let rows = sqlx::query!(
        r#"SELECT f.id, f.entity_id AS site_id, s.name AS site_name, f.object_id, o.name AS "object_name?",
                  COALESCE(f.title, f.filename) AS "title!", f.filename, f.category, f.valid_until, f.content_type,
                  f.size_bytes, f.created_at, u.name AS "created_by_name?"
             FROM files f
             JOIN sites s ON s.id = f.entity_id
             LEFT JOIN objects o ON o.id = f.object_id
             LEFT JOIN users u ON u.id = f.created_by
            WHERE f.entity = 'site' AND f.kind = 'dokument'
              AND ($1::uuid IS NULL OR f.id = $1)
              AND ($2::uuid IS NULL OR f.entity_id = $2)
              AND ($3::int IS NULL OR f.valid_until <= current_date + $3)
            ORDER BY CASE WHEN $3::int IS NULL THEN NULL ELSE f.valid_until END NULLS LAST,
                     f.category NULLS LAST, COALESCE(f.title, f.filename)"#,
        id,
        site_id,
        expiring_days,
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| FdvDocument {
            id: r.id,
            site_id: r.site_id,
            site_name: r.site_name,
            object_id: r.object_id,
            object_name: r.object_name,
            title: r.title,
            filename: r.filename,
            category: r.category,
            valid_until: r.valid_until,
            content_type: r.content_type,
            size_bytes: r.size_bytes,
            created_at: r.created_at,
            created_by_name: r.created_by_name,
        })
        .collect())
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<FdvDocument> {
    fetch(tx, Some(id), None, None).await?.pop().ok_or(AppError::NotFound)
}

/// Dokumentene på et sted, også de som hører til objekter der.
#[utoipa::path(get, operation_id = "fdv_list", path = "/api/steder/{id}/dokumenter", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = [FdvDocument]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(site_id): Path<Uuid>,
) -> AppResult<Json<Vec<FdvDocument>>> {
    if !can_read(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, Some(site_id), None).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Dokumenter som har gått ut eller går ut snart, på alle steder. Til oversikten.
#[utoipa::path(get, operation_id = "fdv_expiring", path = "/api/dokumenter/utloper", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ExpiringQuery),
    responses((status = 200, body = [FdvDocument]), (status = 403, body = ErrorBody)))]
pub async fn expiring(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ExpiringQuery>,
) -> AppResult<Json<Vec<FdvDocument>>> {
    if !can_read(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let days = q.dager.unwrap_or(60).clamp(0, 3650);
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, None, Some(days)).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Last opp et dokument til et sted: PDF, bilde eller Word/Excel/PowerPoint, høyst 10 MB.
/// Filen sendes som rå bytes.
#[utoipa::path(post, operation_id = "fdv_upload", path = "/api/steder/{id}/dokumenter", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), UploadQuery),
    request_body(content = Vec<u8>, content_type = "application/octet-stream"),
    responses((status = 200, body = FdvDocument), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn upload(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(site_id): Path<Uuid>,
    Query(q): Query<UploadQuery>,
    body: Body,
) -> AppResult<Json<FdvDocument>> {
    ctx.require_manager()?;
    let filename = q.filnavn.trim().replace(['/', '\\'], "_");
    if filename.is_empty() || filename.chars().count() > 200 {
        return Err(AppError::BadRequest("Ugyldig filnavn".into()));
    }
    let data = to_bytes(body, MAX_BYTES)
        .await
        .map_err(|_| AppError::BadRequest("Filen er for stor. Maks 10 MB.".into()))?;
    if data.is_empty() {
        return Err(AppError::BadRequest("Filen er tom".into()));
    }
    let content_type = content_type(&data, &filename).ok_or_else(|| {
        AppError::BadRequest("Filtypen støttes ikke. Bruk PDF, bilde, Word, Excel eller PowerPoint.".into())
    })?;
    let title = clean(q.tittel, 200).unwrap_or_else(|| {
        filename
            .rsplit_once('.')
            .map_or(filename.clone(), |(stem, _)| stem.to_string())
    });
    let mut tx = ctx.begin(&state.pool).await?;
    check_place(&mut tx, Some(site_id), q.objekt_id).await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO files (organization_id, entity, entity_id, kind, filename, content_type, size_bytes, sha256,
                              data, created_by, title, category, valid_until, object_id)
           VALUES ($1, 'site', $2, 'dokument', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING id"#,
        ctx.org_id,
        site_id,
        filename,
        content_type,
        data.len() as i32,
        Sha256::digest(&data).to_vec(),
        &data[..],
        ctx.user.id,
        title,
        clean(q.kategori, 80),
        q.gyldig_til,
        q.objekt_id,
    )
    .fetch_one(&mut *tx)
    .await?;
    let doc = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("document.create", "file", id, None::<&()>, Some(&doc)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(doc))
}

/// Endre navn, kategori, objekt eller utløpsdato.
#[utoipa::path(put, operation_id = "fdv_update", path = "/api/dokumenter/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = DocumentUpdate,
    responses((status = 200, body = FdvDocument), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<DocumentUpdate>,
) -> AppResult<Json<FdvDocument>> {
    ctx.require_manager()?;
    let title = clean(Some(input.title), 200).ok_or_else(|| AppError::BadRequest("Skriv et navn".into()))?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    check_place(&mut tx, Some(before.site_id), input.object_id).await?;
    sqlx::query!(
        "UPDATE files SET title = $2, category = $3, object_id = $4, valid_until = $5 WHERE id = $1",
        id,
        title,
        clean(input.category, 80),
        input.object_id,
        input.valid_until,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("document.update", "file", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Last ned et dokument.
#[utoipa::path(get, operation_id = "fdv_download", path = "/api/dokumenter/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 404, body = ErrorBody)))]
pub async fn download(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<impl IntoResponse> {
    if !can_read(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let f = sqlx::query!(
        "SELECT filename, content_type, data FROM files WHERE id = $1 AND entity = 'site' AND kind = 'dokument'",
        id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok((
        [
            (header::CONTENT_TYPE, f.content_type),
            (header::CONTENT_DISPOSITION, disposition(&f.filename)),
            (header::CACHE_CONTROL, "private, max-age=3600".to_string()),
        ],
        f.data,
    ))
}

/// Slett et dokument.
#[utoipa::path(delete, operation_id = "fdv_delete", path = "/api/dokumenter/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!("DELETE FROM files WHERE id = $1", id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        ctx.audit("document.delete", "file", id, Some(&before), None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::content_type;

    #[test]
    fn kjenner_igjen_dokumenttyper() {
        assert_eq!(content_type(b"%PDF-1.7 ...", "a.pdf"), Some("application/pdf"));
        assert_eq!(content_type(&[0xFF, 0xD8, 0xFF, 0xE0], "bilde"), Some("image/jpeg"));
        assert!(content_type(b"PK\x03\x04....", "rapport.DOCX").is_some_and(|t| t.contains("wordprocessing")));
        assert_eq!(content_type(b"PK\x03\x04....", "virus.zip"), None);
        assert_eq!(content_type(b"MZ\x90\0", "program.pdf"), None);
    }
}
