//! Ruter: steder i kjørerekkefølge, og veiroder (veistykker for jobb og transport).

use axum::{
    Json,
    extract::{Path, Query, State},
};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::required_name,
    modules::Module,
};

#[derive(Serialize, ToSchema)]
pub struct Route {
    pub id: Uuid,
    pub name: String,
    /// Stedene i kjørerekkefølge.
    pub site_ids: Vec<Uuid>,
    /// Veiroder i rekkefølge: veistykker det skal jobbes på («jobb») eller kjøres for å komme videre («transport»).
    pub roads: Vec<RouteRoad>,
    /// Stedene og veirodene i kjørerekkefølge, som plasser i `site_ids` og `roads`.
    pub steps: Vec<RouteStep>,
    /// Hvem som vanligvis kjører ruten, og med hvilken maskin.
    pub assignment: RouteAssignment,
    /// Hvem som kjører på datoen det spørres om (`dato`): byttet for den natten hvis det finnes, ellers den faste.
    /// Tom når listen hentes uten dato.
    pub assignment_for_date: Option<RouteAssignment>,
    /// Bytter som står igjen fra og med i dag, tidligste først.
    pub nights: Vec<RouteNight>,
    /// Tid på stedene i ruten: stedets egen tid, ellers typisk tid fra turene. Kjøring mellom stedene er ikke med.
    pub estimate: RouteEstimate,
    pub archived: bool,
}

#[derive(Serialize, ToSchema)]
pub struct RouteEstimate {
    /// Summen av tiden på stedene som har en tid, i minutter.
    pub minutes: i32,
    /// Hvor mange av stedene som har en tid å regne med.
    pub sites_with_time: i32,
    pub sites_total: i32,
}

#[derive(Serialize, ToSchema)]
pub struct RouteNight {
    pub date: NaiveDate,
    pub assignment: RouteAssignment,
}

#[derive(Serialize, ToSchema)]
pub struct RouteAssignment {
    pub user_id: Option<Uuid>,
    pub user_name: Option<String>,
    pub equipment_id: Option<Uuid>,
    pub equipment_name: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct RouteAssignmentInput {
    /// Fast sjåfør. Tom: ingen.
    pub user_id: Option<Uuid>,
    /// Fast maskin. Tom: ingen.
    pub equipment_id: Option<Uuid>,
}

/// Ett steg i ruten: et sted eller en veirode, pekt ut med plassen i `site_ids` eller `roads` (fra 0).
#[derive(Serialize, Deserialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
pub struct RouteStep {
    /// «sted» eller «vei».
    pub kind: StepKind,
    pub index: i32,
}

#[derive(Serialize, Deserialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum StepKind {
    Sted,
    Vei,
}

#[derive(Serialize, ToSchema)]
pub struct RouteRoad {
    pub id: Uuid,
    /// «jobb», «transport» eller «omrade».
    pub kind: String,
    pub name: Option<String>,
    /// GeoJSON LineString, eller MultiLineString for et veifelt. Et område er Polygon, eller MultiPolygon når det
    /// har flere frittstående former.
    pub geometry: Value,
}

#[derive(Deserialize, ToSchema)]
pub struct RouteRoadInput {
    /// «jobb», «transport» eller «omrade».
    pub kind: String,
    pub name: Option<String>,
    /// GeoJSON LineString eller MultiLineString. For et område: Polygon eller MultiPolygon.
    pub geometry: Value,
}

#[derive(Deserialize, ToSchema)]
pub struct RouteInput {
    pub name: String,
    pub site_ids: Vec<Uuid>,
    /// Utelates det, beholdes veirodene ruten har fra før.
    pub roads: Option<Vec<RouteRoadInput>>,
    /// Rekkefølgen på stedene og veirodene, med plassene i `site_ids` og `roads`. Hvert sted og hver vei må
    /// stå nøyaktig én gang. Utelates det, kommer stedene først og så veirodene.
    pub steps: Option<Vec<RouteStep>>,
    /// Utelates det, beholdes tildelingen ruten har fra før. En tom verdi fjerner sjåføren eller maskinen.
    pub assignment: Option<RouteAssignmentInput>,
    #[serde(default)]
    pub archived: bool,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Ta med arkiverte.
    #[serde(default)]
    pub arkiverte: bool,
    /// Gi også hvem som kjører på denne datoen (`assignment_for_date`).
    pub dato: Option<NaiveDate>,
}

