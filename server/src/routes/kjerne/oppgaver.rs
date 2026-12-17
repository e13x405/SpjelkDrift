//! Oppgaver på steder og objekter: hva som skal gjøres, hvem som gjør det, sjekkliste og bilder.
//!
//! Feltarbeideren ser sine egne og ufordelte oppgaver, trykker «Start» og «Ferdig». Et punkt i sjekklisten
//! som er krysset av som ikke OK, blir et avvik automatisk, så det ikke blir glemt.

use std::collections::HashMap;

use axum::{
    Json,
    extract::{Path, Query, State},
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{
    Scope, can_work, check_place, check_staff_user, scope,
    sjekklister::{self, ChecklistItem, items_from_db},
};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{ChecklistItemKind, TaskSource, TaskStatus, clean},
    modules::Module,
    push,
};

#[derive(Serialize, Deserialize, ToSchema, Clone, Debug)]
pub struct Answer {
    pub item_id: String,
    /// For sjekkpunkter: `true` = OK, `false` = avvik.
    pub ok: Option<bool>,
    /// For tekst- og tallpunkter.
    pub value: Option<String>,
    pub note: Option<String>,
    /// Bare ved avvik: id på avviket, laget av appen, så bildene av feilen kan sendes til avviket etterpå.
    #[serde(default)]
    pub deviation_id: Option<Uuid>,
    /// Bare ved avvik: feilen ble rettet med en gang. Avviket lagres som lukket, så ingen må følge det opp.
    #[serde(default)]
    pub fixed: Option<bool>,
}

#[derive(Serialize, ToSchema)]
pub struct Task {
    pub id: Uuid,
    pub title: String,
    pub description: Option<String>,
    pub site_id: Option<Uuid>,
    pub site_name: Option<String>,
    pub site_lat: Option<f64>,
    pub site_lon: Option<f64>,
    pub object_id: Option<Uuid>,
    pub object_name: Option<String>,
    pub template_id: Option<Uuid>,
    /// Planen (årshjulet) oppgaven ble laget fra.
    pub plan_id: Option<Uuid>,
    pub checklist: Vec<ChecklistItem>,
    pub answers: Vec<Answer>,
    pub assigned_to: Option<Uuid>,
    pub assigned_name: Option<String>,
    pub due_date: Option<NaiveDate>,
    pub status: TaskStatus,
    pub source: TaskSource,
    pub module: Option<Module>,
    pub note: Option<String>,
    /// Navn og kontaktinfo fra den som meldte feilen (bare for oppgaver fra feilmelding).
    pub reporter_name: Option<String>,
    pub reporter_contact: Option<String>,
    /// Kunden som sendte forespørselen (kilde «kunde»).
    pub customer_id: Option<Uuid>,
    pub customer_name: Option<String>,
    /// Svar til kunden, vist på kundesiden. Settes med `PUT /api/oppgaver/{id}/svar`.
    pub reply: Option<String>,
    pub started_at: Option<DateTime<Utc>>,
    pub completed_at: Option<DateTime<Utc>>,
    pub completed_by_name: Option<String>,
    pub created_at: DateTime<Utc>,
    /// Åpne avvik knyttet til oppgaven.
    pub open_deviations: i64,
    /// Bilder på oppgaven (hent med `/api/bilder/{id}`).
    pub image_ids: Vec<Uuid>,
}

#[derive(Deserialize, ToSchema)]
pub struct TaskInput {
    /// Bare ved opprettelse: id fra appen, så samme oppgave kan sendes flere ganger fra køen.
    pub id: Option<Uuid>,
    pub title: String,
    pub description: Option<String>,
    pub site_id: Option<Uuid>,
    pub object_id: Option<Uuid>,
    /// Sjekklistemal. Punktene kopieres inn i oppgaven.
    pub template_id: Option<Uuid>,
    pub assigned_to: Option<Uuid>,
    pub due_date: Option<NaiveDate>,
    pub module: Option<Module>,
}

#[derive(Deserialize, ToSchema)]
pub struct StartInput {
    /// Når oppgaven ble startet, hvis det skjedde uten dekning. Standard nå.
    pub started_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize, ToSchema)]
