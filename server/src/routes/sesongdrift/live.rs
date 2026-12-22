//! Live-oversikt for driftsleder: turer som pågår, med siste posisjon, hva som gjenstår og om turen ligger
//! bak vanlig tid. Web-appen spør hvert 10.–15. sekund. Ingen websockets å drifte.
//!
//! Det finnes ingen avtalt frist for en rute. «Forsinket» er derfor regnet mot rutas egen historikk: hvor lang
//! tid den vanligvis tar, og hvor mye av den som er kjørt. Uten nok historikk sier vi ingenting.

use std::collections::HashMap;

use axum::{Json, extract::State};
use chrono::{DateTime, Duration, Utc};
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppResult, ErrorBody},
    kinds::{SkipReason, StopStatus, TripActivity},
    modules::Module,
};

/// Appen sender minst ett punkt i minuttet. Er det siste eldre enn dette, vet vi ikke hvor bilen er nå.
const FRESH_POSITION_MIN: i64 = 3;
/// Uten kontakt så lenge vet vi ikke hvor mye som er gjort, og anslår ikke noe.
const LOST_CONTACT_MIN: i64 = 15;
/// Turen er forsinket når den ligger så mye bak vanlig tid: minst et kvarter og minst 15 % av turen.
const DELAY_MIN: f64 = 15.0;
const DELAY_SHARE: f64 = 0.15;

#[derive(Serialize, ToSchema)]
pub struct LiveStop {
    pub site_id: Uuid,
    pub name: String,
    pub lat: f64,
    pub lon: f64,
    /// Det en kollega på samme rute har markert, teller også.
    pub status: StopStatus,
    pub skip_reason: Option<SkipReason>,
    /// Bilen er på stedet nå.
    pub here: bool,
}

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
    /// Steder på ruten som er ferdige eller besøkt. Uten rute: steder besøkt på turen.
    pub done: i64,
    /// Steder på ruten som er hoppet over.
    pub skipped: i64,
    /// Steder på ruten.
    pub total: i64,
    /// Det sjåføren gjør nå (brøyting, strøing osv.).
    pub activity: Option<TripActivity>,
    /// Turen til kollegaen denne sjåføren hjelper, på samme rute.
    pub helps_trip_id: Option<Uuid>,
    /// Rutens steder i kjørerekkefølge, og deretter steder besøkt utenom ruten.
    pub stops: Vec<LiveStop>,
    /// Så lang tid ruten vanligvis tar, i minutter: medianen av de siste turene. Null med færre enn tre turer.
    pub typical_minutes: Option<i32>,
    /// Når ruten ventes ferdig med vanlig tempo på det som gjenstår. Null når vi ikke har nok å regne med.
    pub expected_end: Option<DateTime<Utc>>,
    /// Minutter bak (positivt) eller foran (negativt) vanlig tid.
    pub delay_minutes: Option<i32>,
    /// Så langt bak vanlig tid at det er verdt å se på.
    pub delayed: bool,
}

struct Estimate {
    expected_end: DateTime<Utc>,
    delay: f64,
}

/// Anslår når turen er ferdig. `stops` er (vanlig tid på stedet i minutter, hvor stor del som gjenstår).
/// Tiden på stedene brukes til å vekte dem, så en stor parkeringsplass teller mer enn en gårdsplass.
/// Steder uten kjent tid teller som snittet av de andre. Null når alt er gjort.
fn estimate(
    started_at: DateTime<Utc>,
    now: DateTime<Utc>,
    typical: f64,
    stops: &[(Option<f64>, f64)],
) -> Option<Estimate> {
    let known: Vec<f64> = stops.iter().filter_map(|s| s.0).collect();
    let mean = if known.is_empty() {
        1.0
    } else {
        known.iter().sum::<f64>() / known.len() as f64
    };
    let total: f64 = stops.iter().map(|s| s.0.unwrap_or(mean)).sum();
    let left: f64 = stops.iter().map(|s| s.0.unwrap_or(mean) * s.1).sum();
    if total <= 0.0 || left <= 0.0 {
        return None;
    }
    let left_minutes = typical * left / total;
    let elapsed = (now - started_at).num_seconds() as f64 / 60.0;
    Some(Estimate {
        expected_end: now + Duration::seconds((left_minutes * 60.0) as i64),
        delay: elapsed + left_minutes - typical,
    })
}

