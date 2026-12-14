//! Import av steder (og kundene deres) fra Excel lagret som CSV, for å komme raskt i gang med en ny
//! bedrift. Første rad er overskrifter, i hvilken som helst rekkefølge. Kunder finnes på kundenummer eller
//! navn og lages hvis de ikke finnes. Steder som allerede finnes (samme navn) hoppes over, så filen kan
//! kjøres på nytt. Mangler koordinatene, slås adressen opp i Kartverkets adresseregister.
//! Med `prov=true` sjekkes filen uten at noe lagres.

use std::{collections::HashMap, time::Duration};

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{Query, State},
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    routes::kjerne::import::{ImportError, ImportQuery, column, separator, split},
};

const MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_ROWS: usize = 2000;
/// Adresseoppslag tar tid; en større fil bør ha koordinater.
const MAX_LOOKUPS: usize = 300;

#[derive(Serialize, ToSchema)]
pub struct SiteImportResult {
    /// Steder som er (eller blir) laget.
    pub created_sites: usize,
    /// Kunder som er (eller blir) laget.
    pub created_customers: usize,
    /// Steder som fantes fra før og ble hoppet over.
    pub skipped: usize,
    pub errors: Vec<ImportError>,
    /// Sant når ingenting ble lagret (prøvekjøring, eller feil i filen).
    pub dry_run: bool,
}

#[derive(Debug)]
struct Row {
    line: usize,
    name: String,
    address: Option<String>,
    customer: Option<String>,
    customer_number: Option<String>,
    email: Option<String>,
    phone: Option<String>,
    kind: &'static str,
    point: Option<(f64, f64)>,
    note: Option<String>,
}

fn kind(s: Option<&str>) -> &'static str {
    match s.map(|s| s.to_lowercase()).as_deref() {
        Some("vei" | "veg" | "gate" | "privat vei") => "vei",
        Some("parkering" | "p-plass" | "parkeringsplass") => "parkering",
        Some("næring" | "naering" | "næringsbygg" | "bygg" | "borettslag" | "sameie") => "naering",
        Some("privat" | "innkjørsel" | "bolig" | "enebolig") => "privat",
        _ => "annet",
    }
}

fn number(s: &str) -> Option<f64> {
    s.trim().replace(',', ".").parse().ok()
}

fn parse(text: &str) -> Result<(Vec<Row>, Vec<ImportError>), String> {
    let text = text.trim_start_matches('\u{feff}');
    let mut lines = text.lines().enumerate().filter(|(_, l)| !l.trim().is_empty());
    let (_, header) = lines.next().ok_or("Filen er tom")?;
    let sep = separator(header);
    let headers = split(header, sep);
    let name_col = column(&headers, &["sted", "navn", "stedsnavn", "eiendom"])
        .ok_or("Fant ikke kolonnen «Sted» i overskriften")?;
    let addr_col = column(&headers, &["adresse", "gateadresse"]);
    let cust_col = column(&headers, &["kunde", "kundenavn"]);
    let num_col = column(&headers, &["kundenummer", "kundenr", "kundenr."]);
    let mail_col = column(&headers, &["e-post", "epost", "email"]);
    let phone_col = column(&headers, &["telefon", "tlf", "mobil"]);
    let kind_col = column(&headers, &["type", "stedstype"]);
    let lat_col = column(&headers, &["breddegrad", "lat", "latitude", "nord"]);
    let lon_col = column(&headers, &["lengdegrad", "lon", "lng", "longitude", "øst"]);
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
        let Some(name) = get(Some(name_col)) else {
            errors.push(ImportError {
                line,
                message: "Mangler navn på stedet".into(),
            });
            continue;
        };
        let point = match (get(lat_col), get(lon_col)) {
            (None, None) => None,
            (Some(a), Some(o)) => match (number(a), number(o)) {
                (Some(lat), Some(lon)) if (57.0..=81.5).contains(&lat) && (-10.0..=35.0).contains(&lon) => {
                    Some((lat, lon))
                }
                _ => {
                    errors.push(ImportError {
                        line,
                        message: "Koordinatene ser ikke ut til å være i Norge (breddegrad 57–81, lengdegrad -10–35)"
                            .into(),
                    });
                    continue;
                }
            },
            _ => {
                errors.push(ImportError {
                    line,
                    message: "Fyll inn både breddegrad og lengdegrad, eller ingen av dem".into(),
                });
                continue;
            }
        };
        let address = get(addr_col).map(String::from);
        if point.is_none() && address.is_none() {
            errors.push(ImportError {
                line,
                message: "Mangler posisjon: fyll inn adresse eller koordinater".into(),
            });
            continue;
        }
        rows.push(Row {
            line,
            name: name.to_string(),
            address,
            customer: get(cust_col).map(Into::into),
            customer_number: get(num_col).map(Into::into),
            email: get(mail_col).map(Into::into),
            phone: get(phone_col).map(Into::into),
            kind: kind(get(kind_col)),
            point,
            note: get(note_col).map(Into::into),
        });
    }
    Ok((rows, errors))
}