pub struct CompleteInput {
    #[serde(default)]
    pub answers: Vec<Answer>,
    pub note: Option<String>,
    /// Når oppgaven ble gjort, hvis den ble gjort uten dekning. Standard nå.
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Bare denne statusen. Uten: åpne og pågående.
    pub status: Option<TaskStatus>,
    pub site_id: Option<Uuid>,
    pub object_id: Option<Uuid>,
    /// Bare oppgaver tildelt meg.
    #[serde(default)]
    pub mine: bool,
}

struct Filter {
    id: Option<Uuid>,
    statuses: Vec<String>,
    site_id: Option<Uuid>,
    object_id: Option<Uuid>,
    scope: Scope,
    me: Uuid,
}

fn module_from_db(s: Option<String>) -> Option<Module> {
    s.and_then(|s| Module::ALL.into_iter().find(|m| m.key() == s))
}

async fn fetch(tx: &mut Tx, f: Filter) -> AppResult<Vec<Task>> {
    let rows = sqlx::query!(
        r#"SELECT t.id, t.title, t.description, t.site_id, s.name AS "site_name?",
                  ST_Y(s.position) AS site_lat, ST_X(s.position) AS site_lon,
                  t.object_id, o.name AS "object_name?", t.template_id, t.plan_id, t.checklist, t.answers,
                  t.assigned_to, a.name AS "assigned_name?", t.due_date, t.status, t.source, t.module, t.note, t.reporter_name, t.reporter_contact,
                  t.customer_id, cu.name AS "customer_name?", t.reply,
                  t.started_at, t.completed_at, cb.name AS "completed_by_name?", t.created_at,
                  (SELECT count(*) FROM deviations d WHERE d.task_id = t.id AND d.status = 'apen') AS "open_deviations!",
                  ARRAY(SELECT f.id FROM files f WHERE f.entity = 'task' AND f.entity_id = t.id
                         ORDER BY f.created_at) AS "image_ids!"
             FROM tasks t
             LEFT JOIN sites s ON s.id = t.site_id
             LEFT JOIN objects o ON o.id = t.object_id
             LEFT JOIN users a ON a.id = t.assigned_to
             LEFT JOIN users cb ON cb.id = t.completed_by
             LEFT JOIN customers cu ON cu.id = t.customer_id
            WHERE ($1::uuid IS NULL OR t.id = $1)
              AND (cardinality($2::text[]) = 0 OR t.status = ANY($2))
              AND ($3::uuid IS NULL OR t.site_id = $3)
              AND ($4::uuid IS NULL OR t.object_id = $4)
              AND ($5 = 'all' OR t.assigned_to = $6 OR ($5 = 'mine_unassigned' AND t.assigned_to IS NULL))
            ORDER BY t.due_date NULLS LAST, t.created_at"#,
        f.id,
        &f.statuses,
        f.site_id,
        f.object_id,
        match f.scope {
            Scope::All => "all",
            Scope::MineAndUnassigned => "mine_unassigned",
            Scope::Mine => "mine",
        },
        f.me,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(Task {
                id: r.id,
                title: r.title,
                description: r.description,
                site_id: r.site_id,
                site_name: r.site_name,
                site_lat: r.site_lat,
                site_lon: r.site_lon,
                object_id: r.object_id,
                object_name: r.object_name,
                template_id: r.template_id,
                plan_id: r.plan_id,
                checklist: items_from_db(r.checklist)?,
                answers: serde_json::from_value(r.answers).unwrap_or_default(),
                assigned_to: r.assigned_to,
                assigned_name: r.assigned_name,
                due_date: r.due_date,
                status: TaskStatus::from_db(&r.status)?,
                source: TaskSource::from_db(&r.source)?,
                module: module_from_db(r.module),
                note: r.note,
                reporter_name: r.reporter_name,
                reporter_contact: r.reporter_contact,
                customer_id: r.customer_id,
                customer_name: r.customer_name,
                reply: r.reply,
                started_at: r.started_at,
                completed_at: r.completed_at,
                completed_by_name: r.completed_by_name,
                created_at: r.created_at,
                open_deviations: r.open_deviations,
                image_ids: r.image_ids,
            })
        })
        .collect()
}

