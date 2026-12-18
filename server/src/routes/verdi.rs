//! «Det dere har fått gjort»: tall til «I dag» som viser lederen hva appen har spart dem for, og lista over
//! kontrollrapporter på tvers av steder. Alt leses fra tabellene som finnes.

use axum::{
    Json,
    extract::{Query, State},
};
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::kjerne::{Scope, scope};
use super::sesongdrift::signering::oslo_today;
use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
};

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PeriodQuery {
    /// Fra og med dato (norsk tid). Standard: 1. i denne måneden.
    pub fra: Option<NaiveDate>,
    /// Til og med dato (norsk tid). Standard: i dag.
    pub til: Option<NaiveDate>,
}

fn period(q: &PeriodQuery) -> AppResult<(NaiveDate, NaiveDate)> {
    let til = q.til.unwrap_or_else(oslo_today);
    let fra = q
        .fra
        .unwrap_or_else(|| NaiveDate::from_ymd_opt(til.year(), til.month(), 1).unwrap_or(til));
    if til < fra {
        return Err(AppError::BadRequest("Til-dato er før fra-dato".into()));
    }
    if (til - fra).num_days() > 731 {
        return Err(AppError::BadRequest("Perioden kan være høyst to år".into()));
    }
    Ok((fra, til))
}

/// Det som er gjort i perioden.
#[derive(Serialize, ToSchema)]
pub struct DoneFigures {
    /// Avsluttede kontrollrunder.
    pub controls_done: i64,
    /// Enheter kontrollert i de rundene.
    pub units_checked: i64,
    pub deviations_closed: i64,
    pub tasks_done: i64,
    /// Timer med godkjenning.
    pub hours_approved: f64,
    /// Timer som venter på godkjenning.
    pub hours_waiting: f64,
}

#[utoipa::path(get, operation_id = "verdi_get", path = "/api/verdi", tag = "rapport",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), PeriodQuery),
    responses((status = 200, body = DoneFigures), (status = 403, body = ErrorBody)))]
pub async fn get(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<PeriodQuery>,
) -> AppResult<Json<DoneFigures>> {
    if !matches!(scope(ctx.role)?, Scope::All) {
        return Err(AppError::Forbidden);
    }
    let (fra, til) = period(&q)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let r = sqlx::query!(
        r#"SELECT
             (SELECT count(*) FROM control_rounds
               WHERE finished_at IS NOT NULL
                 AND (finished_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2) AS "controls_done!",
             (SELECT count(*) FROM object_checks c JOIN control_rounds r ON r.id = c.round_id
               WHERE r.finished_at IS NOT NULL
                 AND (r.finished_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2) AS "units_checked!",
             (SELECT count(*) FROM deviations
               WHERE status = 'lukket'
                 AND (closed_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2) AS "deviations_closed!",
             (SELECT count(*) FROM tasks
               WHERE status = 'utfort'
                 AND (completed_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2) AS "tasks_done!",
             COALESCE((SELECT sum(EXTRACT(EPOCH FROM ended_at - started_at)) / 3600 FROM time_entries
               WHERE status = 'godkjent'
                 AND (started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2), 0)::float8 AS "hours_approved!",
             COALESCE((SELECT sum(EXTRACT(EPOCH FROM ended_at - started_at)) / 3600 FROM time_entries
               WHERE status <> 'godkjent'
                 AND (started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2), 0)::float8 AS "hours_waiting!""#,
        fra,
        til,
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    let rund = |t: f64| (t * 10.0).round() / 10.0;
    Ok(Json(DoneFigures {
        controls_done: r.controls_done,
        units_checked: r.units_checked,
        deviations_closed: r.deviations_closed,
        tasks_done: r.tasks_done,
        hours_approved: rund(r.hours_approved),
        hours_waiting: rund(r.hours_waiting),
    }))
}

/// En kontrollrapport i lista på tvers av steder.
#[derive(Serialize, ToSchema)]
pub struct ControlReport {
    pub round_id: Uuid,
    pub site_id: Uuid,
    pub site_name: String,
    pub customer_name: Option<String>,
    pub customer_email: Option<String>,
    pub started_at: DateTime<Utc>,
    pub finished_at: Option<DateTime<Utc>>,
    pub checked: i64,
    /// Punkter som fortsatt må følges opp fra runden.
    pub deviations: i64,
}

/// Kontrollrapportene i perioden, nyeste først (høyst 200). Bare runder med kontrollerte enheter.
#[utoipa::path(get, operation_id = "kontrollrapporter_list", path = "/api/kontrollrapporter", tag = "rapport",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), PeriodQuery),
    responses((status = 200, body = Vec<ControlReport>), (status = 403, body = ErrorBody)))]
pub async fn control_reports(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<PeriodQuery>,
) -> AppResult<Json<Vec<ControlReport>>> {
    if !matches!(scope(ctx.role)?, Scope::All) {
        return Err(AppError::Forbidden);
    }
    let (fra, til) = period(&q)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let rows = sqlx::query!(
        r#"SELECT r.id, r.site_id, s.name AS site_name, c.name AS "customer_name?", c.email AS "customer_email?", r.started_at, r.finished_at,
                  (SELECT count(*) FROM object_checks k WHERE k.round_id = r.id) AS "checked!",
                  (SELECT count(*) FROM object_checks k, jsonb_array_elements(k.answers) a
                    WHERE k.round_id = r.id AND (a->>'fixed')::boolean IS NOT TRUE) AS "deviations!"
             FROM control_rounds r
             JOIN sites s ON s.id = r.site_id
             LEFT JOIN customers c ON c.id = s.customer_id
            WHERE (r.started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2
              AND EXISTS (SELECT 1 FROM object_checks k WHERE k.round_id = r.id)
            ORDER BY r.started_at DESC
            LIMIT 200"#,
        fra,
        til,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(
        rows.into_iter()
            .map(|r| ControlReport {
                round_id: r.id,
                site_id: r.site_id,
                site_name: r.site_name,
                customer_name: r.customer_name,
                customer_email: r.customer_email,
                started_at: r.started_at,
                finished_at: r.finished_at,
                checked: r.checked,
                deviations: r.deviations,
            })
            .collect(),
    ))
}
