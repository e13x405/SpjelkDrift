//! Kundesiden: en privatkunde eller et borettslag logger inn og ser stedene sine, når det sist ble
//! brøytet, og kan be om en ekstra tur eller sende en melding. Forespørslene blir oppgaver med kilde
//! «kunde», og driftsleder kan svare. Svaret vises på kundesiden.
//!
//! Kunden ser aldri hvem som kjørte eller GPS-sporet, bare tidspunktene.

use axum::{
    Json,
    extract::{Path, State},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    epost,
    error::{AppError, AppResult, ErrorBody},
    kinds::{MaintenanceStatus, TaskStatus},
    modules::Module,
    push,
    roles::Role,
};

#[derive(Serialize, ToSchema)]
pub struct CustomerCompany {
    pub name: String,
    pub phone: Option<String>,
    pub email: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct CustomerSite {
    pub id: Uuid,
    pub name: String,
    pub address: Option<String>,
    /// Sist stedet ble ferdig brøytet.
    pub last_done_at: Option<DateTime<Utc>>,
    /// En brøytetur pågår nå på en rode med stedet, og stedet er ikke brøytet på turen ennå.
    pub in_progress: bool,
}

#[derive(Serialize, ToSchema)]
pub struct CustomerVisit {
    pub site_id: Uuid,
    pub site_name: String,
    pub done_at: DateTime<Utc>,
}

#[derive(Serialize, ToSchema)]
pub struct CustomerRequest {
    pub id: Uuid,
    pub site_id: Option<Uuid>,
    pub site_name: Option<String>,
    pub title: String,
    pub message: Option<String>,
    pub status: TaskStatus,
    /// Svar fra bedriften.
    pub reply: Option<String>,
    pub created_at: DateTime<Utc>,
    pub completed_at: Option<DateTime<Utc>>,
}

#[derive(Serialize, ToSchema)]
pub struct CustomerPage {
    /// Bedriften som gjør jobben.
    pub company: CustomerCompany,
    pub customer_name: String,
    /// Melding (push og e-post) når stedene er ferdige.
    pub notify_visits: bool,
    /// Om bedriften sender slike meldinger. Er den av, har ikke kundens valg noe å si.
    pub visit_messages: bool,
    pub sites: Vec<CustomerSite>,
    /// Siste besøk, nyeste først (høyst 30).
    pub visits: Vec<CustomerVisit>,
    /// Forespørsler og meldinger, nyeste først (høyst 30).
    pub requests: Vec<CustomerRequest>,
    /// Utført arbeid og kontroller på stedene, nyeste først (høyst 30). Uten navn på hvem som gjorde det.
    pub work: Vec<CustomerWork>,
    /// Kontrollrapporter for utstyret i byggene, nyeste først. Lastes ned fra /api/kundeside/runder/{id}/rapport.
    pub rounds: Vec<CustomerRound>,
    /// FDV-dokumenter for stedene.
    pub documents: Vec<CustomerDocument>,
    /// Vedlikeholdsplanen for stedene (tom når modulen vedlikehold er av).
    pub maintenance: Vec<CustomerMaintenance>,
    /// Brannvern per sted (tom når modulen brannvern er av).
    pub fire: Vec<CustomerFire>,
}

/// Brannvernet for ett av kundens steder. Brannpermen lastes ned fra /api/kundeside/brannperm/{site_id}.
#[derive(Serialize, ToSchema)]
pub struct CustomerFire {
    pub site_id: Uuid,
    pub site_name: String,
    pub responsible_name: Option<String>,
    pub last_drill: Option<chrono::NaiveDate>,
    pub next_control: Option<chrono::NaiveDate>,
    pub open_deviations: i64,
}

#[derive(Serialize, ToSchema)]
pub struct CustomerWork {
    pub id: Uuid,
    pub title: String,
    pub site_name: Option<String>,
    pub completed_at: DateTime<Utc>,
}

/// En kontroll av utstyret på et av kundens steder.
#[derive(Serialize, ToSchema)]
pub struct CustomerRound {
    pub id: Uuid,
    pub site_name: String,
    pub started_at: DateTime<Utc>,
    pub checked: i64,
    /// Punkter som må følges opp fra kontrollen.
    pub deviations: i64,
}

#[derive(Serialize, ToSchema)]
pub struct CustomerDocument {
    pub id: Uuid,
    pub title: String,
    pub category: Option<String>,
    pub site_name: String,
    pub valid_until: Option<chrono::NaiveDate>,
    /// Filnavnet, så appen vet hvilken type fil det er.
    pub filename: String,
}

#[derive(Serialize, ToSchema)]
pub struct CustomerMaintenance {
    pub id: Uuid,
    pub title: String,
    pub site_name: String,
    pub planned_year: i32,
    pub priority: i32,
    pub status: MaintenanceStatus,
    pub estimated_cost_ore: Option<i64>,
}

#[derive(Deserialize, ToSchema, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RequestKind {
    /// Be om en ekstra tur.
    EkstraTur,
    /// Bare en melding.
    Melding,
}

