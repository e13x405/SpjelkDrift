//! Avvik: noe som er feil og må følges opp til det er lukket. Meldes fra appen, også uten dekning
//! (id-en lages av appen), eller lages automatisk fra et sjekkpunkt som ikke er OK.

use axum::{
    Json,
    extract::{Path, Query, State},
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{Scope, can_work, check_place, check_staff_user, scope};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{DeviationStatus, Severity, clean},
};

#[derive(Serialize, ToSchema)]
pub struct Deviation {
    pub id: Uuid,
    pub title: String,
    pub description: Option<String>,
    pub severity: Severity,
    pub status: DeviationStatus,
    pub task_id: Option<Uuid>,
    pub task_title: Option<String>,
    pub checklist_item_id: Option<String>,
    pub site_id: Option<Uuid>,
    pub site_name: Option<String>,
    pub object_id: Option<Uuid>,
    pub object_name: Option<String>,
    pub responsible_id: Option<Uuid>,
    pub responsible_name: Option<String>,
    pub due_date: Option<NaiveDate>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub reported_by_name: Option<String>,
    pub reported_at: DateTime<Utc>,
    pub closed_at: Option<DateTime<Utc>>,
    pub closed_by_name: Option<String>,
    pub closing_note: Option<String>,
    /// Bilder (hent med `/api/bilder/{id}`).
    pub image_ids: Vec<Uuid>,
    /// Innlogget bruker kan lukke avviket (driftsleder eller ansvarlig, og det er åpent).
    pub can_close: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct NewDeviation {
    /// Lages av appen, så avviket kan sendes på nytt uten å bli dobbelt.
    pub id: Uuid,
    pub title: String,
    pub description: Option<String>,
    pub severity: Option<Severity>,
    pub task_id: Option<Uuid>,
    pub checklist_item_id: Option<String>,
    pub site_id: Option<Uuid>,
    pub object_id: Option<Uuid>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    /// Når avviket ble sett, hvis det ble meldt uten dekning. Standard nå.
    pub reported_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize, ToSchema)]
pub struct DeviationUpdate {
    pub title: String,
    pub description: Option<String>,
    pub severity: Severity,
    pub responsible_id: Option<Uuid>,
    pub due_date: Option<NaiveDate>,
}

#[derive(Deserialize, ToSchema)]
pub struct CloseInput {
    /// Hva som ble gjort.
    pub note: Option<String>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Uten: bare åpne.
    pub status: Option<DeviationStatus>,
    pub site_id: Option<Uuid>,
    pub task_id: Option<Uuid>,
}

struct Filter {
    id: Option<Uuid>,
    status: Option<DeviationStatus>,
    site_id: Option<Uuid>,
    task_id: Option<Uuid>,
    scope: Scope,
    me: Uuid,
    manage: bool,
}

