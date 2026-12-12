//! Bedriftens profil: firmaopplysninger og logo, som står i brevhodet på avtaler og andre dokumenter.

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::IntoResponse,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{clean, required_name},
    pdf::OrgLogo,
};

/// Største logo som kan lastes opp.
pub const MAX_LOGO_BYTES: usize = 2 * 1024 * 1024;

#[derive(Serialize, Deserialize, ToSchema, Clone)]
pub struct OrgProfile {
    pub name: String,
    pub org_number: Option<String>,
    pub address: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
    /// Om bedriften har lastet opp en logo.
    #[serde(default)]
    pub has_logo: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct OrgProfileInput {
    pub name: String,
    pub org_number: Option<String>,
    pub address: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
}

pub(crate) async fn fetch(tx: &mut Tx, org_id: Uuid) -> AppResult<OrgProfile> {
    sqlx::query_as!(
        OrgProfile,
        r#"SELECT name, org_number, address, phone, email,
                  EXISTS (SELECT 1 FROM files WHERE entity = 'organization' AND entity_id = o.id) AS "has_logo!"
             FROM organizations o WHERE id = $1"#,
        org_id,
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(AppError::NotFound)
}

/// Logoen, klar til å tegnes i en PDF. `None` når bedriften ikke har lastet opp noen.
pub(crate) async fn logo(tx: &mut Tx, org_id: Uuid) -> AppResult<Option<OrgLogo>> {
    let row = sqlx::query!(
        "SELECT content_type, data FROM files WHERE entity = 'organization' AND entity_id = $1",
        org_id
    )
    .fetch_optional(&mut **tx)
    .await?;
    // En logo som ikke lar seg lese skal ikke stoppe avtalen; da brukes navnet.
    Ok(row.and_then(|r| OrgLogo::parse(&r.content_type, &r.data).ok()))
}

/// Firmaopplysningene som står på avtaler.
#[utoipa::path(get, operation_id = "profil_get", path = "/api/org/profil", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = OrgProfile), (status = 403, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<OrgProfile>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let profile = fetch(&mut tx, ctx.org_id).await?;
    tx.commit().await?;
    Ok(Json(profile))
}

/// Endre firmaopplysningene. Bare administrator.
#[utoipa::path(put, operation_id = "profil_update", path = "/api/org/profil", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = OrgProfileInput,
    responses((status = 200, body = OrgProfile), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<OrgProfileInput>,
) -> AppResult<Json<OrgProfile>> {
    ctx.require_admin()?;
    let name = required_name(&input.name, "Bedriften")?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch(&mut tx, ctx.org_id).await?;
    sqlx::query!(
        "UPDATE organizations SET name = $2, org_number = $3, address = $4, phone = $5, email = $6 WHERE id = $1",
        ctx.org_id,
        name,
        clean(input.org_number),
        clean(input.address),
        clean(input.phone),
        clean(input.email),
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch(&mut tx, ctx.org_id).await?;
    audit::record(
        &mut tx,
        ctx.audit("org.profile", "organization", ctx.org_id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Hent logoen.
#[utoipa::path(get, operation_id = "profil_logo_get", path = "/api/org/logo", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, content_type = "image/png", body = Vec<u8>), (status = 404, body = ErrorBody)))]
pub async fn logo_get(State(state): State<AppState>, ctx: OrgContext) -> AppResult<impl IntoResponse> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let f = sqlx::query!(
        "SELECT content_type, data FROM files WHERE entity = 'organization' AND entity_id = $1",
        ctx.org_id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok((
        [
            (header::CONTENT_TYPE, f.content_type),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
            // SVG kan inneholde skript. Det skal aldri kjøre.
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'; sandbox".to_string(),
            ),
        ],
        f.data,
    ))
}

/// Last opp logo (PNG, JPEG eller SVG, maks 2 MB) som rå body. Erstatter en tidligere logo.
/// Bare administrator.
#[utoipa::path(put, operation_id = "profil_logo_put", path = "/api/org/logo", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body(content = Vec<u8>, content_type = "image/png"),
    responses((status = 200, body = OrgProfile), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn logo_put(
    State(state): State<AppState>,
    ctx: OrgContext,
    headers: HeaderMap,
    body: Body,
) -> AppResult<Json<OrgProfile>> {
    ctx.require_admin()?;
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    let (content_type, ext) = match content_type.as_str() {
        "image/png" => ("image/png", "png"),
        "image/jpeg" | "image/jpg" => ("image/jpeg", "jpg"),
        "image/svg+xml" => ("image/svg+xml", "svg"),
        _ => return Err(AppError::BadRequest("Logoen må være PNG, JPEG eller SVG".into())),
    };
    let data = to_bytes(body, MAX_LOGO_BYTES)
        .await
        .map_err(|_| AppError::BadRequest("Logoen er for stor. Maks 2 MB.".into()))?;
    if OrgLogo::parse(content_type, &data).is_err() {
        return Err(AppError::BadRequest("Klarte ikke å lese bildet".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    sqlx::query!(
        "DELETE FROM files WHERE entity = 'organization' AND entity_id = $1",
        ctx.org_id
    )
    .execute(&mut *tx)
    .await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO files (organization_id, entity, entity_id, kind, filename, content_type, size_bytes, sha256,
                              data, created_by)
           VALUES ($1, 'organization', $1, 'logo', $2, $3, $4, $5, $6, $7)
           RETURNING id"#,
        ctx.org_id,
        format!("logo.{ext}"),
        content_type,
        data.len() as i32,
        Sha256::digest(&data).to_vec(),
        &data[..],
        ctx.user.id,
    )
    .fetch_one(&mut *tx)
    .await?;
    let after = json!({ "content_type": content_type, "size_bytes": data.len() });
    audit::record(&mut tx, ctx.audit("org.logo", "file", id, None::<&()>, Some(&after))).await?;
    let profile = fetch(&mut tx, ctx.org_id).await?;
    tx.commit().await?;
    Ok(Json(profile))
}

/// Fjern logoen. Avtaler får da bedriftsnavnet øverst i stedet.
#[utoipa::path(delete, operation_id = "profil_logo_delete", path = "/api/org/logo", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 204), (status = 403, body = ErrorBody)))]
pub async fn logo_delete(State(state): State<AppState>, ctx: OrgContext) -> AppResult<StatusCode> {
    ctx.require_admin()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let deleted = sqlx::query_scalar!(
        "DELETE FROM files WHERE entity = 'organization' AND entity_id = $1 RETURNING id",
        ctx.org_id
    )
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(id) = deleted {
        audit::record(
            &mut tx,
            ctx.audit("org.logo_delete", "file", id, None::<&()>, None::<&()>),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
