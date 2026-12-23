//! Turrapport (PDF): når bilen var hos en kunde på én tur, med kart. Lederen sender den når kunden spør
//! «var dere her i natt?».
//!
//! - Til én kunde eller ett sted vises bare de stedene: ikke rutens navn, resten av sporet eller turens lengde,
//!   for de røper hvor ellers det er kjørt. Uten kunde eller sted er rapporten for bedriften selv.
//! - Førerens navn er ikke med, som i de andre rapportene.
//! - Bilder er bare med når lederen har valgt dem, for de kan vise personer og bilskilt. Et bilde kommer aldri i en
//!   rapport til en annen kunde enn den stedet hører til, selv om id-en er sendt med.
//! - Rapporten sier ikke mer enn vi vet: GPS viser at bilen var der, sjåføren markerer at jobben er gjort.
//!   Sporet er rå GPS (ikke lagt langs veien), med bånd for unøyaktigheten, og hull er sagt fra om.

use std::collections::{BTreeSet, HashMap, HashSet};

use axum::{
    extract::{Path, Query, State},
    response::IntoResponse,
};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::IntoParams;
use uuid::Uuid;

use super::{
    aktivitet::{self, Span},
    signering::{oslo, oslo_offset, oslo_today},
    sjekk::{GAP_MOVED_M, GAP_S},
    turbilder,
    turer::{self, Stop, TripRow, VISIT_MAX_ACCURACY_M},
};
use crate::{
    app::AppState,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kartutsnitt::Utsnitt,
    kinds::{PhotoKind, StopStatus, TripActivity},
    modules::Module,
    pdf::{CONTENT_W, Column, MapDrawing, OrgLogo, Pdf, Weight, color},
    routes::{brannvern::pdf_response, profil},
};

/// Så lenge uten posisjon regnes som et hull også når bilen ikke har flyttet seg. Er den flyttet, se `is_gap`.
const GAP: Duration = Duration::minutes(3);
/// Høyst så mange stedskart i én rapport.
const MAX_MAPS: usize = 12;
/// Høyst så mange tidsrom per sted i tabellen.
const MAX_PASSES: usize = 6;
/// Høyst så mange bilder i én rapport.
const MAX_PHOTOS: usize = 20;

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct TripReportQuery {
    /// Bare dette stedet.
    pub site_id: Option<Uuid>,
    /// Bare denne kundens steder.
    pub customer_id: Option<Uuid>,
    /// Bildene som skal være med, id-er med komma mellom. Uten denne er rapporten uten bilder.
    pub photos: Option<String>,
}

impl TripReportQuery {
    fn photo_ids(&self) -> AppResult<Vec<Uuid>> {
        let ids = self
            .photos
            .iter()
            .flat_map(|p| p.split(','))
            .filter(|p| !p.trim().is_empty())
            .map(|p| Uuid::parse_str(p.trim()))
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| AppError::BadRequest("Ugyldig bilde-id.".into()))?;
        if ids.len() > MAX_PHOTOS {
            return Err(AppError::BadRequest(format!("Velg høyst {MAX_PHOTOS} bilder.")));
        }
        Ok(ids)
    }
}

struct Photo {
    id: Uuid,
    site_id: Option<Uuid>,
    kind: Option<PhotoKind>,
    taken_at: DateTime<Utc>,
    /// Klart for PDF-en. None når formatet ikke kan vises.
    jpeg: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Copy)]
struct Point {
    t: DateTime<Utc>,
    lon: f64,
    lat: f64,
    accuracy: Option<f32>,
}

/// Et sammenhengende opphold på stedet, fra første til siste posisjon.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Pass {
    from: DateTime<Utc>,
    to: DateTime<Utc>,
}

struct Site {
    stop: Stop,
    customer: Option<String>,
    customer_id: Option<Uuid>,
    shape: Option<Value>,
    status_at: Option<DateTime<Utc>>,
    /// Tidspunktene for posisjonene på stedet.
    inside: HashSet<DateTime<Utc>>,
}

struct Data {
    trip: TripRow,
    sites: Vec<Site>,
    points: Vec<Point>,
    spans: Vec<Span>,
    photos: Vec<Photo>,
}

fn distance_m(a: &Point, b: &Point) -> f64 {
    let dlat = (b.lat - a.lat).to_radians();
    let dlon = (b.lon - a.lon).to_radians() * a.lat.to_radians().cos();
    dlat.hypot(dlon) * 6_371_000.0
}

/// Vet vi ikke hvor bilen kjørte mellom de to punktene? Samme regel som Turlogg.
fn is_gap(a: &Point, b: &Point) -> bool {
    (b.t - a.t).as_seconds_f64() > GAP_S && distance_m(a, b) > GAP_MOVED_M
}

/// Oppholdene på et sted. Er bilen borte (eller GPS-en taus mens den flyttet seg) i over tre minutter, er det
/// et nytt opphold, så «02.10–02.20 og 05.00–05.10» ikke blir til tre timer på stedet.
fn passes(points: &[Point], inside: &HashSet<DateTime<Utc>>) -> Vec<Pass> {
    let mut out: Vec<Pass> = Vec::new();
    let mut last: Option<usize> = None;
    for (i, p) in points.iter().enumerate().filter(|(_, p)| inside.contains(&p.t)) {
        let same = last.is_some_and(|l| {
            let away = i - l > 1 && p.t - points[l].t > GAP;
            !away && !is_gap(&points[l], p)
        });
        match out.last_mut() {
            Some(pass) if same => pass.to = p.t,
            _ => out.push(Pass { from: p.t, to: p.t }),
        }
        last = Some(i);
    }
    out
}

/// Der bilen sist var, og et punkt før det som gir retningen. Punktene må ligge så langt fra hverandre at det
/// ikke like gjerne er GPS-støy.
fn last_heading(lines: &[Vec<Point>]) -> Option<(Point, Point)> {
    let line = lines.last()?;
    let to = line.last()?;
    let limit = f64::from(to.accuracy.unwrap_or(0.0)).max(10.0);
    let from = line.iter().rev().find(|p| distance_m(p, to) >= limit)?;
    Some((*from, *to))
}