/// Én oppgave, hvis brukeren får se den.
pub(crate) async fn fetch_visible(tx: &mut Tx, ctx: &OrgContext, id: Uuid) -> AppResult<Task> {
    fetch(
        tx,
        Filter {
            id: Some(id),
            statuses: vec![],
            site_id: None,
            object_id: None,
            scope: scope(ctx.role)?,
            me: ctx.user.id,
        },
    )
    .await?
    .pop()
    .ok_or(AppError::NotFound)
}

/// Oppgaver brukeren ser. Driftsleder ser alle, feltarbeider sine egne og ufordelte, leverandør bare sine.
#[utoipa::path(get, operation_id = "oppgaver_list", path = "/api/oppgaver", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Task]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Task>>> {
    let scope = if q.mine { Scope::Mine } else { scope(ctx.role)? };
    ctx.require_staff()?;
    let statuses = match q.status {
        Some(s) => vec![s.as_str().to_string()],
        None => vec!["apen".into(), "pagar".into()],
    };
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(
        &mut tx,
        Filter {
            id: None,
            statuses,
            site_id: q.site_id,
            object_id: q.object_id,
            scope,
            me: ctx.user.id,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Én oppgave.
#[utoipa::path(get, operation_id = "oppgaver_get", path = "/api/oppgaver/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = Task), (status = 404, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<Json<Task>> {
    let mut tx = ctx.begin(&state.pool).await?;
    let task = fetch_visible(&mut tx, &ctx, id).await?;
    tx.commit().await?;
    Ok(Json(task))
}

struct Checked {
    title: String,
    site_id: Option<Uuid>,
    checklist: Option<serde_json::Value>,
}

async fn check(tx: &mut Tx, input: &TaskInput) -> AppResult<Checked> {
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::BadRequest("Oppgaven må ha en tittel".into()));
    }
    let site_id = check_place(tx, input.site_id, input.object_id).await?;
    check_staff_user(tx, input.assigned_to).await?;
    let checklist = match input.template_id {
        Some(t) => {
            let tpl = sjekklister::fetch_one(tx, t)
                .await
                .map_err(|_| AppError::BadRequest("Fant ikke sjekklisten".into()))?;
            Some(serde_json::to_value(&tpl.items).map_err(anyhow::Error::from)?)
        }
        None => None,
    };
    Ok(Checked {
        title,
        site_id,
        checklist,
    })
}