async fn fetch(
    tx: &mut Tx,
    id: Option<Uuid>,
    include_archived: bool,
    dato: Option<NaiveDate>,
) -> AppResult<Vec<Route>> {
    let rows = sqlx::query!(
        r#"SELECT r.id, r.name,
                  COALESCE((SELECT array_agg(rs.site_id ORDER BY rs.position)
                              FROM route_sites rs WHERE rs.route_id = r.id), '{}') AS "site_ids!",
                  r.archived_at IS NOT NULL AS "archived!",
                  r.default_user_id, u.name AS "user_name?",
                  r.default_equipment_id, e.name AS "equipment_name?",
                  (rn.route_id IS NOT NULL) AS "natt_finnes!",
                  rn.user_id AS "natt_user_id?", nu.name AS "natt_user_name?",
                  rn.equipment_id AS "natt_equipment_id?", ne.name AS "natt_equipment_name?"
             FROM routes r
             LEFT JOIN users u ON u.id = r.default_user_id
             LEFT JOIN equipment e ON e.id = r.default_equipment_id
             LEFT JOIN route_nights rn ON rn.route_id = r.id AND rn.night = $3
             LEFT JOIN users nu ON nu.id = rn.user_id
             LEFT JOIN equipment ne ON ne.id = rn.equipment_id
            WHERE ($1::uuid IS NULL OR r.id = $1)
              AND ($2 OR r.archived_at IS NULL)
            ORDER BY r.name"#,
        id,
        include_archived,
        dato,
    )
    .fetch_all(&mut **tx)
    .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.id).collect();
    let road_rows = sqlx::query!(
        r#"SELECT route_id, id, kind, name, step, ST_AsGeoJSON(shape)::jsonb AS "geometry!"
             FROM route_roads WHERE route_id = ANY($1) ORDER BY position"#,
        &ids,
    )
    .fetch_all(&mut **tx)
    .await?;
    let site_steps = sqlx::query!(
        "SELECT route_id, step FROM route_sites WHERE route_id = ANY($1) ORDER BY position",
        &ids,
    )
    .fetch_all(&mut **tx)
    .await?;
    let night_rows = sqlx::query!(
        r#"SELECT n.route_id, n.night, n.user_id, u.name AS "user_name?", n.equipment_id, e.name AS "equipment_name?"
             FROM route_nights n
             LEFT JOIN users u ON u.id = n.user_id
             LEFT JOIN equipment e ON e.id = n.equipment_id
            WHERE n.route_id = ANY($1) AND n.night >= (now() AT TIME ZONE 'Europe/Oslo')::date
            ORDER BY n.night"#,
        &ids,
    )
    .fetch_all(&mut **tx)
    .await?;
    let estimates = sqlx::query!(
        r#"SELECT rs.route_id,
                  COALESCE(sum(COALESCE(s.plan_minutes, tt.typical)), 0)::int AS "minutes!",
                  count(COALESCE(s.plan_minutes, tt.typical))::int AS "sites_with_time!",
                  count(*)::int AS "sites_total!"
             FROM route_sites rs
             JOIN sites s ON s.id = rs.site_id
             LEFT JOIN LATERAL (
                 SELECT CASE WHEN count(*) >= 2 THEN GREATEST(1, round(percentile_cont(0.5) WITHIN GROUP (ORDER BY x.sek) / 60.0))::int END AS typical
                   FROM (SELECT EXTRACT(EPOCH FROM (COALESCE(v.left_at, v.status_at) - v.arrived_at))::float8 AS sek
                           FROM site_visits v
                          WHERE v.site_id = s.id AND v.status = 'ferdig' AND v.arrived_at IS NOT NULL
                            AND COALESCE(v.left_at, v.status_at) - v.arrived_at BETWEEN interval '1 minute' AND interval '6 hours'
                          ORDER BY v.arrived_at DESC
                          LIMIT 10) x
             ) tt ON true
            WHERE rs.route_id = ANY($1)
            GROUP BY rs.route_id"#,
        &ids,
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| Route {
            steps: {
                let mut v: Vec<(i32, u8, RouteStep)> = Vec::new();
                for (i, st) in site_steps.iter().filter(|x| x.route_id == r.id).enumerate() {
                    v.push((
                        st.step,
                        0,
                        RouteStep {
                            kind: StepKind::Sted,
                            index: i as i32,
                        },
                    ));
                }
                for (i, w) in road_rows.iter().filter(|x| x.route_id == r.id).enumerate() {
                    v.push((
                        w.step,
                        1,
                        RouteStep {
                            kind: StepKind::Vei,
                            index: i as i32,
                        },
                    ));
                }
                v.sort_by_key(|(step, slag, step_ref)| (*step, *slag, step_ref.index));
                v.into_iter().map(|(_, _, s)| s).collect()
            },
            estimate: estimates
                .iter()
                .find(|e| e.route_id == r.id)
                .map(|e| RouteEstimate {
                    minutes: e.minutes,
                    sites_with_time: e.sites_with_time,
                    sites_total: e.sites_total,
                })
                .unwrap_or(RouteEstimate {
                    minutes: 0,
                    sites_with_time: 0,
                    sites_total: 0,
                }),
            nights: night_rows
                .iter()
                .filter(|n| n.route_id == r.id)
                .map(|n| RouteNight {
                    date: n.night,
                    assignment: RouteAssignment {
                        user_id: n.user_id,
                        user_name: n.user_name.clone(),
                        equipment_id: n.equipment_id,
                        equipment_name: n.equipment_name.clone(),
                    },
                })
                .collect(),
            assignment_for_date: dato.map(|_| {
                if r.natt_finnes {
                    RouteAssignment {
                        user_id: r.natt_user_id,
                        user_name: r.natt_user_name.clone(),
                        equipment_id: r.natt_equipment_id,
                        equipment_name: r.natt_equipment_name.clone(),
                    }
                } else {
                    RouteAssignment {
                        user_id: r.default_user_id,
                        user_name: r.user_name.clone(),
                        equipment_id: r.default_equipment_id,
                        equipment_name: r.equipment_name.clone(),
                    }
                }
            }),
            roads: road_rows
                .iter()
                .filter(|w| w.route_id == r.id)
                .map(|w| RouteRoad {
                    id: w.id,
                    kind: w.kind.clone(),
                    name: w.name.clone(),
                    geometry: w.geometry.clone(),
                })
                .collect(),
            id: r.id,
            name: r.name,
            site_ids: r.site_ids,
            assignment: RouteAssignment {
                user_id: r.default_user_id,
                user_name: r.user_name,
                equipment_id: r.default_equipment_id,
                equipment_name: r.equipment_name,
            },
            archived: r.archived,
        })
        .collect())
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<Route> {
    fetch(tx, Some(id), true, None).await?.pop().ok_or(AppError::NotFound)
}

