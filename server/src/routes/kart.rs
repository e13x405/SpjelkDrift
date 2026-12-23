//! Kart: la en tegnet vei følge veinettet (OSRM, selvdriftet). Uten OSRM svarer vi 503,
//! og web-appen tegner rette streker mellom klikkene. Og veiene i et tegnet område (Vegvesenets NVDB).

use std::time::Duration;

use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;

use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
};

#[derive(Deserialize, ToSchema)]
pub struct SnapInput {
    /// Klikkene på kartet som [lon, lat], i rekkefølge. 2–100 punkter.
    pub points: Vec<[f64; 2]>,
}

#[derive(Serialize, ToSchema)]
pub struct SnapResult {
    /// GeoJSON LineString langs veien.
    #[schema(value_type = std::collections::HashMap<String, serde_json::Value>)]
    pub geometry: Value,
    pub distance_m: f64,
    /// Kjøretid i sekunder, uten kø og føre.
    pub duration_s: f64,
}

/// La en linje følge veien.
#[utoipa::path(post, operation_id = "kart_snap", path = "/api/kart/snap", tag = "kart",
    params(("x-org-id" = Option<uuid::Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = SnapInput,
    responses((status = 200, body = SnapResult), (status = 400, body = ErrorBody), (status = 503, body = ErrorBody)))]
pub async fn snap(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<SnapInput>,
) -> AppResult<Json<SnapResult>> {
    // Sjåføren bruker den til veien fram til neste sted.
    ctx.require_driver()?;
    if !(2..=100).contains(&input.points.len()) {
        return Err(AppError::BadRequest("Trenger mellom 2 og 100 punkter".into()));
    }
    if input
        .points
        .iter()
        .any(|[lon, lat]| !(-180.0..=180.0).contains(lon) || !(-90.0..=90.0).contains(lat))
    {
        return Err(AppError::BadRequest("Ugyldig posisjon".into()));
    }
    let base = state.cfg.osrm_url.as_deref().ok_or(AppError::SnapUnavailable)?;
    let coords: Vec<String> = input
        .points
        .iter()
        .map(|[lon, lat]| format!("{lon:.6},{lat:.6}"))
        .collect();
    let url = format!(
        "{}/route/v1/driving/{}?overview=full&geometries=geojson",
        base.trim_end_matches('/'),
        coords.join(";")
    );
    let res: Value = async {
        reqwest::Client::new()
            .get(&url)
            .timeout(Duration::from_secs(5))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await
    }
    .await
    .map_err(|e| {
        tracing::warn!(error = %e, "OSRM svarte ikke");
        AppError::SnapUnavailable
    })?;
    let route = &res["routes"][0];
    match (
        route.get("geometry"),
        route["distance"].as_f64(),
        route["duration"].as_f64(),
    ) {
        (Some(geometry), Some(distance_m), Some(duration_s)) => Ok(Json(SnapResult {
            geometry: geometry.clone(),
            distance_m: distance_m.round(),
            duration_s: duration_s.round(),
        })),
        _ => Err(AppError::SnapUnavailable),
    }
}

#[derive(Deserialize, ToSchema)]
pub struct RoadsInArea {
    /// Hjørnene i området som [lon, lat], 3–200 punkter. Området lukkes av seg selv.
    pub polygon: Vec<[f64; 2]>,
}

#[derive(Serialize, ToSchema)]
pub struct FoundRoad {
    /// Veitype fra vegnettet, f.eks. «Enkel bilveg».
    pub kind: Option<String>,
    /// Vegsystemreferanse, f.eks. «KV1234 S1D1 m0-120». Vegnavn finnes ikke i dette uttrekket.
    pub reference: Option<String>,
    pub length_m: f64,
    /// GeoJSON LineString.
    #[schema(value_type = std::collections::HashMap<String, serde_json::Value>)]
    pub geometry: Value,
}

#[derive(Serialize, ToSchema)]
pub struct RoadsInAreaResult {
    pub roads: Vec<FoundRoad>,
    /// Sant når området var så stort at vi stoppet å hente flere. Tegn et mindre område.
    pub truncated: bool,
}

/// Største utstrekning på området, i grader. Omtrent 3 × 3 km.
const MAX_SPAN_LAT: f64 = 0.03;
const MAX_SPAN_LON: f64 = 0.06;
const PAGE_SIZE: usize = 1000;
const MAX_PAGES: usize = 5;

