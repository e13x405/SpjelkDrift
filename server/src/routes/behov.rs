//! Behov i vedlikeholdsplanen (modulen vedlikehold): vaktmestere og andre ansatte melder inn noe som bør gjøres
//! senere og koster penger. Det er ikke et avvik, som er noe som er galt nå og krever handling.
//!
//! Lederne (alle som kan styre, så flere kan dele ansvaret) godkjenner, utsetter eller avslår. Et godkjent
//! behov blir et tiltak i vedlikeholdsplanen. Anslaget fra den som melder er valgfritt.

use axum::{
    Json,
    body::Body,
    extract::{Path, Query, State},
};
use chrono::{DateTime, Datelike, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::kjerne::{
    bilder::{self, Image, UploadQuery},
    can_work, check_place,
};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::clean,
    modules::Module,
};

#[derive(Serialize, ToSchema)]
pub struct Need {
    pub id: Uuid,
    pub site_id: Uuid,
    pub site_name: String,
    pub object_id: Option<Uuid>,
    pub title: String,
    pub description: Option<String>,
    /// 1 = haster, 2 = bør gjøres, 3 = kan vente.
    pub urgency: i32,
    /// Øre eks. mva. Valgfritt.
    pub estimated_cost_ore: Option<i64>,
    /// ny, godkjent, utsatt eller avslatt.
    pub status: String,
    pub reported_by_name: Option<String>,
    pub decided_by_name: Option<String>,
    pub decided_at: Option<DateTime<Utc>>,
    pub decision_note: Option<String>,
    /// Tiltaket i planen når behovet er godkjent.
    pub maintenance_item_id: Option<Uuid>,
    pub created_at: DateTime<Utc>,
    /// Bilder (hent med `/api/bilder/{id}`).
    pub image_ids: Vec<Uuid>,
}