/// Deler sporet i sammenhengende strekninger, og hull mellom dem. Bare punkter `keep` sier ja til er med.
fn strokes(points: &[Point], keep: impl Fn(&Point) -> bool) -> (Vec<Vec<Point>>, Vec<Vec<Point>>) {
    let (mut lines, mut gaps): (Vec<Vec<Point>>, Vec<Vec<Point>>) = (Vec::new(), Vec::new());
    let mut prev: Option<Point> = None;
    for p in points {
        if !keep(p) {
            prev = None;
            continue;
        }
        match prev {
            Some(q) if !is_gap(&q, p) => lines.last_mut().expect("har en strekning").push(*p),
            _ => {
                if let Some(q) = prev {
                    gaps.push(vec![q, *p]);
                }
                lines.push(vec![*p]);
            }
        }
        prev = Some(*p);
    }
    (lines, gaps)
}

/// Tidsrom uten posisjon, også før den første og etter den siste. Her teller det ikke om bilen har flyttet seg:
/// kommer den tilbake til samme sted, vet vi likevel ikke hvor den var i mellomtiden.
fn trip_gaps(trip: &TripRow, points: &[Point]) -> Vec<Pass> {
    let (Some(first), Some(last)) = (points.first(), points.last()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    if first.t - trip.started_at > GAP {
        out.push(Pass {
            from: trip.started_at,
            to: first.t,
        });
    }
    out.extend(
        points
            .windows(2)
            .filter(|w| w[1].t - w[0].t > GAP || is_gap(&w[0], &w[1]))
            .map(|w| Pass {
                from: w[0].t,
                to: w[1].t,
            }),
    );
    if let Some(end) = trip.ended_at
        && end - last.t > GAP
    {
        out.push(Pass { from: last.t, to: end });
    }
    out
}

/// Vanlig unøyaktighet (median) i hele meter, rundet opp. None når telefonen ikke oppga den.
fn typical_accuracy(points: &[Point]) -> Option<f32> {
    let mut acc: Vec<f32> = points.iter().filter_map(|p| p.accuracy).filter(|a| *a > 0.0).collect();
    acc.sort_by(f32::total_cmp);
    acc.get(acc.len() / 2).map(|a| a.ceil())
}

/// Linjene i en GeoJSON-geometri: veien selv, eller kantene på et område.
fn outlines(geometry: &Value) -> Vec<Vec<[f64; 2]>> {
    fn walk(v: &Value, out: &mut Vec<Vec<[f64; 2]>>) {
        let Some(items) = v.as_array() else { return };
        let line: Vec<[f64; 2]> = items
            .iter()
            .filter_map(|p| Some([p.get(0)?.as_f64()?, p.get(1)?.as_f64()?]))
            .collect();
        if line.is_empty() {
            items.iter().for_each(|i| walk(i, out));
        } else {
            out.push(line);
        }
    }
    let mut out = Vec::new();
    walk(&geometry["coordinates"], &mut out);
    for g in geometry["geometries"].as_array().into_iter().flatten() {
        out.extend(outlines(g));
    }
    out
}

/// Skriver tidspunkter i norsk tid, med dato når turen går over midnatt.
struct Clock {
    dated: bool,
}

impl Clock {
    fn new(trip: &TripRow) -> Clock {
        let day = |t: DateTime<Utc>| t.with_timezone(&oslo_offset(t)).date_naive();
        Clock {
            dated: day(trip.started_at) != day(trip.ended_at.unwrap_or_else(Utc::now)),
        }
    }

    fn at(&self, t: DateTime<Utc>) -> String {
        let format = if self.dated { "%d.%m. kl. %H.%M" } else { "%H.%M" };
        t.with_timezone(&oslo_offset(t)).format(format).to_string()
    }

    fn range(&self, p: &Pass) -> String {
        let end = p.to.with_timezone(&oslo_offset(p.to)).format("%H.%M").to_string();
        let start = self.at(p.from);
        if start.ends_with(&end) {
            start
        } else {
            format!("{start}–{end}")
        }
    }

    fn list(&self, gaps: &[Pass]) -> String {
        gaps.iter().map(|g| self.range(g)).collect::<Vec<_>>().join(", ")
    }
}

fn capitalized(text: &str) -> String {
    let mut c = text.chars();
    c.next()
        .map(|f| f.to_uppercase().chain(c).collect())
        .unwrap_or_default()
}

fn activity_names(activities: impl IntoIterator<Item = TripActivity>) -> String {
    let mut names: Vec<&str> = Vec::new();
    for a in activities {
        if !names.contains(&a.label()) {
            names.push(a.label());
        }
    }
    if names.is_empty() {
        "–".into()
    } else {
        capitalized(&names.join(", "))
    }
}

async fn load(tx: &mut Tx, trip: TripRow, q: &TripReportQuery) -> AppResult<Data> {
    let stops = turer::stops(tx, trip.id, trip.route_id).await?;
    let ids: Vec<Uuid> = stops.iter().map(|s| s.site_id).collect();
    let mut extra: HashMap<Uuid, _> = sqlx::query!(
        r#"SELECT s.id AS "id!", s.customer_id, c.name AS "customer?", ST_AsGeoJSON(s.shape, 6)::jsonb AS shape, v.status_at AS "status_at?"
             FROM sites s
             LEFT JOIN customers c ON c.id = s.customer_id
             LEFT JOIN site_visits v ON v.site_id = s.id AND v.trip_id = $1
            WHERE s.id = ANY($2)"#,
        trip.id,
        &ids,
    )
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|r| (r.id, r))
    .collect();
    let mut sites: Vec<Site> = stops
        .into_iter()
        .filter_map(|stop| {
            let e = extra.remove(&stop.site_id)?;
            Some(Site {
                stop,
                customer: e.customer,
                customer_id: e.customer_id,
                shape: e.shape,
                status_at: e.status_at,
                inside: HashSet::new(),
            })
        })
        .filter(|s| q.site_id.is_none_or(|id| s.stop.site_id == id))
        .filter(|s| q.customer_id.is_none_or(|id| s.customer_id == Some(id)))
        .collect();
    let ids: Vec<Uuid> = sites.iter().map(|s| s.stop.site_id).collect();
    // En glemt tur avsluttes tilbake i tid. Da ligger det punkter fra etterpå, da bilen bare sto parkert.
    let until = trip.ended_at.map(|t| t + chrono::Duration::minutes(2));
    // Samme regel som når besøk registreres (turer::detect_visits).
    let inside = sqlx::query!(
        r#"SELECT s.id, p.recorded_at
             FROM trip_points p
             JOIN sites s ON s.id = ANY($2)
                         AND ST_DWithin(COALESCE(s.shape, s.position)::geography, p.position::geography, s.radius_m)
            WHERE p.trip_id = $1 AND (p.accuracy_m IS NULL OR p.accuracy_m <= $3)
              AND ($4::timestamptz IS NULL OR p.recorded_at <= $4)"#,
        trip.id,
        &ids,
        VISIT_MAX_ACCURACY_M,
        until,
    )
    .fetch_all(&mut **tx)
    .await?;
    for r in inside {
        // Forbikjøring er ikke et besøk, så et tidspunkt ville motsagt «Ikke registrert på denne turen».
        if let Some(s) = sites
            .iter_mut()
            .find(|s| s.stop.site_id == r.id && s.stop.status != StopStatus::Venter)
        {
            s.inside.insert(r.recorded_at);
        }
    }
    let points = sqlx::query_as!(
        Point,
        r#"SELECT recorded_at AS t, ST_X(position) AS "lon!", ST_Y(position) AS "lat!", accuracy_m AS accuracy
             FROM trip_points
            WHERE trip_id = $1 AND (accuracy_m IS NULL OR accuracy_m <= $2)
              AND ($3::timestamptz IS NULL OR recorded_at <= $3)
            ORDER BY recorded_at"#,
        trip.id,
        VISIT_MAX_ACCURACY_M,
        until,
    )
    .fetch_all(&mut **tx)
    .await?;
    let spans = aktivitet::load(tx, &[trip.id])
        .await?
        .remove(&trip.id)
        .unwrap_or_default();
    let photos = load_photos(tx, trip.id, &sites, q).await?;
    Ok(Data {
        trip,
        sites,
        points,
        spans,
        photos,
    })
}