/// «LINESTRING Z (lat lon z, ...)» fra NVDB (bredde først) til [lon, lat].
fn parse_wkt(wkt: &str) -> Option<Vec<[f64; 2]>> {
    let rest = wkt.trim().strip_prefix("LINESTRING")?;
    let inner = rest.split_once('(')?.1.rsplit_once(')')?.0;
    let line: Vec<[f64; 2]> = inner
        .split(',')
        .filter_map(|p| {
            let mut n = p.split_whitespace().map(str::parse::<f64>);
            let lat = n.next()?.ok()?;
            let lon = n.next()?.ok()?;
            Some([lon, lat])
        })
        .collect();
    (line.len() >= 2).then_some(line)
}

/// Punkt i polygon (strålemetoden).
fn inside(poly: &[[f64; 2]], p: [f64; 2]) -> bool {
    let mut in_poly = false;
    let mut j = poly.len() - 1;
    for i in 0..poly.len() {
        let (a, b) = (poly[i], poly[j]);
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0] {
            in_poly = !in_poly;
        }
        j = i;
    }
    in_poly
}

/// Veiene i et tegnet område, fra Vegvesenets åpne vegnett. Ruteeditoren viser dem som forslag.
#[utoipa::path(post, operation_id = "kart_veier_i_omrade", path = "/api/kart/veier-i-omrade", tag = "kart",
    params(("x-org-id" = Option<uuid::Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = RoadsInArea,
    responses((status = 200, body = RoadsInAreaResult), (status = 400, body = ErrorBody), (status = 503, body = ErrorBody)))]
pub async fn roads_in_area(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<RoadsInArea>,
) -> AppResult<Json<RoadsInAreaResult>> {
    ctx.require_manager()?;
    let poly = input.polygon;
    if !(3..=200).contains(&poly.len()) {
        return Err(AppError::BadRequest("Området trenger mellom 3 og 200 hjørner".into()));
    }
    if poly
        .iter()
        .any(|[lon, lat]| !(-180.0..=180.0).contains(lon) || !(-90.0..=90.0).contains(lat))
    {
        return Err(AppError::BadRequest("Ugyldig posisjon".into()));
    }
    let fold = |i: usize, f: fn(f64, f64) -> f64, init: f64| poly.iter().map(|p| p[i]).fold(init, f);
    let (min_lon, max_lon) = (fold(0, f64::min, f64::MAX), fold(0, f64::max, f64::MIN));
    let (min_lat, max_lat) = (fold(1, f64::min, f64::MAX), fold(1, f64::max, f64::MIN));
    if max_lat - min_lat > MAX_SPAN_LAT || max_lon - min_lon > MAX_SPAN_LON {
        return Err(AppError::BadRequest(
            "Området er for stort. Tegn et mindre område, omtrent 3 × 3 km.".into(),
        ));
    }

    let client = reqwest::Client::new();
    let mut roads = Vec::new();
    let mut truncated = false;
    let mut next: Option<String> = None;
    for page in 0..MAX_PAGES {
        let url = match &next {
            Some(href) => href.clone(),
            None => reqwest::Url::parse_with_params(
                &state.cfg.nvdb_url,
                &[
                    (
                        "kartutsnitt",
                        format!("{min_lon:.6},{min_lat:.6},{max_lon:.6},{max_lat:.6}"),
                    ),
                    ("srid", "4326".to_string()),
                    ("antall", PAGE_SIZE.to_string()),
                ],
            )
            .map_err(|_| AppError::SnapUnavailable)?
            .to_string(),
        };
        let res: Value = async {
            client
                .get(&url)
                .header("X-Client", "spjelkdrift")
                .timeout(Duration::from_secs(15))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await
        }
        .await
        .map_err(|e| {
            tracing::warn!(error = %e, "NVDB svarte ikke");
            AppError::SnapUnavailable
        })?;
        for o in res["objekter"].as_array().into_iter().flatten() {
            let Some(line) = o["geometri"]["wkt"].as_str().and_then(parse_wkt) else {
                continue;
            };
            // Segmentet hører til området når midtpunktet ligger i det.
            if !inside(&poly, line[line.len() / 2]) {
                continue;
            }
            roads.push(FoundRoad {
                kind: o["typeVeg"].as_str().map(str::to_string),
                reference: o["vegsystemreferanse"]["kortform"].as_str().map(str::to_string),
                length_m: o["lengde"].as_f64().unwrap_or(0.0).round(),
                geometry: serde_json::json!({ "type": "LineString", "coordinates": line }),
            });
        }
        next = res["metadata"]["neste"]["href"].as_str().map(str::to_string);
        if next.is_none() {
            break;
        }
        if page + 1 == MAX_PAGES {
            truncated = true;
        }
    }
    Ok(Json(RoadsInAreaResult { roads, truncated }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wkt_fra_nvdb_snus_til_lon_lat() {
        let l = parse_wkt("LINESTRING Z (59.9 10.7 -14.8, 59.91 10.71 -13.0)").unwrap();
        assert_eq!(l, vec![[10.7, 59.9], [10.71, 59.91]]);
        assert!(parse_wkt("POINT (1 2)").is_none());
        assert!(parse_wkt("LINESTRING (59.9 10.7)").is_none());
    }

    #[test]
    fn punkt_i_polygon() {
        let kvadrat = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]];
        assert!(inside(&kvadrat, [0.5, 0.5]));
        assert!(!inside(&kvadrat, [1.5, 0.5]));
        assert!(!inside(&kvadrat, [0.5, -0.1]));
    }
}

