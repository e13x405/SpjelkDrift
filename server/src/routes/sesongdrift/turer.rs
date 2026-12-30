//! Turer med GPS. Sjåføren starter og stopper turen selv; GPS lagres bare mens den pågår.
//!
//! Appen må tåle å være uten dekning, så:
//! - appen lager tur-id-en selv, og start er idempotent,
//! - punkter sendes i bunter og lagres én gang per (tur, tidspunkt), så de kan sendes på nytt,
//! - punkter godtas også etter at turen er avsluttet (bufferet som kommer sent),
//!   men bare innenfor turens tidsrom.

use axum::{
    Json,
    extract::{Path, Query, State},
};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::sjekk::{GAP_MOVED_M, GAP_S, MIN_STAY_S};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{SiteKind, SkipReason, StopCheck, StopStatus, TripActivity, VisitMark},
    modules::Module,
};

/// Største antall punkter i ett kall.
pub const MAX_POINTS: usize = 1000;
/// Punkter med dårligere nøyaktighet enn dette brukes ikke til å finne besøk (men lagres).
pub(crate) const VISIT_MAX_ACCURACY_M: f32 = 50.0;
/// Så lenge kan bilen være utenfor stedet uten at oppholdet er over (s). Mer enn de 60 sekundene mellom punktene når
/// bilen står.
const MAX_AWAY_S: f64 = 120.0;

#[derive(Serialize, ToSchema)]
pub struct Stop {
    pub site_id: Uuid,
    pub name: String,
    pub kind: SiteKind,
    pub address: Option<String>,
    pub lat: f64,
    pub lon: f64,
    pub status: StopStatus,
    /// Hvorfor stedet ble hoppet over, når sjåføren har oppgitt det.
    pub skip_reason: Option<SkipReason>,
    /// Første gang GPS så bilen på stedet.
    pub arrived_at: Option<DateTime<Utc>>,
    /// Siste gang GPS så bilen på stedet.
    pub left_at: Option<DateTime<Utc>>,
    /// Kollegaen på samme rute som har markert stedet, når du ikke har gjort det selv.
    pub colleague: Option<String>,
    /// Det sjåføren gjorde på stedet (aktiviteten som gjaldt mens bilen var der). Tom før besøket.
    pub activities: Vec<TripActivity>,
    /// Når GPS-en og sjåføren ikke er enige. Bare i detaljene for en avsluttet tur.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub check: Option<StopCheck>,
    /// Lederen har svart på «Bør sjekkes» her, så statusen er lederens og ikke sjåførens.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved: Option<bool>,
}

#[derive(Serialize, ToSchema)]
pub struct Trip {
    pub id: Uuid,
    pub user_id: Uuid,
    pub user_name: String,
    pub route_id: Option<Uuid>,
    pub route_name: Option<String>,
    pub started_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
    /// Aktiviteten som gjelder nå (sist valgt). Null bare for turer uten aktivitet.
    pub activity: Option<TripActivity>,
    /// Rutens steder som skal ha det turen gjelder, i kjørerekkefølge, og deretter steder besøkt utenom ruten.
    pub stops: Vec<Stop>,
    /// Bildene sjåføren har tatt på turen, i tidsrekkefølge.
    pub photos: Vec<super::turbilder::TripPhoto>,
}

pub(crate) struct TripRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub user_name: String,
    pub route_id: Option<Uuid>,
    pub route_name: Option<String>,
    pub started_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
    /// Serveren avsluttet turen fordi sjåføren startet en ny.
    pub ended_auto: bool,
}

pub(crate) async fn load(tx: &mut Tx, id: Uuid) -> AppResult<Option<TripRow>> {
    Ok(sqlx::query_as!(
        TripRow,
        r#"SELECT t.id, t.user_id, u.name AS user_name, t.route_id, r.name AS "route_name?", t.started_at,
                  t.ended_at, t.ended_auto
             FROM trips t
             JOIN users u ON u.id = t.user_id
             LEFT JOIN routes r ON r.id = t.route_id
            WHERE t.id = $1"#,
        id,
    )
    .fetch_optional(&mut **tx)
    .await?)
}

/// Turen, hvis den finnes og du er sjåføren eller driftsleder.
pub(crate) async fn load_visible(tx: &mut Tx, ctx: &OrgContext, id: Uuid) -> AppResult<TripRow> {
    let trip = load(tx, id).await?.ok_or(AppError::NotFound)?;
    if trip.user_id != ctx.user.id && !ctx.role.can_manage() {
        return Err(AppError::NotFound);
    }
    Ok(trip)
}

/// Turen, hvis du er sjåføren. Bare sjåføren kan endre sin egen tur.
pub(crate) async fn load_own(tx: &mut Tx, ctx: &OrgContext, id: Uuid) -> AppResult<TripRow> {
    let trip = load(tx, id).await?.ok_or(AppError::NotFound)?;
    if trip.user_id != ctx.user.id {
        return Err(AppError::Forbidden);
    }
    Ok(trip)
}