fn is_delayed(delay: f64, typical: f64) -> bool {
    delay >= DELAY_MIN.max(typical * DELAY_SHARE)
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
                  t.helps_trip_id,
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
    let route_ids: Vec<Uuid> = rows.iter().filter_map(|r| r.route_id).collect();
    let trip_ids: Vec<Uuid> = rows.iter().map(|r| r.trip_id).collect();
    // Rutens steder med vanlig tid: satt for hånd, ellers typisk tid fra turene (som i ruteeditoren).
    let mut route_sites: HashMap<Uuid, HashMap<Uuid, Option<f64>>> = HashMap::new();
    for r in sqlx::query!(
        r#"SELECT rs.route_id, rs.site_id, COALESCE(s.plan_minutes::float8, tt.typical) AS minutes
             FROM route_sites rs
             JOIN sites s ON s.id = rs.site_id
             LEFT JOIN LATERAL (
                 SELECT CASE WHEN count(*) >= 2 THEN percentile_cont(0.5) WITHIN GROUP (ORDER BY x.sek) / 60.0 END AS typical
                   FROM (SELECT EXTRACT(EPOCH FROM (COALESCE(v.left_at, v.status_at) - v.arrived_at))::float8 AS sek
                           FROM site_visits v
                          WHERE v.site_id = s.id AND v.status = 'ferdig' AND v.arrived_at IS NOT NULL
                            AND COALESCE(v.left_at, v.status_at) - v.arrived_at BETWEEN interval '1 minute' AND interval '6 hours'
                          ORDER BY v.arrived_at DESC
                          LIMIT 10) x
             ) tt ON true
            WHERE rs.route_id = ANY($1)"#,
        &route_ids,
    )
    .fetch_all(&mut *tx)
    .await?
    {
        route_sites.entry(r.route_id).or_default().insert(r.site_id, r.minutes);
    }
    // Så lang tid ruten vanligvis tar, fra start til siste sted er ferdig: medianen av de ti siste turene der minst
    // 80 % av dagens steder ble kjørt, med samme aktivitet og uten hjelp fra en kollega.
    // Siste sted brukes i stedet for `ended_at`, for en glemt tur kan være avsluttet lenge etterpå.
    let typical: HashMap<Uuid, f64> = sqlx::query!(
        r#"SELECT t.id, x.minutes AS "minutes!"
             FROM trips t
             JOIN LATERAL (
                 SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY y.minutes) AS minutes, count(*) AS n
                   FROM (SELECT EXTRACT(EPOCH FROM (max(GREATEST(v.left_at, v.status_at)) - p.started_at))::float8 / 60 AS minutes
                           FROM trips p
                           JOIN site_visits v ON v.trip_id = p.id
                           JOIN route_sites rs ON rs.route_id = p.route_id AND rs.site_id = v.site_id
                          WHERE p.route_id = t.route_id AND p.ended_at IS NOT NULL AND p.started_at < t.started_at
                            AND p.helps_trip_id IS NULL
                            AND NOT EXISTS (SELECT 1 FROM trips h WHERE h.helps_trip_id = p.id)
                            AND (SELECT a.activity FROM trip_activities a WHERE a.trip_id = p.id ORDER BY a.started_at LIMIT 1)
                                IS NOT DISTINCT FROM
                                (SELECT a.activity FROM trip_activities a WHERE a.trip_id = t.id ORDER BY a.started_at LIMIT 1)
                          GROUP BY p.id
                         HAVING count(*) * 5 >= 4 * (SELECT count(*) FROM route_sites a WHERE a.route_id = t.route_id)
                          ORDER BY p.started_at DESC
                          LIMIT 10) y
                  WHERE y.minutes BETWEEN 5 AND 960
             ) x ON x.n >= 3
            WHERE t.id = ANY($1) AND t.helps_trip_id IS NULL"#,
        &trip_ids,
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|r| (r.id, r.minutes))
    .collect();

    let now = Utc::now();
    let mut trips = Vec::with_capacity(rows.len());
    for r in rows {
        let stops = super::turer::stops(&mut tx, r.trip_id, r.route_id).await?;
        let on_route = r.route_id.and_then(|id| route_sites.get(&id));
        let fresh = r
            .position_at
            .is_some_and(|p| now - p < Duration::minutes(FRESH_POSITION_MIN));
        let (mut done, mut skipped) = (0, 0);
        let mut left: Vec<(Option<f64>, f64)> = Vec::new();
        let mut live_stops = Vec::with_capacity(stops.len());
        for s in stops {
            let here = fresh && s.status == StopStatus::Besokt && s.left_at.is_some() && s.left_at >= r.position_at;
            // Med rute teller bare rutens steder, så framdriften aldri går over 100 %.
            let minutes = on_route.and_then(|m| m.get(&s.site_id)).copied();
            if minutes.is_some() || r.route_id.is_none() {
                match s.status {
                    StopStatus::HoppetOver => skipped += 1,
                    StopStatus::Venter => {}
                    _ if here => {}
                    StopStatus::Ferdig | StopStatus::Besokt => done += 1,
                }
            }
            if let Some(minutes) = minutes {
                let share = match s.status {
                    StopStatus::Venter => 1.0,
                    _ if here => match (minutes, s.arrived_at) {
                        (Some(m), Some(a)) if m > 0.0 => (1.0 - (now - a).num_seconds() as f64 / 60.0 / m).max(0.0),
                        _ => 0.5,
                    },
                    _ => 0.0,
                };
                left.push((minutes, share));
            }
            live_stops.push(LiveStop {
                site_id: s.site_id,
                name: s.name,
                lat: s.lat,
                lon: s.lon,
                status: s.status,
                skip_reason: s.skip_reason,
                here,
            });
        }
        let typical = typical.get(&r.trip_id).copied();
        let in_contact = r
            .position_at
            .is_some_and(|p| now - p < Duration::minutes(LOST_CONTACT_MIN));
        let est = typical
            .filter(|_| in_contact)
            .and_then(|t| estimate(r.started_at, now, t, &left));
        trips.push(LiveTrip {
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
            done,
            skipped,
            total: on_route.map_or(0, |m| m.len() as i64),
            activity: r.activity.as_deref().map(TripActivity::from_db).transpose()?,
            helps_trip_id: r.helps_trip_id,
            stops: live_stops,
            typical_minutes: typical.map(|t| t.round() as i32),
            expected_end: est.as_ref().map(|e| e.expected_end),
            delay_minutes: est.as_ref().map(|e| e.delay.round() as i32),
            delayed: est.as_ref().zip(typical).is_some_and(|(e, t)| is_delayed(e.delay, t)),
        });
    }
    tx.commit().await?;
    Ok(Json(trips))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(minutes: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(1_800_000_000 + minutes * 60, 0).unwrap()
    }

    #[test]
    fn on_time_when_progress_matches_usual_pace() {
        // Halvparten av en rute på 60 minutter er gjort etter 30.
        let e = estimate(at(0), at(30), 60.0, &[(Some(10.0), 0.0), (Some(10.0), 1.0)]).unwrap();
        assert_eq!(e.expected_end, at(60));
        assert!(!is_delayed(e.delay, 60.0));
    }

    #[test]
    fn behind_when_little_is_done() {
        let e = estimate(at(0), at(50), 60.0, &[(Some(10.0), 0.0), (Some(10.0), 1.0)]).unwrap();
        assert_eq!(e.expected_end, at(80));
        assert!(is_delayed(e.delay, 60.0));
        // På en lang tur er 20 minutter ikke verdt å mase om.
        assert!(!is_delayed(e.delay, 240.0));
    }

    #[test]
    fn large_sites_count_more_and_unknown_as_average() {
        let e = estimate(at(0), at(0), 60.0, &[(Some(30.0), 0.0), (Some(10.0), 1.0), (None, 1.0)]).unwrap();
        // 10 + 20 av 60 gjenstår.
        assert_eq!(e.expected_end, at(30));
    }

    #[test]
    fn nothing_to_say_when_all_is_done() {
        assert!(estimate(at(0), at(90), 60.0, &[(Some(10.0), 0.0)]).is_none());
        assert!(estimate(at(0), at(90), 60.0, &[]).is_none());
    }
}
