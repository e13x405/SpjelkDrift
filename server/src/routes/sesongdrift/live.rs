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
    kinds::TripActivity,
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
    /// Så lenge har bilen vært innenfor 30 m av siste posisjon. Appen sender et punkt i minuttet også når
    /// den står, så en gammel `position_at` betyr at vi ikke har hørt fra telefonen, ikke at bilen står.
    pub still_since: Option<DateTime<Utc>>,
    /// Steder som er ferdige eller besøkt.
    pub done: i64,
    /// Steder på ruten.
    pub total: i64,
    /// Det sjåføren gjør nå (brøyting, strøing osv.).
    pub activity: Option<TripActivity>,
}

/// Turer som pågår nå (startet siste døgn).
#[utoipa::path(get, operation_id = "sesongdrift_live", path = "/api/sesongdrift/live", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [LiveTrip]), (status = 403, body = ErrorBody)))]
pub async fn live(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<LiveTrip>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let rows = sqlx::query!(
        r#"SELECT t.id AS trip_id, t.user_id, u.name AS user_name, t.route_id, r.name AS "route_name?", t.started_at,
                  ST_Y(t.last_position) AS lat, ST_X(t.last_position) AS lon, t.last_position_at AS position_at,
                  (SELECT min(p.recorded_at) FROM trip_points p
                    WHERE p.trip_id = t.id
                      AND p.recorded_at > COALESCE(
                          (SELECT max(q.recorded_at) FROM trip_points q
                            WHERE q.trip_id = t.id
                              AND NOT ST_DWithin(q.position::geography, t.last_position::geography, 30)),
                          '-infinity')) AS still_since,
                  (SELECT count(*) FROM site_visits v
                    WHERE v.trip_id = t.id
                      AND (v.status = 'ferdig' OR (v.status IS NULL AND v.arrived_at IS NOT NULL))) AS "done!",
                  (SELECT count(*) FROM route_sites rs WHERE rs.route_id = t.route_id) AS "total!",
                  (SELECT a.activity FROM trip_activities a WHERE a.trip_id = t.id
                    ORDER BY a.started_at DESC LIMIT 1) AS activity
             FROM trips t
             JOIN users u ON u.id = t.user_id
             LEFT JOIN routes r ON r.id = t.route_id
            WHERE t.ended_at IS NULL AND t.started_at > now() - interval '24 hours'
            ORDER BY t.started_at"#,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let trips = rows
        .into_iter()
        .map(|r| {
            Ok(LiveTrip {
                trip_id: r.trip_id,
                user_id: r.user_id,
                user_name: r.user_name,
                route_id: r.route_id,
                route_name: r.route_name,
                started_at: r.started_at,
                lat: r.lat,
                lon: r.lon,
                position_at: r.position_at,
                still_since: r.still_since,
                done: r.done,
                total: r.total,
                activity: r.activity.as_deref().map(TripActivity::from_db).transpose()?,
            })
        })
        .collect::<AppResult<Vec<_>>>()?;
    Ok(Json(trips))
}
