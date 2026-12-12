//! Live-oversikt for driftsleder: turer som pågår, med siste posisjon og fremdrift.
//! Web-appen spør hvert 10.–15. sekund. Ingen websockets å drifte.

use axum::{Json, extract::State};
use chrono::{DateTime, Utc};
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppResult, ErrorBody},
    modules::Module,
};

#[derive(Serialize, ToSchema)]
pub struct LiveTrip {
    pub trip_id: Uuid,
    pub user_id: Uuid,
    pub user_name: String,
    pub route_id: Option<Uuid>,
    pub route_name: Option<String>,
    pub started_at: DateTime<Utc>,
    /// Siste kjente posisjon. Null før første punkt er mottatt.
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub position_at: Option<DateTime<Utc>>,
    /// Steder som er ferdige eller besøkt.
    pub done: i64,
    /// Steder på ruten.
    pub total: i64,
}

/// Turer som pågår nå (startet siste døgn).
#[utoipa::path(get, operation_id = "sesongdrift_live", path = "/api/sesongdrift/live", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [LiveTrip]), (status = 403, body = ErrorBody)))]
pub async fn live(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<LiveTrip>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let rows = sqlx::query_as!(
        LiveTrip,
        r#"SELECT t.id AS trip_id, t.user_id, u.name AS user_name, t.route_id, r.name AS "route_name?", t.started_at,
                  ST_Y(t.last_position) AS lat, ST_X(t.last_position) AS lon, t.last_position_at AS position_at,
                  (SELECT count(*) FROM site_visits v
                    WHERE v.trip_id = t.id
                      AND (v.status = 'ferdig' OR (v.status IS NULL AND v.arrived_at IS NOT NULL))) AS "done!",
                  (SELECT count(*) FROM route_sites rs WHERE rs.route_id = t.route_id) AS "total!"
             FROM trips t
             JOIN users u ON u.id = t.user_id
             LEFT JOIN routes r ON r.id = t.route_id
            WHERE t.ended_at IS NULL AND t.started_at > now() - interval '24 hours'
            ORDER BY t.started_at"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows))
}
