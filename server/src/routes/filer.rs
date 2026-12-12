//! Nedlasting og sletting av filer. Hvem som får se en fil avgjøres av hva den hører til;
//! foreløpig er alle filer avtaledokumenter, som bare driftsleder og administrator ser.

use axum::{
    extract::{Path, State},
    http::{StatusCode, header},
    response::IntoResponse,
};
use serde_json::json;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
};

/// Content-Disposition med både ASCII-navn og UTF-8-navn (RFC 6266), så æøå kommer riktig fram.
pub(crate) fn disposition(filename: &str) -> String {
    let ascii: String = filename
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || " ._-()".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let encoded: String = filename
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"._-".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{encoded}")
}

/// Last ned en fil.
#[utoipa::path(get, operation_id = "filer_get", path = "/api/filer/{id}", tag = "filer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<impl IntoResponse> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let f = sqlx::query!(
        "SELECT filename, content_type, data FROM files WHERE id = $1 AND entity = 'agreement'",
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
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        f.data,
    ))
}

/// Slett en fil.
#[utoipa::path(delete, operation_id = "filer_delete", path = "/api/filer/{id}", tag = "filer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = sqlx::query!(
        "DELETE FROM files WHERE id = $1 AND entity = 'agreement' RETURNING entity, entity_id, filename, kind, size_bytes",
        id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let before = json!({ "entity": before.entity, "entity_id": before.entity_id, "filename": before.filename,
                         "kind": before.kind, "size_bytes": before.size_bytes });
    audit::record(
        &mut tx,
        ctx.audit("file.delete", "file", id, Some(&before), None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    #[test]
    fn filnavn_med_aeoeaa() {
        assert_eq!(
            super::disposition("Avtale Lia - Vinter.pdf"),
            "attachment; filename=\"Avtale Lia - Vinter.pdf\"; filename*=UTF-8''Avtale%20Lia%20-%20Vinter.pdf"
        );
        assert!(super::disposition("Brøyting.pdf").contains("filename=\"Br_yting.pdf\""));
        assert!(super::disposition("Brøyting.pdf").contains("Br%C3%B8yting.pdf"));
    }
}
