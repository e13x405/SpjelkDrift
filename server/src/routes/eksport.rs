//! Eksport av alle bedriftens data som en ZIP med CSV-filer (åpnes i Excel).
//!
//! Bedriften eier dataene sine. Administratoren kan når som helst laste ned alt, for eget arkiv eller for
//! å flytte til et annet system. Filer (bilder, PDF-er) er ikke med; de lastes ned der de ligger.
//! Rå GPS-punkter er heller ikke med: de slettes etter 90 dager, og turene og besøkene er sammendraget.

use std::io::Write;

use axum::{extract::State, http::header, response::IntoResponse};
use serde_json::json;
use sqlx::Row;
use zip::{ZipWriter, write::SimpleFileOptions};

use super::sesongdrift::fakturagrunnlag::cell;
use super::sesongdrift::signering::oslo_today;
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppResult, ErrorBody},
};

/// Tidspunkt i norsk tid som tekst i SQL.
macro_rules! t {
    ($c:literal) => {
        concat!("to_char(", $c, " AT TIME ZONE 'Europe/Oslo', 'YYYY-MM-DD HH24:MI')")
    };
}

/// (filnavn, kolonneoverskrifter, SQL). SQL-en gir bare tekstkolonner, i samme rekkefølge som overskriftene.
/// Alt kjøres under RLS, så bare bedriftens egne rader kommer med.
const TABLES: &[(&str, &[&str], &str)] = &[
    (
        "kunder.csv",
        &[
            "id",
            "kundenummer",
            "navn",
            "type",
            "kontaktperson",
            "e-post",
            "telefon",
            "adresse",
            "notat",
            "arbeid",
            "arkivert",
        ],
        concat!(
            "SELECT id::text, customer_number, name, kind, contact_name, email, phone, address, note, work, ",
            t!("archived_at"),
            " FROM customers ORDER BY name"
        ),
    ),
    (
        "steder.csv",
        &[
            "id",
            "navn",
            "type",
            "kunde",
            "adresse",
            "breddegrad",
            "lengdegrad",
            "kontaktperson",
            "kontakttelefon",
            "notat",
            "arbeid",
            "arkivert",
        ],
        concat!(
            "SELECT s.id::text, s.name, s.kind, c.name, s.address, ST_Y(s.position)::text, ST_X(s.position)::text, ",
            "s.contact_name, s.contact_phone, s.note, site_work(s.work, c.work), ",
            t!("s.archived_at"),
            " FROM sites s LEFT JOIN customers c ON c.id = s.customer_id ORDER BY s.name"
        ),
    ),
    (
        "ruter.csv",
        &["rute", "nr", "sted", "arkivert"],
        concat!(
            "SELECT r.name, (rs.position + 1)::text, s.name, ",
            t!("r.archived_at"),
            " FROM routes r JOIN route_sites rs ON rs.route_id = r.id JOIN sites s ON s.id = rs.site_id ",
            "ORDER BY r.name, r.id, rs.position"
        ),
    ),
    (
        "objekter.csv",
        &["id", "sted", "navn", "kategori", "plassering", "notat", "arkivert"],
        concat!(
            "SELECT o.id::text, s.name, o.name, o.category, o.location, o.note, ",
            t!("o.archived_at"),
            " FROM objects o JOIN sites s ON s.id = o.site_id ORDER BY s.name, o.name"
        ),
    ),
    (
        "turer.csv",
        &["id", "fører", "rute", "start", "slutt"],
        concat!(
            "SELECT t.id::text, u.name, r.name, ",
            t!("t.started_at"),
            ", ",
            t!("t.ended_at"),
            " FROM trips t JOIN users u ON u.id = t.user_id LEFT JOIN routes r ON r.id = t.route_id ",
            "ORDER BY t.started_at"
        ),
    ),
    (
        "besok.csv",
        &["tur", "sted", "ankom", "dro", "status", "markert"],
        concat!(
            "SELECT v.trip_id::text, s.name, ",
            t!("v.arrived_at"),
            ", ",
            t!("v.left_at"),
            ", v.status, ",
            t!("v.status_at"),
            " FROM site_visits v JOIN sites s ON s.id = v.site_id JOIN trips t ON t.id = v.trip_id ",
            "ORDER BY t.started_at, v.arrived_at"
        ),
    ),
    (
        "timer.csv",
        &["id", "person", "sted", "start", "slutt", "timer", "status", "notat"],
        concat!(
            "SELECT e.id::text, u.name, s.name, ",
            t!("e.started_at"),
            ", ",
            t!("e.ended_at"),
            ", replace(round((EXTRACT(EPOCH FROM e.ended_at - e.started_at) / 3600)::numeric, 2)::text, '.', ','), ",
            "e.status, e.note FROM time_entries e JOIN users u ON u.id = e.user_id ",
            "LEFT JOIN sites s ON s.id = e.site_id ORDER BY e.started_at"
        ),
    ),
    (
        "oppgaver.csv",
        &[
            "id",
            "tittel",
            "beskrivelse",
            "sted",
            "objekt",
            "tildelt",
            "frist",
            "status",
            "kilde",
            "modul",
            "startet",
            "utført",
            "notat",
            "laget",
        ],
        concat!(
            "SELECT t.id::text, t.title, t.description, s.name, o.name, u.name, t.due_date::text, t.status, t.source, ",
            "t.module, ",
            t!("t.started_at"),
            ", ",
            t!("t.completed_at"),
            ", t.note, ",
            t!("t.created_at"),
            " FROM tasks t LEFT JOIN sites s ON s.id = t.site_id LEFT JOIN objects o ON o.id = t.object_id ",
            "LEFT JOIN users u ON u.id = t.assigned_to ORDER BY t.created_at"
        ),
    ),
    (
        "avvik.csv",
        &[
            "id",
            "tittel",
            "beskrivelse",
            "alvorlighet",
            "status",
            "sted",
            "objekt",
            "ansvarlig",
            "frist",
            "meldt",
            "lukket",
            "kommentar ved lukking",
        ],
        concat!(
            "SELECT d.id::text, d.title, d.description, d.severity, d.status, s.name, o.name, u.name, d.due_date::text, ",
            t!("d.reported_at"),
            ", ",
            t!("d.closed_at"),
            ", d.closing_note FROM deviations d LEFT JOIN sites s ON s.id = d.site_id ",
            "LEFT JOIN objects o ON o.id = d.object_id LEFT JOIN users u ON u.id = d.responsible_id ",
            "ORDER BY d.reported_at"
        ),
    ),
    (
        "vedlikeholdsplan.csv",
        &[
            "id",
            "sted",
            "objekt",
            "tiltak",
            "beskrivelse",
            "år",
            "prioritet",
            "anslått kr",
            "status",
            "utført",
            "kostet kr",
        ],
        "SELECT m.id::text, s.name, o.name, m.title, m.description, m.planned_year::text, m.priority::text, \
         (m.estimated_cost_ore / 100)::text, m.status, m.done_on::text, (m.actual_cost_ore / 100)::text \
         FROM maintenance_items m JOIN sites s ON s.id = m.site_id LEFT JOIN objects o ON o.id = m.object_id \
         ORDER BY m.planned_year, s.name",
    ),
    (
        "hms-hendelser.csv",
        &[
            "id",
            "type",
            "tittel",
            "beskrivelse",
            "når",
            "sted",
            "stedsbeskrivelse",
            "strakstiltak",
            "fravær",
            "status",
            "årsak",
            "tiltak",
            "frist",
            "lukket",
        ],
        concat!(
            "SELECT i.id::text, i.kind, i.title, i.description, ",
            t!("i.occurred_at"),
            ", s.name, i.location, i.immediate_action, CASE WHEN i.absence THEN 'ja' ELSE 'nei' END, i.status, ",
            "i.cause, i.measures, i.due_date::text, ",
            t!("i.closed_at"),
            " FROM incidents i LEFT JOIN sites s ON s.id = i.site_id ORDER BY i.occurred_at"
        ),
    ),
    (
        "brannovelser.csv",
        &["id", "bygg", "dato", "type", "deltakere", "minutter", "notat", "funn"],
        "SELECT d.id::text, s.name, d.held_on::text, d.kind, d.participants::text, d.duration_minutes::text, \
         d.notes, d.findings FROM fire_drills d JOIN sites s ON s.id = d.site_id ORDER BY d.held_on",
    ),
    (
        "maskiner.csv",
        &[
            "id",
            "navn",
            "kategori",
            "reg.nr",
            "årsmodell",
            "telleverk",
            "stand",
            "serviceintervall",
            "sist service ved",
            "sist service",
            "neste service",
            "EU-kontroll",
            "arkivert",
        ],
        concat!(
            "SELECT id::text, name, category, reg_number, model_year::text, meter_unit, meter_value::text, ",
            "service_interval::text, last_service_meter::text, last_service_on::text, next_service_on::text, ",
            "eu_control_due::text, ",
            t!("archived_at"),
            " FROM equipment ORDER BY name"
        ),
    ),
    (
        "maskinlogg.csv",
        &["maskin", "type", "stand", "notat", "når"],
        concat!(
            "SELECT e.name, l.kind, l.meter_value::text, l.note, ",
            t!("l.happened_at"),
            " FROM equipment_log l JOIN equipment e ON e.id = l.equipment_id ORDER BY e.name, l.happened_at"
        ),
    ),
];

