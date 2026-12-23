//! Steder: veier, parkeringsplasser, næringsbygg og private innkjørsler.
//!
//! Et sted har alltid et punkt (`lat`/`lon`) og kan ha en geometri (GeoJSON): en linje for en vei
//! eller et område for en parkeringsplass. GPS-besøk måles mot geometrien hvis den finnes,
//! ellers mot punktet, med `radius_m` som slingringsmonn.

use axum::{
    Json,
    extract::{Path, Query, State},
};
use chrono::{DateTime, Utc};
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
    kinds::{SiteKind, SiteWork, WorkScope, clean, contact_name, phone, required_name},
    roles::Role,
    routes::stedsinfo::SitePoint,
};

/// Den man ringer om stedet: stedets egen kontaktperson, eller kundens når stedet ikke har en.
#[derive(Serialize, ToSchema)]
pub struct SiteContact {
    /// Kontaktpersonen, eller navnet på kunden når ingen person er lagt inn.
    pub name: Option<String>,
    pub phone: String,
    /// Kontakten er kundens, ikke stedets egen.
    pub from_customer: bool,
}

#[derive(Serialize, ToSchema)]
pub struct Site {
    pub id: Uuid,
    pub name: String,
    pub kind: SiteKind,
    pub address: Option<String>,
    pub lat: f64,
    pub lon: f64,
    /// GeoJSON-geometri (WGS84), hvis stedet er tegnet som linje eller område.
    #[schema(value_type = Option<std::collections::HashMap<String, serde_json::Value>>)]
    pub geometry: Option<Value>,
    /// Lengde i meter når geometrien er en linje.
    pub length_m: Option<f64>,
    /// Areal i kvadratmeter når geometrien er et område.
    pub area_m2: Option<f64>,
    pub radius_m: i32,
    pub customer_id: Option<Uuid>,
    pub customer_name: Option<String>,
    /// Stedets egen kontaktperson. Se `contact` for hvem man skal ringe.
    pub contact_name: Option<String>,
    pub contact_phone: Option<String>,
    /// Hvem man ringer om stedet. Tom når ingen har et nummer, og for rollen leser.
    pub contact: Option<SiteContact>,
    pub note: Option<String>,
    /// Tiden stedet tar, satt for hånd (minutter).
    pub plan_minutes: Option<i32>,
    /// Typisk tid fra de siste ferdige besøkene (median, minutter). Tom når det er færre enn to besøk.
    pub typical_minutes: Option<i32>,
    /// Antall besøk typisk tid bygger på (høyst 10).
    pub visits_counted: i64,
    /// Sist stedet ble brøytet: markert ferdig, eller bilen har vært innom og kjørt videre uten å hoppe over det.
    pub last_done_at: Option<DateTime<Utc>>,
    /// Stedets eget valg av brøyting eller strøing.
    pub work: SiteWork,
    /// Det som gjelder på stedet når kundens valg er tatt med.
    pub effective_work: WorkScope,
    pub archived: bool,
    /// Kummer, fartshumper, kanter og hvor snøen skal.
    pub points: Vec<SitePoint>,
    /// Punkter fra vegdatabanken som lederen har skjult.
    pub hidden_points: i64,
}

#[derive(Deserialize, ToSchema)]
pub struct SiteInput {
    pub name: String,
    pub kind: SiteKind,
    pub address: Option<String>,
    /// Kan utelates når `geometry` er satt; da brukes et punkt på geometrien.
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    /// GeoJSON Point, LineString, Polygon, MultiLineString eller MultiPolygon (WGS84).
    #[schema(value_type = Option<std::collections::HashMap<String, serde_json::Value>>)]
    pub geometry: Option<Value>,
    /// Hvor nær bilen må være for at stedet regnes som besøkt. Standard 30 m.
    pub radius_m: Option<i32>,
    pub customer_id: Option<Uuid>,
    /// Kontaktperson for stedet, når det er en annen enn kundens.
    pub contact_name: Option<String>,
    /// Må fylles ut når `contact_name` er det.
    pub contact_phone: Option<String>,
    pub note: Option<String>,
    /// Tiden stedet vanligvis tar, i minutter (1–1440). Tom: bruk typisk tid fra turene.
    pub plan_minutes: Option<i32>,
    /// Brøyting, strøing eller begge deler her. Utelatt: uendret (som kunden for nye steder).
    #[serde(default)]
    pub work: Option<SiteWork>,
    #[serde(default)]
    pub archived: bool,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Ta med arkiverte.
    #[serde(default)]
    pub arkiverte: bool,
}