/// De valgte bildene som hører til stedene i rapporten. Bilder tatt underveis er bare med for hele turen.
async fn load_photos(tx: &mut Tx, trip_id: Uuid, sites: &[Site], q: &TripReportQuery) -> AppResult<Vec<Photo>> {
    let ids = q.photo_ids()?;
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let site_ids: Vec<Uuid> = sites.iter().map(|s| s.stop.site_id).collect();
    let whole = q.site_id.is_none() && q.customer_id.is_none();
    let rows = sqlx::query!(
        r#"SELECT p.file_id, p.site_id, p.kind, p.taken_at, f.data
             FROM trip_photos p
             JOIN files f ON f.id = p.file_id
            WHERE p.trip_id = $1 AND p.file_id = ANY($2)
              AND (p.site_id = ANY($3) OR ($4 AND p.site_id IS NULL))
            ORDER BY p.taken_at, p.file_id"#,
        trip_id,
        &ids,
        &site_ids,
        whole,
    )
    .fetch_all(&mut **tx)
    .await?;
    // Å pakke ut og krympe store bilder tar tid, så det holdes unna trådene som svarer på andre kall.
    let photos = tokio::task::spawn_blocking(move || {
        rows.into_iter()
            .map(|r| Photo {
                id: r.file_id,
                site_id: r.site_id,
                kind: r.kind.as_deref().and_then(|k| PhotoKind::from_db(k).ok()),
                taken_at: r.taken_at,
                jpeg: turbilder::for_report(&r.data),
            })
            .collect()
    })
    .await
    .map_err(anyhow::Error::from)?;
    Ok(photos)
}

/// Bildene, stedet for stedet i samme rekkefølge som tabellen, med hva det er, sted og klokkeslett under hvert.
fn photo_section(pdf: &mut Pdf, data: &Data, clock: &Clock) -> Vec<PhotoSpot> {
    if data.photos.is_empty() {
        return Vec::new();
    }
    // Overskriften skal stå på samme side som de første bildene.
    pdf.ensure(250.0);
    pdf.heading("Bilder");
    // I samme rekkefølge som stedene. Navnet står under hvert bilde.
    let mut ids = Vec::new();
    let mut files = Vec::new();
    let mut captions = Vec::new();
    let places = data
        .sites
        .iter()
        .map(|s| (Some(s.stop.site_id), s.stop.name.as_str()))
        .chain([(None, "Underveis")]);
    for (site_id, name) in places {
        for p in data.photos.iter().filter(|p| p.site_id == site_id) {
            let Some(jpeg) = &p.jpeg else { continue };
            ids.push(p.id);
            files.push(("image/jpeg".to_string(), jpeg.clone()));
            let what = p.kind.and_then(PhotoKind::label);
            captions.push(match what {
                Some(what) => format!("{what}. {name}, {}", clock.at(p.taken_at)),
                None => format!("{name}, {}", clock.at(p.taken_at)),
            });
        }
    }
    let placed = pdf.captioned_photos(&files, &captions);
    let spots = ids
        .into_iter()
        .zip(placed)
        .filter_map(|(id, s)| {
            let s = s?;
            Some(PhotoSpot {
                id,
                page: s.page,
                x: s.x,
                y: s.y,
                w: s.w,
                h: s.h,
            })
        })
        .collect();
    match data.photos.iter().filter(|p| p.jpeg.is_none()).count() {
        0 => {}
        1 => note(pdf, "Ett bilde har et format som ikke kan vises her."),
        n => note(pdf, &format!("{n} bilder har et format som ikke kan vises her.")),
    }
    spots
}