async fn fetch(tx: &mut Tx, f: Filter) -> AppResult<Vec<Deviation>> {
    let rows = sqlx::query!(
        r#"SELECT d.id, d.title, d.description, d.severity, d.status, d.task_id, t.title AS "task_title?",
                  d.checklist_item_id, d.site_id, s.name AS "site_name?", d.object_id, o.name AS "object_name?",
                  d.responsible_id, r.name AS "responsible_name?", d.due_date, d.lat, d.lon,
                  rb.name AS "reported_by_name?", d.reported_at, d.closed_at, cb.name AS "closed_by_name?",
                  d.closing_note,
                  ARRAY(SELECT f.id FROM files f WHERE f.entity = 'deviation' AND f.entity_id = d.id
                         ORDER BY f.created_at) AS "image_ids!"
             FROM deviations d
             LEFT JOIN tasks t ON t.id = d.task_id
             LEFT JOIN sites s ON s.id = d.site_id
             LEFT JOIN objects o ON o.id = d.object_id
             LEFT JOIN users r ON r.id = d.responsible_id
             LEFT JOIN users rb ON rb.id = d.reported_by
             LEFT JOIN users cb ON cb.id = d.closed_by
            WHERE ($1::uuid IS NULL OR d.id = $1)
              AND ($2::text IS NULL OR d.status = $2)
              AND ($3::uuid IS NULL OR d.site_id = $3)
              AND ($4::uuid IS NULL OR d.task_id = $4)
              AND ($5 OR d.reported_by = $6 OR d.responsible_id = $6 OR t.assigned_to = $6)
            ORDER BY d.status, d.due_date NULLS LAST, d.reported_at DESC"#,
        f.id,
        f.status.map(|s| s.as_str()),
        f.site_id,
        f.task_id,
        f.scope != Scope::Mine,
        f.me,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            let status = DeviationStatus::from_db(&r.status)?;
            Ok(Deviation {
                can_close: status == DeviationStatus::Apen && (f.manage || r.responsible_id == Some(f.me)),
                id: r.id,
                title: r.title,
                description: r.description,
                severity: Severity::from_db(&r.severity)?,
                status,
                task_id: r.task_id,
                task_title: r.task_title,
                checklist_item_id: r.checklist_item_id,
                site_id: r.site_id,
                site_name: r.site_name,
                object_id: r.object_id,
                object_name: r.object_name,
                responsible_id: r.responsible_id,
                responsible_name: r.responsible_name,
                due_date: r.due_date,
                lat: r.lat,
                lon: r.lon,
                reported_by_name: r.reported_by_name,
                reported_at: r.reported_at,
                closed_at: r.closed_at,
                closed_by_name: r.closed_by_name,
                closing_note: r.closing_note,
                image_ids: r.image_ids,
            })
        })
        .collect()
}

pub(crate) async fn fetch_visible(tx: &mut Tx, ctx: &OrgContext, id: Uuid) -> AppResult<Deviation> {
    fetch(
        tx,
        Filter {
            id: Some(id),
            status: None,
            site_id: None,
            task_id: None,
            scope: scope(ctx.role)?,
            me: ctx.user.id,
            manage: ctx.role.can_manage(),
        },
    )
    .await?
    .pop()
    .ok_or(AppError::NotFound)
}

