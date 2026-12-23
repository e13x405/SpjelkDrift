//! Når GPS-en og sjåføren ikke er enige om et sted på en avsluttet tur («Bør sjekkes» i Turlogg).
//!
//! GPS-en bommer og faller ut, og sjåføren kan gjøre jobben til fots. Derfor sier vi bare at noe bør sjekkes når
//! sporet er godt nok til å vite det:
//! - Et sted er markert ferdig uten at bilen har vært i nærheten. Kan bilen ha rukket dit mens GPS-en var borte,
//!   sier vi at GPS-en mangler i stedet.
//! - Bilen sto på stedet, men verken sjåføren eller en kollega har markert det. Forbikjøring teller ikke.
//!
//! Regnes ut fra GPS-punktene, så det forsvinner når de slettes. Punkter som kommer sent, retter svaret av seg selv.

use std::collections::HashMap;

use uuid::Uuid;

use super::turer::VISIT_MAX_ACCURACY_M;
use crate::{db::Tx, error::AppResult, jobs::GPS_RETENTION_DAYS, kinds::StopCheck};

/// Så langt utenfor stedets radius (m) kan bilen være uten at vi reagerer. Punktet i kartet er ofte satt litt feil.
const NEAR_MARGIN_M: f64 = 50.0;
/// Appen lagrer minst ett punkt i minuttet, så lengre opphold enn dette er et hull. Gjelder også Turlogg og turrapporten.
pub(super) const GAP_S: f64 = 75.0;
/// Hull der bilen har flyttet seg mer enn dette (m): vi vet ikke hvor den kjørte.
pub(super) const GAP_MOVED_M: f64 = 100.0;
/// Raskere enn dette (m/s, 90 km/t) regner vi ikke med at bilen kjørte mens GPS-en var borte.
const MAX_SPEED_MPS: f64 = 25.0;
/// Kortere opphold enn dette er forbikjøring. Samme grense som i sjåførappen.
pub(super) const MIN_STAY_S: f64 = 60.0;

/// Stedene på turene der noe ikke stemmer, eller der GPS-en manglet. Nøkkelen er (tur, sted).
pub(crate) async fn load(tx: &mut Tx, trip_ids: &[Uuid]) -> AppResult<HashMap<(Uuid, Uuid), StopCheck>> {
    let rows = sqlx::query!(
        r#"WITH k AS (
               SELECT v.trip_id, v.site_id, v.status, v.arrived_at, v.left_at, t.started_at, t.ended_at,
                      COALESCE(s.shape, s.position)::geography AS area, s.radius_m
                 FROM site_visits v
                 JOIN trips t ON t.id = v.trip_id
                 JOIN sites s ON s.id = v.site_id
                WHERE v.trip_id = ANY($1)
                  AND t.ended_at IS NOT NULL
                  -- Lederen har allerede svart.
                  AND v.resolved_at IS NULL
                  -- Eldre turer har mistet hele eller deler av sporet.
                  AND t.started_at > now() - make_interval(days => $2 - 1)
                  AND ((v.status = 'ferdig' AND v.arrived_at IS NULL)
                       OR (v.status IS NULL AND v.arrived_at IS NOT NULL))
                  -- Kollegaen på samme rute var der, eller har markert stedet.
                  AND NOT EXISTS (
                      SELECT 1 FROM trips g
                        JOIN site_visits o ON o.trip_id = g.id AND o.site_id = v.site_id
                       WHERE g.id <> t.id
                         AND (g.id = t.helps_trip_id OR g.helps_trip_id = COALESCE(t.helps_trip_id, t.id))
                         AND CASE WHEN v.status IS NULL THEN o.status IS NOT NULL ELSE o.arrived_at IS NOT NULL END)
           )
           SELECT k.trip_id AS "trip_id!", k.site_id AS "site_id!", (k.status IS NOT NULL) AS "marked!",
                  COALESCE(f.near, false) AS "near!", COALESCE(f.hole, false) AS "hole!",
                  COALESCE(o.stay_s, 0)::float8 AS "stay_s!"
             FROM k
             -- Markert uten besøk: hvor nær var bilen, og kan den ha vært der i et hull i sporet?
             LEFT JOIN LATERAL (
                 SELECT bool_or(q.d - q.acc <= k.radius_m + $4::float8) AS near,
                        bool_or(q.gap_s > $5::float8
                                AND COALESCE(q.d, 0) + COALESCE(q.prev_d, 0) <= q.gap_s * $6::float8 + k.radius_m) AS hole
                   FROM (SELECT p.d, p.acc, lag(p.d) OVER w AS prev_d,
                                EXTRACT(EPOCH FROM p.at - lag(p.at) OVER w)::float8 AS gap_s
                           FROM (SELECT recorded_at AS at, ST_Distance(position::geography, k.area) AS d,
                                        COALESCE(accuracy_m, 0)::float8 AS acc
                                   FROM trip_points
                                  WHERE trip_id = k.trip_id AND (accuracy_m IS NULL OR accuracy_m <= $3)
                                 UNION ALL SELECT k.started_at, NULL, NULL
                                 UNION ALL SELECT k.ended_at, NULL, NULL) p
                         WINDOW w AS (ORDER BY p.at)) q
             ) f ON k.status IS NOT NULL
             -- Besøk uten markering: hvor lenge sto bilen der, når vi er sikre på at den var på stedet?
             LEFT JOIN LATERAL (
                 SELECT sum(LEAST(q.step_s, 300)) FILTER (WHERE q.here AND q.prev_here) AS stay_s
                   FROM (SELECT p.here, lag(p.here) OVER w AS prev_here,
                                EXTRACT(EPOCH FROM p.at - lag(p.at) OVER w)::float8 AS step_s
                           FROM (SELECT recorded_at AS at,
                                        ST_Distance(position::geography, k.area) + COALESCE(accuracy_m, 0)
                                            <= GREATEST(k.radius_m, 30) AS here
                                   FROM trip_points
                                  WHERE trip_id = k.trip_id AND recorded_at BETWEEN k.arrived_at AND k.left_at
                                    AND (accuracy_m IS NULL OR accuracy_m <= $3)) p
                         WINDOW w AS (ORDER BY p.at)) q
             ) o ON k.status IS NULL"#,
        trip_ids,
        GPS_RETENTION_DAYS,
        VISIT_MAX_ACCURACY_M,
        NEAR_MARGIN_M,
        GAP_S,
        MAX_SPEED_MPS,
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows
        .into_iter()
        .filter_map(|r| {
            let check = match (r.marked, r.near, r.hole) {
                (true, true, _) => return None,
                (true, false, true) => StopCheck::GpsMangler,
                (true, false, false) => StopCheck::IkkeSett,
                (false, ..) if r.stay_s >= MIN_STAY_S => StopCheck::IkkeMarkert,
                (false, ..) => return None,
            };
            Some(((r.trip_id, r.site_id), check))
        })
        .collect())
}