const GEOMETRY_TYPES: [&str; 5] = ["Point", "LineString", "Polygon", "MultiLineString", "MultiPolygon"];

struct Checked {
    name: String,
    point: Option<(f64, f64)>,
    geometry: Option<String>,
    radius_m: i32,
    contact_name: Option<String>,
    contact_phone: Option<String>,
}

fn check(input: &SiteInput) -> AppResult<Checked> {
    let name = required_name(&input.name, "Stedet")?;
    let point = match (input.lat, input.lon) {
        (Some(lat), Some(lon)) => {
            if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
                return Err(AppError::BadRequest("Ugyldig posisjon".into()));
            }
            Some((lat, lon))
        }
        (None, None) => None,
        _ => return Err(AppError::BadRequest("Både lat og lon må fylles ut".into())),
    };
    let geometry = match &input.geometry {
        None | Some(Value::Null) => None,
        Some(g) => {
            let ok = g
                .get("type")
                .and_then(Value::as_str)
                .is_some_and(|t| GEOMETRY_TYPES.contains(&t))
                && g.get("coordinates").is_some_and(Value::is_array);
            if !ok {
                return Err(AppError::BadRequest(
                    "Geometrien må være GeoJSON (punkt, linje eller område)".into(),
                ));
            }
            Some(g.to_string())
        }
    };
    if point.is_none() && geometry.is_none() {
        return Err(AppError::BadRequest("Stedet må ha en posisjon på kartet".into()));
    }
    if input.plan_minutes.is_some_and(|m| !(1..=1440).contains(&m)) {
        return Err(AppError::BadRequest("Tiden må være mellom 1 og 1440 minutter".into()));
    }
    let radius_m = input.radius_m.unwrap_or(30);
    if !(5..=500).contains(&radius_m) {
        return Err(AppError::BadRequest("Radius må være mellom 5 og 500 meter".into()));
    }
    let contact_name = contact_name(input.contact_name.clone())?;
    let contact_phone = phone(input.contact_phone.clone())?;
    if contact_name.is_some() && contact_phone.is_none() {
        return Err(AppError::BadRequest("Skriv telefonnummeret til kontaktpersonen".into()));
    }
    Ok(Checked {
        contact_name,
        contact_phone,
        name,
        point,
        geometry,
        radius_m,
    })
}

/// Ugyldig geometri fra PostGIS (XX000/22023) er klientens feil.
fn geometry_error(e: sqlx::Error) -> AppError {
    match &e {
        sqlx::Error::Database(d) if matches!(d.code().as_deref(), Some("XX000" | "22023")) => {
            AppError::BadRequest("Geometrien kunne ikke leses".into())
        }
        _ => AppError::Db(e),
    }
}

