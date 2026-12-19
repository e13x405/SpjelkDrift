//! Objekter: ting på et sted som skal kontrolleres eller vedlikeholdes (brannslukker, sluk, lekeplass).

use axum::{
    Json,
    extract::{Path, Query, State},
    response::IntoResponse,
};
use chrono::{DateTime, NaiveDate, Utc};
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
    pdf::{Label, Pdf},
    routes::{brannvern::pdf_response, feilmelding::qr_modules, profil},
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

#[derive(Serialize, ToSchema)]
pub struct ObjektDetalj {
    pub object: Objekt,
    /// Sist en oppgave på objektet ble utført, uansett hvem som gjorde den. Uten navn.
    pub last_completed_at: Option<DateTime<Utc>>,
    pub last_completed_title: Option<String>,
    /// Neste forfall i årshjulet for objektet.
    pub next_due: Option<NaiveDate>,
    pub next_due_title: Option<String>,
}

/// Ett objekt med siste utførte oppgave og neste forfall. Brukes når QR-etiketten skannes.
#[utoipa::path(get, operation_id = "objekter_get", path = "/api/objekter/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = ObjektDetalj), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn get(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<ObjektDetalj>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let object = fetch_one(&mut tx, id).await?;
    let last = sqlx::query!(
        r#"SELECT title, completed_at AS "completed_at!" FROM tasks
            WHERE object_id = $1 AND status = 'utfort' AND completed_at IS NOT NULL
            ORDER BY completed_at DESC LIMIT 1"#,
        id
    )
    .fetch_optional(&mut *tx)
    .await?;
    let next = sqlx::query!(
        r#"SELECT title, next_due FROM task_plans WHERE object_id = $1 AND active ORDER BY next_due LIMIT 1"#,
        id
    )
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(ObjektDetalj {
        object,
        last_completed_at: last.as_ref().map(|l| l.completed_at),
        last_completed_title: last.map(|l| l.title),
        next_due: next.as_ref().map(|n| n.next_due),
        next_due_title: next.map(|n| n.title),
    }))
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct LabelQuery {
    /// Bare objekter på dette stedet. Uten: alle.
    pub site_id: Option<Uuid>,
    /// Adressen til web-appen. Lenken i QR-koden blir `{base}/o/{kort-id}`, som appen kjenner igjen (den lange uuid-en virker også).
    pub base: String,
}

/// Id-en som 22 tegn (base64url av de 16 bytene). Appene gjør den om til uuid igjen, uten oppslag.
fn compact_id(id: Uuid) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(id.as_bytes())
}

/// Fem tegn fra id-en, uten tegn som kan forveksles (ikke 0, 1, I, L, O), til å lese opp eller skrive inn.
fn short_code(id: Uuid) -> String {
    const ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    id.as_bytes()[..8]
        .iter()
        .take(5)
        .map(|b| ALPHABET[*b as usize % ALPHABET.len()] as char)
        .collect()
}

/// QR-etiketter (A4-PDF, tre i bredden) for objektene, til å klistre på brannslukkere, sluk og lignende.
#[utoipa::path(get, operation_id = "objekter_labels", path = "/api/objekter/etiketter", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), LabelQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 400, body = ErrorBody),
              (status = 403, body = ErrorBody)))]
pub async fn labels(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<LabelQuery>,
) -> AppResult<impl IntoResponse> {
    ctx.require_manager()?;
    let base = q.base.trim().trim_end_matches('/');
    if !(base.starts_with("https://") || base.starts_with("http://")) || base.len() > 200 {
        return Err(AppError::BadRequest("Ugyldig adresse til web-appen".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let objects = fetch(&mut tx, None, q.site_id, false).await?;
    let org = profil::fetch(&mut tx, ctx.org_id).await?;
    tx.commit().await?;
    if objects.is_empty() {
        return Err(AppError::BadRequest("Ingen objekter å lage etiketter for".into()));
    }
    let mut labels = Vec::with_capacity(objects.len());
    for o in &objects {
        // Id-en kortes ned (22 tegn i stedet for 36), så koden får færre moduler og blir enklere å lese.
        let (dark, width) = qr_modules(&format!("{base}/o/{}", compact_id(o.id)))?;
        let place = [Some(o.site_name.as_str()), o.location.as_deref()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · ");
        // Det universelle navnet (typen) øverst. Uten type er det objektets eget navn.
        let (title, sub) = match o.category.as_deref().filter(|c| !c.trim().is_empty()) {
            Some(kind) => (kind.to_string(), format!("{} · {place}", o.name)),
            None => (o.name.clone(), place),
        };
        labels.push(Label {
            dark,
            width,
            title,
            sub,
            code: format!("ID {}", short_code(o.id)),
        });
    }
    let title = match (q.site_id, objects.first()) {
        (Some(_), Some(o)) => format!("Etiketter {}", o.site_name),
        _ => "Etiketter".to_string(),
    };
    let mut pdf = Pdf::new(title.clone(), format!("{} · laget med SpjelkDrift", org.name));
    pdf.plain();
    pdf.labels(&labels);
    Ok(pdf_response(&title, pdf.render()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kort_id_og_kode() {
        let id = Uuid::parse_str("11111111-2222-3333-4444-555555555555").unwrap();
        assert_eq!(compact_id(id), "ERERESIiMzNERFVVVVVVVQ");
        let kode = short_code(id);
        assert_eq!(kode.len(), 5);
        assert!(!kode.contains(['0', '1', 'I', 'L', 'O']));
    }
}