#[derive(Deserialize, ToSchema)]
pub struct NewNeed {
    /// Lages av appen, så samme behov kan sendes på nytt uten å bli to.
    pub id: Uuid,
    pub site_id: Uuid,
    pub object_id: Option<Uuid>,
    pub title: String,
    pub description: Option<String>,
    /// Standard 2.
    pub urgency: Option<i32>,
    pub estimated_cost_ore: Option<i64>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct NeedQuery {
    /// ny, godkjent, utsatt eller avslatt. Uten: alle.
    pub status: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct NeedDecision {
    /// godkjent, utsatt eller avslatt.
    pub decision: String,
    pub note: Option<String>,
    /// Ved godkjenning: året tiltaket planlegges. Standard i år.
    pub planned_year: Option<i32>,
    /// Ved godkjenning: kostnad. Standard anslaget fra den som meldte.
    pub estimated_cost_ore: Option<i64>,
}

fn access(ctx: &OrgContext) -> AppResult<()> {
    ctx.require_module(Module::Vedlikehold)?;
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

async fn fetch(tx: &mut Tx, ctx: &OrgContext, id: Option<Uuid>, status: Option<&str>) -> AppResult<Vec<Need>> {
    // Ledere ser alle behov, andre ansatte bare sine egne.
    let only_own = if ctx.role.can_manage() { None } else { Some(ctx.user.id) };
    let rows = sqlx::query!(
        r#"SELECT n.id, n.site_id, s.name AS site_name, n.object_id, n.title, n.description, n.urgency,
                  n.estimated_cost_ore, n.status, r.name AS "reported_by_name?", d.name AS "decided_by_name?",
                  n.decided_at, n.decision_note, n.maintenance_item_id, n.created_at,
                  ARRAY(SELECT f.id FROM files f WHERE f.entity = 'maintenance_need' AND f.entity_id = n.id
                         ORDER BY f.created_at) AS "image_ids!"
             FROM maintenance_needs n
             JOIN sites s ON s.id = n.site_id
             LEFT JOIN users r ON r.id = n.reported_by
             LEFT JOIN users d ON d.id = n.decided_by
            WHERE ($1::uuid IS NULL OR n.id = $1)
              AND ($2::text IS NULL OR n.status = $2)
              AND ($3::uuid IS NULL OR n.reported_by = $3)
            ORDER BY (n.status = 'ny') DESC, n.urgency, n.created_at DESC"#,
        id,
        status,
        only_own,
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| Need {
            id: r.id,
            site_id: r.site_id,
            site_name: r.site_name,
            object_id: r.object_id,
            title: r.title,
            description: r.description,
            urgency: r.urgency,
            estimated_cost_ore: r.estimated_cost_ore,
            status: r.status,
            reported_by_name: r.reported_by_name,
            decided_by_name: r.decided_by_name,
            decided_at: r.decided_at,
            decision_note: r.decision_note,
            maintenance_item_id: r.maintenance_item_id,
            created_at: r.created_at,
            image_ids: r.image_ids,
        })
        .collect())
}

pub(crate) async fn fetch_one(tx: &mut Tx, ctx: &OrgContext, id: Uuid) -> AppResult<Need> {
    fetch(tx, ctx, Some(id), None).await?.pop().ok_or(AppError::NotFound)
}

/// Behovene som er meldt inn: ledere ser alle, andre ansatte sine egne. Nye først, så etter hastegrad.
#[utoipa::path(get, operation_id = "behov_list", path = "/api/behov", tag = "vedlikehold",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), NeedQuery),
    responses((status = 200, body = [Need]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<NeedQuery>,
) -> AppResult<Json<Vec<Need>>> {
    access(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, &ctx, None, q.status.as_deref()).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Meld inn et behov. Samme id sendt på nytt gir det som allerede er lagret.
#[utoipa::path(post, operation_id = "behov_create", path = "/api/behov", tag = "vedlikehold",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = NewNeed,
    responses((status = 200, body = Need), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<NewNeed>,
) -> AppResult<Json<Need>> {
    access(&ctx)?;
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::BadRequest("Skriv kort hva som trengs".into()));
    }
    let urgency = input.urgency.unwrap_or(2);
    if !(1..=3).contains(&urgency) {
        return Err(AppError::BadRequest("Hastegrad må være 1, 2 eller 3".into()));
    }
    if input.estimated_cost_ore.is_some_and(|c| c < 0) {
        return Err(AppError::BadRequest("Anslaget kan ikke være negativt".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    check_place(&mut tx, Some(input.site_id), input.object_id).await?;
    let inserted = sqlx::query_scalar!(
        r#"INSERT INTO maintenance_needs (id, organization_id, site_id, object_id, title, description, urgency,
                                          estimated_cost_ore, reported_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT DO NOTHING
           RETURNING id"#,
        input.id,
        ctx.org_id,
        input.site_id,
        input.object_id,
        title,
        clean(input.description),
        urgency,
        input.estimated_cost_ore,
        ctx.user.id,
    )
    .fetch_optional(&mut *tx)
    .await?;
    let need = fetch_one(&mut tx, &ctx, input.id).await?;
    if inserted.is_some() {
        audit::record(
            &mut tx,
            ctx.audit("need.create", "maintenance_need", input.id, None::<&()>, Some(&need)),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(need))
}

/// Avgjør et behov: godkjenn (blir et tiltak i planen), utsett eller avslå. Bare ledere. Kan avgjøres på nytt,
/// men et godkjent behov har allerede et tiltak, og det endres i planen.
#[utoipa::path(post, operation_id = "behov_decide", path = "/api/behov/{id}/avgjor", tag = "vedlikehold",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = NeedDecision,
    responses((status = 200, body = Need), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn decide(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<NeedDecision>,
) -> AppResult<Json<Need>> {
    ctx.require_module(Module::Vedlikehold)?;
    ctx.require_manager()?;
    if !matches!(input.decision.as_str(), "godkjent" | "utsatt" | "avslatt") {
        return Err(AppError::BadRequest("Velg godkjent, utsatt eller avslatt".into()));
    }
    if input.estimated_cost_ore.is_some_and(|c| c < 0) {
        return Err(AppError::BadRequest("Kostnaden kan ikke være negativ".into()));
    }
    let year = input.planned_year.unwrap_or_else(|| Utc::now().year());
    if !(2000..=2100).contains(&year) {
        return Err(AppError::BadRequest("Ugyldig år".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, &ctx, id).await?;
    if before.maintenance_item_id.is_some() {
        return Err(AppError::Conflict(
            "Behovet er allerede godkjent. Endre tiltaket i planen.".into(),
        ));
    }
    let mut item_id = None;
    if input.decision == "godkjent" {
        let cost = input.estimated_cost_ore.or(before.estimated_cost_ore);
        item_id = Some(
            sqlx::query_scalar!(
                r#"INSERT INTO maintenance_items (organization_id, site_id, object_id, title, description,
                                                  planned_year, estimated_cost_ore, priority, created_by)
                   SELECT organization_id, site_id, object_id, title, description, $2, $3, urgency, $4
                     FROM maintenance_needs WHERE id = $1
                   RETURNING id"#,
                id,
                year,
                cost,
                ctx.user.id,
            )
            .fetch_one(&mut *tx)
            .await?,
        );
    }
    sqlx::query!(
        r#"UPDATE maintenance_needs
              SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4, maintenance_item_id = $5
            WHERE id = $1"#,
        id,
        input.decision,
        ctx.user.id,
        clean(input.note),
        item_id,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, &ctx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("need.decide", "maintenance_need", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Legg et bilde på et behov. Den som meldte det og lederne ser bildet.
#[utoipa::path(post, operation_id = "behov_add_image", path = "/api/behov/{id}/bilder", tag = "vedlikehold",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), UploadQuery),
    request_body(content = Vec<u8>, content_type = "image/jpeg"),
    responses((status = 200, body = Image), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn add_image(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<UploadQuery>,
    body: Body,
) -> AppResult<Json<Image>> {
    access(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    fetch_one(&mut tx, &ctx, id).await?;
    let image = bilder::store(&mut tx, &ctx, "maintenance_need", id, q.id, body).await?;
    tx.commit().await?;
    Ok(Json(image))
}