/// En vei er en LineString med minst to punkter, eller en MultiLineString av slike. Et område er en Polygon, eller
/// en MultiPolygon når det består av flere frittstående former.
fn valid_road_geometry(g: &Value, kind: &str) -> bool {
    if kind == "omrade" {
        // Hver form er en ytre ring og eventuelle øyer (hull som ikke skal brøytes). Hver ring er lukket
        // med minst tre ulike hjørner.
        let form = |f: &Value| {
            f.as_array().is_some_and(|rs| {
                !rs.is_empty()
                    && rs
                        .iter()
                        .all(|r| r.as_array().is_some_and(|r| r.len() >= 4 && r.first() == r.last()))
            })
        };
        let coords = &g["coordinates"];
        return match g.get("type").and_then(Value::as_str) {
            Some("Polygon") => form(coords),
            Some("MultiPolygon") => coords
                .as_array()
                .is_some_and(|fs| !fs.is_empty() && fs.iter().all(form)),
            _ => false,
        };
    }
    let line = |l: &Value| l.as_array().is_some_and(|c| c.len() >= 2);
    let coords = g.get("coordinates").and_then(Value::as_array);
    match (g.get("type").and_then(Value::as_str), coords) {
        (Some("LineString"), Some(c)) => c.len() >= 2,
        (Some("MultiLineString"), Some(c)) => !c.is_empty() && c.iter().all(line),
        _ => false,
    }
}

