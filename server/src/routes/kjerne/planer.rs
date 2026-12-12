//! Planer (årshjul): gjentakende oppgaver som lages automatisk noen dager før forfall.
//! Selve opprettingen skjer i databasefunksjonen `lag_planlagte_oppgaver`, som jobbkøen kjører hver time.

use axum::{
    Json,
    extract::{Path, Query, State},
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{check_place, check_staff_user, sjekklister};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{IntervalUnit, clean},
    modules::Module,
};

#[derive(Serialize, ToSchema)]
pub struct Plan {
    pub id: Uuid,
    pub title: String,
    pub description: Option<String>,
    pub site_id: Option<Uuid>,
    pub site_name: Option<String>,
    pub object_id: Option<Uuid>,
    pub object_name: Option<String>,
    pub template_id: Option<Uuid>,
    pub template_name: Option<String>,
    pub assigned_to: Option<Uuid>,
    pub assigned_name: Option<String>,
    pub module: Option<Module>,
    pub interval_unit: IntervalUnit,
    pub interval_count: i32,
    /// Neste forfall som ikke har fått oppgave ennå.
    pub next_due: NaiveDate,
    /// Dager før forfall oppgaven dukker opp.
    pub lead_days: i32,
    pub active: bool,
    /// Siste oppgave fra planen som er utført.
    pub last_completed_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize, ToSchema)]
pub struct PlanInput {
    pub title: String,
    pub description: Option<String>,
    pub site_id: Option<Uuid>,
    pub object_id: Option<Uuid>,
    pub template_id: Option<Uuid>,
    pub assigned_to: Option<Uuid>,
    pub module: Option<Module>,
    pub interval_unit: IntervalUnit,
    pub interval_count: i32,
    /// Første (eller neste) forfall.
    pub next_due: NaiveDate,
    /// Standard 7.
    pub lead_days: Option<i32>,
    #[serde(default = "yes")]
    pub active: bool,
}

fn yes() -> bool {
    true
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    pub site_id: Option<Uuid>,
    pub object_id: Option<Uuid>,
}

fn module_from_db(s: Option<String>) -> Option<Module> {
    s.and_then(|s| Module::ALL.into_iter().find(|m| m.key() == s))
}

async fn fetch(tx: &mut Tx, id: Option<Uuid>, site_id: Option<Uuid>, object_id: Option<Uuid>) -> AppResult<Vec<Plan>> {
    let rows = sqlx::query!(
        r#"SELECT p.id, p.title, p.description, p.site_id, s.name AS "site_name?", p.object_id, o.name AS "object_name?",
                  p.template_id, c.name AS "template_name?", p.assigned_to, u.name AS "assigned_name?", p.module,
                  p.interval_unit, p.interval_count, p.next_due, p.lead_days, p.active,
                  (SELECT max(t.completed_at) FROM tasks t WHERE t.plan_id = p.id AND t.status = 'utfort')
                      AS last_completed_at
             FROM task_plans p
             LEFT JOIN sites s ON s.id = p.site_id
             LEFT JOIN objects o ON o.id = p.object_id
             LEFT JOIN checklist_templates c ON c.id = p.template_id
             LEFT JOIN users u ON u.id = p.assigned_to
            WHERE ($1::uuid IS NULL OR p.id = $1)
              AND ($2::uuid IS NULL OR p.site_id = $2)
              AND ($3::uuid IS NULL OR p.object_id = $3)
            ORDER BY p.active DESC, p.next_due, p.title"#,
        id,
        site_id,
        object_id,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(Plan {
                id: r.id,
                title: r.title,
                description: r.description,
                site_id: r.site_id,
                site_name: r.site_name,
                object_id: r.object_id,
                object_name: r.object_name,
                template_id: r.template_id,
                template_name: r.template_name,
                assigned_to: r.assigned_to,
                assigned_name: r.assigned_name,
                module: module_from_db(r.module),
                interval_unit: IntervalUnit::from_db(&r.interval_unit)?,
                interval_count: r.interval_count,
                next_due: r.next_due,
                lead_days: r.lead_days,
                active: r.active,
                last_completed_at: r.last_completed_at,
            })
        })
        .collect()
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<Plan> {
    fetch(tx, Some(id), None, None).await?.pop().ok_or(AppError::NotFound)
}

