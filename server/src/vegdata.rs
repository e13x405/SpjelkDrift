//! Fartshumper og kummer ved stedene, fra Vegvesenets åpne vegdatabank (NVDB).
//!
//! Arbeideren henter dem når et sted er nytt eller flyttet, og ellers hver tredje måned. De legges inn som ikke
//! bekreftet: kummene i NVDB er mest sluk, og dekningen er ujevn. Lederen kan bekrefte eller skjule dem.
//! Dataene er under NLOD og krediteres der de vises.

use std::time::Duration;

use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

use crate::{audit, db, kinds::SitePointKind};

/// Så langt utenfor stedet tas punkter med: en kum i innkjøringen er også nyttig.
const MARGIN_M: f64 = 30.0;
/// Er stedet bare et punkt, vet vi ikke hvor stort det er.
const MARGIN_POINT_M: f64 = 75.0;
/// Et punkt av samme slag så nær er trolig det samme, merket for hånd.
pub const SAME_M: f64 = 4.0;
/// Største utstrekning, i grader. Omtrent 10 × 10 km.
const MAX_SPAN_LAT: f64 = 0.1;
const MAX_SPAN_LON: f64 = 0.2;
const PAGE_SIZE: usize = 1000;
const MAX_PAGES: usize = 5;
/// Så mange steder hentes i én runde, så jobbkøen ikke må vente lenge.
const SITES_PER_ROUND: i32 = 10;