/// Hvor hvert bilde ligger i PDF-en, så forhåndsvisningen kan la lederen ta det bort der det står.
#[derive(Debug, Serialize)]
struct PhotoSpot {
    id: Uuid,
    page: usize,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

/// Headeren med [`PhotoSpot`]-ene som JSON.
const PHOTO_SPOTS: &str = "x-bilder";

/// Tegner sporet i et utsnitt, med bakgrunnskart når Kartverket svarer.
async fn drawing(
    tile_url: &str,
    view: &Utsnitt,
    track: &(Vec<Vec<Point>>, Vec<Vec<Point>>),
    accuracy: Option<f32>,
) -> MapDrawing {
    let place = |lines: &[Vec<Point>]| -> Vec<Vec<(f32, f32)>> {
        lines
            .iter()
            .map(|l| l.iter().map(|p| spot(view, p.lon, p.lat)).collect())
            .collect()
    };
    let width_m = view.bredde_m() as f32;
    MapDrawing {
        tiles: view
            .hent(tile_url)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|f| ([f.x, f.y, f.w, f.h].map(|v| v as f32), f.png))
            .collect(),
        credit: "© Kartverket",
        track: place(&track.0),
        gaps: place(&track.1),
        band: accuracy.map(|a| 2.0 * a / width_m),
        width_m,
        ..MapDrawing::default()
    }
}

fn spot(view: &Utsnitt, lon: f64, lat: f64) -> (f32, f32) {
    let (x, y) = view.plass(lon, lat);
    (x as f32, y as f32)
}

fn note(pdf: &mut Pdf, text: &str) {
    pdf.text(text, Weight::Regular, 9.0, color::MUTED);
}

/// Forklaringen under et kart: bare det kartet faktisk viser. `site` er hvordan stedet er tegnet.
fn caption(pdf: &mut Pdf, map: &MapDrawing, accuracy: Option<f32>, site: Option<&str>) {
    let mut text = match site {
        Some(mark) => format!("{mark} er stedet. Blå strek er GPS-sporet der, resten av turen er utelatt. "),
        None => "Blå strek er GPS-sporet. ".to_string(),
    };
    if map.blade.is_some() {
        text.push_str("Skjæret viser hvor bilen sist var på stedet, og hvilken vei den kjørte. ");
    }
    match accuracy {
        Some(a) => text.push_str(&format!(
            "Det lyse båndet viser hvor mye GPS-en vanligvis bommer, her omtrent {a} meter til hver side."
        )),
        None => text.push_str("Telefonen oppga ikke hvor nøyaktig GPS-en var. Regn med 10 meter eller mer."),
    }
    if !map.gaps.is_empty() {
        text.push_str(" Rød, stiplet strek er hull: der vet vi ikke hvor bilen kjørte.");
    }
    if map.tiles.is_empty() {
        text.push_str(" Bakgrunnskartet var ikke tilgjengelig da rapporten ble laget.");
    }
    note(pdf, &text);
}

fn status_text(site: &Site, passes: &[Pass], clock: &Clock) -> String {
    let colleague = site.stop.colleague.is_some();
    let reason = site
        .stop
        .skip_reason
        .map(|r| format!(": {}", r.label()))
        .unwrap_or_default();
    match site.stop.status {
        StopStatus::Ferdig if colleague => "Markert ferdig av en kollega på en egen tur".into(),
        StopStatus::HoppetOver if colleague => format!("Hoppet over av en kollega på en egen tur{reason}"),
        // Sjåføren skal ikke stå for noe lederen har bestemt.
        StopStatus::Ferdig if site.stop.resolved.is_some() => "Kjørt, bekreftet av driftsleder i ettertid".into(),
        StopStatus::HoppetOver if site.stop.resolved.is_some() => {
            "Ikke kjørt, avklart av driftsleder i ettertid".into()
        }
        StopStatus::Ferdig => match site.status_at {
            Some(t) => format!("Markert ferdig av sjåføren {}", clock.at(t)),
            None => "Markert ferdig av sjåføren".into(),
        },
        StopStatus::HoppetOver => format!("Hoppet over av sjåføren{reason}"),
        StopStatus::Besokt => {
            // Bare når vi har posisjonene, vet vi at det var kort.
            let short = !passes.is_empty() && passes.iter().all(|p| p.to - p.from < Duration::minutes(1));
            if short {
                "Bilen passerte (under ett minutt), ikke markert ferdig".into()
            } else {
                "Bilen var på stedet, ikke markert ferdig".into()
            }
        }
        StopStatus::Venter => "Ikke registrert på denne turen".into(),
    }
}

/// Tiden på stedet. Uten posisjoner (slettet etter 90 dager) brukes første og siste gang bilen ble sett.
fn time_text(site: &Site, passes: &[Pass], has_points: bool, clock: &Clock) -> String {
    if passes.is_empty() {
        return match (site.stop.arrived_at, site.stop.left_at) {
            (Some(from), Some(to)) if !has_points => clock.range(&Pass { from, to }),
            _ if site.stop.status == StopStatus::Ferdig && site.stop.colleague.is_none() => "Ikke sett av GPS".into(),
            _ => "–".into(),
        };
    }
    let mut lines: Vec<String> = passes.iter().take(MAX_PASSES).map(|p| clock.range(p)).collect();
    if passes.len() > MAX_PASSES {
        lines.push(format!("og {} ganger til", passes.len() - MAX_PASSES));
    }
    lines.join("\n")
}

fn site_activities(site: &Site, passes: &[Pass], spans: &[Span]) -> Vec<TripActivity> {
    if passes.is_empty() {
        return site.stop.activities.clone();
    }
    passes
        .iter()
        .flat_map(|p| aktivitet::between(spans, p.from, p.to))
        .collect()
}