struct Checked {
    title: String,
    site_id: Option<Uuid>,
    lead_days: i32,
}

async fn check(tx: &mut Tx, input: &PlanInput) -> AppResult<Checked> {
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::BadRequest("Planen må ha en tittel".into()));
    }
    if !(1..=100).contains(&input.interval_count) {
        return Err(AppError::BadRequest("Intervallet må være mellom 1 og 100".into()));
    }
    let lead_days = input.lead_days.unwrap_or(7);
    if !(0..=365).contains(&lead_days) {
        return Err(AppError::BadRequest(
            "Varsel før forfall må være mellom 0 og 365 dager".into(),
        ));
    }
    let site_id = check_place(tx, input.site_id, input.object_id).await?;
    check_staff_user(tx, input.assigned_to).await?;
    if let Some(t) = input.template_id {
        sjekklister::fetch_one(tx, t)
            .await
            .map_err(|_| AppError::BadRequest("Fant ikke sjekklisten".into()))?;
    }
    Ok(Checked {
        title,
        site_id,
        lead_days,
    })
}

/// Lager oppgaver for planen med en gang hvis forfallet allerede er nær.
async fn run_now(tx: &mut Tx, id: Uuid) -> AppResult<()> {
    sqlx::query_scalar!(r#"SELECT lag_planlagte_oppgaver($1) AS "n!""#, id)
        .fetch_one(&mut **tx)
        .await?;
    Ok(())
}

/// Planer i organisasjonen.
#[utoipa::path(get, operation_id = "planer_list", path = "/api/planer", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Plan]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Plan>>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, q.site_id, q.object_id).await?;
    tx.commit().await?;
    Ok(Json(list))
}

#[utoipa::path(post, operation_id = "planer_create", path = "/api/planer", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = PlanInput,
    responses((status = 200, body = Plan), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<PlanInput>,
) -> AppResult<Json<Plan>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let c = check(&mut tx, &input).await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO task_plans (organization_id, title, description, site_id, object_id, template_id, assigned_to,
                                   module, interval_unit, interval_count, next_due, lead_days, active, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
           RETURNING id"#,
        ctx.org_id,
        c.title,
        clean(input.description),
        c.site_id,
        input.object_id,
        input.template_id,
        input.assigned_to,
        input.module.map(|m| m.key()),
        input.interval_unit.as_str(),
        input.interval_count,
        input.next_due,
        c.lead_days,
        input.active,
        ctx.user.id,
    )
    .fetch_one(&mut *tx)
    .await?;
    let created = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("plan.create", "plan", id, None::<&()>, Some(&created)),
    )
    .await?;
    run_now(&mut tx, id).await?;
    let created = fetch_one(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(created))
}

#[utoipa::path(put, operation_id = "planer_update", path = "/api/planer/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = PlanInput,
    responses((status = 200, body = Plan), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<PlanInput>,
) -> AppResult<Json<Plan>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    let c = check(&mut tx, &input).await?;
    sqlx::query!(
        r#"UPDATE task_plans
              SET title = $2, description = $3, site_id = $4, object_id = $5, template_id = $6, assigned_to = $7,
                  module = $8, interval_unit = $9, interval_count = $10, next_due = $11, lead_days = $12,
                  active = $13, updated_at = now()
            WHERE id = $1"#,
        id,
        c.title,
        clean(input.description),
        c.site_id,
        input.object_id,
        input.template_id,
        input.assigned_to,
        input.module.map(|m| m.key()),
        input.interval_unit.as_str(),
        input.interval_count,
        input.next_due,
        c.lead_days,
        input.active,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("plan.update", "plan", id, Some(&before), Some(&after)),
    )
    .await?;
    run_now(&mut tx, id).await?;
    let after = fetch_one(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(after))
}
