//! Import av objekter fra Excel (lagret som CSV) eller et annet FDV-system. Første rad er overskrifter;
//! kolonnene kan stå i hvilken som helst rekkefølge. Stedet finnes på navn, så stedene må finnes fra før.
//! Med `prov=true` sjekkes filen uten at noe lagres, så driftsleder kan se feil før importen.

use std::collections::HashMap;

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{Query, State},
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
};

const MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_ROWS: usize = 5000;

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ImportQuery {
    /// Bare sjekk filen, lagre ingenting.
    #[serde(default)]
    pub prov: bool,
}

#[derive(Serialize, ToSchema)]
pub struct ImportError {
    /// Linjenummer i filen (overskriften er linje 1).
    pub line: usize,
    pub message: String,
}

#[derive(Serialize, ToSchema)]
pub struct ImportResult {
    /// Objekter som er (eller blir) laget.
    pub created: usize,
    pub errors: Vec<ImportError>,
    /// Sant når ingenting ble lagret (prøvekjøring, eller feil i filen).
    pub dry_run: bool,
}

/// Deler en CSV-linje. Tåler anførselstegn og skilletegn inne i anførselstegn.
pub(crate) fn split(line: &str, sep: char) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' if quoted && chars.peek() == Some(&'"') => {
                cur.push('"');
                chars.next();
            }
            '"' => quoted = !quoted,
            c if c == sep && !quoted => out.push(std::mem::take(&mut cur).trim().to_string()),
            c => cur.push(c),
        }
    }
    out.push(cur.trim().to_string());
    out
}

/// Excel i Norge lagrer med semikolon; andre med komma eller tabulator. Vi velger det som står i overskriften.
pub(crate) fn separator(header: &str) -> char {
    [';', '\t', ',']
        .into_iter()
        .max_by_key(|s| header.matches(*s).count())
        .unwrap_or(';')
}

pub(crate) fn column(headers: &[String], names: &[&str]) -> Option<usize> {
    headers.iter().position(|h| {
        let h = h.to_lowercase();
        names.iter().any(|n| h == *n)
    })
}

struct Row {
    line: usize,
    site: String,
    name: String,
    category: Option<String>,
    location: Option<String>,
    note: Option<String>,
}

fn parse(text: &str) -> Result<(Vec<Row>, Vec<ImportError>), String> {
    let text = text.trim_start_matches('\u{feff}');
    let mut lines = text.lines().enumerate().filter(|(_, l)| !l.trim().is_empty());
    let (_, header) = lines.next().ok_or("Filen er tom")?;
    let sep = separator(header);
    let headers = split(header, sep);
    let site_col =
        column(&headers, &["sted", "eiendom", "bygg", "adresse"]).ok_or("Fant ikke kolonnen «Sted» i overskriften")?;
    let name_col =
        column(&headers, &["objekt", "navn", "komponent"]).ok_or("Fant ikke kolonnen «Objekt» i overskriften")?;
    let cat_col = column(&headers, &["kategori", "type"]);
    let loc_col = column(&headers, &["plassering", "rom", "etasje"]);
    let note_col = column(&headers, &["notat", "merknad", "beskrivelse"]);
    let mut rows = Vec::new();
    let mut errors = Vec::new();
    for (i, l) in lines {
        let line = i + 1;
        if rows.len() >= MAX_ROWS {
            return Err(format!("Maks {MAX_ROWS} rader per import"));
        }
        let cells = split(l, sep);
        let get = |c: Option<usize>| {
            c.and_then(|c| cells.get(c))
                .map(String::as_str)
                .filter(|s| !s.is_empty())
        };
        match (get(Some(site_col)), get(Some(name_col))) {
            (Some(site), Some(name)) => rows.push(Row {
                line,
                site: site.to_string(),
                name: name.to_string(),
                category: get(cat_col).map(Into::into),
                location: get(loc_col).map(Into::into),
                note: get(note_col).map(Into::into),
            }),
            _ => errors.push(ImportError {
                line,
                message: "Mangler sted eller objekt".into(),
            }),
        }
    }
    Ok((rows, errors))
}

/// Importer objekter fra CSV (Excel: «Lagre som» → CSV). Alt eller ingenting: er det feil, lagres ingenting.
#[utoipa::path(post, operation_id = "objekter_import", path = "/api/objekter/import", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ImportQuery),
    request_body(content = String, content_type = "text/csv"),
    responses((status = 200, body = ImportResult), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn import(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ImportQuery>,
    body: Body,
) -> AppResult<Json<ImportResult>> {
    ctx.require_manager()?;
    let bytes = to_bytes(body, MAX_BYTES)
        .await
        .map_err(|_| AppError::BadRequest("Filen er for stor. Maks 2 MB.".into()))?;
    // Eldre Excel lagrer CSV som Windows-1252; da er ikke filen gyldig UTF-8.
    let text = match String::from_utf8(bytes.to_vec()) {
        Ok(t) => t,
        Err(_) => bytes.iter().map(|b| *b as char).collect(),
    };
    let (rows, mut errors) = parse(&text).map_err(AppError::BadRequest)?;

    let mut tx = ctx.begin(&state.pool).await?;
    let sites: HashMap<String, Uuid> = sqlx::query!("SELECT id, name FROM sites WHERE archived_at IS NULL")
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(|r| (r.name.to_lowercase(), r.id))
        .collect();
    let mut ready = Vec::new();
    for r in rows {
        match sites.get(&r.site.to_lowercase()) {
            Some(site_id) => ready.push((*site_id, r)),
            None => errors.push(ImportError {
                line: r.line,
                message: format!("Fant ikke stedet «{}». Lag det først, eller rett navnet.", r.site),
            }),
        }
    }
    errors.sort_by_key(|e| e.line);
    let dry_run = q.prov || !errors.is_empty();
    if !dry_run {
        for (site_id, r) in &ready {
            sqlx::query!(
                "INSERT INTO objects (organization_id, site_id, name, category, location, note) VALUES ($1, $2, $3, $4, $5, $6)",
                ctx.org_id,
                site_id,
                r.name,
                r.category,
                r.location,
                r.note,
            )
            .execute(&mut *tx)
            .await?;
        }
        audit::record(
            &mut tx,
            ctx.audit(
                "object.import",
                "object",
                "import",
                None::<&()>,
                Some(&serde_json::json!({ "antall": ready.len() })),
            ),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(ImportResult {
        created: ready.len(),
        errors,
        dry_run,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leser_excel_med_semikolon_og_anforselstegn() {
        let csv = "\u{feff}Sted;Objekt;Kategori;Plassering\nLia;\"Slukker; 6 kg\";Brannslukker;1. etg\n;Mangler;;\n";
        let (rows, errors) = parse(csv).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].name, "Slukker; 6 kg");
        assert_eq!(rows[0].location.as_deref(), Some("1. etg"));
        assert_eq!(errors.len(), 1);
        assert_eq!(errors[0].line, 3);
    }

    #[test]
    fn kolonner_i_annen_rekkefolge_og_komma() {
        let (rows, _) = parse("Navn,Bygg\nSluk kjeller,Lia\n").unwrap();
        assert_eq!(rows[0].site, "Lia");
        assert_eq!(rows[0].name, "Sluk kjeller");
        assert!(parse("Foo;Bar\n1;2\n").is_err());
    }
}
