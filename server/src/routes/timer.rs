//! Timer (modulen «timer»): liste, rette og godkjenne. Timer fra brøyting lagres fra timeforslaget
//! etter turen (se `sesongdrift::timeforslag`).

use axum::{
    Json,
    extract::{Path, Query, State},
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
    kinds::{TimeStatus, TripActivity, clean},
    modules::Module,
};

#[derive(Serialize, ToSchema)]
pub struct TimeEntry {
    pub id: Uuid,
    pub user_id: Uuid,
    pub user_name: String,
    pub trip_id: Option<Uuid>,
    /// Oppgaven timen kom fra (tiden fra «Start» til «Ferdig»).
    pub task_id: Option<Uuid>,
    pub task_title: Option<String>,
    pub site_id: Option<Uuid>,
    pub site_name: Option<String>,
    pub customer_name: Option<String>,
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
    pub minutes: i64,
    pub note: Option<String>,
    /// Lønnsart (kode fra `/api/org/lonnsarter`). Tom = ordinær tid.
    pub wage_type_code: Option<String>,
    /// Brøyting, strøing osv. for timer fra en tur.
    pub activity: Option<TripActivity>,
    pub status: TimeStatus,
    pub approved_by_name: Option<String>,
    pub approved_at: Option<DateTime<Utc>>,
}

pub(crate) async fn fetch_entries(
    tx: &mut Tx,
    id: Option<Uuid>,
    trip_id: Option<Uuid>,
    user_id: Option<Uuid>,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
) -> AppResult<Vec<TimeEntry>> {
    let rows = sqlx::query!(
        r#"SELECT e.id, e.user_id, u.name AS user_name, e.trip_id, e.task_id, t.title AS "task_title?", e.site_id, s.name AS "site_name?",
                  c.name AS "customer_name?", e.started_at, e.ended_at, e.note, e.wage_type_code, e.activity, e.status,
                  a.name AS "approved_by_name?", e.approved_at
             FROM time_entries e
             JOIN users u ON u.id = e.user_id
             LEFT JOIN sites s ON s.id = e.site_id
             LEFT JOIN customers c ON c.id = s.customer_id
             LEFT JOIN users a ON a.id = e.approved_by
             LEFT JOIN tasks t ON t.id = e.task_id
            WHERE ($1::uuid IS NULL OR e.id = $1)
              AND ($2::uuid IS NULL OR e.trip_id = $2)
              AND ($3::uuid IS NULL OR e.user_id = $3)
              AND ($4::date IS NULL OR e.started_at >= ($4::date::timestamp AT TIME ZONE 'Europe/Oslo'))
              AND ($5::date IS NULL OR e.started_at < (($5::date + 1)::timestamp AT TIME ZONE 'Europe/Oslo'))
            ORDER BY e.started_at"#,
        id,
        trip_id,
        user_id,
        from,
        to,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(TimeEntry {
                id: r.id,
                user_id: r.user_id,
                user_name: r.user_name,
                trip_id: r.trip_id,
                task_id: r.task_id,
                task_title: r.task_title,
                site_id: r.site_id,
                site_name: r.site_name,
                customer_name: r.customer_name,
                minutes: ((r.ended_at - r.started_at).num_seconds() as f64 / 60.0).round() as i64,
                start: r.started_at,
                end: r.ended_at,
                note: r.note,
                wage_type_code: r.wage_type_code,
                activity: r.activity.as_deref().map(TripActivity::from_db).transpose()?,
                status: TimeStatus::from_db(&r.status)?,
                approved_by_name: r.approved_by_name,
                approved_at: r.approved_at,
            })
        })
        .collect()
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<TimeEntry> {
    fetch_entries(tx, Some(id), None, None, None, None)
        .await?
        .pop()
        .ok_or(AppError::NotFound)
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Fra og med dato (norsk tid).
    pub fra: Option<NaiveDate>,
    /// Til og med dato (norsk tid).
    pub til: Option<NaiveDate>,
    /// Bare for driftsleder: én bestemt ansatt.
    pub user_id: Option<Uuid>,
}

/// Timer i perioden. Feltarbeidere ser sine egne, driftsleder ser alle.
#[utoipa::path(get, operation_id = "timer_list", path = "/api/timer", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [TimeEntry]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<TimeEntry>>> {
    ctx.require_module(Module::Timer)?;
    ctx.require_staff()?;
    let user = if ctx.role.can_manage() {
        q.user_id
    } else {
        Some(ctx.user.id)
    };
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch_entries(&mut tx, None, None, user, q.fra, q.til).await?;
    tx.commit().await?;
    Ok(Json(list))
}