#[derive(Deserialize, ToSchema)]
pub struct RequestInput {
    pub site_id: Uuid,
    pub kind: RequestKind,
    pub message: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct ReplyInput {
    /// Tom fjerner svaret.
    pub reply: Option<String>,
}

/// Kunden innloggingen hører til. Bare for rollen kunde.
async fn my_customer(tx: &mut Tx, ctx: &OrgContext) -> AppResult<Uuid> {
    if ctx.role != Role::Kunde {
        return Err(AppError::Forbidden);
    }
    sqlx::query_scalar!(
        "SELECT customer_id FROM memberships WHERE organization_id = $1 AND user_id = $2",
        ctx.org_id,
        ctx.user.id,
    )
    .fetch_optional(&mut **tx)
    .await?
    .flatten()
    .ok_or(AppError::Forbidden)
}

async fn requests(tx: &mut Tx, customer_id: Uuid, only: Option<Uuid>) -> AppResult<Vec<CustomerRequest>> {
    let rows = sqlx::query!(
        r#"SELECT t.id, t.site_id, s.name AS "site_name?", t.title, t.description, t.status, t.reply,
                  t.created_at, t.completed_at
             FROM tasks t LEFT JOIN sites s ON s.id = t.site_id
            WHERE t.customer_id = $1 AND t.source = 'kunde' AND ($2::uuid IS NULL OR t.id = $2)
            ORDER BY t.created_at DESC
            LIMIT 30"#,
        customer_id,
        only,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(CustomerRequest {
                id: r.id,
                site_id: r.site_id,
                site_name: r.site_name,
                title: r.title,
                message: r.description,
                status: TaskStatus::from_db(&r.status)?,
                reply: r.reply,
                created_at: r.created_at,
                completed_at: r.completed_at,
            })
        })
        .collect()
}

