//! Forslag til fartshumper og kummer på et sted, fra Vegvesenets åpne vegdatabank (NVDB).
//!
//! Lederen velger hvilke som skal med; ingenting lagres her. Kummene i NVDB er mest sluk, og dekningen er ujevn,
//! så dette er en hjelp til å merke og ikke en fasit. Dataene er under NLOD og krediteres der de vises.

use std::time::Duration;

use axum::{
    Json,
    extract::{Path, State},
};
use serde::Serialize;
use serde_json::Value;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    kinds::SitePointKind,
    modules::Module,
};

/// Så langt utenfor stedet tas punkter med: en kum i innkjøringen er også nyttig.
const MARGIN_M: f64 = 30.0;
/// Er stedet bare et punkt, vet vi ikke hvor stort det er.
const MARGIN_POINT_M: f64 = 75.0;
/// Et punkt av samme slag så nær er trolig det samme, merket for hånd.
const SAME_M: f64 = 4.0;
/// Største utstrekning, i grader. Omtrent 10 × 10 km.
const MAX_SPAN_LAT: f64 = 0.1;
const MAX_SPAN_LON: f64 = 0.2;
const PAGE_SIZE: usize = 1000;
const MAX_PAGES: usize = 5;

#[derive(Serialize, ToSchema)]
pub struct PointSuggestion {
    pub nvdb_id: i64,
    pub kind: SitePointKind,
    pub lat: f64,
    pub lon: f64,
    /// Hva slags, når det er registrert, f.eks. «Kuppelrist, høy».
    pub detail: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct PointSuggestions {
    pub points: Vec<PointSuggestion>,
    /// Sant når stedet er så stort at vi stoppet å hente flere.
    pub truncated: bool,
}

/// «POINT Z (lat lon z)» fra NVDB (bredde først) til (lat, lon).
fn parse_point(wkt: &str) -> Option<(f64, f64)> {
    let rest = wkt.trim().strip_prefix("POINT")?;
    let inner = rest.split_once('(')?.1.rsplit_once(')')?.0;
    let mut n = inner.split_whitespace().map(str::parse::<f64>);
    Some((n.next()?.ok()?, n.next()?.ok()?))
}

fn property<'a>(object: &'a Value, name: &str) -> Option<&'a str> {
    object["egenskaper"].as_array()?.iter().find(|e| e["navn"] == name)?["verdi"].as_str()
}

/// Henter én objekttype i et kartutsnitt («vest,sør,øst,nord»).
async fn fetch(base: &str, kind: SitePointKind, bbox: &str) -> AppResult<(Vec<PointSuggestion>, bool)> {
    let (object_type, detail) = match kind {
        SitePointKind::Fartshump => (103, "Type"),
        _ => (83, "Lokk/rist, type"),
    };
    let client = reqwest::Client::new();
    let mut found = vec![];
    let mut url = reqwest::Url::parse_with_params(
        &format!("{}/{object_type}", base.trim_end_matches('/')),
        &[
            ("kartutsnitt", bbox),
            ("srid", "4326"),
            ("inkluder", "egenskaper,geometri"),
            ("antall", &PAGE_SIZE.to_string()),
        ],
    )
    .map_err(|_| AppError::MapDataUnavailable)?
    .to_string();
    for _ in 0..MAX_PAGES {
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
            AppError::MapDataUnavailable
        })?;
        let objects = res["objekter"].as_array().map(Vec::as_slice).unwrap_or_default();
        for o in objects {
            let (Some(nvdb_id), Some((lat, lon))) =
                (o["id"].as_i64(), o["geometri"]["wkt"].as_str().and_then(parse_point))
            else {
                continue;
            };
            found.push(PointSuggestion {
                nvdb_id,
                kind,
                lat,
                lon,
                // Selve fartshumpen heter bare «Fartshump»; det trenger vi ikke si to ganger.
                detail: property(o, detail)
                    .filter(|d| *d != "Fartshump" && !d.starts_with("Utgår_"))
                    .map(str::to_string),
            });
        }
        // NVDB gir en lenke til neste side også når denne var den siste.
        match res["metadata"]["neste"]["href"].as_str() {
            Some(next) if objects.len() == PAGE_SIZE => url = next.to_string(),
            _ => return Ok((found, false)),
        }
    }
    Ok((found, true))
}