/// Et GPS-punkt til veisnapping: lengdegrad, breddegrad, tidspunkt (unix-sekunder).
pub type SporPunkt = (f64, f64, i64);

const MATCH_BUNT: usize = 90;
const MATCH_RADIUS_M: u32 = 25;
const MIN_AVSTAND_M: f64 = 8.0;

fn avstand_m(a: &SporPunkt, b: &SporPunkt) -> f64 {
    let dlat = (b.1 - a.1).to_radians();
    let dlon = (b.0 - a.0).to_radians() * a.1.to_radians().cos();
    (dlat * dlat + dlon * dlon).sqrt() * 6_371_000.0
}

/// Fjerner punkter som ligger tettere enn 8 m (bilen sto stille), så OSRM får færre og bedre punkter.
fn tynn(punkter: &[SporPunkt]) -> Vec<SporPunkt> {
    let mut ut: Vec<SporPunkt> = Vec::with_capacity(punkter.len());
    for p in punkter {
        if ut.last().is_none_or(|s| avstand_m(s, p) >= MIN_AVSTAND_M) {
            ut.push(*p);
        }
    }
    ut
}

/// Legger GPS-sporet langs veien (OSRM match). Gir en MultiLineString, med ett ledd per sammenhengende strekning,
/// så hull (der GPS ikke traff en vei, f.eks. på en parkeringsplass) ikke blir rette streker.
/// None når OSRM ikke er satt opp eller ikke finner noe: da vises det rå sporet.
pub async fn snapp_spor(base: &str, punkter: &[SporPunkt]) -> Option<Value> {
    let punkter = tynn(punkter);
    if punkter.len() < 2 {
        return None;
    }
    let klient = reqwest::Client::new();
    let mut linjer: Vec<Value> = Vec::new();
    let mut start = 0;
    while start + 1 < punkter.len() {
        let slutt = (start + MATCH_BUNT).min(punkter.len());
        let bit = &punkter[start..slutt];
        // Neste bunt starter på siste punkt i denne, så strekningene henger sammen.
        start = if slutt == punkter.len() { slutt } else { slutt - 1 };
        if bit.len() < 2 {
            continue;
        }
        let coords: Vec<String> = bit.iter().map(|(lon, lat, _)| format!("{lon:.6},{lat:.6}")).collect();
        let tider: Vec<String> = bit.iter().map(|p| p.2.to_string()).collect();
        let radiuser: Vec<String> = bit.iter().map(|_| MATCH_RADIUS_M.to_string()).collect();
        let url = format!(
            "{}/match/v1/driving/{}?overview=full&geometries=geojson&gaps=split&tidy=true&timestamps={}&radiuses={}",
            base.trim_end_matches('/'),
            coords.join(";"),
            tider.join(";"),
            radiuser.join(";"),
        );
        let svar: Result<Value, reqwest::Error> = async {
            klient
                .get(&url)
                .timeout(Duration::from_secs(5))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await
        }
        .await;
        match svar {
            Ok(v) => {
                for m in v["matchings"].as_array().into_iter().flatten() {
                    if let Some(c) = m["geometry"]["coordinates"].as_array().filter(|c| c.len() >= 2) {
                        linjer.push(Value::Array(c.clone()));
                    }
                }
            }
            // «NoMatch» er 400. Den biten blir bare stående uten snapping, og vi går videre.
            Err(e) if e.status().is_some_and(|s| s.is_client_error()) => {}
            Err(e) => {
                tracing::warn!(error = %e, "OSRM match svarte ikke");
                return None;
            }
        }
    }
    if linjer.is_empty() {
        return None;
    }
    Some(serde_json::json!({ "type": "MultiLineString", "coordinates": linjer }))
}

#[cfg(test)]
mod tester {
    use super::*;

    #[test]
    fn tynner_ut_punkter_som_star_stille() {
        let p = vec![
            (10.0, 60.0, 0),
            (10.00001, 60.00001, 5),
            (10.0, 60.001, 10),
            (10.0, 60.00101, 15),
        ];
        let t = tynn(&p);
        assert_eq!(t.len(), 2);
        assert_eq!(t[1].2, 10);
    }
}