fn check(input: &RouteInput) -> AppResult<String> {
    let mut seen = std::collections::HashSet::new();
    if !input.site_ids.iter().all(|id| seen.insert(*id)) {
        return Err(AppError::BadRequest("Et sted kan bare stå én gang i ruten".into()));
    }
    for road in input.roads.iter().flatten() {
        if !matches!(road.kind.as_str(), "jobb" | "transport" | "omrade") {
            return Err(AppError::BadRequest(
                "Veiroden må være jobb, transport eller område".into(),
            ));
        }
        if !valid_road_geometry(&road.geometry, &road.kind) {
            return Err(AppError::BadRequest(
                "Veiroden må være en linje med minst to punkter, og et område en lukket flate".into(),
            ));
        }
    }
    required_name(&input.name, "Ruten")
}

/// Gjør rekkefølgen om til et stegnummer per sted og per vei. Uten `steps` kommer stedene først.
fn plan_steps(steps: Option<&[RouteStep]>, n_sites: usize, n_roads: usize) -> AppResult<(Vec<i32>, Vec<i32>)> {
    let mut sites = vec![-1; n_sites];
    let mut roads = vec![-1; n_roads];
    match steps {
        None => {
            sites.iter_mut().enumerate().for_each(|(i, s)| *s = i as i32);
            roads
                .iter_mut()
                .enumerate()
                .for_each(|(i, r)| *r = (n_sites + i) as i32);
        }
        Some(steps) => {
            let feil = || AppError::BadRequest("Rekkefølgen må ta med hvert sted og hver vei nøyaktig én gang".into());
            if steps.len() != n_sites + n_roads {
                return Err(feil());
            }
            for (n, st) in steps.iter().enumerate() {
                let slot = match st.kind {
                    StepKind::Sted => sites.get_mut(usize::try_from(st.index).map_err(|_| feil())?),
                    StepKind::Vei => roads.get_mut(usize::try_from(st.index).map_err(|_| feil())?),
                };
                match slot {
                    Some(v) if *v < 0 => *v = n as i32,
                    _ => return Err(feil()),
                }
            }
        }
    }
    Ok((sites, roads))
}

async fn set_roads(
    tx: &mut Tx,
    org_id: Uuid,
    route_id: Uuid,
    roads: &[RouteRoadInput],
    steps: &[i32],
) -> AppResult<()> {
    sqlx::query!("DELETE FROM route_roads WHERE route_id = $1", route_id)
        .execute(&mut **tx)
        .await?;
    for (i, road) in roads.iter().enumerate() {
        let name = road.name.as_deref().map(str::trim).filter(|n| !n.is_empty());
        sqlx::query!(
            r#"INSERT INTO route_roads (organization_id, route_id, position, kind, name, shape, step)
               VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_GeomFromGeoJSON($6::text), 4326), $7)"#,
            org_id,
            route_id,
            i as i32,
            road.kind,
            name,
            road.geometry.to_string(),
            steps[i],
        )
        .execute(&mut **tx)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(d) if matches!(d.code().as_deref(), Some("XX000" | "22023" | "22P02")) => {
                AppError::BadRequest("Veiroden kunne ikke leses".into())
            }
            _ => AppError::Db(e),
        })?;
    }
    Ok(())
}

/// Sjåføren må være ansatt i bedriften (ikke kunde), og maskinen må høre til den (RLS skjuler andres).
async fn check_assignment(tx: &mut Tx, org_id: Uuid, a: &RouteAssignmentInput) -> AppResult<()> {
    if let Some(user_id) = a.user_id {
        let ok = sqlx::query_scalar!(
            r#"SELECT EXISTS (SELECT 1 FROM memberships WHERE organization_id = $1 AND user_id = $2 AND role <> 'kunde') AS "ok!""#,
            org_id,
            user_id,
        )
        .fetch_one(&mut **tx)
        .await?;
        if !ok {
            return Err(AppError::BadRequest("Sjåføren må være ansatt i bedriften".into()));
        }
    }
    if let Some(equipment_id) = a.equipment_id {
        let ok = sqlx::query_scalar!(
            r#"SELECT EXISTS (SELECT 1 FROM equipment WHERE id = $1) AS "ok!""#,
            equipment_id,
        )
        .fetch_one(&mut **tx)
        .await?;
        if !ok {
            return Err(AppError::BadRequest("Fant ikke maskinen".into()));
        }
    }
    Ok(())
}