/// Det som må sies om GPS-en på dette stedet, så tidene ikke leses som sikrere enn de er.
fn site_notes(site: &Site, passes: &[Pass], data: &Data, gaps: &[Pass], clock: &Clock) -> Vec<String> {
    let mut out = Vec::new();
    if data.points.is_empty() {
        return out;
    }
    if passes.is_empty() {
        if site.stop.colleague.is_some() || site.stop.status == StopStatus::HoppetOver {
            return out;
        }
        out.push("GPS-en har ikke registrert bilen på stedet.".to_string());
        if !gaps.is_empty() {
            out.push(format!(
                "Posisjonen manglet i deler av turen: {}. Bilen kan ha vært på stedet da uten at det ble registrert.",
                clock.list(gaps)
            ));
        }
        return out;
    }
    let silent: Vec<Pass> = data
        .points
        .windows(2)
        .filter(|w| w[1].t - w[0].t > GAP)
        .filter(|w| site.inside.contains(&w[0].t) || site.inside.contains(&w[1].t))
        .map(|w| Pass {
            from: w[0].t,
            to: w[1].t,
        })
        .collect();
    if !silent.is_empty() {
        out.push(format!(
            "Telefonen sendte ingen posisjon {}. Hvor bilen var da, vet vi ikke sikkert.",
            clock.list(&silent)
        ));
    }
    out
}