pub(crate) async fn stops(tx: &mut Tx, trip_id: Uuid) -> AppResult<Vec<Stop>> {
    let rows = sqlx::query!(
        r#"SELECT s.id, s.name, s.kind, s.address,
                  ST_Y(s.position) AS "lat!", ST_X(s.position) AS "lon!",
                  v.arrived_at AS "arrived_at?", v.left_at AS "left_at?", v.status AS "status?",
                  v.status_at AS "status_at?", v.skip_reason AS "skip_reason?",
                  (v.resolved_at IS NOT NULL) AS "resolved!",
                  k.status AS "k_status?", k.skip_reason AS "k_skip_reason?", k.name AS "k_name?"
             FROM sites s
             LEFT JOIN trip_route_sites rs ON rs.site_id = s.id AND rs.trip_id = $1
             LEFT JOIN site_visits v ON v.site_id = s.id AND v.trip_id = $1
             -- Det kolleger på samme rute har markert.
             LEFT JOIN LATERAL (
                  SELECT o.status, o.skip_reason, u.name
                    FROM trips meg
                    JOIN trips g ON g.id <> meg.id
                                AND (g.id = meg.helps_trip_id OR g.helps_trip_id = COALESCE(meg.helps_trip_id, meg.id))
                    JOIN site_visits o ON o.trip_id = g.id AND o.site_id = s.id AND o.status IS NOT NULL
                    JOIN users u ON u.id = g.user_id
                   WHERE meg.id = $1
                   ORDER BY (o.status = 'ferdig') DESC, o.status_at DESC
                   LIMIT 1
             ) k ON true
            WHERE rs.site_id IS NOT NULL OR v.site_id IS NOT NULL
            ORDER BY rs.position NULLS LAST, v.arrived_at NULLS LAST, s.name"#,
        trip_id,
    )
    .fetch_all(&mut **tx)
    .await?;
    let spans = super::aktivitet::load(tx, &[trip_id])
        .await?
        .remove(&trip_id)
        .unwrap_or_default();
    rows.into_iter()
        .map(|r| {
            let activities = match (r.arrived_at, r.left_at, r.status.as_deref(), r.status_at) {
                (Some(a), Some(l), _, _) => super::aktivitet::between(&spans, a, l),
                (_, _, Some("ferdig"), Some(t)) => super::aktivitet::at(&spans, t).into_iter().collect(),
                _ => Vec::new(),
            };
            let colleague = r.status.is_none().then_some(r.k_name).flatten();
            let (mark, reason) = match r.status.as_deref() {
                Some(s) => (Some(s), r.skip_reason.as_deref()),
                None => (r.k_status.as_deref(), r.k_skip_reason.as_deref()),
            };
            let skip_reason = reason.map(SkipReason::from_db).transpose()?;
            let status = match mark.map(VisitMark::from_db).transpose()? {
                Some(VisitMark::Ferdig) => StopStatus::Ferdig,
                Some(VisitMark::HoppetOver) => StopStatus::HoppetOver,
                None if r.arrived_at.is_some() => StopStatus::Besokt,
                None => StopStatus::Venter,
            };
            Ok(Stop {
                site_id: r.id,
                name: r.name,
                kind: SiteKind::from_db(&r.kind)?,
                address: r.address,
                lat: r.lat,
                lon: r.lon,
                status,
                skip_reason,
                arrived_at: r.arrived_at,
                left_at: r.left_at,
                activities,
                colleague,
                check: None,
                resolved: r.resolved.then_some(true),
            })
        })
        .collect()
}

pub(crate) async fn detail(tx: &mut Tx, t: TripRow) -> AppResult<Trip> {
    let mut stops = stops(tx, t.id).await?;
    if t.ended_at.is_some() {
        let mut checks = super::sjekk::load(tx, &[t.id]).await?;
        for s in &mut stops {
            s.check = checks.remove(&(t.id, s.site_id));
        }
    }
    let photos = super::turbilder::for_trip(tx, t.id).await?;
    let activity = super::aktivitet::load(tx, &[t.id])
        .await?
        .remove(&t.id)
        .and_then(|s| s.last().map(|s| s.activity));
    Ok(Trip {
        id: t.id,
        user_id: t.user_id,
        user_name: t.user_name,
        route_id: t.route_id,
        route_name: t.route_name,
        started_at: t.started_at,
        ended_at: t.ended_at,
        activity,
        stops,
        photos,
    })
}

#[derive(Deserialize, ToSchema)]
pub struct StartTrip {
    /// Laget av appen (UUID v4), så turen kan startes uten dekning.
    pub id: Uuid,
    pub started_at: DateTime<Utc>,
    pub route_id: Option<Uuid>,
    /// Hva sjåføren begynner med. Standard: brøyting.
    #[serde(default)]
    pub activity: Option<TripActivity>,
    /// Turen til kollegaen du hjelper. Krever at kollegaen har sagt ja.
    #[serde(default)]
    pub helps: Option<Uuid>,
}

/// Start en tur. Idempotent: samme id to ganger gir samme tur. Har sjåføren en eldre tur som aldri ble
/// avsluttet, avsluttes den ved siste kjente posisjon. Er det denne som er eldst (telefonen var uten strøm eller
/// dekning da en ny tur ble startet på en annen), er den allerede over, og den nye får stå.
#[utoipa::path(post, operation_id = "tur_start", path = "/api/sesongdrift/turer", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = StartTrip,
    responses((status = 200, body = Trip), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 409, body = ErrorBody)))]
