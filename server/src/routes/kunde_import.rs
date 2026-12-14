//! Import av kunder fra regnskapssystemet eller Excel (CSV). Første rad er overskrifter, kolonnene kan
//! stå i hvilken som helst rekkefølge. Kunder som finnes fra før (samme kundenummer, eller samme navn
//! uten et annet nummer) hoppes over, så samme fil kan importeres flere ganger.
//! Med `prov=true` sjekkes filen uten at noe lagres.

use std::collections::{HashMap, HashSet};

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{Query, State},
};
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    kinds::CustomerKind,
    routes::{
        kjerne::import::{ImportError, ImportQuery, column, separator, split},
        kunder::{Customer, fetch_one},
    },
};

const MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_ROWS: usize = 5000;

#[derive(Serialize, ToSchema)]
pub struct CustomerImportRow {
    /// Linjenummer i filen (overskriften er linje 1).
    pub line: usize,
    pub name: String,
    pub kind: CustomerKind,
    pub customer_number: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub address: Option<String>,
    /// Finnes fra før, og blir ikke importert.
    pub exists: bool,
}

#[derive(Serialize, ToSchema)]
pub struct CustomerImportResult {
    /// Alle gyldige rader, også de som finnes fra før.
    pub rows: Vec<CustomerImportRow>,
    pub errors: Vec<ImportError>,
    /// Kundene som ble laget (tom ved prøvekjøring).
    pub created: Vec<Customer>,
    /// Sant når ingenting ble lagret (prøvekjøring, eller feil i filen).
    pub dry_run: bool,
}

/// «Bedrift», «AS», «privat» … til kundetype. Org.nr. eller AS i navnet gir bedrift.
fn kind(value: Option<&str>, name: &str, org_number: Option<&str>) -> CustomerKind {
    let v = value.unwrap_or_default().to_lowercase();
    if v.starts_with("priv") || v == "person" {
        CustomerKind::Privat
    } else if v.starts_with("off") || v.contains("kommune") {
        CustomerKind::Offentlig
    } else if !v.is_empty() || org_number.is_some() {
        CustomerKind::Bedrift
    } else {
        let n = name.to_lowercase();
        if n.contains("kommune") || n.contains("fylkeskommune") {
            CustomerKind::Offentlig
        } else if n.ends_with(" as")
            || n.ends_with(" asa")
            || n.contains(" as ")
            || n.contains("borettslag")
            || n.contains("sameie")
        {
            CustomerKind::Bedrift
        } else {
            CustomerKind::Privat
        }
    }
}

fn parse(text: &str) -> Result<(Vec<CustomerImportRow>, Vec<ImportError>), String> {
    let text = text.trim_start_matches('\u{feff}');
    let mut lines = text.lines().enumerate().filter(|(_, l)| !l.trim().is_empty());
    let (_, header) = lines.next().ok_or("Filen er tom")?;
    let sep = separator(header);
    let headers = split(header, sep);
    let name_col = column(&headers, &["navn", "kunde", "kundenavn", "firmanavn", "name"])
        .ok_or("Fant ikke kolonnen «Navn» i overskriften")?;
    let number_col = column(
        &headers,
        &["kundenummer", "kundenr", "kundenr.", "nr", "nummer", "kunde nr"],
    );
    let kind_col = column(&headers, &["type", "kundetype", "kategori"]);
    let org_col = column(&headers, &["org.nr.", "orgnr", "org.nr", "organisasjonsnummer"]);
    let email_col = column(&headers, &["e-post", "epost", "email", "e-mail"]);
    let phone_col = column(&headers, &["telefon", "tlf", "mobil", "telefonnummer"]);
    let address_col = column(&headers, &["adresse", "besøksadresse", "postadresse", "gateadresse"]);
    let zip_col = column(&headers, &["postnr", "postnummer", "postnr."]);
    let city_col = column(&headers, &["poststed", "sted", "by"]);
    let mut rows = Vec::new();
    let mut errors = Vec::new();
    for (i, l) in lines {
        let line = i + 1;
        if rows.len() >= MAX_ROWS {
            return Err(format!("Maks {MAX_ROWS} rader per import"));
        }
        let cells = split(l, sep);
        if cells.iter().all(|c| c.is_empty()) {
            continue;
        }
        let get = |c: Option<usize>| {
            c.and_then(|c| cells.get(c))
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(String::from)
        };
        let Some(name) = get(Some(name_col)) else {
            errors.push(ImportError {
                line,
                message: "Mangler navn".into(),
            });
            continue;
        };
        // Adresse, postnummer og poststed i egne kolonner slås sammen til «Gate 1, 7030 Trondheim».
        let place = [get(zip_col), get(city_col)]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" ");
        let address = match (get(address_col), place.is_empty()) {
            (Some(a), false) if !a.contains(&place) => Some(format!("{a}, {place}")),
            (Some(a), _) => Some(a),
            (None, false) => Some(place),
            (None, true) => None,
        };
        let org = get(org_col);
        rows.push(CustomerImportRow {
            line,
            kind: kind(get(kind_col).as_deref(), &name, org.as_deref()),
            name,
            customer_number: get(number_col),
            email: get(email_col),
            phone: get(phone_col),
            address,
            exists: false,
        });
    }
    Ok((rows, errors))
}