const README: &str = "Eksport fra SpjelkDrift\r\n\
\r\n\
Hver fil er en tabell med semikolon som skilletegn og UTF-8, slik norsk Excel forventer.\r\n\
Tidspunkter er i norsk tid. Beløp er i kroner.\r\n\
\r\n\
Ikke med: filer (bilder, PDF-er og dokumenter, de lastes ned der de ligger i appen) og rå GPS-punkter\r\n\
(de slettes etter 90 dager; turer og besøk er sammendraget).\r\n";

/// Alle bedriftens data som ZIP med CSV-filer. Bare administrator.
#[utoipa::path(get, operation_id = "org_export", path = "/api/org/eksport", tag = "organisasjon",
    params(("x-org-id" = Option<uuid::Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, content_type = "application/zip", body = Vec<u8>), (status = 403, body = ErrorBody)))]
pub async fn export(State(state): State<AppState>, ctx: OrgContext) -> AppResult<impl IntoResponse> {
    ctx.require_admin()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let mut files: Vec<(&str, String, usize)> = vec![];
    for (name, headers, sql) in TABLES {
        let rows = sqlx::query(sql).fetch_all(&mut *tx).await?;
        let mut out = String::from("\u{feff}");
        out.push_str(&headers.iter().map(|h| cell(h)).collect::<Vec<_>>().join(";"));
        out.push_str("\r\n");
        for row in &rows {
            let cells: Vec<String> = (0..headers.len())
                .map(|i| {
                    row.try_get::<Option<String>, _>(i)
                        .map(|v| cell(v.as_deref().unwrap_or("")))
                })
                .collect::<Result<_, _>>()?;
            out.push_str(&cells.join(";"));
            out.push_str("\r\n");
        }
        files.push((name, out, rows.len()));
    }
    let counts: serde_json::Map<String, serde_json::Value> =
        files.iter().map(|(n, _, c)| (n.to_string(), json!(c))).collect();
    audit::record(
        &mut tx,
        ctx.audit("org.export", "organization", ctx.org_id, None::<&()>, Some(&counts)),
    )
    .await?;
    let org_name = sqlx::query_scalar!("SELECT name FROM organizations WHERE id = $1", ctx.org_id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;

    let mut zip = ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut add = |name: &str, data: &[u8]| -> zip::result::ZipResult<()> {
        zip.start_file(name, opts)?;
        zip.write_all(data)?;
        Ok(())
    };
    add("LES-MEG.txt", README.as_bytes()).map_err(anyhow::Error::from)?;
    for (name, data, _) in &files {
        add(name, data.as_bytes()).map_err(anyhow::Error::from)?;
    }
    let data = zip.finish().map_err(anyhow::Error::from)?.into_inner();

    let slug: String = org_name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let filename = format!(
        "spjelkdrift-{}-{}.zip",
        if slug.is_empty() { "eksport" } else { &slug },
        oslo_today()
    );
    Ok((
        [
            (header::CONTENT_TYPE, "application/zip".to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{filename}\""),
            ),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        data,
    ))
}