/// Bygger rapporten. Gir filnavnet (uten endelse), dokumentet og hvor bildene ligger.
async fn build(
    data: &Data,
    q: &TripReportQuery,
    tile_url: &str,
    org: &profil::OrgProfile,
    logo: Option<OrgLogo>,
) -> (String, Pdf, Vec<PhotoSpot>) {
    let Data {
        trip,
        sites,
        points,
        spans,
        ..
    } = data;
    let whole = q.site_id.is_none() && q.customer_id.is_none();
    let clock = Clock::new(trip);
    let gaps = trip_gaps(trip, points);
    let day = |t: DateTime<Utc>| t.with_timezone(&oslo_offset(t)).format("%d.%m.%Y").to_string();
    let first_day = day(trip.started_at);
    let last_day = day(trip.ended_at.unwrap_or_else(Utc::now));

    let about = match sites.first() {
        Some(s) if q.site_id.is_some() => s.stop.name.clone(),
        Some(s) if q.customer_id.is_some() => s.customer.clone().unwrap_or_default(),
        _ => trip.route_name.clone().unwrap_or_else(|| "uten rute".into()),
    };
    let title = format!("Turrapport {about}");
    let mut pdf = Pdf::new(
        &title,
        format!(
            "{} · laget med SpjelkDrift {}",
            org.name,
            oslo_today().format("%d.%m.%Y")
        ),
    );
    let info: Vec<String> = [
        org.org_number.as_ref().map(|n| format!("Org.nr. {n}")),
        org.address.clone(),
        org.phone.clone(),
        org.email.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    pdf.blade();
    pdf.letterhead(logo, &org.name, &info);
    pdf.text(&title, Weight::Bold, 22.0, color::TEXT);
    pdf.space(4.0);

    let all_passes: Vec<Vec<Pass>> = sites.iter().map(|s| passes(points, &s.inside)).collect();
    let mut facts: Vec<(&str, String)> = Vec::new();
    if let Some(s) = sites.first().filter(|_| !whole) {
        if q.site_id.is_some()
            && let Some(a) = &s.stop.address
        {
            facts.push(("Adresse", a.clone()));
        }
        if q.site_id.is_some()
            && let Some(c) = &s.customer
        {
            facts.push(("Kunde", c.clone()));
        }
    }
    facts.push((
        "Dato",
        if first_day == last_day {
            first_day.clone()
        } else {
            format!("{first_day} – {last_day}")
        },
    ));
    if whole {
        let start = clock.at(trip.started_at);
        facts.push((
            "Tid",
            match trip.ended_at {
                Some(t) => format!("{start} – {}", clock.at(t)),
                None => format!("Startet {start}, pågår"),
            },
        ));
        facts.push(("Arbeid", activity_names(spans.iter().map(|s| s.activity))));
        let km: f64 = points.windows(2).map(|w| distance_m(&w[0], &w[1])).sum::<f64>() / 1000.0;
        if km > 0.0 {
            facts.push(("Kjørt", format!("Omtrent {km:.1} km, målt med GPS").replace('.', ",")));
        }
    }
    pdf.facts(&facts);
    pdf.space(6.0);
    let customers: BTreeSet<Option<Uuid>> = sites.iter().map(|s| s.customer_id).collect();
    if whole && customers.len() > 1 {
        pdf.text(
            "Til internt bruk. Rapporten viser steder hos flere kunder. Lag en rapport for én kunde når den skal sendes ut.",
            Weight::SemiBold,
            10.0,
            color::CRIT,
        );
    }
    if trip.ended_at.is_none() {
        pdf.text(
            &format!(
                "Turen pågår. Rapporten viser det som var registrert {}.",
                oslo(Utc::now())
            ),
            Weight::SemiBold,
            10.0,
            color::TEXT,
        );
    }

    if whole && !points.is_empty() {
        let track = strokes(points, |_| true);
        let positions = sites.iter().map(|s| [s.stop.lon, s.stop.lat]);
        const H: f32 = 330.0;
        if let Some(view) = Utsnitt::rundt(
            points.iter().map(|p| [p.lon, p.lat]).chain(positions),
            (CONTENT_W / H) as f64,
            300.0,
        ) {
            let accuracy = typical_accuracy(points);
            let mut map = drawing(tile_url, &view, &track, accuracy).await;
            map.markers = sites
                .iter()
                .enumerate()
                .map(|(i, s)| {
                    let (x, y) = spot(&view, s.stop.lon, s.stop.lat);
                    (x, y, (i + 1).to_string())
                })
                .collect();
            pdf.space(6.0);
            pdf.map(H, &map);
            caption(&mut pdf, &map, accuracy, None);
        }
        if !gaps.is_empty() {
            pdf.space(4.0);
            note(&mut pdf, &format!("Posisjonen manglet {}.", clock.list(&gaps)));
        }
    }

    pdf.heading(if sites.len() == 1 { "Besøket" } else { "Stedene" });
    if sites.is_empty() {
        note(&mut pdf, "Turen hadde ingen steder.");
    } else {
        let columns: Vec<Column> = [
            ("Sted", 0.32),
            ("Tid på stedet", 0.25),
            ("Arbeid", 0.15),
            ("Status", 0.28),
        ]
        .into_iter()
        .map(|(title, share)| Column {
            title,
            width: CONTENT_W * share,
            right: false,
        })
        .collect();
        let rows: Vec<Vec<String>> = sites
            .iter()
            .zip(&all_passes)
            .enumerate()
            .map(|(i, (s, passes))| {
                let mut place = if whole {
                    format!("{}. {}", i + 1, s.stop.name)
                } else {
                    s.stop.name.clone()
                };
                if let Some(a) = s.stop.address.as_ref().filter(|_| q.site_id.is_none()) {
                    place.push_str(&format!("\n{a}"));
                }
                vec![
                    place,
                    time_text(s, passes, !points.is_empty(), &clock),
                    activity_names(site_activities(s, passes, spans)),
                    status_text(s, passes, &clock),
                ]
            })
            .collect();
        pdf.table(&columns, &rows);
    }

    if !whole {
        let mut maps = 0;
        for (site, passes) in sites.iter().zip(&all_passes) {
            let notes = site_notes(site, passes, data, &gaps, &clock);
            if passes.is_empty() && notes.is_empty() {
                continue;
            }
            let h = if sites.len() == 1 { 260.0 } else { 210.0 };
            // Ved ett sted sier overskriften over tabellen alt.
            if sites.len() > 1 {
                // Overskriften skal stå på samme side som kartet.
                if !passes.is_empty() && maps < MAX_MAPS {
                    pdf.ensure(h + 80.0);
                }
                pdf.heading(&site.stop.name);
            }
            if !passes.is_empty() && maps < MAX_MAPS {
                let track = strokes(points, |p| site.inside.contains(&p.t));
                let here: Vec<Point> = track.0.iter().flatten().copied().collect();
                let shape = site.shape.as_ref().map(outlines).unwrap_or_default();
                let bounds = shape
                    .iter()
                    .flatten()
                    .copied()
                    .chain(here.iter().map(|p| [p.lon, p.lat]))
                    .chain([[site.stop.lon, site.stop.lat]]);
                if let Some(view) = Utsnitt::rundt(bounds, (CONTENT_W / h) as f64, 160.0) {
                    let accuracy = typical_accuracy(&here);
                    let mut map = drawing(tile_url, &view, &track, accuracy).await;
                    map.blade = last_heading(&track.0)
                        .map(|(from, to)| (spot(&view, from.lon, from.lat), spot(&view, to.lon, to.lat)));
                    map.outlines = shape
                        .iter()
                        .map(|l| l.iter().map(|[lon, lat]| spot(&view, *lon, *lat)).collect())
                        .collect();
                    if shape.is_empty() {
                        let (x, y) = spot(&view, site.stop.lon, site.stop.lat);
                        map.markers.push((x, y, String::new()));
                    }
                    pdf.map(h, &map);
                    let mark = if shape.is_empty() { "Sort prikk" } else { "Sort strek" };
                    caption(&mut pdf, &map, accuracy, Some(mark));
                    maps += 1;
                }
            }
            for n in notes {
                pdf.space(3.0);
                pdf.text(&n, Weight::SemiBold, 9.0, color::TEXT);
            }
        }
        if maps == MAX_MAPS && all_passes.iter().filter(|p| !p.is_empty()).count() > MAX_MAPS {
            pdf.space(6.0);
            note(
                &mut pdf,
                &format!(
                    "Rapporten har kart for de {MAX_MAPS} første stedene. Lag en rapport for ett sted for å se flere."
                ),
            );
        }
    }

    let spots = photo_section(&mut pdf, data, &clock);

    pdf.heading("Slik leser du rapporten");
    let mut lines: Vec<&str> = Vec::new();
    if points.is_empty() {
        lines.push(
            "Turen har ikke GPS-spor. Sporet slettes etter 90 dager, eller det ble aldri sendt fra telefonen. \
             Tidene er første og siste gang bilen ble sett på stedet.",
        );
    } else {
        lines.push(
            "Tid på stedet er fra første til siste GPS-posisjon ved stedet. Var bilen borte i mer enn tre minutter, \
             står det som to besøk. Regn med at tidene kan bomme med et par minutter.",
        );
    }
    lines.push(
        "GPS viser at bilen var der, ikke hva som ble gjort. «Markert ferdig» betyr at sjåføren selv har meldt \
         jobben som gjort.",
    );
    if !data.photos.is_empty() {
        lines.push("Bildene er tatt av sjåføren på turen. Klokkeslettet er fra telefonen.");
    }
    for l in lines {
        note(&mut pdf, l);
        pdf.space(3.0);
    }
    (format!("{title} {first_day}"), pdf, spots)
}

/// Turrapport som PDF, for ett sted, én kunde eller hele turen. For ledelsen.
#[utoipa::path(get, operation_id = "tur_report", path = "/api/sesongdrift/turer/{id}/rapport", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), TripReportQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>,
               headers(("x-bilder" = String, description = "JSON-liste over hvor bildene ligger: id, page (fra 1), og x, y, w, h som andel av siden."))),
              (status = 400, body = ErrorBody),
              (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn report(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<TripReportQuery>,
) -> AppResult<impl IntoResponse> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    if q.site_id.is_some() && q.customer_id.is_some() {
        return Err(AppError::BadRequest("Velg enten et sted eller en kunde.".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let trip = turer::load(&mut tx, id).await?.ok_or(AppError::NotFound)?;
    let data = load(&mut tx, trip, &q).await?;
    if data.sites.is_empty() && (q.site_id.is_some() || q.customer_id.is_some()) {
        return Err(AppError::NotFound);
    }
    let org = profil::fetch(&mut tx, ctx.org_id).await?;
    let logo = profil::logo(&mut tx, ctx.org_id).await?;
    // Databasen slippes før kartet hentes.
    tx.commit().await?;
    let (name, pdf, spots) = build(&data, &q, &state.cfg.kart_flis_url, &org, logo).await;
    let spots = serde_json::to_string(&spots).map_err(anyhow::Error::from)?;
    Ok(([(PHOTO_SPOTS, spots)], pdf_response(&name, pdf.render()?)))
}

/// Rapporten bak lenken i meldingen til kunden: bare `site_ids`, og bare så lenge de er kundens. Uten bilder,
/// for dem må lederen ha sett over først. Gir filnavnet og PDF-en.
pub(super) async fn for_customer(
    mut tx: Tx,
    org_id: Uuid,
    trip_id: Uuid,
    customer_id: Uuid,
    site_ids: &[Uuid],
    tile_url: &str,
) -> AppResult<(String, Vec<u8>)> {
    let q = TripReportQuery {
        site_id: None,
        customer_id: Some(customer_id),
        photos: None,
    };
    let trip = turer::load(&mut tx, trip_id).await?.ok_or(AppError::NotFound)?;
    let mut data = load(&mut tx, trip, &q).await?;
    data.sites.retain(|s| site_ids.contains(&s.stop.site_id));
    if data.sites.is_empty() {
        return Err(AppError::NotFound);
    }
    let org = profil::fetch(&mut tx, org_id).await?;
    let logo = profil::logo(&mut tx, org_id).await?;
    // Databasen slippes før kartet hentes.
    tx.commit().await?;
    let (name, pdf, _) = build(&data, &q, tile_url, &org, logo).await;
    Ok((name, pdf.render()?))
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    /// Punkt `min` minutter ut i turen, `m` meter nord for start.
    fn p(min: i64, m: f64) -> Point {
        Point {
            t: Utc.with_ymd_and_hms(2026, 12, 21, 1, 0, 0).unwrap() + Duration::minutes(min),
            lon: 10.4,
            lat: 63.4 + m / 111_195.0,
            accuracy: Some(8.0),
        }
    }

    fn near(points: &[Point], m: f64) -> HashSet<DateTime<Utc>> {
        let limit = 63.4 + m / 111_195.0;
        points.iter().filter(|p| p.lat <= limit).map(|p| p.t).collect()
    }

    #[test]
    fn to_besok_blir_ikke_ett_langt() {
        let points = [
            p(0, 0.0),
            p(1, 10.0),
            p(2, 0.0),
            p(3, 500.0),
            p(60, 510.0),
            p(61, 5.0),
            p(62, 0.0),
        ];
        let found = passes(&points, &near(&points, 30.0));
        assert_eq!(
            found,
            vec![
                Pass {
                    from: points[0].t,
                    to: points[2].t
                },
                Pass {
                    from: points[5].t,
                    to: points[6].t
                },
            ]
        );
    }

    #[test]
    fn staar_stille_uten_punkter_er_samme_besok() {
        // Eldre apper sendte ikke punkter når bilen sto. En kort tur ut av radien deler heller ikke besøket.
        let points = [p(0, 0.0), p(20, 5.0), p(21, 40.0), p(22, 0.0)];
        assert_eq!(passes(&points, &near(&points, 30.0)).len(), 1);
    }

    #[test]
    fn hull_blir_egen_strek_og_ikke_en_del_av_sporet() {
        let points = [p(0, 0.0), p(1, 50.0), p(10, 900.0), p(11, 950.0)];
        let (lines, gaps) = strokes(&points, |_| true);
        assert_eq!(lines.iter().map(Vec::len).collect::<Vec<_>>(), vec![2, 2]);
        assert_eq!(gaps.len(), 1);
        // Utelatte punkter gir verken strek eller hull, så rapporten til én kunde ikke viser veien til den neste.
        let (lines, gaps) = strokes(&points, |q| q.t != points[1].t && q.t != points[2].t);
        assert_eq!(lines.iter().map(Vec::len).collect::<Vec<_>>(), vec![1, 1]);
        assert!(gaps.is_empty());
    }

    #[test]
    fn skjaeret_faar_retning_bare_naar_bilen_har_flyttet_seg() {
        // De siste punktene er støy fra en bil som står, så retningen regnes fra punktet før.
        let line = vec![p(0, 0.0), p(1, 60.0), p(2, 63.0), p(3, 61.0)];
        let (from, to) = last_heading(&[vec![p(0, 900.0)], line.clone()]).unwrap();
        assert_eq!((from.t, to.t), (line[0].t, line[3].t));
        assert!(last_heading(&[line[1..].to_vec()]).is_none());
        assert!(last_heading(&[]).is_none());
    }

    #[test]
    fn omriss_fra_geojson() {
        let line = serde_json::json!({ "type": "LineString", "coordinates": [[1.0, 2.0], [3.0, 4.0]] });
        assert_eq!(outlines(&line), vec![vec![[1.0, 2.0], [3.0, 4.0]]]);
        let hole = serde_json::json!({ "type": "Polygon", "coordinates": [[[0.0, 0.0], [1.0, 0.0], [0.0, 0.0]], [[0.1, 0.1], [0.2, 0.1], [0.1, 0.1]]] });
        assert_eq!(outlines(&hole).len(), 2);
    }

    /// To naboer med hver sin kunde på samme rute. Bilen er hos Lia to ganger og hos Moen imellom, og sporet har
    /// et hull på slutten.
    #[sqlx::test]
    async fn rapporten_til_en_kunde_roper_ikke_den_andre(pool: sqlx::PgPool) {
        let org = crate::orgs::create_org(
            &pool,
            crate::orgs::NewOrg {
                name: "Brøyting AS",
                admin_email: "a@test.no",
                admin_name: "Kari Fører",
                admin_password: "passord123",
            },
        )
        .await
        .unwrap();
        let [lia, moen, lia_sted, moen_sted, rute, tur] = [(); 6].map(|_| Uuid::new_v4());
        for (id, name) in [(lia, "Lia borettslag"), (moen, "Moen kjøpesenter")] {
            sqlx::query("INSERT INTO customers (id, organization_id, name) VALUES ($1, $2, $3)")
                .bind(id)
                .bind(org.org_id)
                .bind(name)
                .execute(&pool)
                .await
                .unwrap();
        }
        sqlx::query("INSERT INTO routes (id, organization_id, name) VALUES ($1, $2, 'Moenrunden')")
            .bind(rute)
            .bind(org.org_id)
            .execute(&pool)
            .await
            .unwrap();
        for (nr, id, customer, name, m) in [
            (1, lia_sted, lia, "Lia p-plass", 0.0),
            (2, moen_sted, moen, "Moen nord", 600.0),
        ] {
            sqlx::query(
                "INSERT INTO sites (id, organization_id, customer_id, name, position)
                 VALUES ($1, $2, $3, $4, ST_SetSRID(ST_MakePoint(10.4, $5), 4326))",
            )
            .bind(id)
            .bind(org.org_id)
            .bind(customer)
            .bind(name)
            .bind(63.4 + m / 111_195.0)
            .execute(&pool)
            .await
            .unwrap();
            sqlx::query("INSERT INTO route_sites (organization_id, route_id, site_id, position, step) VALUES ($1, $2, $3, $4, $4)")
                .bind(org.org_id)
                .bind(rute)
                .bind(id)
                .bind(nr)
                .execute(&pool)
                .await
                .unwrap();
        }
        let points = [
            p(1, 0.0),
            p(2, 10.0),
            p(3, 300.0),
            p(4, 600.0),
            p(20, 605.0),
            p(21, 300.0),
            p(22, 5.0),
            p(23, 0.0),
            p(40, 2000.0),
        ];
        sqlx::query("INSERT INTO trips (id, organization_id, user_id, route_id, started_at, ended_at) VALUES ($1, $2, $3, $4, $5, $6)")
            .bind(tur)
            .bind(org.org_id)
            .bind(org.user_id)
            .bind(rute)
            .bind(p(0, 0.0).t)
            .bind(p(41, 0.0).t)
            .execute(&pool)
            .await
            .unwrap();
        for p in points {
            sqlx::query(
                "INSERT INTO trip_points (organization_id, trip_id, recorded_at, position, accuracy_m)
                 VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326), $6)",
            )
            .bind(org.org_id)
            .bind(tur)
            .bind(p.t)
            .bind(p.lon)
            .bind(p.lat)
            .bind(p.accuracy)
            .execute(&pool)
            .await
            .unwrap();
        }
        sqlx::query(
            "INSERT INTO site_visits (organization_id, trip_id, site_id, arrived_at, left_at, status, status_at)
             VALUES ($1, $2, $3, $4, $5, 'ferdig', $5)",
        )
        .bind(org.org_id)
        .bind(tur)
        .bind(lia_sted)
        .bind(points[0].t)
        .bind(points[7].t)
        .execute(&pool)
        .await
        .unwrap();

        // Et bilde hos hver kunde og ett underveis. Alle tre bes om i alle rapportene.
        let photos = [Some(lia_sted), Some(moen_sted), None].map(|site| (Uuid::new_v4(), site));
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new(&mut jpeg)
            .encode_image(&image::RgbImage::new(4, 3))
            .unwrap();
        for (id, site) in photos {
            sqlx::query(
                "INSERT INTO files (id, organization_id, entity, entity_id, kind, filename, content_type, size_bytes, sha256, data)
                 VALUES ($1, $2, 'trip', $3, 'bilde', 'b.jpg', 'image/jpeg', 1, '', $4)",
            )
            .bind(id)
            .bind(org.org_id)
            .bind(tur)
            .bind(&jpeg)
            .execute(&pool)
            .await
            .unwrap();
            sqlx::query("INSERT INTO trip_photos (file_id, organization_id, trip_id, site_id, taken_at) VALUES ($1, $2, $3, $4, $5)")
                .bind(id)
                .bind(org.org_id)
                .bind(tur)
                .bind(site)
                .bind(points[1].t)
                .execute(&pool)
                .await
                .unwrap();
        }
        let photos = photos.map(|(id, _)| id.to_string()).join(",");

        let mut tx = pool.begin().await.unwrap();
        let mut text = async |site_id, customer_id| {
            let q = TripReportQuery {
                site_id,
                customer_id,
                photos: Some(photos.clone()),
            };
            let trip = turer::load(&mut tx, tur).await.unwrap().unwrap();
            let data = load(&mut tx, trip, &q).await.unwrap();
            let profile = profil::fetch(&mut tx, org.org_id).await.unwrap();
            let (name, pdf, spots) = build(&data, &q, "", &profile, None).await;
            // Bare bildene i rapporten har en plass, og den er innenfor siden.
            assert_eq!(spots.len(), if site_id.or(customer_id).is_some() { 1 } else { 3 });
            assert!(
                spots
                    .iter()
                    .all(|s| s.page >= 1 && s.w > 0.0 && s.x + s.w <= 1.0 && s.y + s.h <= 1.0)
            );
            format!("{name}\n{}", pdf.plain_text())
        };
        for t in [text(None, Some(lia)).await, text(Some(lia_sted), None).await] {
            assert!(t.contains("Lia p-plass"), "{t}");
            assert!(t.contains("Lia p-plass, 02.02") && !t.contains("Underveis"), "{t}");
            // To besøk, ikke 02.01–02.23.
            assert!(t.contains("02.01–02.02") && t.contains("02.22–02.23"), "{t}");
            assert!(t.contains("Telefonen sendte ingen posisjon 02.23–02.40"), "{t}");
            for secret in ["Moen", "Kari"] {
                assert!(!t.contains(secret), "«{secret}» skal ikke være med: {t}");
            }
        }
        let whole = text(None, None).await;
        assert!(
            whole.contains("Moen nord") && whole.contains("Til internt bruk"),
            "{whole}"
        );
        assert!(whole.contains("Posisjonen manglet 02.04–02.20, 02.23–02.40"), "{whole}");
        assert!(!whole.contains("Kari"), "{whole}");
        assert!(
            whole.contains("Moen nord, 02.02") && whole.contains("Underveis, 02.02"),
            "{whole}"
        );
    }
}