async fn set_assignment(tx: &mut Tx, org_id: Uuid, route_id: Uuid, a: &RouteAssignmentInput) -> AppResult<()> {
    check_assignment(tx, org_id, a).await?;
    sqlx::query!(
        "UPDATE routes SET default_user_id = $2, default_equipment_id = $3 WHERE id = $1",
        route_id,
        a.user_id,
        a.equipment_id,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn set_sites(tx: &mut Tx, org_id: Uuid, route_id: Uuid, site_ids: &[Uuid], steps: &[i32]) -> AppResult<()> {
    sqlx::query!("DELETE FROM route_sites WHERE route_id = $1", route_id)
        .execute(&mut **tx)
        .await?;
    // Plassen blant stedene følger kjørerekkefølgen, ikke rekkefølgen i `site_ids`: sjåførappen,
    // eksporten og rapportene sorterer på `position`.
    sqlx::query!(
        r#"INSERT INTO route_sites (organization_id, route_id, site_id, position, step)
           SELECT $1, $2, s.id, (row_number() OVER (ORDER BY s.step))::int, s.step
             FROM unnest($3::uuid[], $4::int[]) AS s(id, step)"#,
        org_id,
        route_id,
        site_ids,
        steps,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[utoipa::path(get, operation_id = "ruter_list", path = "/api/sesongdrift/ruter", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Route]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Route>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, q.arkiverte, q.dato).await?;
    tx.commit().await?;
    Ok(Json(list))
}

#[utoipa::path(post, operation_id = "ruter_create", path = "/api/sesongdrift/ruter", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = RouteInput,
    responses((status = 200, body = Route), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<RouteInput>,
) -> AppResult<Json<Route>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let name = check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let id = sqlx::query_scalar!(
        "INSERT INTO routes (organization_id, name, archived_at) VALUES ($1, $2, CASE WHEN $3 THEN now() END) RETURNING id",
        ctx.org_id,
        name,
        input.archived,
    )
    .fetch_one(&mut *tx)
    .await?;
    let roads = input.roads.as_deref().unwrap_or_default();
    let (site_steps, road_steps) = plan_steps(input.steps.as_deref(), input.site_ids.len(), roads.len())?;
    set_sites(&mut tx, ctx.org_id, id, &input.site_ids, &site_steps).await?;
    set_roads(&mut tx, ctx.org_id, id, roads, &road_steps).await?;
    if let Some(a) = &input.assignment {
        set_assignment(&mut tx, ctx.org_id, id, a).await?;
    }
    let created = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("route.create", "route", id, None::<&()>, Some(&created)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

/// En rute som kjøres eller er kalt ut, kan ikke slettes: sjåføren ville mistet stedene midt i jobben.
/// En glemt tur (ikke hørt fra på fire timer, som `erGlemt` i web) hindrer det ikke.
async fn check_not_in_use(tx: &mut Tx, id: Uuid) -> AppResult<()> {
    let driver = sqlx::query_scalar!(
        r#"SELECT u.name FROM trips t JOIN users u ON u.id = t.user_id
            WHERE t.route_id = $1 AND t.ended_at IS NULL
              AND COALESCE(t.last_position_at, t.started_at) > now() - interval '4 hours'
            ORDER BY t.helps_trip_id IS NOT NULL, t.started_at LIMIT 1"#,
        id,
    )
    .fetch_optional(&mut **tx)
    .await?;
    if let Some(name) = driver {
        return Err(AppError::Conflict(format!(
            "{name} kjører ruta nå. Den kan slettes når turen er avsluttet."
        )));
    }
    let called_out = sqlx::query_scalar!(
        r#"SELECT EXISTS (
               SELECT 1 FROM callout_routes cr JOIN callouts c ON c.id = cr.callout_id
                WHERE cr.route_id = $1 AND c.cancelled_at IS NULL
                  AND now() < GREATEST(c.created_at, c.start_at) + make_interval(hours => $2)
                  AND NOT EXISTS (SELECT 1 FROM trips t
                                   WHERE t.route_id = $1 AND t.ended_at > c.created_at
                                     AND t.started_at > c.created_at - make_interval(hours => $2))) AS "x!""#,
        id,
        crate::routes::utkall::VALID_HOURS as i32,
    )
    .fetch_one(&mut **tx)
    .await?;
    if called_out {
        return Err(AppError::Conflict(
            "Ruta er kalt ut nå. Avlys utkallet før du sletter den.".into(),
        ));
    }
    Ok(())
}

#[utoipa::path(put, operation_id = "ruter_update", path = "/api/sesongdrift/ruter/{id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = RouteInput,
    responses((status = 200, body = Route), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody),
        (status = 409, body = ErrorBody, description = "Ruta kjøres eller er kalt ut, og kan ikke arkiveres nå")))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<RouteInput>,
) -> AppResult<Json<Route>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let name = check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    if input.archived && !before.archived {
        check_not_in_use(&mut tx, id).await?;
    }
    sqlx::query!(
        "UPDATE routes SET name = $2, archived_at = CASE WHEN $3 THEN COALESCE(archived_at, now()) END WHERE id = $1",
        id,
        name,
        input.archived,
    )
    .execute(&mut *tx)
    .await?;
    // Utelates veirodene, beholdes de som de er, og rekkefølgen gjelder de som finnes.
    let n_roads = match &input.roads {
        Some(r) => r.len(),
        None => {
            sqlx::query_scalar!(r#"SELECT count(*) AS "n!" FROM route_roads WHERE route_id = $1"#, id)
                .fetch_one(&mut *tx)
                .await? as usize
        }
    };
    let (site_steps, road_steps) = plan_steps(input.steps.as_deref(), input.site_ids.len(), n_roads)?;
    set_sites(&mut tx, ctx.org_id, id, &input.site_ids, &site_steps).await?;
    if let Some(roads) = &input.roads {
        set_roads(&mut tx, ctx.org_id, id, roads, &road_steps).await?;
    } else {
        for (position, step) in road_steps.iter().enumerate() {
            sqlx::query!(
                "UPDATE route_roads SET step = $3 WHERE route_id = $1 AND position = $2",
                id,
                position as i32,
                step,
            )
            .execute(&mut *tx)
            .await?;
        }
    }
    if let Some(a) = &input.assignment {
        set_assignment(&mut tx, ctx.org_id, id, a).await?;
    }
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("route.update", "route", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

#[utoipa::path(put, operation_id = "ruter_natt_sett", path = "/api/sesongdrift/ruter/{id}/natt/{dato}", tag = "sesongdrift",
    params(
        ("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
        ("id" = Uuid, Path),
        ("dato" = NaiveDate, Path, description = "Natten bytte gjelder, som åååå-mm-dd."),
    ),
    request_body = RouteAssignmentInput,
    responses((status = 200, body = Route), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn night_set(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path((id, dato)): Path<(Uuid, NaiveDate)>,
    Json(input): Json<RouteAssignmentInput>,
) -> AppResult<Json<Route>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    check_assignment(&mut tx, ctx.org_id, &input).await?;
    sqlx::query!(
        r#"INSERT INTO route_nights (organization_id, route_id, night, user_id, equipment_id)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (route_id, night) DO UPDATE SET user_id = excluded.user_id, equipment_id = excluded.equipment_id"#,
        ctx.org_id,
        id,
        dato,
        input.user_id,
        input.equipment_id,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "route.night_set",
            "route",
            id,
            Some(&before.nights),
            Some(&after.nights),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

#[utoipa::path(delete, operation_id = "ruter_natt_slett", path = "/api/sesongdrift/ruter/{id}/natt/{dato}", tag = "sesongdrift",
    params(
        ("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
        ("id" = Uuid, Path),
        ("dato" = NaiveDate, Path, description = "Natten bytte gjelder, som åååå-mm-dd."),
    ),
    responses((status = 200, body = Route), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn night_delete(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path((id, dato)): Path<(Uuid, NaiveDate)>,
) -> AppResult<Json<Route>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!("DELETE FROM route_nights WHERE route_id = $1 AND night = $2", id, dato)
        .execute(&mut *tx)
        .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "route.night_delete",
            "route",
            id,
            Some(&before.nights),
            Some(&after.nights),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}