/// Kundesiden for den innloggede kunden.
#[utoipa::path(get, operation_id = "kundeside_get", path = "/api/kundeside", tag = "kundeside",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = CustomerPage), (status = 403, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<CustomerPage>> {
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = my_customer(&mut tx, &ctx).await?;
    let company = sqlx::query!(
        "SELECT name, phone, email, visit_messages FROM organizations WHERE id = $1",
        ctx.org_id
    )
    .fetch_one(&mut *tx)
    .await?;
    let customer = sqlx::query!("SELECT name, notify_visits FROM customers WHERE id = $1", customer_id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::Forbidden)?;
    let customer_name = customer.name;
    // Et besøk teller som ferdig når føreren har markert det, eller når bilen har vært innom og kjørt
    // videre uten at stedet ble hoppet over.
    let sites = sqlx::query!(
        r#"SELECT s.id, s.name, s.address,
                  (SELECT max(COALESCE(v.status_at, v.left_at)) FROM site_visits v
                    WHERE v.site_id = s.id AND v.status IS DISTINCT FROM 'hoppet_over'
                      AND (v.status = 'ferdig' OR v.left_at IS NOT NULL)) AS last_done_at,
                  EXISTS (SELECT 1 FROM trips t JOIN route_sites rs ON rs.route_id = t.route_id
                           WHERE rs.site_id = s.id AND t.ended_at IS NULL
                             AND t.started_at > now() - interval '12 hours'
                             AND NOT EXISTS (SELECT 1 FROM site_visits v
                                              WHERE v.trip_id = t.id AND v.site_id = s.id
                                                AND (v.status IS NOT NULL OR v.left_at IS NOT NULL))
                         ) AS "in_progress!"
             FROM sites s
            WHERE s.customer_id = $1 AND s.archived_at IS NULL
            ORDER BY s.name"#,
        customer_id,
    )
    .fetch_all(&mut *tx)
    .await?;
    let visits = sqlx::query!(
        r#"SELECT v.site_id, s.name AS site_name, COALESCE(v.status_at, v.left_at) AS "done_at!"
             FROM site_visits v JOIN sites s ON s.id = v.site_id
            WHERE s.customer_id = $1 AND v.status IS DISTINCT FROM 'hoppet_over'
              AND (v.status = 'ferdig' OR v.left_at IS NOT NULL)
              AND COALESCE(v.status_at, v.left_at) IS NOT NULL
            ORDER BY 3 DESC
            LIMIT 30"#,
        customer_id,
    )
    .fetch_all(&mut *tx)
    .await?;
    let reqs = requests(&mut tx, customer_id, None).await?;
    // Utført arbeid, kontroller, vedlikehold og brannvern hører til appen Bygg.
    let bygg = ctx.has_module(Module::Bygg);
    let work = sqlx::query!(
        r#"SELECT t.id, t.title, s.name AS "site_name?", t.completed_at AS "completed_at!"
             FROM tasks t JOIN sites s ON s.id = t.site_id
            WHERE s.customer_id = $1 AND t.status = 'utfort' AND t.completed_at IS NOT NULL
            ORDER BY t.completed_at DESC
            LIMIT 30"#,
        customer_id,
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|r| CustomerWork {
        id: r.id,
        title: r.title,
        site_name: r.site_name,
        completed_at: r.completed_at,
    })
    .collect();
    let rounds = sqlx::query!(
        r#"SELECT r.id, s.name AS site_name, r.started_at,
                  (SELECT count(*) FROM object_checks c WHERE c.round_id = r.id) AS "checked!",
                  (SELECT count(*) FROM object_checks c, jsonb_array_elements(c.answers) a
                    WHERE c.round_id = r.id AND (a->>'fixed')::boolean IS NOT TRUE) AS "deviations!"
             FROM control_rounds r JOIN sites s ON s.id = r.site_id
            WHERE s.customer_id = $1 AND r.finished_at IS NOT NULL
            ORDER BY r.started_at DESC
            LIMIT 30"#,
        customer_id,
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|r| CustomerRound {
        id: r.id,
        site_name: r.site_name,
        started_at: r.started_at,
        checked: r.checked,
        deviations: r.deviations,
    })
    .collect();
    let documents = sqlx::query!(
        r#"SELECT f.id, COALESCE(f.title, f.filename) AS "title!", f.category, s.name AS site_name, f.valid_until,
                  f.filename
             FROM files f JOIN sites s ON s.id = f.entity_id
            WHERE f.entity = 'site' AND f.kind = 'dokument' AND s.customer_id = $1 AND s.archived_at IS NULL
            ORDER BY s.name, f.category NULLS LAST, 2"#,
        customer_id,
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|r| CustomerDocument {
        id: r.id,
        title: r.title,
        category: r.category,
        site_name: r.site_name,
        valid_until: r.valid_until,
        filename: r.filename,
    })
    .collect();
    let maintenance = if bygg && ctx.has_module(Module::Vedlikehold) {
        sqlx::query!(
            r#"SELECT m.id, m.title, s.name AS site_name, m.planned_year, m.priority, m.status, m.estimated_cost_ore
                 FROM maintenance_items m JOIN sites s ON s.id = m.site_id
                WHERE s.customer_id = $1 AND s.archived_at IS NULL
                  AND (m.status <> 'utfort' OR m.done_on > current_date - 365)
                ORDER BY m.planned_year, m.priority, m.title"#,
            customer_id,
        )
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(|r| {
            Ok(CustomerMaintenance {
                id: r.id,
                title: r.title,
                site_name: r.site_name,
                planned_year: r.planned_year,
                priority: r.priority,
                status: MaintenanceStatus::from_db(&r.status)?,
                estimated_cost_ore: r.estimated_cost_ore,
            })
        })
        .collect::<AppResult<Vec<_>>>()?
    } else {
        Vec::new()
    };
    let fire = if bygg && ctx.has_module(Module::Brannvern) {
        sqlx::query!(
            r#"SELECT s.id, s.name, COALESCE(u.name, p.responsible_name) AS responsible_name,
                      (SELECT max(d.held_on) FROM fire_drills d WHERE d.site_id = s.id) AS last_drill,
                      (SELECT min(tp.next_due) FROM task_plans tp
                        WHERE tp.site_id = s.id AND tp.module = 'brannvern' AND tp.active) AS next_control,
                      (SELECT count(*) FROM deviations v WHERE v.site_id = s.id AND v.status = 'apen') AS "open_deviations!"
                 FROM sites s
                 LEFT JOIN fire_profiles p ON p.site_id = s.id
                 LEFT JOIN users u ON u.id = p.responsible_user_id
                WHERE s.customer_id = $1 AND s.archived_at IS NULL
                ORDER BY s.name"#,
            customer_id,
        )
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(|r| CustomerFire {
            site_id: r.id,
            site_name: r.name,
            responsible_name: r.responsible_name,
            last_drill: r.last_drill,
            next_control: r.next_control,
            open_deviations: r.open_deviations,
        })
        .collect()
    } else {
        Vec::new()
    };
    tx.commit().await?;
    Ok(Json(CustomerPage {
        company: CustomerCompany {
            name: company.name,
            phone: company.phone,
            email: company.email,
        },
        customer_name,
        notify_visits: customer.notify_visits,
        visit_messages: company.visit_messages,
        sites: sites
            .into_iter()
            .map(|s| CustomerSite {
                id: s.id,
                name: s.name,
                address: s.address,
                last_done_at: s.last_done_at,
                in_progress: s.in_progress,
            })
            .collect(),
        visits: visits
            .into_iter()
            .map(|v| CustomerVisit {
                site_id: v.site_id,
                site_name: v.site_name,
                done_at: v.done_at,
            })
            .collect(),
        requests: reqs,
        work: if bygg { work } else { Vec::new() },
        rounds: if bygg { rounds } else { Vec::new() },
        documents,
        maintenance,
        fire,
    }))
}

