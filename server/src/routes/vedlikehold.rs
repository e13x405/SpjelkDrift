//! Vedlikeholdsplan (modulen vedlikehold): tiltak per sted og objekt med planlagt år, anslått kostnad og
//! prioritet. Det styret i et borettslag eller sameie trenger til budsjett og langtidsplan, og det små
//! eiendomsselskaper i dag gjør i Excel.
//!
//! Et tiltak kan gjøres om til en oppgave. Når oppgaven er utført, blir tiltaket utført (se
//! `oppgaver::complete`). Planen kan skrives ut som PDF per sted, med sum per år.

use std::collections::BTreeMap;

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::IntoResponse,
};
use chrono::{Datelike, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::kjerne::{Scope, check_place, check_staff_user, oppgaver, scope};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{MaintenanceStatus, clean},
    modules::Module,
    pdf::{CONTENT_W, Column, Pdf, Weight, color},
    routes::{filer::disposition, profil},
};

#[derive(Serialize, ToSchema)]
pub struct MaintenanceItem {
    pub id: Uuid,
    pub site_id: Uuid,
    pub site_name: String,
    pub object_id: Option<Uuid>,
    pub object_name: Option<String>,
    pub title: String,
    pub description: Option<String>,
    pub planned_year: i32,
    /// Øre eks. mva.
    pub estimated_cost_ore: Option<i64>,
    /// 1 = må gjøres (sikkerhet, lovkrav), 2 = bør gjøres, 3 = kan vente.
    pub priority: i32,
    pub status: MaintenanceStatus,
    pub done_on: Option<NaiveDate>,
    pub actual_cost_ore: Option<i64>,
    /// Oppgaven tiltaket ble gjort om til.
    pub task_id: Option<Uuid>,
    pub task_status: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct MaintenanceInput {
    pub site_id: Uuid,
    pub object_id: Option<Uuid>,
    pub title: String,
    pub description: Option<String>,
    pub planned_year: i32,
    pub estimated_cost_ore: Option<i64>,
    /// Standard 2.
    pub priority: Option<i32>,
    /// Standard planlagt.
    pub status: Option<MaintenanceStatus>,
    pub done_on: Option<NaiveDate>,
    pub actual_cost_ore: Option<i64>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct MaintenanceQuery {
    pub site_id: Option<Uuid>,
    /// Fra og med år.
    pub fra_ar: Option<i32>,
    /// Til og med år.
    pub til_ar: Option<i32>,
}

#[derive(Deserialize, ToSchema)]
pub struct MaintenanceTaskInput {
    pub assigned_to: Option<Uuid>,
    pub due_date: Option<NaiveDate>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct MaintenancePdfQuery {
    /// Antall år framover fra i år. Standard 10.
    pub ar: Option<i32>,
}

fn can_read(ctx: &OrgContext) -> AppResult<()> {
    ctx.require_module(Module::Vedlikehold)?;
    if scope(ctx.role)? != Scope::All {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

fn can_write(ctx: &OrgContext) -> AppResult<()> {
    ctx.require_module(Module::Vedlikehold)?;
    ctx.require_manager()
}

async fn fetch(
    tx: &mut Tx,
    id: Option<Uuid>,
    site_id: Option<Uuid>,
    from_year: Option<i32>,
    to_year: Option<i32>,
) -> AppResult<Vec<MaintenanceItem>> {
    let rows = sqlx::query!(
        r#"SELECT m.id, m.site_id, s.name AS site_name, m.object_id, o.name AS "object_name?", m.title, m.description,
                  m.planned_year, m.estimated_cost_ore, m.priority, m.status, m.done_on, m.actual_cost_ore, m.task_id,
                  t.status AS "task_status?"
             FROM maintenance_items m
             JOIN sites s ON s.id = m.site_id
             LEFT JOIN objects o ON o.id = m.object_id
             LEFT JOIN tasks t ON t.id = m.task_id
            WHERE ($1::uuid IS NULL OR m.id = $1)
              AND ($2::uuid IS NULL OR m.site_id = $2)
              AND ($3::int IS NULL OR m.planned_year >= $3)
              AND ($4::int IS NULL OR m.planned_year <= $4)
            ORDER BY m.planned_year, m.priority, s.name, m.title"#,
        id,
        site_id,
        from_year,
        to_year,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(MaintenanceItem {
                id: r.id,
                site_id: r.site_id,
                site_name: r.site_name,
                object_id: r.object_id,
                object_name: r.object_name,
                title: r.title,
                description: r.description,
                planned_year: r.planned_year,
                estimated_cost_ore: r.estimated_cost_ore,
                priority: r.priority,
                status: MaintenanceStatus::from_db(&r.status)?,
                done_on: r.done_on,
                actual_cost_ore: r.actual_cost_ore,
                task_id: r.task_id,
                task_status: r.task_status,
            })
        })
        .collect()
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<MaintenanceItem> {
    fetch(tx, Some(id), None, None, None)
        .await?
        .pop()
        .ok_or(AppError::NotFound)
}

struct Checked {
    title: String,
    priority: i32,
    status: MaintenanceStatus,
    done_on: Option<NaiveDate>,
}

async fn check(tx: &mut Tx, input: &MaintenanceInput) -> AppResult<Checked> {
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::BadRequest("Tiltaket må ha en tittel".into()));
    }
    if !(2000..=2100).contains(&input.planned_year) {
        return Err(AppError::BadRequest("Ugyldig år".into()));
    }
    let priority = input.priority.unwrap_or(2);
    if !(1..=3).contains(&priority) {
        return Err(AppError::BadRequest("Prioritet må være 1, 2 eller 3".into()));
    }
    if input.estimated_cost_ore.is_some_and(|c| c < 0) || input.actual_cost_ore.is_some_and(|c| c < 0) {
        return Err(AppError::BadRequest("Kostnaden kan ikke være negativ".into()));
    }
    check_place(tx, Some(input.site_id), input.object_id).await?;
    let status = input.status.unwrap_or(MaintenanceStatus::Planlagt);
    let done_on = match status {
        MaintenanceStatus::Utfort => Some(input.done_on.unwrap_or_else(|| Utc::now().date_naive())),
        _ => None,
    };
    Ok(Checked {
        title,
        priority,
        status,
        done_on,
    })
}

/// Tiltakene i vedlikeholdsplanen, sortert på år og prioritet.
#[utoipa::path(get, operation_id = "vedlikehold_list", path = "/api/vedlikehold", tag = "vedlikehold",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), MaintenanceQuery),
    responses((status = 200, body = [MaintenanceItem]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<MaintenanceQuery>,
) -> AppResult<Json<Vec<MaintenanceItem>>> {
    can_read(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, q.site_id, q.fra_ar, q.til_ar).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Legg til et tiltak.
#[utoipa::path(post, operation_id = "vedlikehold_create", path = "/api/vedlikehold", tag = "vedlikehold",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = MaintenanceInput,
    responses((status = 200, body = MaintenanceItem), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<MaintenanceInput>,
) -> AppResult<Json<MaintenanceItem>> {
    can_write(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let c = check(&mut tx, &input).await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO maintenance_items (organization_id, site_id, object_id, title, description, planned_year,
                                          estimated_cost_ore, priority, status, done_on, actual_cost_ore, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           RETURNING id"#,
        ctx.org_id,
        input.site_id,
        input.object_id,
        c.title,
        clean(input.description),
        input.planned_year,
        input.estimated_cost_ore,
        c.priority,
        c.status.as_str(),
        c.done_on,
        input.actual_cost_ore,
        ctx.user.id,
    )
    .fetch_one(&mut *tx)
    .await?;
    let item = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("maintenance.create", "maintenance_item", id, None::<&()>, Some(&item)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(item))
}

/// Endre et tiltak.
#[utoipa::path(put, operation_id = "vedlikehold_update", path = "/api/vedlikehold/{id}", tag = "vedlikehold",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = MaintenanceInput,
    responses((status = 200, body = MaintenanceItem), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<MaintenanceInput>,
) -> AppResult<Json<MaintenanceItem>> {
    can_write(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    let c = check(&mut tx, &input).await?;
    sqlx::query!(
        r#"UPDATE maintenance_items
              SET site_id = $2, object_id = $3, title = $4, description = $5, planned_year = $6,
                  estimated_cost_ore = $7, priority = $8, status = $9, done_on = $10, actual_cost_ore = $11,
                  updated_at = now()
            WHERE id = $1"#,
        id,
        input.site_id,
        input.object_id,
        c.title,
        clean(input.description),
        input.planned_year,
        input.estimated_cost_ore,
        c.priority,
        c.status.as_str(),
        c.done_on,
        input.actual_cost_ore,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "maintenance.update",
            "maintenance_item",
            id,
            Some(&before),
            Some(&after),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Slett et tiltak.
#[utoipa::path(delete, operation_id = "vedlikehold_delete", path = "/api/vedlikehold/{id}", tag = "vedlikehold",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    can_write(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!("DELETE FROM maintenance_items WHERE id = $1", id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        ctx.audit("maintenance.delete", "maintenance_item", id, Some(&before), None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Gjør tiltaket om til en oppgave. Når oppgaven er utført, er tiltaket utført.
#[utoipa::path(post, operation_id = "vedlikehold_make_task", path = "/api/vedlikehold/{id}/oppgave", tag = "vedlikehold",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = MaintenanceTaskInput,
    responses((status = 200, body = MaintenanceItem), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn make_task(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<MaintenanceTaskInput>,
) -> AppResult<Json<MaintenanceItem>> {
    can_write(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    if before.task_id.is_some() {
        return Err(AppError::Conflict("Tiltaket har allerede en oppgave".into()));
    }
    if before.status == MaintenanceStatus::Utfort {
        return Err(AppError::Conflict("Tiltaket er utført".into()));
    }
    check_staff_user(&mut tx, input.assigned_to).await?;
    let task_id = sqlx::query_scalar!(
        r#"INSERT INTO tasks (organization_id, title, description, site_id, object_id, assigned_to, due_date, module,
                              created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'vedlikehold', $8)
           RETURNING id"#,
        ctx.org_id,
        before.title,
        before.description,
        before.site_id,
        before.object_id,
        input.assigned_to,
        input.due_date,
        ctx.user.id,
    )
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query!(
        "UPDATE maintenance_items SET task_id = $2, updated_at = now() WHERE id = $1",
        id,
        task_id
    )
    .execute(&mut *tx)
    .await?;
    let task = oppgaver::fetch_visible(&mut tx, &ctx, task_id).await?;
    audit::record(
        &mut tx,
        ctx.audit("task.create", "task", task_id, None::<&()>, Some(&task)),
    )
    .await?;
    crate::push::task_assigned(
        &mut tx,
        ctx.org_id,
        ctx.user.id,
        task.assigned_to,
        task_id,
        &task.title,
        task.site_name.as_deref(),
    )
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "maintenance.make_task",
            "maintenance_item",
            id,
            Some(&before),
            Some(&after),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Kalles når en oppgave er utført: tiltaket som ble til oppgaven, er utført samme dag.
pub(crate) async fn task_completed(tx: &mut Tx, task_id: Uuid, on: NaiveDate) -> sqlx::Result<()> {
    sqlx::query!(
        r#"UPDATE maintenance_items SET status = 'utfort', done_on = $2, updated_at = now()
            WHERE task_id = $1 AND status <> 'utfort'"#,
        task_id,
        on,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

fn kroner(ore: i64) -> String {
    let kr = (ore as f64 / 100.0).round() as i64;
    let s = kr.abs().to_string();
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push('\u{a0}');
        }
        out.push(ch);
    }
    format!("{}{out} kr", if kr < 0 { "-" } else { "" })
}

fn col(title: &'static str, share: f32, right: bool) -> Column<'static> {
    Column {
        title,
        width: CONTENT_W * share,
        right,
    }
}

/// Vedlikeholdsplanen for et sted som PDF: tiltak per år med anslått kostnad og sum, til styret.
#[utoipa::path(get, operation_id = "vedlikehold_pdf", path = "/api/steder/{id}/vedlikeholdsplan", tag = "vedlikehold",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path),
           MaintenancePdfQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn pdf(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<MaintenancePdfQuery>,
) -> AppResult<impl IntoResponse> {
    can_read(&ctx)?;
    let today = Utc::now().date_naive();
    let from = today.year();
    let to = from + q.ar.unwrap_or(10).clamp(1, 30) - 1;
    let mut tx = ctx.begin(&state.pool).await?;
    let site = sqlx::query!("SELECT name, address FROM sites WHERE id = $1", id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    let org = profil::fetch(&mut tx, ctx.org_id).await?;
    let logo = profil::logo(&mut tx, ctx.org_id).await?;
    // Ikke-utførte tiltak fra tidligere år tas med i år, så ingenting forsvinner fra planen.
    let items: Vec<MaintenanceItem> = fetch(&mut tx, None, Some(id), None, Some(to))
        .await?
        .into_iter()
        .filter(|m| m.planned_year >= from || m.status != MaintenanceStatus::Utfort)
        .collect();
    tx.commit().await?;

    let mut per_year: BTreeMap<i32, Vec<&MaintenanceItem>> = BTreeMap::new();
    for m in &items {
        let year = if m.status != MaintenanceStatus::Utfort {
            m.planned_year.max(from)
        } else {
            m.planned_year
        };
        per_year.entry(year).or_default().push(m);
    }

    let title = format!("Vedlikeholdsplan – {}", site.name);
    let dato = today.format("%d.%m.%Y").to_string();
    let mut pdf = Pdf::new(&title, format!("{} · laget med SpjelkDrift {dato}", org.name));
    let info: Vec<String> = [
        org.org_number.as_ref().map(|n| format!("Org.nr. {n}")),
        org.address.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    pdf.letterhead(logo, &org.name, &info);
    pdf.text("Vedlikeholdsplan", Weight::Bold, 22.0, color::TEXT);
    pdf.space(4.0);
    let total: i64 = items
        .iter()
        .filter(|m| m.status != MaintenanceStatus::Utfort)
        .filter_map(|m| m.estimated_cost_ore)
        .sum();
    let mut facts = vec![("Sted", site.name.clone())];
    if let Some(a) = site.address {
        facts.push(("Adresse", a));
    }
    facts.push(("Periode", format!("{from}–{to}")));
    facts.push((
        "Anslått kostnad",
        format!("{} eks. mva for tiltak som ikke er utført", kroner(total)),
    ));
    facts.push((
        "Prioritet",
        "1 = må gjøres (sikkerhet, lovkrav) · 2 = bør gjøres · 3 = kan vente".into(),
    ));
    pdf.facts(&facts);

    if per_year.is_empty() {
        pdf.space(8.0);
        pdf.text(
            "Ingen tiltak er lagt inn for stedet.",
            Weight::Regular,
            10.0,
            color::MUTED,
        );
    }
    for (year, list) in &per_year {
        let sum: i64 = list
            .iter()
            .filter(|m| m.status != MaintenanceStatus::Utfort)
            .filter_map(|m| m.estimated_cost_ore)
            .sum();
        // Summen gjelder det som gjenstår. Et år der alt er gjort, får bare årstallet.
        if sum > 0 {
            pdf.heading(&format!("{year} · {}", kroner(sum)));
        } else {
            pdf.heading(&year.to_string());
        }
        let rows: Vec<Vec<String>> = list
            .iter()
            .map(|m| {
                let status = match m.status {
                    MaintenanceStatus::Utfort => m
                        .done_on
                        .map_or("Utført".into(), |d| format!("Utført {}", d.format("%d.%m.%Y"))),
                    MaintenanceStatus::Utsatt => "Utsatt".into(),
                    MaintenanceStatus::Planlagt if m.planned_year < from => format!("Fra {}", m.planned_year),
                    MaintenanceStatus::Planlagt => "Planlagt".into(),
                };
                let what = match &m.object_name {
                    Some(o) => format!("{} ({o})", m.title),
                    None => m.title.clone(),
                };
                vec![
                    what,
                    m.priority.to_string(),
                    status,
                    m.estimated_cost_ore.map(kroner).unwrap_or_else(|| "–".into()),
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Tiltak", 0.52, false),
                col("Pri.", 0.08, false),
                col("Status", 0.20, false),
                col("Anslått", 0.20, true),
            ],
            &rows,
        );
    }

    let data = pdf.render()?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/pdf".to_string()),
            (header::CONTENT_DISPOSITION, disposition(&format!("{title}.pdf"))),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        data,
    ))
}

#[cfg(test)]
mod tests {
    #[test]
    fn kroner_med_mellomrom() {
        assert_eq!(super::kroner(12_345_600), "123\u{a0}456 kr");
        assert_eq!(super::kroner(99_900), "999 kr");
        assert_eq!(super::kroner(0), "0 kr");
    }
}