/// Lag en oppgave.
#[utoipa::path(post, operation_id = "oppgaver_create", path = "/api/oppgaver", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = TaskInput,
    responses((status = 200, body = Task), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<TaskInput>,
) -> AppResult<Json<Task>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let c = check(&mut tx, &input).await?;
    let id = input.id.unwrap_or_else(Uuid::new_v4);
    let ny = sqlx::query_scalar!(
        r#"INSERT INTO tasks (id, organization_id, title, description, site_id, object_id, template_id, checklist,
                              assigned_to, due_date, module, created_by)
           VALUES ($12, $1, $2, $3, $4, $5, $6, COALESCE($7, '[]'::jsonb), $8, $9, $10, $11)
           ON CONFLICT (id) DO NOTHING
           RETURNING id"#,
        ctx.org_id,
        c.title,
        clean(input.description),
        c.site_id,
        input.object_id,
        input.template_id,
        c.checklist,
        input.assigned_to,
        input.due_date,
        input.module.map(|m| m.key()),
        ctx.user.id,
        id,
    )
    .fetch_optional(&mut *tx)
    .await?;
    let created = fetch_visible(&mut tx, &ctx, id).await?;
    // Sendt på nytt fra køen: allerede lagret, ingen ny logg eller push.
    if ny.is_none() {
        tx.commit().await?;
        return Ok(Json(created));
    }
    audit::record(
        &mut tx,
        ctx.audit("task.create", "task", id, None::<&()>, Some(&created)),
    )
    .await?;
    push::task_assigned(
        &mut tx,
        ctx.org_id,
        ctx.user.id,
        created.assigned_to,
        id,
        &created.title,
        created.site_name.as_deref(),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

/// Endre en oppgave. Sjekklisten byttes bare hvis malen endres og oppgaven ikke er påbegynt.
#[utoipa::path(put, operation_id = "oppgaver_update", path = "/api/oppgaver/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = TaskInput,
    responses((status = 200, body = Task), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<TaskInput>,
) -> AppResult<Json<Task>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_visible(&mut tx, &ctx, id).await?;
    let c = check(&mut tx, &input).await?;
    let new_template = input.template_id != before.template_id;
    if new_template && before.status != TaskStatus::Apen {
        return Err(AppError::Conflict(
            "Sjekklisten kan ikke byttes etter at oppgaven er startet".into(),
        ));
    }
    sqlx::query!(
        r#"UPDATE tasks
              SET title = $2, description = $3, site_id = $4, object_id = $5, assigned_to = $6, due_date = $7,
                  module = $8, updated_at = now(),
                  template_id = CASE WHEN $9 THEN $10 ELSE template_id END,
                  checklist = CASE WHEN $9 THEN COALESCE($11, '[]'::jsonb) ELSE checklist END
            WHERE id = $1"#,
        id,
        c.title,
        clean(input.description),
        c.site_id,
        input.object_id,
        input.assigned_to,
        input.due_date,
        input.module.map(|m| m.key()),
        new_template,
        input.template_id,
        c.checklist,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_visible(&mut tx, &ctx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("task.update", "task", id, Some(&before), Some(&after)),
    )
    .await?;
    if after.assigned_to != before.assigned_to && after.status != TaskStatus::Utfort {
        push::task_assigned(
            &mut tx,
            ctx.org_id,
            ctx.user.id,
            after.assigned_to,
            id,
            &after.title,
            after.site_name.as_deref(),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(after))
}

/// Start en oppgave. En ufordelt oppgave blir tildelt den som starter den.
#[utoipa::path(post, operation_id = "oppgaver_start", path = "/api/oppgaver/{id}/start", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body(content = Option<StartInput>, description = "Valgfri. Uten: nå."),
    responses((status = 200, body = Task), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn start(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    input: Option<Json<StartInput>>,
) -> AppResult<Json<Task>> {
    let now = Utc::now();
    // Fra en telefon uten dekning: når «Start» ble trykket. Ikke i framtiden, og ikke mer enn et døgn bak.
    let started_at = input
        .and_then(|Json(i)| i.started_at)
        .filter(|t| *t <= now && now - *t < chrono::Duration::hours(24))
        .unwrap_or(now);
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_visible(&mut tx, &ctx, id).await?;
    match before.status {
        // Sendt på nytt fra en telefon uten dekning: ingen endring.
        TaskStatus::Pagar | TaskStatus::Utfort => {
            tx.commit().await?;
            return Ok(Json(before));
        }
        TaskStatus::Avbrutt => return Err(AppError::Conflict("Oppgaven er avbrutt".into())),
        TaskStatus::Apen => {}
    }
    sqlx::query!(
        r#"UPDATE tasks SET status = 'pagar', started_at = $3, updated_at = now(),
                  assigned_to = COALESCE(assigned_to, $2)
            WHERE id = $1"#,
        id,
        ctx.user.id,
        started_at,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_visible(&mut tx, &ctx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("task.start", "task", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Sjekker svarene mot sjekklisten. Alle sjekkpunkter må besvares med OK eller avvik.
fn check_answers(checklist: &[ChecklistItem], answers: Vec<Answer>) -> AppResult<Vec<Answer>> {
    let by_id: HashMap<&str, &ChecklistItem> = checklist.iter().map(|i| (i.id.as_str(), i)).collect();
    let mut out: Vec<Answer> = Vec::with_capacity(answers.len());
    for a in answers {
        let Some(item) = by_id.get(a.item_id.as_str()) else {
            return Err(AppError::BadRequest(format!(
                "Ukjent punkt i sjekklisten: {}",
                a.item_id
            )));
        };
        let value = clean(a.value);
        if item.kind == ChecklistItemKind::Tall
            && let Some(v) = &value
            && v.replace(',', ".").parse::<f64>().is_err()
        {
            return Err(AppError::BadRequest(format!("«{}» må være et tall", item.text)));
        }
        out.retain(|o| o.item_id != a.item_id);
        let ok = if item.kind == ChecklistItemKind::Sjekk {
            a.ok
        } else {
            None
        };
        let avvik = ok == Some(false);
        out.push(Answer {
            item_id: a.item_id,
            ok,
            value,
            note: clean(a.note),
            deviation_id: a.deviation_id.filter(|_| avvik),
            fixed: a.fixed.filter(|f| avvik && *f),
        });
    }
    for item in checklist.iter().filter(|i| i.kind == ChecklistItemKind::Sjekk) {
        if !out.iter().any(|a| a.item_id == item.id && a.ok.is_some()) {
            return Err(AppError::BadRequest(format!("Svar OK eller avvik på «{}»", item.text)));
        }
    }
    Ok(out)
}

/// Marker oppgaven som utført. Sjekkpunkter som ikke er OK blir avvik, hvis appen ikke allerede har
/// meldt dem. Trygt å sende flere ganger.
#[utoipa::path(post, operation_id = "oppgaver_complete", path = "/api/oppgaver/{id}/ferdig", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = CompleteInput,
    responses((status = 200, body = Task), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody),
              (status = 409, body = ErrorBody)))]
pub async fn complete(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<CompleteInput>,
) -> AppResult<Json<Task>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_visible(&mut tx, &ctx, id).await?;
    match before.status {
        TaskStatus::Utfort => {
            tx.commit().await?;
            return Ok(Json(before));
        }
        TaskStatus::Avbrutt => return Err(AppError::Conflict("Oppgaven er avbrutt".into())),
        _ => {}
    }
    let answers = check_answers(&before.checklist, input.answers)?;
    let now = Utc::now();
    let completed_at = input.completed_at.filter(|t| *t <= now).unwrap_or(now);
    sqlx::query!(
        r#"UPDATE tasks
              SET status = 'utfort', answers = $2, note = COALESCE($3, note), completed_at = $4, completed_by = $5,
                  started_at = COALESCE(started_at, $4), assigned_to = COALESCE(assigned_to, $5), updated_at = now()
            WHERE id = $1"#,
        id,
        serde_json::to_value(&answers).map_err(anyhow::Error::from)?,
        clean(input.note),
        completed_at,
        ctx.user.id,
    )
    .execute(&mut *tx)
    .await?;
    // Avvik for sjekkpunkter som ikke er OK. Unik indeks på (oppgave, punkt) og id fra appen hindrer doble.
    // «Fikset på stedet» lagres som et lukket avvik, så det står i historikken uten at noen må følge det opp.
    for a in answers.iter().filter(|a| a.ok == Some(false)) {
        let item = before
            .checklist
            .iter()
            .find(|i| i.id == a.item_id)
            .expect("sjekket over");
        let dev_id = a.deviation_id.unwrap_or_else(Uuid::new_v4);
        let fixed = a.fixed == Some(true);
        let inserted = sqlx::query_scalar!(
            r#"INSERT INTO deviations (id, organization_id, title, description, task_id, checklist_item_id, site_id,
                                       object_id, reported_by, reported_at, status, closed_at, closed_by, closing_note)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                       CASE WHEN $11 THEN 'lukket' ELSE 'apen' END,
                       CASE WHEN $11 THEN $10::timestamptz END,
                       CASE WHEN $11 THEN $9::uuid END,
                       CASE WHEN $11 THEN 'Fikset på stedet' END)
               ON CONFLICT DO NOTHING
               RETURNING id"#,
            dev_id,
            ctx.org_id,
            item.text,
            a.note,
            id,
            item.id,
            before.site_id,
            before.object_id,
            ctx.user.id,
            completed_at,
            fixed,
        )
        .fetch_optional(&mut *tx)
        .await?;
        if inserted.is_some() {
            audit::record(
                &mut tx,
                ctx.audit(
                    "deviation.create",
                    "deviation",
                    dev_id,
                    None::<&()>,
                    Some(&serde_json::json!({
                        "title": item.text, "task_id": id, "checklist_item_id": item.id, "fixed": fixed,
                    })),
                ),
            )
            .await?;
        }
    }
    let after = fetch_visible(&mut tx, &ctx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("task.complete", "task", id, Some(&before), Some(&after)),
    )
    .await?;
    if ctx.has_module(Module::Timer) {
        record_time(&mut tx, &ctx, &after).await?;
    }
    crate::routes::vedlikehold::task_completed(&mut tx, id, completed_at.date_naive()).await?;
    crate::routes::feilmelding::task_completed(&mut tx, ctx.org_id, id).await?;
    crate::routes::kundeside::task_completed(&mut tx, ctx.org_id, id).await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Lengste tid én oppgave kan gi timer for. Lenger er nesten alltid en oppgave som ble glemt åpen.
const MAKS_TIMER: i64 = 16;

/// Tiden fra «Start» til «Ferdig» blir en timeføring (status lagret) for den som fullførte, så
/// driftsleder kan rette og godkjenne den sammen med de andre timene. Kortere enn ett minutt telles ikke.
async fn record_time(tx: &mut Tx, ctx: &OrgContext, task: &Task) -> AppResult<()> {
    let (Some(start), Some(end)) = (task.started_at, task.completed_at) else {
        return Ok(());
    };
    let varighet = end - start;
    if varighet < chrono::Duration::minutes(1) || varighet > chrono::Duration::hours(MAKS_TIMER) {
        return Ok(());
    }
    let id = sqlx::query_scalar!(
        r#"INSERT INTO time_entries (organization_id, user_id, task_id, site_id, started_at, ended_at, note)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (task_id) WHERE task_id IS NOT NULL DO NOTHING
           RETURNING id"#,
        ctx.org_id,
        ctx.user.id,
        task.id,
        task.site_id,
        start,
        end,
        task.title,
    )
    .fetch_optional(&mut **tx)
    .await?;
    if let Some(entry) = id {
        audit::record(
            tx,
            ctx.audit(
                "time.create_from_task",
                "time_entry",
                entry,
                None::<&()>,
                Some(&serde_json::json!({ "task_id": task.id, "start": start, "end": end })),
            ),
        )
        .await?;
    }
    Ok(())
}

/// Avbryt en oppgave som ikke skal gjøres likevel.
#[utoipa::path(post, operation_id = "oppgaver_cancel", path = "/api/oppgaver/{id}/avbryt", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = Task), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn cancel(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<Json<Task>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_visible(&mut tx, &ctx, id).await?;
    if before.status == TaskStatus::Utfort {
        return Err(AppError::Conflict("Oppgaven er allerede utført".into()));
    }
    sqlx::query!(
        "UPDATE tasks SET status = 'avbrutt', updated_at = now() WHERE id = $1",
        id
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_visible(&mut tx, &ctx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("task.cancel", "task", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(id: &str, kind: ChecklistItemKind) -> ChecklistItem {
        ChecklistItem {
            id: id.into(),
            text: format!("Punkt {id}"),
            kind,
        }
    }

    fn answer(id: &str, ok: Option<bool>, value: Option<&str>) -> Answer {
        Answer {
            deviation_id: None,
            fixed: None,
            item_id: id.into(),
            ok,
            value: value.map(Into::into),
            note: None,
        }
    }

    #[test]
    fn sjekkpunkter_maa_besvares() {
        let list = [item("a", ChecklistItemKind::Sjekk), item("b", ChecklistItemKind::Tekst)];
        assert!(check_answers(&list, vec![answer("b", None, Some("fint"))]).is_err());
        assert!(check_answers(&list, vec![answer("a", Some(false), None)]).is_ok());
    }

    #[test]
    fn tall_maa_vaere_tall_og_siste_svar_vinner() {
        let list = [item("t", ChecklistItemKind::Tall)];
        assert!(check_answers(&list, vec![answer("t", None, Some("mye"))]).is_err());
        let out = check_answers(
            &list,
            vec![answer("t", None, Some("1")), answer("t", Some(true), Some("2,5"))],
        )
        .unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].value.as_deref(), Some("2,5"));
        assert_eq!(out[0].ok, None);
    }

    #[test]
    fn fikset_og_avviks_id_bare_ved_avvik() {
        let list = [item("a", ChecklistItemKind::Sjekk), item("b", ChecklistItemKind::Sjekk)];
        let id = Uuid::new_v4();
        let mut avvik = answer("a", Some(false), None);
        avvik.deviation_id = Some(id);
        avvik.fixed = Some(true);
        let mut ok = answer("b", Some(true), None);
        ok.deviation_id = Some(Uuid::new_v4());
        ok.fixed = Some(true);
        let out = check_answers(&list, vec![avvik, ok]).unwrap();
        assert_eq!(out[0].deviation_id, Some(id));
        assert_eq!(out[0].fixed, Some(true));
        assert_eq!(out[1].deviation_id, None);
        assert_eq!(out[1].fixed, None);
    }

    #[test]
    fn ukjent_punkt_avvises() {
        assert!(check_answers(&[], vec![answer("x", Some(true), None)]).is_err());
    }
}