/// Avvik brukeren ser. Leverandører ser bare avvik de har meldt, har ansvar for eller som gjelder deres oppgaver.
#[utoipa::path(get, operation_id = "avvik_list", path = "/api/avvik", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Deviation]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Deviation>>> {
    let scope = scope(ctx.role)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(
        &mut tx,
        Filter {
            id: None,
            status: Some(q.status.unwrap_or(DeviationStatus::Apen)),
            site_id: q.site_id,
            task_id: q.task_id,
            scope,
            me: ctx.user.id,
            manage: ctx.role.can_manage(),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Meld et avvik. Trygt å sende flere ganger med samme id.
#[utoipa::path(post, operation_id = "avvik_create", path = "/api/avvik", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = NewDeviation,
    responses((status = 200, body = Deviation), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<NewDeviation>,
) -> AppResult<Json<Deviation>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::BadRequest("Skriv kort hva som er feil".into()));
    }
    if let (Some(lat), Some(lon)) = (input.lat, input.lon)
        && (!(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon))
    {
        return Err(AppError::BadRequest("Ugyldig posisjon".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    // Samme avvik sendt på nytt fra en telefon som mistet svaret.
    if let Ok(existing) = fetch_visible(&mut tx, &ctx, input.id).await {
        tx.commit().await?;
        return Ok(Json(existing));
    }
    let (mut site_id, mut object_id) = (input.site_id, input.object_id);
    if let Some(task_id) = input.task_id {
        let task = super::oppgaver::fetch_visible(&mut tx, &ctx, task_id)
            .await
            .map_err(|_| AppError::BadRequest("Fant ikke oppgaven".into()))?;
        site_id = site_id.or(task.site_id);
        object_id = object_id.or(task.object_id);
    }
    let site_id = check_place(&mut tx, site_id, object_id).await?;
    let now = Utc::now();
    let reported_at = input.reported_at.filter(|t| *t <= now).unwrap_or(now);
    let inserted = sqlx::query_scalar!(
        r#"INSERT INTO deviations (id, organization_id, title, description, severity, task_id, checklist_item_id,
                                   site_id, object_id, lat, lon, reported_by, reported_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           ON CONFLICT DO NOTHING
           RETURNING id"#,
        input.id,
        ctx.org_id,
        title,
        clean(input.description),
        input.severity.unwrap_or(Severity::Middels).as_str(),
        input.task_id,
        clean(input.checklist_item_id),
        site_id,
        object_id,
        input.lat,
        input.lon,
        ctx.user.id,
        reported_at,
    )
    .fetch_optional(&mut *tx)
    .await?;
    if inserted.is_none() {
        // Id-en er tatt, eller punktet i sjekklisten har allerede et avvik (laget da oppgaven ble fullført).
        return Err(AppError::Conflict("Avviket er allerede meldt".into()));
    }
    let created = fetch_visible(&mut tx, &ctx, input.id).await?;
    audit::record(
        &mut tx,
        ctx.audit("deviation.create", "deviation", input.id, None::<&()>, Some(&created)),
    )
    .await?;
    // Alvorlige avvik varsles til ledelsen med en gang. De andre ser de i oversikten.
    if created.severity == Severity::Hoy {
        let to = crate::push::managers(&mut tx, ctx.org_id, Some(ctx.user.id)).await?;
        crate::push::enqueue(
            &mut tx,
            ctx.org_id,
            &crate::push::Push {
                user_ids: to,
                title: "Alvorlig avvik".into(),
                body: with_place(&created.title, created.site_name.as_deref()),
                path: Some("/apne-avvik".into()),
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(created))
}

/// Endre et avvik: alvorlighet, ansvarlig og frist. Driftsleder eller den ansvarlige.
#[utoipa::path(put, operation_id = "avvik_update", path = "/api/avvik/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = DeviationUpdate,
    responses((status = 200, body = Deviation), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<DeviationUpdate>,
) -> AppResult<Json<Deviation>> {
    ctx.require_manager()?;
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::BadRequest("Avviket må ha en tittel".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_visible(&mut tx, &ctx, id).await?;
    check_staff_user(&mut tx, input.responsible_id).await?;
    sqlx::query!(
        r#"UPDATE deviations SET title = $2, description = $3, severity = $4, responsible_id = $5, due_date = $6
            WHERE id = $1"#,
        id,
        title,
        clean(input.description),
        input.severity.as_str(),
        input.responsible_id,
        input.due_date,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_visible(&mut tx, &ctx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("deviation.update", "deviation", id, Some(&before), Some(&after)),
    )
    .await?;
    // Ny ansvarlig får beskjed, med mindre de satte seg selv.
    if let Some(r) = after
        .responsible_id
        .filter(|r| Some(*r) != before.responsible_id && *r != ctx.user.id)
    {
        let mut body = with_place(&after.title, after.site_name.as_deref());
        if let Some(d) = after.due_date {
            body.push_str(&format!(" · frist {}", d.format("%d.%m")));
        }
        crate::push::enqueue(
            &mut tx,
            ctx.org_id,
            &crate::push::Push {
                user_ids: vec![r],
                title: "Avvik til deg".into(),
                body,
                path: Some("/apne-avvik".into()),
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(after))
}

fn with_place(title: &str, site: Option<&str>) -> String {
    match site {
        Some(s) => format!("{title} · {s}"),
        None => title.to_string(),
    }
}

/// Lukk et avvik når det er rettet. Driftsleder eller den ansvarlige.
#[utoipa::path(post, operation_id = "avvik_close", path = "/api/avvik/{id}/lukk", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = CloseInput,
    responses((status = 200, body = Deviation), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn close(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<CloseInput>,
) -> AppResult<Json<Deviation>> {
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_visible(&mut tx, &ctx, id).await?;
    if !ctx.role.can_manage() && before.responsible_id != Some(ctx.user.id) {
        return Err(AppError::Forbidden);
    }
    if before.status == DeviationStatus::Lukket {
        tx.commit().await?;
        return Ok(Json(before));
    }
    sqlx::query!(
        "UPDATE deviations SET status = 'lukket', closed_at = now(), closed_by = $2, closing_note = $3 WHERE id = $1",
        id,
        ctx.user.id,
        clean(input.note),
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_visible(&mut tx, &ctx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("deviation.close", "deviation", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}