struct Object {
    nvdb_id: i64,
    kind: SitePointKind,
    lat: f64,
    lon: f64,
    note: Option<String>,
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
async fn fetch(base: &str, kind: SitePointKind, bbox: &str) -> anyhow::Result<(Vec<Object>, bool)> {
    let object_type = if kind == SitePointKind::Fartshump { 103 } else { 83 };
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
    )?
    .to_string();
    for _ in 0..MAX_PAGES {
        let res: Value = client
            .get(&url)
            .header("X-Client", "spjelkdrift")
            .timeout(Duration::from_secs(15))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let objects = res["objekter"].as_array().map(Vec::as_slice).unwrap_or_default();
        for o in objects {
            let (Some(nvdb_id), Some((lat, lon))) =
                (o["id"].as_i64(), o["geometri"]["wkt"].as_str().and_then(parse_point))
            else {
                continue;
            };
            found.push(Object {
                nvdb_id,
                kind,
                lat,
                lon,
                // De fleste kummene ligger i høyde med veien. Bare en rist som stikker opp, er verdt å nevne.
                note: property(o, "Lokk/rist, type")
                    .filter(|d| matches!(*d, "Kuppelrist, lav" | "Kuppelrist, høy"))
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

/// Ser etter nye og flyttede steder hvert halve minutt.
pub async fn run(pool: PgPool, base: String) {
    if base.is_empty() {
        return;
    }
    loop {
        match fill(&pool, &base).await {
            // Flere kan stå for tur, f.eks. etter en import.
            Ok(n) if n == SITES_PER_ROUND as usize => continue,
            Ok(_) => {}
            Err(err) => tracing::warn!(error = %err, "kunne ikke hente fra NVDB"),
        }
        tokio::time::sleep(Duration::from_secs(30)).await;
    }
}

/// Henter for stedene som står for tur. Returnerer hvor mange som ble hentet.
///
/// Svarer ikke NVDB for et sted, prøves det igjen om en time, og runden stopper.
pub async fn fill(pool: &PgPool, base: &str) -> anyhow::Result<usize> {
    let mut tx = db::anon_tx(pool).await?;
    let sites = sqlx::query!(
        r#"SELECT org_id AS "org_id!", site_id AS "site_id!" FROM steder_uten_vegdata($1)"#,
        SITES_PER_ROUND
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    for (i, s) in sites.iter().enumerate() {
        if let Err(err) = fill_site(pool, base, s.org_id, s.site_id).await {
            tracing::warn!(site = %s.site_id, error = %err, "fikk ikke hentet fra NVDB");
            let mut tx = db::public_org_tx(pool, s.org_id).await?;
            sqlx::query!(
                "UPDATE sites SET nvdb_next_at = now() + interval '1 hour' WHERE id = $1",
                s.site_id
            )
            .execute(&mut *tx)
            .await?;
            tx.commit().await?;
            return Ok(i);
        }
    }
    Ok(sites.len())
}

async fn fill_site(pool: &PgPool, base: &str, org_id: Uuid, site_id: Uuid) -> anyhow::Result<()> {
    let mut tx = db::public_org_tx(pool, org_id).await?;
    let Some(area) = sqlx::query!(
        r#"SELECT ST_XMin(b.g) AS "west!", ST_YMin(b.g) AS "south!", ST_XMax(b.g) AS "east!", ST_YMax(b.g) AS "north!",
                  b.margin AS "margin!", b.nvdb_next_at AS "due!"
             FROM (SELECT m.margin, s.nvdb_next_at,
                          ST_Buffer(COALESCE(s.shape, s.position)::geography, m.margin)::geometry AS g
                     FROM sites s,
                          LATERAL (SELECT CASE WHEN s.shape IS NULL OR GeometryType(s.shape) = 'POINT'
                                               THEN $2::float8 ELSE $3::float8 END AS margin) m
                    WHERE s.id = $1) b"#,
        site_id,
        MARGIN_POINT_M,
        MARGIN_M,
    )
    .fetch_optional(&mut *tx)
    .await?
    else {
        return Ok(()); // Slettet i mellomtiden.
    };
    // Ingen transaksjon står åpen mens vi venter på NVDB.
    tx.commit().await?;

    let too_large = area.north - area.south > MAX_SPAN_LAT || area.east - area.west > MAX_SPAN_LON;
    let (points, complete) = if too_large {
        (vec![], false)
    } else {
        let bbox = format!("{:.6},{:.6},{:.6},{:.6}", area.west, area.south, area.east, area.north);
        let (mut points, more_humps) = fetch(base, SitePointKind::Fartshump, &bbox).await?;
        let (manholes, more_manholes) = fetch(base, SitePointKind::Kum, &bbox).await?;
        points.extend(manholes);
        (points, !more_humps && !more_manholes)
    };

    let ids: Vec<i64> = points.iter().map(|p| p.nvdb_id).collect();
    let kinds: Vec<String> = points.iter().map(|p| p.kind.as_str().to_string()).collect();
    let (lats, lons): (Vec<f64>, Vec<f64>) = points.iter().map(|p| (p.lat, p.lon)).unzip();
    let notes: Vec<Option<String>> = points.into_iter().map(|p| p.note).collect();
    let mut tx = db::public_org_tx(pool, org_id).await?;
    // Det som ikke lenger er ved stedet, eller er borte fra NVDB. Det noen har tatt stilling til, blir stående.
    let removed = sqlx::query!(
        r#"DELETE FROM site_points x USING sites s
            WHERE x.site_id = $1 AND s.id = x.site_id AND x.nvdb_id IS NOT NULL AND NOT x.confirmed AND NOT x.hidden
              AND (($3 AND x.nvdb_id <> ALL($2))
                   OR NOT ST_DWithin(COALESCE(s.shape, s.position)::geography, x.position::geography, $4))"#,
        site_id,
        &ids,
        complete,
        area.margin,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    // Utsnittet er en firkant. Bare det som er ved stedet og ikke merket for hånd, blir med.
    let added = sqlx::query!(
        r#"INSERT INTO site_points (organization_id, site_id, kind, position, note, nvdb_id, confirmed)
           SELECT s.organization_id, s.id, n.kind, p.g, n.note, n.id, false
             FROM unnest($2::int8[], $3::text[], $4::float8[], $5::float8[], $6::text[]) AS n(id, kind, lat, lon, note)
             JOIN sites s ON s.id = $1
            CROSS JOIN LATERAL (SELECT ST_SetSRID(ST_MakePoint(n.lon, n.lat), 4326) AS g) p
            WHERE ST_DWithin(COALESCE(s.shape, s.position)::geography, p.g::geography, $7)
              AND NOT EXISTS (SELECT 1 FROM site_points x
                               WHERE x.site_id = s.id AND x.nvdb_id IS NULL AND x.kind = n.kind
                                 AND ST_DWithin(x.position::geography, p.g::geography, $8))
           ON CONFLICT DO NOTHING"#,
        site_id,
        &ids,
        &kinds,
        &lats,
        &lons,
        &notes as &[Option<String>],
        area.margin,
        SAME_M,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if added + removed > 0 {
        let counts = json!({ "added": added, "removed": removed });
        audit::record_public(
            &mut tx,
            org_id,
            "site.road_data",
            "site",
            &site_id.to_string(),
            Some(counts),
        )
        .await?;
    }
    // Er stedet flyttet mens vi ventet, står det allerede for tur igjen.
    sqlx::query!(
        "UPDATE sites SET nvdb_next_at = now() + interval '90 days' WHERE id = $1 AND nvdb_next_at = $2",
        site_id,
        area.due,
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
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