pub async fn start(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<StartTrip>,
) -> AppResult<Json<Trip>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_driver()?;
    if input.started_at > Utc::now() + Duration::minutes(10) {
        return Err(AppError::ClockAhead);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    if let Some(existing) = load(&mut tx, input.id).await? {
        if existing.user_id != ctx.user.id {
            return Err(AppError::Forbidden);
        }
        let trip = detail(&mut tx, existing).await?;
        tx.commit().await?;
        return Ok(Json(trip));
    }

    let ended = sqlx::query!(
        r#"UPDATE trips
              SET ended_at = GREATEST(started_at, LEAST($3, COALESCE(last_position_at, started_at))), ended_auto = true
            WHERE user_id = $1 AND ended_at IS NULL AND id <> $2 AND started_at <= $3
        RETURNING id, ended_at AS "ended_at!""#,
        ctx.user.id,
        input.id,
        input.started_at,
    )
    .fetch_all(&mut *tx)
    .await?;
    for e in ended {
        let after = json!({ "ended_at": e.ended_at, "reason": "ny tur startet" });
        audit::record(&mut tx, ctx.audit("trip.end", "trip", e.id, None::<&()>, Some(&after))).await?;
        super::kundevarsel::changed(&mut tx, ctx.org_id, e.id).await?;
    }

    // Uten kolonne i ON CONFLICT: tabellen er også unik på (organization_id, id), og to like starter samtidig kan
    // støte sammen der først.
    let inserted = sqlx::query!(
        r#"INSERT INTO trips (id, organization_id, user_id, route_id, started_at, ended_at, ended_auto)
           SELECT $1, $2, $3, $4, $5, CASE WHEN n.later THEN $5 END, n.later
             FROM (SELECT EXISTS (SELECT 1 FROM trips WHERE user_id = $3 AND started_at > $5) AS later) n
           ON CONFLICT DO NOTHING"#,
        input.id,
        ctx.org_id,
        ctx.user.id,
        input.route_id,
        input.started_at,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if inserted == 0 {
        // Samme start kom to ganger samtidig, og den andre rakk først. Ellers er id-en brukt i en annen organisasjon.
        return match load(&mut tx, input.id).await? {
            Some(t) if t.user_id == ctx.user.id => Ok(Json(detail(&mut tx, t).await?)),
            _ => Err(AppError::Conflict("Tur-id-en er allerede i bruk".into())),
        };
    }
    // Uten et ja blir det en vanlig tur. Å avvise ville kastet hele turen fra køen på telefonen.
    if let Some(helps) = input.helps {
        sqlx::query!(
            r#"UPDATE trips SET helps_trip_id = $2
                WHERE id = $1 AND EXISTS (SELECT 1 FROM trip_helpers h
                       WHERE h.trip_id = $2 AND h.user_id = $3 AND h.status = 'godtatt')"#,
            input.id,
            helps,
            ctx.user.id,
        )
        .execute(&mut *tx)
        .await?;
    }
    let activity = input.activity.unwrap_or(TripActivity::Broyting);
    sqlx::query!(
        r#"INSERT INTO trip_activities (organization_id, trip_id, started_at, activity)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING"#,
        ctx.org_id,
        input.id,
        input.started_at,
        activity.as_str(),
    )
    .execute(&mut *tx)
    .await?;
    let after = json!({ "route_id": input.route_id, "started_at": input.started_at, "activity": activity });
    audit::record(
        &mut tx,
        ctx.audit("trip.start", "trip", input.id, None::<&()>, Some(&after)),
    )
    .await?;
    // Den som kjører ut, har svart på utkallet.
    crate::routes::utkall::trip_started(&mut tx, &ctx, input.started_at).await?;
    let trip = load(&mut tx, input.id).await?.ok_or(AppError::NotFound)?;
    let trip = detail(&mut tx, trip).await?;
    tx.commit().await?;
    Ok(Json(trip))
}

#[derive(Deserialize, ToSchema)]
pub struct GpsPoint {
    /// Tidspunktet telefonen målte posisjonen.
    pub t: DateTime<Utc>,
    pub lat: f64,
    pub lon: f64,
    pub accuracy_m: Option<f32>,
    pub speed_mps: Option<f32>,
    pub heading: Option<f32>,
}

#[derive(Deserialize, ToSchema)]
pub struct PointsInput {
    /// Maks 1000 per kall.
    pub points: Vec<GpsPoint>,
}

#[derive(Serialize, ToSchema)]
pub struct PointsResult {
    /// Antall nye punkter. Punkter som var mottatt fra før, eller som er utenfor turen, telles ikke.
    pub received: u64,
    pub stops: Vec<Stop>,
    /// Satt når turen er avsluttet på serveren. Lederen kan ha gjort det, eller sjåføren har startet en ny på en
    /// annen telefon, så appen må få vite det.
    pub ended_at: Option<DateTime<Utc>>,
}

/// Send GPS-punkter for turen. Trygt å sende samme punkter flere ganger.
#[utoipa::path(post, operation_id = "tur_points", path = "/api/sesongdrift/turer/{id}/punkter", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = PointsInput,
    responses((status = 200, body = PointsResult), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn points(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<PointsInput>,
) -> AppResult<Json<PointsResult>> {
    ctx.require_module(Module::Sesongdrift)?;
    if input.points.len() > MAX_POINTS {
        return Err(AppError::BadRequest(format!("Maks {MAX_POINTS} punkter per kall")));
    }
    let points: Vec<&GpsPoint> = input
        .points
        .iter()
        .filter(|p| (-90.0..=90.0).contains(&p.lat) && (-180.0..=180.0).contains(&p.lon))
        .collect();

    let mut tx = ctx.begin(&state.pool).await?;
    let trip = load_own(&mut tx, &ctx, id).await?;
    let (Some(first), Some(last)) = (points.iter().map(|p| p.t).min(), points.iter().map(|p| p.t).max()) else {
        let stops = stops(&mut tx, trip.id).await?;
        tx.commit().await?;
        return Ok(Json(PointsResult {
            received: 0,
            stops,
            ended_at: trip.ended_at,
        }));
    };
    let ended_at = extend_auto_ended(&mut tx, trip.id, last).await?.or(trip.ended_at);

    let t: Vec<DateTime<Utc>> = points.iter().map(|p| p.t).collect();
    let lat: Vec<f64> = points.iter().map(|p| p.lat).collect();
    let lon: Vec<f64> = points.iter().map(|p| p.lon).collect();
    let acc: Vec<Option<f32>> = points.iter().map(|p| p.accuracy_m).collect();
    let speed: Vec<Option<f32>> = points.iter().map(|p| p.speed_mps).collect();
    let heading: Vec<Option<f32>> = points.iter().map(|p| p.heading).collect();

    let received = sqlx::query!(
        r#"INSERT INTO trip_points (organization_id, trip_id, recorded_at, position, accuracy_m, speed_mps, heading)
           SELECT $1, tr.id, p.t, ST_SetSRID(ST_MakePoint(p.lon, p.lat), 4326), p.acc, p.speed, p.heading
             FROM unnest($3::timestamptz[], $4::float8[], $5::float8[], $6::real[], $7::real[], $8::real[])
                  AS p(t, lat, lon, acc, speed, heading)
             JOIN trips tr ON tr.id = $2
            WHERE p.t >= tr.started_at - interval '2 minutes'
              AND (tr.ended_at IS NULL OR p.t <= tr.ended_at + interval '2 minutes')
           ON CONFLICT (trip_id, recorded_at) DO NOTHING"#,
        ctx.org_id,
        trip.id,
        &t,
        &lat,
        &lon,
        &acc as &[Option<f32>],
        &speed as &[Option<f32>],
        &heading as &[Option<f32>],
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();

    if received > 0 {
        sqlx::query!(
            r#"UPDATE trips t
                  SET last_position = p.position, last_position_at = p.recorded_at
                 FROM (SELECT position, recorded_at FROM trip_points
                        WHERE trip_id = $1 ORDER BY recorded_at DESC LIMIT 1) p
                WHERE t.id = $1 AND (t.last_position_at IS NULL OR p.recorded_at > t.last_position_at)"#,
            trip.id,
        )
        .execute(&mut *tx)
        .await?;
        detect_visits(&mut tx, ctx.org_id, trip.id, trip.route_id, first, last).await?;
        // Punkter som kommer etter at turen er avsluttet (sendt fra telefonen uten dekning).
        if trip.ended_at.is_some() {
            super::kundevarsel::changed(&mut tx, ctx.org_id, trip.id).await?;
        }
        let after = json!({ "received": received, "from": first, "to": last });
        audit::record(
            &mut tx,
            ctx.audit("trip.points", "trip", trip.id, None::<&()>, Some(&after)),
        )
        .await?;
    }
    let stops = stops(&mut tx, trip.id).await?;
    tx.commit().await?;
    Ok(Json(PointsResult {
        received,
        stops,
        ended_at,
    }))
}

/// Flytter slutten på en tur serveren har avsluttet, når det viser seg at den varte lenger. Aldri inn i neste tur, så
/// tiden ikke telles to ganger. Gir den nye sluttiden, eller None når turen ikke er avsluttet av serveren.
async fn extend_auto_ended(tx: &mut Tx, trip_id: Uuid, to: DateTime<Utc>) -> AppResult<Option<DateTime<Utc>>> {
    Ok(sqlx::query_scalar!(
        r#"UPDATE trips t
              SET ended_at = GREATEST(t.ended_at, LEAST($2, now(),
                      (SELECT min(n.started_at) FROM trips n WHERE n.user_id = t.user_id AND n.started_at > t.started_at)))
            WHERE t.id = $1 AND t.ended_auto
        RETURNING t.ended_at AS "ended_at!""#,
        trip_id,
        to,
    )
    .fetch_optional(&mut **tx)
    .await?)
}

/// Finner steder bilen har stått eller arbeidet på i tidsrommet, og oppdaterer første og siste gang den var der.
/// Med rute: bare rutens steder som skal ha det turen gjelder, og de sjåføren har lagt til selv (så vi ikke registrerer naboen bilen kjørte forbi).
/// Uten rute: alle steder.
///
/// Forbikjøring er ikke et besøk: det krever [`MIN_STAY_S`] på stedet. En plass kan være større enn radiusen, så
/// korte turer utenfor den ([`MAX_AWAY_S`]) avbryter ikke oppholdet. Er stedet så lite at det er gjort på under ett
/// minutt, er det sjåførens markering som gjelder.
async fn detect_visits(
    tx: &mut Tx,
    org_id: Uuid,
    trip_id: Uuid,
    route_id: Option<Uuid>,
    from: DateTime<Utc>,
    to: DateTime<Utc>,
) -> AppResult<()> {
    sqlx::query!(
        r#"WITH near AS (
               SELECT DISTINCT s.id
                 FROM trip_points p
                 JOIN sites s ON s.archived_at IS NULL
                             AND ST_DWithin(COALESCE(s.shape, s.position)::geography, p.position::geography, s.radius_m)
                WHERE p.trip_id = $2
                  AND p.recorded_at BETWEEN $4 AND $5
                  AND (p.accuracy_m IS NULL OR p.accuracy_m <= $6)
                  AND ($3::uuid IS NULL OR s.id IN (SELECT site_id FROM trip_route_sites WHERE trip_id = $2
                                                    UNION ALL SELECT site_id FROM site_visits WHERE trip_id = $2))
           ), here AS (
               -- Punktene kommer i bunter, så et opphold kan ha begynt i forrige bunt.
               SELECT s.id, p.recorded_at AS at,
                      p.recorded_at - lag(p.recorded_at) OVER (PARTITION BY s.id ORDER BY p.recorded_at)
                          > make_interval(secs => $8) AS back
                 FROM near n
                 JOIN sites s ON s.id = n.id
                 JOIN trip_points p ON ST_DWithin(COALESCE(s.shape, s.position)::geography, p.position::geography, s.radius_m)
                WHERE p.trip_id = $2
                  AND p.recorded_at BETWEEN $4::timestamptz - interval '5 minutes' AND $5::timestamptz + interval '5 minutes'
                  AND (p.accuracy_m IS NULL OR p.accuracy_m <= $6)
           ), numbered AS (
               SELECT id, at, count(*) FILTER (WHERE back) OVER (PARTITION BY id ORDER BY at) AS nr FROM here
           ), stay AS (
               SELECT id, min(at) AS arrived, max(at) AS left_ FROM numbered
                GROUP BY id, nr HAVING max(at) - min(at) >= make_interval(secs => $7)
           )
           INSERT INTO site_visits (organization_id, trip_id, site_id, arrived_at, left_at)
           SELECT $1, $2, id, min(arrived), max(left_) FROM stay GROUP BY id
           ON CONFLICT (trip_id, site_id) DO UPDATE
              SET arrived_at = LEAST(site_visits.arrived_at, EXCLUDED.arrived_at),
                  left_at = GREATEST(site_visits.left_at, EXCLUDED.left_at)"#,
        org_id,
        trip_id,
        route_id,
        from,
        to,
        VISIT_MAX_ACCURACY_M,
        MIN_STAY_S,
        MAX_AWAY_S,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct TripListQuery {
    /// Første dag (YYYY-MM-DD, norsk tid). Standard: 14 dager tilbake.
    pub fra: Option<chrono::NaiveDate>,
    /// Siste dag (YYYY-MM-DD, norsk tid), tatt med. Standard: i dag.
    pub til: Option<chrono::NaiveDate>,
    /// Bare turene til denne sjåføren.
    pub user_id: Option<Uuid>,
    /// Bare turer på denne ruten.
    pub route_id: Option<Uuid>,
    /// Bare turer som var innom dette stedet.
    pub site_id: Option<Uuid>,
}

#[derive(Serialize, ToSchema)]
pub struct TripSummary {
    pub id: Uuid,
    pub user_id: Uuid,
    pub user_name: String,
    pub route_id: Option<Uuid>,
    pub route_name: Option<String>,
    pub started_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
    /// Steder markert ferdig eller sett av GPS.
    pub visited: i64,
    /// Rutens steder pluss steder besøkt utenom ruten.
    pub total: i64,
    /// Kjørt distanse i meter, fra GPS. Null når punktene er slettet.
    pub distance_m: Option<f64>,
    /// Steder der GPS-en og sjåføren ikke er enige, og som bør sjekkes.
    pub to_check: i64,
    /// Meter i luftlinje der bilen kjørte uten GPS. 0 når hele sporet er med.
    pub missing_m: f64,
}

/// Turer i en periode, nyeste først. Driftsleder ser alle, andre bare sine egne. Høyst 500.
#[utoipa::path(get, operation_id = "tur_list", path = "/api/sesongdrift/turer", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), TripListQuery),
    responses((status = 200, body = Vec<TripSummary>), (status = 400, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<TripListQuery>,
) -> AppResult<Json<Vec<TripSummary>>> {
    ctx.require_module(Module::Sesongdrift)?;
    let today = (Utc::now() + Duration::hours(1)).date_naive();
    let til = q.til.unwrap_or(today);
    let fra = q.fra.unwrap_or(til - Duration::days(14));
    if fra > til || (til - fra).num_days() > 400 {
        return Err(AppError::BadRequest("Velg en periode på høyst ett år.".into()));
    }
    // Andre enn driftsleder ser bare sine egne turer.
    let user_id = if ctx.role.can_manage() {
        q.user_id
    } else {
        Some(ctx.user.id)
    };
    let mut tx = ctx.begin(&state.pool).await?;
    let mut rows = sqlx::query_as!(
        TripSummary,
        r#"SELECT t.id, t.user_id, u.name AS user_name, t.route_id, r.name AS "route_name?",
                  t.started_at, t.ended_at,
                  (SELECT count(*) FROM site_visits v
                    WHERE v.trip_id = t.id AND (v.arrived_at IS NOT NULL OR v.status = 'ferdig')) AS "visited!",
                  (SELECT count(*) FROM (
                      SELECT rs.site_id FROM trip_route_sites rs WHERE rs.trip_id = t.id
                      UNION SELECT v.site_id FROM site_visits v WHERE v.trip_id = t.id) x) AS "total!",
                  (SELECT ST_Length(ST_MakeLine(p.position ORDER BY p.recorded_at)::geography)
                     FROM trip_points p WHERE p.trip_id = t.id HAVING count(*) >= 2) AS distance_m,
                  0::bigint AS "to_check!",
                  COALESCE((SELECT sum(q.d) FROM (
                      SELECT p.recorded_at - lag(p.recorded_at) OVER w AS dt,
                             ST_Distance(p.position::geography, lag(p.position::geography) OVER w) AS d
                        FROM trip_points p WHERE p.trip_id = t.id
                      WINDOW w AS (ORDER BY p.recorded_at)) q
                    WHERE q.dt > make_interval(secs => $6) AND q.d > $7), 0)::float8 AS "missing_m!"
             FROM trips t
             JOIN users u ON u.id = t.user_id
             LEFT JOIN routes r ON r.id = t.route_id
            WHERE t.started_at >= ($1::date::timestamp AT TIME ZONE 'Europe/Oslo')
              AND t.started_at < (($2::date + 1)::timestamp AT TIME ZONE 'Europe/Oslo')
              AND ($3::uuid IS NULL OR t.user_id = $3)
              AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM site_visits v WHERE v.trip_id = t.id AND v.site_id = $4))
              AND ($5::uuid IS NULL OR t.route_id = $5)
            ORDER BY t.started_at DESC
            LIMIT 500"#,
        fra,
        til,
        user_id,
        q.site_id,
        q.route_id,
        GAP_S,
        GAP_MOVED_M,
    )
    .fetch_all(&mut *tx)
    .await?;
    let ids: Vec<Uuid> = rows.iter().map(|t| t.id).collect();
    let checks = super::sjekk::load(&mut tx, &ids).await?;
    for t in &mut rows {
        let to_check = checks
            .iter()
            .filter(|((trip, _), c)| *trip == t.id && **c != StopCheck::GpsMangler);
        t.to_check = to_check.count() as i64;
    }
    tx.commit().await?;
    Ok(Json(rows))
}

#[derive(Deserialize, ToSchema)]
pub struct EndTrip {
    pub ended_at: DateTime<Utc>,
}

/// Avslutt turen. Idempotent: en avsluttet tur forblir som den er, men har serveren avsluttet den selv, gjelder
/// sjåførens tid når den kommer.
#[utoipa::path(post, operation_id = "tur_end", path = "/api/sesongdrift/turer/{id}/avslutt", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = EndTrip,
    responses((status = 200, body = Trip), (status = 404, body = ErrorBody)))]
pub async fn end(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<EndTrip>,
) -> AppResult<Json<Trip>> {
    ctx.require_module(Module::Sesongdrift)?;
    let mut tx = ctx.begin(&state.pool).await?;
    // Sjåføren avslutter sin egen tur. Driftsleder kan avslutte en glemt tur (sees i audit-loggen).
    let mut trip = load_visible(&mut tx, &ctx, id).await?;
    if trip.ended_at.is_none() {
        let ended_at = input.ended_at.max(trip.started_at);
        sqlx::query!("UPDATE trips SET ended_at = $2 WHERE id = $1", id, ended_at)
            .execute(&mut *tx)
            .await?;
        // Steder sjåføren la til eller markerte utenom ruten, kan ha kommet etter punktene.
        detect_visits(&mut tx, ctx.org_id, id, trip.route_id, trip.started_at, ended_at).await?;
        // En glemt tur avsluttes tilbake i tid. Det siste stedet skal ikke få med timene bilen sto parkert etterpå.
        sqlx::query!(
            "UPDATE site_visits SET left_at = GREATEST(arrived_at, $2) WHERE trip_id = $1 AND left_at > $2",
            id,
            ended_at,
        )
        .execute(&mut *tx)
        .await?;
        let after = json!({ "ended_at": ended_at });
        audit::record(&mut tx, ctx.audit("trip.end", "trip", id, None::<&()>, Some(&after))).await?;
        trip.ended_at = Some(ended_at);
        super::kundevarsel::changed(&mut tx, ctx.org_id, id).await?;
    } else if trip.ended_auto && trip.user_id == ctx.user.id {
        trip.ended_at = extend_auto_ended(&mut tx, id, input.ended_at).await?;
        sqlx::query!("UPDATE trips SET ended_auto = false WHERE id = $1", id)
            .execute(&mut *tx)
            .await?;
        let after = json!({ "ended_at": trip.ended_at });
        audit::record(&mut tx, ctx.audit("trip.end", "trip", id, None::<&()>, Some(&after))).await?;
    }
    let trip = detail(&mut tx, trip).await?;
    tx.commit().await?;
    Ok(Json(trip))
}

/// Din pågående tur, eller null.
#[utoipa::path(get, operation_id = "tur_active", path = "/api/sesongdrift/turer/aktiv", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = Option<Trip>)))]
pub async fn active(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Option<Trip>>> {
    ctx.require_module(Module::Sesongdrift)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let id = sqlx::query_scalar!(
        "SELECT id FROM trips WHERE user_id = $1 AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1",
        ctx.user.id,
    )
    .fetch_optional(&mut *tx)
    .await?;
    let trip = match id {
        Some(id) => match load(&mut tx, id).await? {
            Some(t) => Some(detail(&mut tx, t).await?),
            None => None,
        },
        None => None,
    };
    tx.commit().await?;
    Ok(Json(trip))
}

#[utoipa::path(get, operation_id = "tur_get", path = "/api/sesongdrift/turer/{id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = Trip), (status = 404, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<Json<Trip>> {
    ctx.require_module(Module::Sesongdrift)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let trip = load_visible(&mut tx, &ctx, id).await?;
    let trip = detail(&mut tx, trip).await?;
    tx.commit().await?;
    Ok(Json(trip))
}

#[derive(Deserialize, ToSchema)]
pub struct StopInput {
    /// Null fjerner sjåførens markering.
    pub status: Option<VisitMark>,
    /// Når sjåføren trykket, fra telefonen. Settes når markeringen sendes etter at dekningen er tilbake.
    /// Uten tidspunkt brukes tiden serveren mottok kallet.
    pub at: Option<DateTime<Utc>>,
    /// Hvorfor stedet er hoppet over. Frivillig, og bare brukt sammen med «hoppet over».
    #[serde(default)]
    pub reason: Option<SkipReason>,
}

/// Marker et sted som ferdig eller hoppet over.
#[utoipa::path(put, operation_id = "tur_set_stop", path = "/api/sesongdrift/turer/{id}/steder/{site_id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path), ("site_id" = Uuid, Path)),
    request_body = StopInput,
    responses((status = 200, body = Stop), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn set_stop(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path((id, site_id)): Path<(Uuid, Uuid)>,
    Json(input): Json<StopInput>,
) -> AppResult<Json<Stop>> {
    ctx.require_module(Module::Sesongdrift)?;
    let now = Utc::now();
    let at = input.at.unwrap_or(now);
    if at > now + Duration::minutes(10) {
        return Err(AppError::ClockAhead);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let trip = load_own(&mut tx, &ctx, id).await?;
    // Ikke før turen startet.
    let at = at.max(trip.started_at);
    let status = input.status.map(|s| s.as_str());
    let reason = input
        .reason
        .filter(|_| input.status == Some(VisitMark::HoppetOver))
        .map(|r| r.as_str());
    sqlx::query!(
        r#"INSERT INTO site_visits (organization_id, trip_id, site_id, status, status_at, skip_reason)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (trip_id, site_id) DO UPDATE
              SET status = EXCLUDED.status, status_at = EXCLUDED.status_at, skip_reason = EXCLUDED.skip_reason,
                  -- En markering som kommer etter at lederen svarte, er noe nytt å se på.
                  resolved_at = NULL, resolved_by = NULL"#,
        ctx.org_id,
        trip.id,
        site_id,
        status,
        at,
        reason,
    )
    .execute(&mut *tx)
    .await?;
    let after = json!({ "site_id": site_id, "status": status, "reason": reason });
    audit::record(
        &mut tx,
        ctx.audit("trip.stop", "trip", trip.id, None::<&()>, Some(&after)),
    )
    .await?;
    super::kundevarsel::mark_changed(&mut tx, ctx.org_id, trip.id, site_id).await?;
    let stop = stops(&mut tx, trip.id)
        .await?
        .into_iter()
        .find(|s| s.site_id == site_id)
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(stop))
}

#[derive(Deserialize, ToSchema)]
pub struct ResolveInput {
    /// Ble jobben gjort? Ja beholder eller setter «ferdig», nei setter «hoppet over».
    pub done: bool,
}

/// Lederen svarer på «Bør sjekkes» for et sted på en avsluttet tur. Svaret gjelder i turlogg, rapporter og
/// fakturagrunnlag. Kunden får ikke melding om et ja i ettertid, men en rettelse hvis vi har sagt at det var ferdig.
#[utoipa::path(put, operation_id = "tur_resolve_stop", path = "/api/sesongdrift/turer/{id}/steder/{site_id}/avklar", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path), ("site_id" = Uuid, Path)),
    request_body = ResolveInput,
    responses((status = 200, body = Trip), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn resolve_stop(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path((id, site_id)): Path<(Uuid, Uuid)>,
    Json(input): Json<ResolveInput>,
) -> AppResult<Json<Trip>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let trip = load_visible(&mut tx, &ctx, id).await?;
    // Bare steder vi spør om, kan avklares. Er det alt svart, står det første svaret.
    let open = super::sjekk::load(&mut tx, &[id]).await?.contains_key(&(id, site_id));
    if open {
        let before = sqlx::query_scalar!(
            "SELECT status FROM site_visits WHERE trip_id = $1 AND site_id = $2 FOR UPDATE",
            id,
            site_id,
        )
        .fetch_one(&mut *tx)
        .await?;
        let status = if input.done {
            VisitMark::Ferdig
        } else {
            VisitMark::HoppetOver
        }
        .as_str();
        sqlx::query!(
            r#"UPDATE site_visits
                  SET status = $3, status_at = COALESCE(status_at, left_at, now()), resolved_at = now(), resolved_by = $4
                WHERE trip_id = $1 AND site_id = $2"#,
            id,
            site_id,
            status,
            ctx.user.id,
        )
        .execute(&mut *tx)
        .await?;
        super::kundevarsel::mark_changed(&mut tx, ctx.org_id, id, site_id).await?;
        let before = json!({ "site_id": site_id, "status": before });
        let after = json!({ "site_id": site_id, "status": status });
        audit::record(
            &mut tx,
            ctx.audit("trip.resolve", "trip", id, Some(&before), Some(&after)),
        )
        .await?;
    }
    let trip = detail(&mut tx, trip).await?;
    tx.commit().await?;
    Ok(Json(trip))
}

#[derive(Deserialize, ToSchema)]
pub struct NewStopInput {
    /// Lages av appen, så den kan sendes på nytt uten at stedet blir lagret to ganger.
    pub id: Uuid,
    pub name: String,
    pub address: Option<String>,
    pub lat: f64,
    pub lon: f64,
    /// Legg stedet til sist i ruta turen kjører.
    #[serde(default)]
    pub add_to_route: bool,
    /// Når sjåføren trykket, fra telefonen.
    pub at: Option<DateTime<Utc>>,
}

/// Sjåføren lagrer et nytt sted der hen står, mens hen er ute og kjører.
#[utoipa::path(post, operation_id = "tur_new_stop", path = "/api/sesongdrift/turer/{id}/steder", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = NewStopInput,
    responses((status = 200, body = Stop), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn new_stop(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<NewStopInput>,
) -> AppResult<Json<Stop>> {
    ctx.require_module(Module::Sesongdrift)?;
    let name = input.name.trim();
    if name.is_empty() || name.chars().count() > 200 {
        return Err(AppError::BadRequest("Gi stedet et navn.".into()));
    }
    if !(-90.0..=90.0).contains(&input.lat) || !(-180.0..=180.0).contains(&input.lon) {
        return Err(AppError::BadRequest("Ugyldig posisjon.".into()));
    }
    let address = input.address.as_deref().map(str::trim).filter(|a| !a.is_empty());
    let now = Utc::now();
    let at = input.at.unwrap_or(now).min(now);

    let mut tx = ctx.begin(&state.pool).await?;
    let trip = load_own(&mut tx, &ctx, id).await?;
    let at = at.max(trip.started_at);
    let created = sqlx::query!(
        r#"INSERT INTO sites (id, organization_id, name, address, position, note)
           VALUES ($1, $2, $3, $4, ST_SetSRID(ST_MakePoint($6::float8, $5::float8), 4326),
                   'Lagt til av sjåføren under tur. Sjekk navn og kunde.')
           ON CONFLICT DO NOTHING"#,
        input.id,
        ctx.org_id,
        name,
        address,
        input.lat,
        input.lon,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected()
        == 1;

    if created {
        let after = json!({ "name": name, "address": address, "lat": input.lat, "lon": input.lon, "trip_id": trip.id });
        audit::record(
            &mut tx,
            ctx.audit("site.create", "site", input.id, None::<&()>, Some(&after)),
        )
        .await?;
        if let (true, Some(route_id)) = (input.add_to_route, trip.route_id) {
            add_to_route(&mut tx, &ctx, route_id, input.id).await?;
        }
        // Stedet skal telle som besøkt selv om turen ikke har rute-oppføringen.
        sqlx::query!(
            r#"INSERT INTO site_visits (organization_id, trip_id, site_id, arrived_at, left_at)
               VALUES ($1, $2, $3, $4, $4)
               ON CONFLICT (trip_id, site_id) DO NOTHING"#,
            ctx.org_id,
            trip.id,
            input.id,
            at,
        )
        .execute(&mut *tx)
        .await?;
    }
    // Er det sendt på nytt, finnes besøket fra før. Et annet sted med samme id gir «finnes ikke».
    let stop = stops(&mut tx, trip.id)
        .await?
        .into_iter()
        .find(|s| s.site_id == input.id)
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(stop))
}

/// Legger stedet sist i ruta, etter både steder og veier.
async fn add_to_route(tx: &mut Tx, ctx: &OrgContext, route_id: Uuid, site_id: Uuid) -> AppResult<()> {
    // Låsen gjør at to sjåfører ikke får samme plass.
    let found = sqlx::query_scalar!(
        "SELECT id FROM routes WHERE id = $1 AND archived_at IS NULL FOR UPDATE",
        route_id
    )
    .fetch_optional(&mut **tx)
    .await?;
    if found.is_none() {
        return Ok(());
    }
    sqlx::query!(
        r#"INSERT INTO route_sites (organization_id, route_id, site_id, position, step)
           SELECT $1, $2, $3,
                  COALESCE((SELECT max(position) FROM route_sites WHERE route_id = $2), 0) + 1,
                  COALESCE(GREATEST((SELECT max(step) FROM route_sites WHERE route_id = $2),
                                    (SELECT max(step) FROM route_roads WHERE route_id = $2)), 0) + 1"#,
        ctx.org_id,
        route_id,
        site_id,
    )
    .execute(&mut **tx)
    .await?;
    let after = json!({ "added_site_id": site_id });
    audit::record(
        tx,
        ctx.audit("route.update", "route", route_id, None::<&()>, Some(&after)),
    )
    .await?;
    Ok(())
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct TrackQuery {
    /// Bare de siste så mange minuttene.
    pub minutter: Option<i32>,
}

#[derive(Serialize, ToSchema)]
pub struct Track {
    /// GeoJSON LineString (WGS84), forenklet, eller MultiLineString når `snapped`. Null når det ikke finnes punkter (eller de er slettet).
    #[schema(value_type = Option<std::collections::HashMap<String, serde_json::Value>>)]
    pub geometry: Option<Value>,
    /// Sant når sporet er lagt langs veien (MultiLineString). Ellers er det rå GPS.
    pub snapped: bool,
    /// Hull i sporet: over 3 minutter uten punkter mens bilen flyttet seg. Tom når `minutter` er satt.
    pub gaps: Vec<TrackGap>,
}

#[derive(Serialize, ToSchema)]
pub struct TrackGap {
    pub from: DateTime<Utc>,
    pub to: DateTime<Utc>,
}

/// Sporet for turen. For driftsleder og turens egen sjåfør.
#[utoipa::path(get, operation_id = "tur_track", path = "/api/sesongdrift/turer/{id}/spor", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path), TrackQuery),
    responses((status = 200, body = Track), (status = 404, body = ErrorBody)))]
pub async fn track(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<TrackQuery>,
) -> AppResult<Json<Track>> {
    ctx.require_module(Module::Sesongdrift)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let trip = load_visible(&mut tx, &ctx, id).await?;
    let since = q
        .minutter
        .map(|m| Utc::now() - Duration::minutes(m.clamp(1, 24 * 60) as i64));
    let geometry = sqlx::query_scalar!(
        r#"SELECT ST_AsGeoJSON(ST_Simplify(ST_MakeLine(position ORDER BY recorded_at), 0.00002), 6)::jsonb
             FROM trip_points
            WHERE trip_id = $1 AND ($2::timestamptz IS NULL OR recorded_at >= $2)
           HAVING count(*) >= 2"#,
        trip.id,
        since,
    )
    .fetch_optional(&mut *tx)
    .await?
    .flatten();
    let gaps = if since.is_none() {
        sqlx::query_as!(
            TrackGap,
            r#"SELECT prev_at AS "from!", recorded_at AS "to!"
                 FROM (SELECT recorded_at, position,
                              lag(recorded_at) OVER w AS prev_at, lag(position) OVER w AS prev_position
                         FROM trip_points WHERE trip_id = $1
                       WINDOW w AS (ORDER BY recorded_at)) p
                WHERE recorded_at - prev_at > make_interval(secs => $2)
                  AND ST_Distance(position::geography, prev_position::geography) > $3
                ORDER BY recorded_at"#,
            trip.id,
            GAP_S,
            GAP_MOVED_M,
        )
        .fetch_all(&mut *tx)
        .await?
    } else {
        Vec::new()
    };
    // Hele sporet legges langs veien (OSRM). Den levende visningen (siste minutter) beholder rå posisjon.
    let mut snapped = false;
    let mut geometry = geometry;
    if since.is_none()
        && geometry.is_some()
        && let Some(base) = state.cfg.osrm_url.as_deref()
    {
        let punkter = sqlx::query!(
            r#"SELECT ST_X(position) AS "lon!", ST_Y(position) AS "lat!", recorded_at
                 FROM (SELECT position, recorded_at, row_number() OVER (ORDER BY recorded_at) AS nr, count(*) OVER () AS n
                         FROM trip_points
                        WHERE trip_id = $1 AND (accuracy_m IS NULL OR accuracy_m <= $2)) p
                -- Lange turer tynnes, så hele natta blir med.
                WHERE (nr - 1) % (n / 5000 + 1) = 0
                ORDER BY recorded_at"#,
            trip.id,
            VISIT_MAX_ACCURACY_M,
        )
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        let punkter: Vec<_> = punkter
            .iter()
            .map(|p| (p.lon, p.lat, p.recorded_at.timestamp()))
            .collect();
        if let Some(g) = super::super::kart::snapp_spor(base, &punkter).await {
            geometry = Some(g);
            snapped = true;
        }
        return Ok(Json(Track {
            geometry,
            snapped,
            gaps,
        }));
    }
    tx.commit().await?;
    Ok(Json(Track {
        geometry,
        snapped,
        gaps,
    }))
}