#[derive(Deserialize)]
struct Treff {
    adresser: Vec<Adresse>,
}
#[derive(Deserialize)]
struct Adresse {
    representasjonspunkt: Punkt,
}
#[derive(Deserialize)]
struct Punkt {
    lat: f64,
    lon: f64,
}

async fn lookup(client: &reqwest::Client, url: &str, address: &str) -> Option<(f64, f64)> {
    let url = reqwest::Url::parse_with_params(url, &[("sok", address), ("treffPerSide", "1"), ("utkoordsys", "4258")])
        .ok()?;
    let svar: Treff = client
        .get(url)
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .await
        .ok()?;
    svar.adresser
        .first()
        .map(|a| (a.representasjonspunkt.lat, a.representasjonspunkt.lon))
}

/// Importer steder og kunder fra CSV (Excel: «Lagre som» → CSV). Alt eller ingenting: er det feil,
/// lagres ingenting.
#[utoipa::path(post, operation_id = "steder_import", path = "/api/steder/import", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ImportQuery),
    request_body(content = String, content_type = "text/csv"),
    responses((status = 200, body = SiteImportResult), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn import(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ImportQuery>,
    body: Body,
) -> AppResult<Json<SiteImportResult>> {
    ctx.require_manager()?;
    let bytes = to_bytes(body, MAX_BYTES)
        .await
        .map_err(|_| AppError::BadRequest("Filen er for stor. Maks 2 MB.".into()))?;
    let text = match String::from_utf8(bytes.to_vec()) {
        Ok(t) => t,
        Err(_) => bytes.iter().map(|b| *b as char).collect(),
    };
    let (mut rows, mut errors) = parse(&text).map_err(AppError::BadRequest)?;

    // Steder som finnes fra før, og like navn i filen, hoppes over.
    let mut tx = ctx.begin(&state.pool).await?;
    let mut seen: std::collections::HashSet<String> =
        sqlx::query_scalar!("SELECT name FROM sites WHERE archived_at IS NULL")
            .fetch_all(&mut *tx)
            .await?
            .into_iter()
            .map(|n| n.to_lowercase())
            .collect();
    tx.commit().await?;
    let before = rows.len();
    rows.retain(|r| seen.insert(r.name.to_lowercase()));
    let skipped = before - rows.len();

    // Adresseoppslag for rader uten koordinater (utenfor transaksjonen).
    let missing = rows.iter().filter(|r| r.point.is_none()).count();
    if missing > MAX_LOOKUPS {
        return Err(AppError::BadRequest(format!(
            "{missing} steder mangler koordinater. Maks {MAX_LOOKUPS} adresseoppslag per import: del filen opp, eller fyll inn koordinater."
        )));
    }
    if missing > 0 {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .map_err(|e| AppError::Other(e.into()))?;
        for r in rows.iter_mut().filter(|r| r.point.is_none()) {
            let address = r.address.as_deref().unwrap_or_default();
            r.point = lookup(&client, &state.cfg.adresse_sok_url, address).await;
            if r.point.is_none() {
                errors.push(ImportError {
                    line: r.line,
                    message: format!("Fant ikke adressen «{address}». Rett den, eller fyll inn koordinater."),
                });
            }
        }
    }
    errors.sort_by_key(|e| e.line);

    let mut tx = ctx.begin(&state.pool).await?;
    let mut customers: HashMap<String, Uuid> = HashMap::new();
    for c in sqlx::query!("SELECT id, name, customer_number FROM customers WHERE archived_at IS NULL")
        .fetch_all(&mut *tx)
        .await?
    {
        customers.insert(format!("n:{}", c.name.to_lowercase()), c.id);
        if let Some(n) = c.customer_number {
            customers.insert(format!("k:{}", n.to_lowercase()), c.id);
        }
    }
    let key = |r: &Row| {
        r.customer_number
            .as_ref()
            .map(|n| format!("k:{}", n.to_lowercase()))
            .or_else(|| r.customer.as_ref().map(|n| format!("n:{}", n.to_lowercase())))
    };
    let mut new_customers = std::collections::HashSet::new();
    for r in &rows {
        if let Some(k) = key(r)
            && !customers.contains_key(&k)
        {
            if r.customer.is_none() {
                errors.push(ImportError {
                    line: r.line,
                    message: format!(
                        "Fant ingen kunde med kundenummer «{}». Fyll inn kundenavn, så lages kunden.",
                        r.customer_number.as_deref().unwrap_or_default()
                    ),
                });
            } else {
                new_customers.insert(k);
            }
        }
    }
    errors.sort_by_key(|e| e.line);
    let dry_run = q.prov || !errors.is_empty();
    if !dry_run {
        for r in &rows {
            let customer_id = match key(r) {
                Some(k) => match customers.get(&k) {
                    Some(id) => Some(*id),
                    None => {
                        let id = sqlx::query_scalar!(
                            "INSERT INTO customers (organization_id, name, kind, email, phone, customer_number)
                             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
                            ctx.org_id,
                            r.customer.as_deref().unwrap_or_default(),
                            if r.kind == "privat" { "privat" } else { "bedrift" },
                            r.email,
                            r.phone,
                            r.customer_number,
                        )
                        .fetch_one(&mut *tx)
                        .await?;
                        customers.insert(k, id);
                        if let Some(n) = &r.customer {
                            customers.insert(format!("n:{}", n.to_lowercase()), id);
                        }
                        Some(id)
                    }
                },
                None => None,
            };
            let (lat, lon) = r.point.unwrap_or_default();
            sqlx::query!(
                "INSERT INTO sites (organization_id, customer_id, name, kind, address, position, note)
                 VALUES ($1, $2, $3, $4, $5, ST_SetSRID(ST_MakePoint($6, $7), 4326), $8)",
                ctx.org_id,
                customer_id,
                r.name,
                r.kind,
                r.address,
                lon,
                lat,
                r.note,
            )
            .execute(&mut *tx)
            .await?;
        }
        audit::record(
            &mut tx,
            ctx.audit(
                "site.import",
                "site",
                "import",
                None::<&()>,
                Some(&serde_json::json!({ "steder": rows.len(), "kunder": new_customers.len() })),
            ),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(SiteImportResult {
        created_sites: rows.len(),
        created_customers: new_customers.len(),
        skipped,
        errors,
        dry_run,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leser_steder() {
        let csv = "Kunde;Kundenr;Sted;Adresse;Type;Breddegrad;Lengdegrad\n\
                   Lia borettslag;100;Lia p-plass;Liaveien 1;P-plass;63,43;10,39\n\
                   ;;Uten posisjon;;;;\n\
                   ;;Feil;;;10;10\n\
                   ;;Bare adresse;Storgata 1, Oslo;vei;;\n";
        let (rows, errors) = parse(csv).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].kind, "parkering");
        assert_eq!(rows[0].point, Some((63.43, 10.39)));
        assert_eq!(rows[0].customer_number.as_deref(), Some("100"));
        assert!(rows[1].point.is_none());
        assert_eq!(errors.iter().map(|e| e.line).collect::<Vec<_>>(), [3, 4]);
    }
}

/// Eksempelfil for importen (CSV med semikolon, åpnes i Excel). Kolonnene kan fjernes eller flyttes.
const MAL: &str = "Sted;Adresse;Kunde;Kundenummer;E-post;Telefon;Type;Breddegrad;Lengdegrad;Notat\r\n\
Lia borettslag p-plass;Liaveien 1, 7020 Trondheim;Lia borettslag;1001;styret@eksempel.no;;parkering;;;Måkes før kl. 7\r\n\
Ola Nordmann;Bakken 2, 7021 Trondheim;Ola Nordmann;1002;;99999999;privat;;;\r\n\
Kommunal vei Lia;;;;;;vei;63,4305;10,3951;\r\n";

/// Eksempelfil for import av steder.
#[utoipa::path(get, operation_id = "steder_import_template", path = "/api/steder/import/mal.csv", tag = "steder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, content_type = "text/csv", body = String), (status = 403, body = ErrorBody)))]
pub async fn template(ctx: OrgContext) -> AppResult<impl axum::response::IntoResponse> {
    ctx.require_manager()?;
    Ok((
        [
            (axum::http::header::CONTENT_TYPE, "text/csv; charset=utf-8"),
            (
                axum::http::header::CONTENT_DISPOSITION,
                "attachment; filename=\"steder-mal.csv\"",
            ),
        ],
        format!("\u{feff}{MAL}"),
    ))
}

#[cfg(test)]
mod mal_tests {
    #[test]
    fn malen_kan_importeres() {
        let (rows, errors) = super::parse(super::MAL).unwrap();
        assert!(errors.is_empty());
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[2].point, Some((63.4305, 10.3951)));
    }
}