/// Be om en ekstra tur eller send en melding om et av stedene dine. Blir en oppgave hos bedriften.
#[utoipa::path(post, operation_id = "kundeside_request", path = "/api/kundeside/foresporsler", tag = "kundeside",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = RequestInput,
    responses((status = 200, body = CustomerRequest), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn request(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<RequestInput>,
) -> AppResult<Json<CustomerRequest>> {
    let message = input.message.map(|m| m.trim().to_string()).filter(|m| !m.is_empty());
    if message.as_ref().is_some_and(|m| m.chars().count() > 2000) {
        return Err(AppError::BadRequest("Meldingen er for lang".into()));
    }
    if input.kind == RequestKind::Melding && message.is_none() {
        return Err(AppError::BadRequest("Skriv en melding".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = my_customer(&mut tx, &ctx).await?;
    let site_name = sqlx::query_scalar!(
        "SELECT name FROM sites WHERE id = $1 AND customer_id = $2 AND archived_at IS NULL",
        input.site_id,
        customer_id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::BadRequest("Fant ikke stedet".into()))?;
    // Mange åpne forespørsler på en gang er nesten alltid en feil (dobbelttrykk), ikke behov.
    let open = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM tasks
            WHERE customer_id = $1 AND source = 'kunde' AND status IN ('apen', 'pagar')"#,
        customer_id,
    )
    .fetch_one(&mut *tx)
    .await?;
    if open >= 10 {
        return Err(AppError::TooManyRequests);
    }
    let (title, module) = match input.kind {
        RequestKind::EkstraTur => (format!("Ekstra tur: {site_name}"), Some("sesongdrift")),
        RequestKind::Melding => (format!("Melding fra kunde: {site_name}"), None),
    };
    let id = sqlx::query_scalar!(
        r#"INSERT INTO tasks (organization_id, title, description, site_id, source, module, customer_id,
                              reporter_name, created_by)
           VALUES ($1, $2, $3, $4, 'kunde', $5, $6, $7, $8)
           RETURNING id"#,
        ctx.org_id,
        title,
        message,
        input.site_id,
        module,
        customer_id,
        ctx.user.name,
        ctx.user.id,
    )
    .fetch_one(&mut *tx)
    .await?;
    let created = requests(&mut tx, customer_id, Some(id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit(
            "task.create_from_customer",
            "task",
            id,
            None::<&()>,
            Some(&json!({ "site_id": input.site_id, "title": title })),
        ),
    )
    .await?;
    let managers = push::managers(&mut tx, ctx.org_id, None).await?;
    push::enqueue(
        &mut tx,
        ctx.org_id,
        &push::Push {
            user_ids: managers,
            title: match input.kind {
                RequestKind::EkstraTur => "Kunden ber om ekstra tur".into(),
                RequestKind::Melding => "Melding fra kunde".into(),
            },
            body: format!("{customer} – {site_name}", customer = ctx.user.name),
            path: Some(format!("/oppgave/{id}")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

/// Flest bilder kunden kan legge ved én forespørsel.
const MAX_REQUEST_IMAGES: i64 = 5;

/// Legg et bilde ved en forespørsel du nettopp har sendt, for eksempel av snøhaugen som må flyttes.
/// Går bare mens forespørselen er åpen og høyst ett døgn etter at den ble sendt.
#[utoipa::path(post, operation_id = "kundeside_request_image", path = "/api/kundeside/foresporsler/{id}/bilder",
    tag = "kundeside",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), crate::routes::kjerne::bilder::UploadQuery),
    request_body(content = Vec<u8>, content_type = "image/jpeg"),
    responses((status = 200, body = crate::routes::kjerne::bilder::Image), (status = 400, body = ErrorBody),
              (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn request_image(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    axum::extract::Query(q): axum::extract::Query<crate::routes::kjerne::bilder::UploadQuery>,
    body: axum::body::Body,
) -> AppResult<Json<crate::routes::kjerne::bilder::Image>> {
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = my_customer(&mut tx, &ctx).await?;
    let task = sqlx::query!(
        r#"SELECT status, created_at > now() - interval '24 hours' AS "fresh!",
                  (SELECT count(*) FROM files f WHERE f.entity = 'task' AND f.entity_id = t.id
                      AND f.id <> $3) AS "images!"
             FROM tasks t WHERE t.id = $1 AND t.customer_id = $2 AND t.source = 'kunde'"#,
        id,
        customer_id,
        q.id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    if !task.fresh || !matches!(task.status.as_str(), "apen" | "pagar") {
        return Err(AppError::BadRequest(
            "Bilder kan bare legges ved en åpen forespørsel samme dag".into(),
        ));
    }
    if task.images >= MAX_REQUEST_IMAGES {
        return Err(AppError::BadRequest(format!(
            "Høyst {MAX_REQUEST_IMAGES} bilder per forespørsel"
        )));
    }
    let image = crate::routes::kjerne::bilder::store(&mut tx, &ctx, "task", id, q.id, body).await?;
    tx.commit().await?;
    Ok(Json(image))
}

/// Arbeidsrapport (PDF) for utført arbeid på et av stedene dine: sjekkliste, avvik og bilder, uten
/// navn på de ansatte.
#[utoipa::path(get, operation_id = "kundeside_work_report", path = "/api/kundeside/arbeid/{id}/rapport",
    tag = "kundeside",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn work_report(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<impl axum::response::IntoResponse> {
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = my_customer(&mut tx, &ctx).await?;
    // Samme utvalg som «Utført arbeid» på kundesiden.
    sqlx::query_scalar!(
        r#"SELECT t.id FROM tasks t JOIN sites s ON s.id = t.site_id
            WHERE t.id = $1 AND s.customer_id = $2 AND t.status = 'utfort' AND t.completed_at IS NOT NULL"#,
        id,
        customer_id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let (title, data) = crate::routes::kjerne::rapport::build_task_report(&mut tx, ctx.org_id, id, false).await?;
    tx.commit().await?;
    Ok(crate::routes::brannvern::pdf_response(&title, data))
}

/// Kontrollrapport (PDF) for en kontroll av utstyret på et av stedene dine.
#[utoipa::path(get, operation_id = "kundeside_round_report", path = "/api/kundeside/runder/{id}/rapport",
    tag = "kundeside",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn round_report(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<impl axum::response::IntoResponse> {
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = my_customer(&mut tx, &ctx).await?;
    sqlx::query_scalar!(
        "SELECT r.id FROM control_rounds r JOIN sites s ON s.id = r.site_id WHERE r.id = $1 AND s.customer_id = $2",
        id,
        customer_id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let (title, data) = crate::routes::kjerne::kontrollrapport::build(&mut tx, ctx.org_id, id, false).await?;
    tx.commit().await?;
    Ok(crate::routes::brannvern::pdf_response(&title, data))
}

/// Svar kunden på en oppgave. Svaret vises på kundesiden.
#[utoipa::path(put, operation_id = "kundeside_reply", path = "/api/oppgaver/{id}/svar", tag = "kundeside",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = ReplyInput,
    responses((status = 204), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn reply(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<ReplyInput>,
) -> AppResult<axum::http::StatusCode> {
    ctx.require_manager()?;
    let reply = input.reply.map(|r| r.trim().to_string()).filter(|r| !r.is_empty());
    if reply.as_ref().is_some_and(|r| r.chars().count() > 2000) {
        return Err(AppError::BadRequest("Svaret er for langt".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = sqlx::query!("SELECT reply, customer_id, title, source FROM tasks WHERE id = $1", id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    if before.customer_id.is_none() {
        return Err(AppError::BadRequest("Oppgaven er ikke fra en kunde".into()));
    }
    sqlx::query!(
        "UPDATE tasks SET reply = $2, updated_at = now() WHERE id = $1",
        id,
        reply
    )
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "task.reply",
            "task",
            id,
            Some(&json!({ "reply": before.reply })),
            Some(&json!({ "reply": reply })),
        ),
    )
    .await?;
    // Kunden får svaret på e-post også, når e-post er satt opp.
    if let (Some(text), Some(customer_id), Some(link)) =
        (reply.as_deref(), before.customer_id, epost::link("/kundeside"))
        && before.source == "kunde"
        && before.reply.as_deref() != Some(text)
    {
        let org_name = sqlx::query_scalar!("SELECT name FROM organizations WHERE id = $1", ctx.org_id)
            .fetch_one(&mut *tx)
            .await?;
        let mottakere = sqlx::query_scalar!(
            r#"SELECT u.email::text AS "email!" FROM memberships m JOIN users u ON u.id = m.user_id
                WHERE m.organization_id = $1 AND m.role = 'kunde' AND m.customer_id = $2 AND u.disabled_at IS NULL"#,
            ctx.org_id,
            customer_id,
        )
        .fetch_all(&mut *tx)
        .await?;
        for to in mottakere {
            epost::enqueue(
                &mut tx,
                Some(ctx.org_id),
                &epost::Epost {
                    to,
                    subject: format!("Svar: {}", before.title),
                    body: format!(
                        "{org_name} har svart på «{}»:\n\n{text}\n\nSe alle forespørslene dine: {link}\n",
                        before.title
                    ),
                    from_name: Some(org_name.clone()),
                },
            )
            .await?;
        }
    }
    tx.commit().await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

/// Last ned et FDV-dokument for et av kundens steder.
#[utoipa::path(get, operation_id = "kundeside_document", path = "/api/kundeside/dokumenter/{id}", tag = "kundeside",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn document(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<impl axum::response::IntoResponse> {
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = my_customer(&mut tx, &ctx).await?;
    let f = sqlx::query!(
        r#"SELECT f.filename, f.content_type, f.data
             FROM files f JOIN sites s ON s.id = f.entity_id
            WHERE f.id = $1 AND f.entity = 'site' AND f.kind = 'dokument' AND s.customer_id = $2"#,
        id,
        customer_id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok((
        [
            (axum::http::header::CONTENT_TYPE, f.content_type),
            (
                axum::http::header::CONTENT_DISPOSITION,
                crate::routes::filer::disposition(&f.filename),
            ),
            (axum::http::header::CACHE_CONTROL, "private, max-age=3600".to_string()),
        ],
        f.data,
    ))
}

/// Last ned brannpermen for et av kundens steder.
#[utoipa::path(get, operation_id = "kundeside_brannperm", path = "/api/kundeside/brannperm/{site_id}", tag = "kundeside",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("site_id" = Uuid, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn brannperm(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(site_id): Path<Uuid>,
) -> AppResult<impl axum::response::IntoResponse> {
    ctx.require_module(Module::Brannvern)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = my_customer(&mut tx, &ctx).await?;
    sqlx::query_scalar!(
        "SELECT id FROM sites WHERE id = $1 AND customer_id = $2 AND archived_at IS NULL",
        site_id,
        customer_id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let (title, data) = crate::routes::brannvern::brannperm(&mut tx, ctx.org_id, site_id).await?;
    tx.commit().await?;
    Ok(crate::routes::brannvern::pdf_response(&title, data))
}

/// Kalles når en oppgave er utført. Var det en forespørsel fra kunden (ekstra tur, melding), får kundens
/// brukere en e-post om at den er utført. Uten e-post satt opp på serveren skjer ingenting.
#[derive(Deserialize, ToSchema)]
pub struct VisitNoticeInput {
    pub notify_visits: bool,
}

/// Slå varsel om brøyting av eller på for kunden.
#[utoipa::path(put, operation_id = "kundeside_notice", path = "/api/kundeside/varsel", tag = "kundeside",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = VisitNoticeInput,
    responses((status = 204), (status = 403, body = ErrorBody)))]
pub async fn set_notice(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<VisitNoticeInput>,
) -> AppResult<axum::http::StatusCode> {
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = my_customer(&mut tx, &ctx).await?;
    let before = sqlx::query_scalar!("SELECT notify_visits FROM customers WHERE id = $1", customer_id)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query!(
        "UPDATE customers SET notify_visits = $2 WHERE id = $1",
        customer_id,
        input.notify_visits
    )
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "customer.notice",
            "customer",
            customer_id,
            Some(&json!({ "notify_visits": before })),
            Some(&json!({ "notify_visits": input.notify_visits })),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

pub(crate) async fn task_completed(tx: &mut Tx, org_id: Uuid, task_id: Uuid) -> AppResult<()> {
    let Some(link) = epost::link("/kundeside") else {
        return Ok(());
    };
    let Some(r) = sqlx::query!(
        r#"SELECT t.title, t.customer_id, s.name AS "site_name?", o.name AS org_name
             FROM tasks t JOIN organizations o ON o.id = t.organization_id
             LEFT JOIN sites s ON s.id = t.site_id
            WHERE t.id = $1 AND t.source = 'kunde'"#,
        task_id
    )
    .fetch_optional(&mut **tx)
    .await?
    else {
        return Ok(());
    };
    let Some(customer_id) = r.customer_id else {
        return Ok(());
    };
    let mottakere = sqlx::query_scalar!(
        r#"SELECT u.email::text AS "email!" FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = $1 AND m.role = 'kunde' AND m.customer_id = $2 AND u.disabled_at IS NULL"#,
        org_id,
        customer_id,
    )
    .fetch_all(&mut **tx)
    .await?;
    let place = r.site_name.map(|s| format!(" ({s})")).unwrap_or_default();
    for to in mottakere {
        epost::enqueue(
            tx,
            Some(org_id),
            &epost::Epost {
                to,
                subject: format!("Utført: {}", r.title),
                body: format!(
                    "{} har utført «{}»{place}.\n\nSe alle forespørslene dine: {link}\n",
                    r.org_name, r.title
                ),
                from_name: Some(r.org_name.clone()),
            },
        )
        .await?;
    }
    Ok(())
}