pub(crate) async fn fetch(tx: &mut Tx, id: Option<Uuid>, include_archived: bool) -> AppResult<Vec<Site>> {
    let rows = sqlx::query!(
        r#"SELECT s.id, s.name, s.kind, s.address,
                  ST_Y(s.position) AS "lat!", ST_X(s.position) AS "lon!",
                  ST_AsGeoJSON(s.shape)::jsonb AS geometry,
                  CASE WHEN GeometryType(s.shape) IN ('LINESTRING', 'MULTILINESTRING')
                       THEN ST_Length(s.shape::geography) END AS length_m,
                  CASE WHEN GeometryType(s.shape) IN ('POLYGON', 'MULTIPOLYGON')
                       THEN ST_Area(s.shape::geography) END AS area_m2,
                  s.radius_m, s.customer_id, c.name AS "customer_name?", s.contact_name, s.contact_phone,
                  c.contact_name AS "customer_contact?", c.phone AS "customer_phone?", s.note, s.plan_minutes,
                  s.work, site_work(s.work, c.work) AS "effective_work!",
                  CASE WHEN t.n >= 2 THEN GREATEST(1, round(t.median / 60.0))::int END AS typical_minutes,
                  t.n AS "visits_counted!",
                  (SELECT max(COALESCE(v.status_at, v.left_at)) FROM site_visits v
                    WHERE v.site_id = s.id AND v.status IS DISTINCT FROM 'hoppet_over'
                      AND (v.status = 'ferdig' OR v.left_at IS NOT NULL)) AS last_done_at,
                  s.archived_at IS NOT NULL AS "archived!",
                  COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind,
                                       'lat', ST_Y(p.position), 'lon', ST_X(p.position), 'note', p.note,
                                       'created_by', p.created_by, 'nvdb_id', p.nvdb_id, 'confirmed', p.confirmed, 'created_by_name', u.name) ORDER BY p.created_at)
                              FROM site_points p LEFT JOIN users u ON u.id = p.created_by
                             WHERE p.site_id = s.id AND NOT p.hidden), '[]') AS "points!: sqlx::types::Json<Vec<SitePoint>>",
                  (SELECT count(*) FROM site_points p WHERE p.site_id = s.id AND p.hidden) AS "hidden_points!"
             FROM sites s
             LEFT JOIN customers c ON c.id = s.customer_id
             LEFT JOIN LATERAL (
                 SELECT count(*) AS n,
                        percentile_cont(0.5) WITHIN GROUP (ORDER BY x.sek) AS median
                   FROM (SELECT EXTRACT(EPOCH FROM (COALESCE(v.left_at, v.status_at) - v.arrived_at))::float8 AS sek
                           FROM site_visits v
                          WHERE v.site_id = s.id AND v.status = 'ferdig' AND v.arrived_at IS NOT NULL
                            AND COALESCE(v.left_at, v.status_at) - v.arrived_at BETWEEN interval '1 minute' AND interval '6 hours'
                          ORDER BY v.arrived_at DESC
                          LIMIT 10) x
             ) t ON true
            WHERE ($1::uuid IS NULL OR s.id = $1)
              AND ($2 OR s.archived_at IS NULL)
            ORDER BY s.name"#,
        id,
        include_archived,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            let contact = match (&r.contact_phone, r.customer_phone) {
                (Some(phone), _) => Some(SiteContact {
                    name: r.contact_name.clone(),
                    phone: phone.clone(),
                    from_customer: false,
                }),
                (None, Some(phone)) => Some(SiteContact {
                    name: r.customer_contact.or_else(|| r.customer_name.clone()),
                    phone,
                    from_customer: true,
                }),
                (None, None) => None,
            };
            Ok(Site {
                id: r.id,
                name: r.name,
                kind: SiteKind::from_db(&r.kind)?,
                address: r.address,
                lat: r.lat,
                lon: r.lon,
                geometry: r.geometry,
                length_m: r.length_m.map(|m| m.round()),
                area_m2: r.area_m2.map(|m| m.round()),
                radius_m: r.radius_m,
                customer_id: r.customer_id,
                customer_name: r.customer_name,
                contact_name: r.contact_name,
                contact_phone: r.contact_phone,
                contact,
                note: r.note,
                plan_minutes: r.plan_minutes,
                typical_minutes: r.typical_minutes,
                visits_counted: r.visits_counted,
                last_done_at: r.last_done_at,
                work: SiteWork::from_db(&r.work)?,
                effective_work: WorkScope::from_db(&r.effective_work)?,
                archived: r.archived,
                points: r.points.0,
                hidden_points: r.hidden_points,
            })
        })
        .collect()
}