/// Fartshumper og kummer ved stedet, som ikke er merket fra før.
#[utoipa::path(get, operation_id = "steder_point_suggestions", path = "/api/steder/{id}/punktforslag", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = PointSuggestions), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody), (status = 503, body = ErrorBody)))]
pub async fn suggestions(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<PointSuggestions>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let area = sqlx::query!(
        r#"SELECT ST_XMin(b.g) AS "west!", ST_YMin(b.g) AS "south!", ST_XMax(b.g) AS "east!", ST_YMax(b.g) AS "north!",
                  b.margin AS "margin!"
             FROM (SELECT m.margin,
                          ST_Buffer(COALESCE(s.shape, s.position)::geography, m.margin)::geometry AS g
                     FROM sites s,
                          LATERAL (SELECT CASE WHEN s.shape IS NULL OR GeometryType(s.shape) = 'POINT'
                                               THEN $2::float8 ELSE $3::float8 END AS margin) m
                    WHERE s.id = $1) b"#,
        id,
        MARGIN_POINT_M,
        MARGIN_M,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    // Ingen transaksjon står åpen mens vi venter på NVDB.
    tx.commit().await?;
    if area.north - area.south > MAX_SPAN_LAT || area.east - area.west > MAX_SPAN_LON {
        return Err(AppError::BadRequest("Stedet er for stort til å hente forslag.".into()));
    }
    let bbox = format!("{:.6},{:.6},{:.6},{:.6}", area.west, area.south, area.east, area.north);
    let base = &state.cfg.nvdb_objekt_url;
    let (humps, manholes) = tokio::try_join!(
        fetch(base, SitePointKind::Fartshump, &bbox),
        fetch(base, SitePointKind::Kum, &bbox),
    )?;
    let truncated = humps.1 || manholes.1;
    let mut points = humps.0;
    points.extend(manholes.0);

    // Utsnittet er en firkant. Bare det som er ved stedet og ikke merket fra før, blir med.
    let (ids, kinds): (Vec<i64>, Vec<String>) = points.iter().map(|p| (p.nvdb_id, p.kind.as_str().to_string())).unzip();
    let (lats, lons): (Vec<f64>, Vec<f64>) = points.iter().map(|p| (p.lat, p.lon)).unzip();
    let mut tx = ctx.begin(&state.pool).await?;
    let keep: std::collections::HashSet<i64> = sqlx::query_scalar!(
        r#"SELECT n.id AS "id!"
             FROM unnest($2::int8[], $3::text[], $4::float8[], $5::float8[]) AS n(id, kind, lat, lon)
             JOIN sites s ON s.id = $1
            CROSS JOIN LATERAL (SELECT ST_SetSRID(ST_MakePoint(n.lon, n.lat), 4326)::geography AS g) p
            WHERE ST_DWithin(COALESCE(s.shape, s.position)::geography, p.g, $6)
              AND NOT EXISTS (SELECT 1 FROM site_points x
                               WHERE x.site_id = s.id
                                 AND (x.nvdb_id = n.id
                                      OR (x.kind = n.kind AND ST_DWithin(x.position::geography, p.g, $7))))"#,
        id,
        &ids,
        &kinds,
        &lats,
        &lons,
        area.margin,
        SAME_M,
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .collect();
    tx.commit().await?;
    points.retain(|p| keep.contains(&p.nvdb_id));
    Ok(Json(PointSuggestions { points, truncated }))
}

#[cfg(test)]
mod tests {
    use super::parse_point;

    #[test]
    fn punkt_fra_nvdb_har_bredde_forst() {
        assert_eq!(parse_point("POINT Z (61.116 10.467 207.9)"), Some((61.116, 10.467)));
        assert_eq!(parse_point("POINT (61.1 10.4)"), Some((61.1, 10.4)));
        assert_eq!(parse_point("LINESTRING (1 2, 3 4)"), None);
    }
}