/// Importer kunder fra CSV (Excel: «Lagre som» → CSV, eller kundeliste fra regnskapssystemet).
/// Kunder som finnes fra før hoppes over. Er det feil i filen, lagres ingenting.
#[utoipa::path(post, operation_id = "kunder_import", path = "/api/kunder/import", tag = "kunder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ImportQuery),
    request_body(content = String, content_type = "text/csv"),
    responses((status = 200, body = CustomerImportResult), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn import(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ImportQuery>,
    body: Body,
) -> AppResult<Json<CustomerImportResult>> {
    ctx.require_manager()?;
    let bytes = to_bytes(body, MAX_BYTES)
        .await
        .map_err(|_| AppError::BadRequest("Filen er for stor. Maks 2 MB.".into()))?;
    // Eldre Excel lagrer CSV som Windows-1252; da er ikke filen gyldig UTF-8.
    let text = match String::from_utf8(bytes.to_vec()) {
        Ok(t) => t,
        Err(_) => bytes.iter().map(|b| *b as char).collect(),
    };
    let (mut rows, mut errors) = parse(&text).map_err(AppError::BadRequest)?;

    let mut tx = ctx.begin(&state.pool).await?;
    let existing = sqlx::query!("SELECT lower(name) AS \"name!\", lower(customer_number) AS number FROM customers")
        .fetch_all(&mut *tx)
        .await?;
    // Finnes fra før: samme kundenummer, eller samme navn på en kunde uten (eller med samme) nummer.
    // Samme navn med et annet nummer er en annen kunde (to «Ola Hansen» er vanlig).
    let mut numbers: HashSet<String> = existing.iter().filter_map(|r| r.number.clone()).collect();
    let mut names: HashMap<String, Vec<Option<String>>> = HashMap::new();
    for r in existing {
        names.entry(r.name).or_default().push(r.number);
    }
    let mut in_file: HashSet<String> = HashSet::new();
    for r in &mut rows {
        let number = r.customer_number.as_ref().map(|n| n.to_lowercase());
        let name = r.name.to_lowercase();
        let same_name = names
            .get(&name)
            .is_some_and(|ns| ns.iter().any(|n| n.is_none() || number.is_none() || *n == number));
        r.exists = number.as_ref().is_some_and(|n| numbers.contains(n)) || same_name;
        if !r.exists {
            // Samme kunde to ganger i filen uten nummer: feil, så den ikke blir dobbel.
            if !in_file.insert(name.clone()) && number.is_none() {
                errors.push(ImportError {
                    line: r.line,
                    message: format!("«{}» står to ganger i filen", r.name),
                });
            }
            if let Some(n) = &number {
                numbers.insert(n.clone());
            }
            names.entry(name).or_default().push(number);
        }
    }
    errors.sort_by_key(|e| e.line);
    let dry_run = q.prov || !errors.is_empty();
    let mut created = Vec::new();
    if !dry_run {
        for r in rows.iter().filter(|r| !r.exists) {
            let id = sqlx::query_scalar!(
                r#"INSERT INTO customers (organization_id, name, kind, customer_number, email, phone, address)
                   VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id"#,
                ctx.org_id,
                r.name,
                r.kind.as_str(),
                r.customer_number,
                r.email,
                r.phone,
                r.address,
            )
            .fetch_one(&mut *tx)
            .await?;
            created.push(fetch_one(&mut tx, id).await?);
        }
        audit::record(
            &mut tx,
            ctx.audit(
                "customer.import",
                "customer",
                "import",
                None::<&()>,
                Some(&serde_json::json!({ "antall": created.len() })),
            ),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(CustomerImportResult {
        rows,
        errors,
        created,
        dry_run,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leser_kundeliste_fra_regnskap() {
        let csv = "\u{feff}Kundenr;Navn;Adresse;Postnr;Poststed;Org.nr.;E-post\n\
                   1001;Moholt Borettslag;Moholt allé 10;7050;Trondheim;912345678;styret@moholt.no\n\
                   1002;Kari Nordmann;Ranheimsvegen 5;7054;Ranheim;;\n\
                   ;;;;;;\n\
                   1003;Trondheim kommune;;;;;\n";
        let (rows, errors) = parse(csv).unwrap();
        assert!(errors.is_empty(), "tomme linjer hoppes over");
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[0].address.as_deref(), Some("Moholt allé 10, 7050 Trondheim"));
        assert!(matches!(rows[0].kind, CustomerKind::Bedrift));
        assert!(matches!(rows[1].kind, CustomerKind::Privat));
        assert!(matches!(rows[2].kind, CustomerKind::Offentlig));
        assert_eq!(rows[2].customer_number.as_deref(), Some("1003"));
    }

    #[test]
    fn mangler_navn() {
        assert!(parse("Kundenr;Adresse\n1;Gate 1\n").is_err());
        let (_, errors) = parse("Navn,Telefon\n,123\n").unwrap();
        assert_eq!(errors[0].line, 2);
    }
}
