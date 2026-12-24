//! Hjelp en kollega: se hvem som er ute, spør om å få hjelpe, og la kollegaen svare.

use axum::{
    Json,
    extract::{Path, State},
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    kinds::TripActivity,
    modules::Module,
    push,
};

#[derive(Serialize, ToSchema)]
pub struct Colleague {
    pub trip_id: Uuid,
    pub user_id: Uuid,
    pub user_name: String,
    pub route_id: Uuid,
    pub route_name: String,
    /// Steder på ruten ingen har gjort eller vært innom.
    pub remaining: i64,
    pub total: i64,
    /// Det kollegaen gjør på turen. Hjelperen gjør det samme, så de har de samme stedene.
    pub activity: Option<TripActivity>,
    /// Din forespørsel til denne turen: venter, godtatt eller avslatt.
    pub request: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct HelpRequest {
    pub id: Uuid,
    pub user_name: String,
}

#[derive(Serialize, ToSchema)]
pub struct Help {
    /// Andre som kjører en rute nå.
    pub colleagues: Vec<Colleague>,
    /// Kolleger som venter på svar om å få hjelpe deg.
    pub requests: Vec<HelpRequest>,
}

/// Hvem som er ute nå, og hvem som vil hjelpe deg.
#[utoipa::path(get, operation_id = "hjelp_oversikt", path = "/api/sesongdrift/hjelp", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = Help), (status = 403, body = ErrorBody)))]
pub async fn overview(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Help>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_driver()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let colleagues = sqlx::query!(
        r#"SELECT t.id AS trip_id, t.user_id, u.name AS user_name, r.id AS route_id, r.name AS route_name,
                  (SELECT count(*) FROM trip_route_sites rs WHERE rs.trip_id = t.id
                      AND NOT EXISTS (SELECT 1 FROM site_visits v JOIN trips g ON g.id = v.trip_id
                                       WHERE v.site_id = rs.site_id AND (g.id = t.id OR g.helps_trip_id = t.id)
                                         AND (v.status IS NOT NULL OR v.arrived_at IS NOT NULL))) AS "remaining!",
                  (SELECT count(*) FROM trip_route_sites rs WHERE rs.trip_id = t.id) AS "total!",
                  (SELECT a.activity FROM trip_activities a WHERE a.trip_id = t.id
                    ORDER BY a.started_at DESC LIMIT 1) AS activity,
                  (SELECT h.status FROM trip_helpers h WHERE h.trip_id = t.id AND h.user_id = $1) AS request
             FROM trips t
             JOIN users u ON u.id = t.user_id
             JOIN routes r ON r.id = t.route_id
            WHERE t.ended_at IS NULL AND t.started_at > now() - interval '24 hours'
              AND t.helps_trip_id IS NULL AND t.user_id <> $1
            ORDER BY u.name"#,
        ctx.user.id,
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|r| {
        Ok(Colleague {
            trip_id: r.trip_id,
            user_id: r.user_id,
            user_name: r.user_name,
            route_id: r.route_id,
            route_name: r.route_name,
            remaining: r.remaining,
            total: r.total,
            activity: r.activity.as_deref().map(TripActivity::from_db).transpose()?,
            request: r.request,
        })
    })
    .collect::<AppResult<Vec<_>>>()?;
    let requests = sqlx::query_as!(
        HelpRequest,
        r#"SELECT h.id, u.name AS user_name
             FROM trip_helpers h
             JOIN trips t ON t.id = h.trip_id
             JOIN users u ON u.id = h.user_id
            WHERE t.user_id = $1 AND t.ended_at IS NULL AND h.status = 'venter'
            ORDER BY h.created_at"#,
        ctx.user.id,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(Help { colleagues, requests }))
}

/// Spør om å få hjelpe på turen til en kollega.
#[utoipa::path(post, operation_id = "hjelp_spor", path = "/api/sesongdrift/turer/{id}/hjelp", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn ask(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(trip_id): Path<Uuid>,
) -> AppResult<axum::http::StatusCode> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_driver()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let host = sqlx::query_scalar!(
        "SELECT user_id FROM trips WHERE id = $1 AND ended_at IS NULL AND route_id IS NOT NULL AND user_id <> $2",
        trip_id,
        ctx.user.id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    // Spør man igjen mens det venter eller etter et ja, skjer det ingenting.
    let asked = sqlx::query_scalar!(
        r#"INSERT INTO trip_helpers (organization_id, trip_id, user_id) VALUES ($1, $2, $3)
           ON CONFLICT (trip_id, user_id) DO UPDATE SET status = 'venter', created_at = now()
             WHERE trip_helpers.status = 'avslatt'
           RETURNING id"#,
        ctx.org_id,
        trip_id,
        ctx.user.id,
    )
    .fetch_optional(&mut *tx)
    .await?;
    if let Some(id) = asked {
        let after = json!({ "trip_id": trip_id });
        audit::record(
            &mut tx,
            ctx.audit("trip.help_ask", "trip_helper", id, None::<&()>, Some(&after)),
        )
        .await?;
        push::enqueue(
            &mut tx,
            ctx.org_id,
            &push::Push {
                user_ids: vec![host],
                title: "Hjelp på ruta?".into(),
                body: format!("{} vil hjelpe deg", ctx.user.name),
                path: Some("/tur".into()),
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

#[derive(Deserialize, ToSchema)]
pub struct HelpAnswer {
    pub accept: bool,
}

/// Svar ja eller nei til en kollega som vil hjelpe.
#[utoipa::path(put, operation_id = "hjelp_svar", path = "/api/sesongdrift/hjelp/{id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = HelpAnswer,
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn answer(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<HelpAnswer>,
) -> AppResult<axum::http::StatusCode> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_driver()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let status = if input.accept { "godtatt" } else { "avslatt" };
    let helper = sqlx::query_scalar!(
        r#"UPDATE trip_helpers h SET status = $3
             FROM trips t
            WHERE h.id = $1 AND t.id = h.trip_id AND t.user_id = $2
        RETURNING h.user_id"#,
        id,
        ctx.user.id,
        status,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let after = json!({ "status": status });
    audit::record(
        &mut tx,
        ctx.audit("trip.help_answer", "trip_helper", id, None::<&()>, Some(&after)),
    )
    .await?;
    push::enqueue(
        &mut tx,
        ctx.org_id,
        &push::Push {
            user_ids: vec![helper],
            title: if input.accept {
                "Du kan hjelpe til".into()
            } else {
                "Ikke nå".into()
            },
            body: if input.accept {
                format!("{} sa ja", ctx.user.name)
            } else {
                format!("{} klarer resten selv", ctx.user.name)
            },
            path: Some("/kolleger".into()),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}