/// Punktene har sine egne linjer i endringsloggen, og det kan være mange av dem.
fn without_points(site: &Site) -> Value {
    let mut v = serde_json::to_value(site).unwrap_or_default();
    if let Some(o) = v.as_object_mut() {
        o.remove("points");
        o.remove("hidden_points");
        // Følger av stedet og kunden.
        o.remove("contact");
        o.remove("effective_work");
    }
    v
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<Site> {
    fetch(tx, Some(id), true).await?.pop().ok_or(AppError::NotFound)
}

/// Alle steder i organisasjonen.
#[utoipa::path(get, operation_id = "steder_list", path = "/api/steder", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Site]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Site>>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let mut list = fetch(&mut tx, None, q.arkiverte).await?;
    tx.commit().await?;
    // En leser kan være utenfor bedriften og trenger ikke ringe kundene.
    if ctx.role == Role::Leser {
        for s in &mut list {
            (s.contact_name, s.contact_phone, s.contact) = (None, None, None);
        }
    }
    Ok(Json(list))
}

#[utoipa::path(post, operation_id = "steder_create", path = "/api/steder", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = SiteInput,
    responses((status = 200, body = Site), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<SiteInput>,
) -> AppResult<Json<Site>> {
    ctx.require_manager()?;
    let c = check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let id = sqlx::query_scalar!(
        r#"WITH g AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($8::text), 4326) AS shape)
           INSERT INTO sites (organization_id, customer_id, name, kind, address, position, shape, radius_m, note,
                              archived_at, plan_minutes, contact_name, contact_phone, work)
           SELECT $1, $2, $3, $4, $5,
                  COALESCE(ST_SetSRID(ST_MakePoint($7::float8, $6::float8), 4326), ST_PointOnSurface(g.shape)),
                  g.shape, $9, $10, CASE WHEN $11 THEN now() END, $12, $13, $14, COALESCE($15, 'som_kunden')
             FROM g
           RETURNING id"#,
        ctx.org_id,
        input.customer_id,
        c.name,
        input.kind.as_str(),
        clean(input.address),
        c.point.map(|p| p.0),
        c.point.map(|p| p.1),
        c.geometry,
        c.radius_m,
        clean(input.note),
        input.archived,
        input.plan_minutes,
        c.contact_name,
        c.contact_phone,
        input.work.map(|w| w.as_str()),
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(geometry_error)?;
    let created = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("site.create", "site", id, None::<&()>, Some(&created)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

#[utoipa::path(put, operation_id = "steder_update", path = "/api/steder/{id}", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = SiteInput,
    responses((status = 200, body = Site), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<SiteInput>,
) -> AppResult<Json<Site>> {
    ctx.require_manager()?;
    let c = check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!(
        r#"WITH g AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($8::text), 4326) AS shape)
           UPDATE sites s
              SET customer_id = $2, name = $3, kind = $4, address = $5,
                  position = COALESCE(ST_SetSRID(ST_MakePoint($7::float8, $6::float8), 4326),
                                      ST_PointOnSurface(g.shape)),
                  shape = g.shape, radius_m = $9, note = $10, plan_minutes = $12,
                  contact_name = $13, contact_phone = $14, work = COALESCE($15, s.work),
                  archived_at = CASE WHEN $11 THEN COALESCE(s.archived_at, now()) END
             FROM g
            WHERE s.id = $1"#,
        id,
        input.customer_id,
        c.name,
        input.kind.as_str(),
        clean(input.address),
        c.point.map(|p| p.0),
        c.point.map(|p| p.1),
        c.geometry,
        c.radius_m,
        clean(input.note),
        input.archived,
        input.plan_minutes,
        c.contact_name,
        c.contact_phone,
        input.work.map(|w| w.as_str()),
    )
    .execute(&mut *tx)
    .await
    .map_err(geometry_error)?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "site.update",
            "site",
            id,
            Some(&without_points(&before)),
            Some(&without_points(&after)),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}