#[derive(Deserialize, ToSchema)]
pub struct TimeInput {
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
    pub site_id: Option<Uuid>,
    pub note: Option<String>,
    /// Lønnsart. Utelatt = uendret, tom tekst = ordinær tid.
    pub wage_type_code: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct NewTimeEntry {
    /// Lages av appen, så samme føring kan sendes flere ganger fra køen uten å bli dobbel.
    pub id: Option<Uuid>,
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
    pub site_id: Option<Uuid>,
    pub note: Option<String>,
    /// Lønnsart (kode fra `/api/org/lonnsarter`). Utelatt = ordinær tid.
    pub wage_type_code: Option<String>,
}

/// Før timer for hånd, f.eks. arbeid som ikke er en oppgave eller tur. Alltid for den innloggede.
#[utoipa::path(post, operation_id = "timer_create", path = "/api/timer", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = NewTimeEntry,
    responses((status = 200, body = TimeEntry), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<NewTimeEntry>,
) -> AppResult<Json<TimeEntry>> {
    ctx.require_module(Module::Timer)?;
    if !ctx.role.can_drive() {
        return Err(AppError::Forbidden);
    }
    if input.end <= input.start {
        return Err(AppError::BadRequest("Sluttid må være etter starttid".into()));
    }
    if input.end - input.start > chrono::Duration::hours(24) {
        return Err(AppError::BadRequest("En føring kan være høyst 24 timer".into()));
    }
    if input.end > Utc::now() + chrono::Duration::hours(1) {
        return Err(AppError::BadRequest("Timer kan ikke føres fram i tid".into()));
    }
    let id = input.id.unwrap_or_else(Uuid::new_v4);
    let mut tx = ctx.begin(&state.pool).await?;
    let wage = clean(input.wage_type_code);
    crate::routes::lonn::check_code(&mut tx, wage.as_deref()).await?;
    let ny = sqlx::query_scalar!(
        r#"INSERT INTO time_entries (id, organization_id, user_id, site_id, started_at, ended_at, note, wage_type_code)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO NOTHING
           RETURNING id"#,
        id,
        ctx.org_id,
        ctx.user.id,
        input.site_id,
        input.start,
        input.end,
        clean(input.note),
        wage,
    )
    .fetch_optional(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    // Sendt på nytt fra køen: svar med det som er lagret, men aldri en annens føring.
    if after.user_id != ctx.user.id {
        return Err(AppError::Conflict("Id-en er i bruk".into()));
    }
    if ny.is_some() {
        audit::record(
            &mut tx,
            ctx.audit("time.create", "time_entry", id, None::<&TimeEntry>, Some(&after)),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(after))
}

/// Rett en timeføring. Egne timer kan rettes til de er godkjent; driftsleder kan rette alle.
#[utoipa::path(put, operation_id = "timer_update", path = "/api/timer/{id}", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = TimeInput,
    responses((status = 200, body = TimeEntry), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody),
              (status = 409, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<TimeInput>,
) -> AppResult<Json<TimeEntry>> {
    ctx.require_module(Module::Timer)?;
    if input.end <= input.start {
        return Err(AppError::BadRequest("Sluttid må være etter starttid".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    let manager = ctx.role.can_manage();
    if before.user_id != ctx.user.id && !manager {
        return Err(AppError::NotFound);
    }
    if before.status == TimeStatus::Godkjent && !manager {
        return Err(AppError::Conflict(
            "Timen er godkjent og kan bare rettes av driftsleder".into(),
        ));
    }
    let wage = match input.wage_type_code {
        None => before.wage_type_code.clone(),
        Some(code) => clean(Some(code)),
    };
    if wage != before.wage_type_code {
        crate::routes::lonn::check_code(&mut tx, wage.as_deref()).await?;
    }
    sqlx::query!(
        "UPDATE time_entries SET started_at = $2, ended_at = $3, site_id = $4, note = $5, wage_type_code = $6 WHERE id = $1",
        id,
        input.start,
        input.end,
        input.site_id,
        clean(input.note),
        wage,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("time.update", "time_entry", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Godkjenn en timeføring. Bare driftsleder og administrator.
#[utoipa::path(post, operation_id = "timer_approve", path = "/api/timer/{id}/godkjenn", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = TimeEntry), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn approve(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<TimeEntry>> {
    ctx.require_module(Module::Timer)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!(
        r#"UPDATE time_entries SET status = 'godkjent', approved_by = $2, approved_at = now()
            WHERE id = $1 AND status <> 'godkjent'"#,
        id,
        ctx.user.id,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("time.approve", "time_entry", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Angrer en godkjenning, f.eks. når driftsleder godkjente ved en feil. Timen kan da rettes igjen.
#[utoipa::path(delete, operation_id = "timer_unapprove", path = "/api/timer/{id}/godkjenn", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = TimeEntry), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn unapprove(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<TimeEntry>> {
    ctx.require_module(Module::Timer)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!(
        r#"UPDATE time_entries SET status = 'lagret', approved_by = NULL, approved_at = NULL
            WHERE id = $1 AND status = 'godkjent'"#,
        id,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("time.unapprove", "time_entry", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}
