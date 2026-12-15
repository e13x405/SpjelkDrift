//! Avtaledokumenter på en prisavtale: last opp egen avtale (PDF), eller la SpjelkDrift lage en
//! ferdig avtale-PDF ut fra prisavtalen. Prisene i skjemaet er alltid det som styrer fakturagrunnlaget;
//! dokumentet er for kunden og for arkivet.

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{Path, Query, State},
    http::{HeaderMap, header},
};
use chrono::{NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::avtaler::{self, Agreement, AgreementLine};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::PriceKind,
    modules::Module,
    pdf::{CONTENT_W, Column, OrgLogo, Pdf, Weight, color},
    routes::{kunder, profil, steder},
};

/// Største fil som kan lastes opp.
pub const MAX_FILE_BYTES: usize = 10 * 1024 * 1024;

#[derive(Serialize, ToSchema)]
pub struct Document {
    pub id: Uuid,
    pub filename: String,
    pub content_type: String,
    pub size_bytes: i32,
    /// `opplastet` eller `generert`.
    pub kind: String,
    pub created_by_name: Option<String>,
    pub created_at: chrono::DateTime<Utc>,
}

pub(crate) async fn list_for(tx: &mut Tx, entity: &str, entity_id: Uuid) -> AppResult<Vec<Document>> {
    Ok(sqlx::query_as!(
        Document,
        r#"SELECT f.id, f.filename, f.content_type, f.size_bytes, f.kind, u.name AS "created_by_name?", f.created_at
             FROM files f LEFT JOIN users u ON u.id = f.created_by
            WHERE f.entity = $1 AND f.entity_id = $2
            ORDER BY f.created_at DESC"#,
        entity,
        entity_id,
    )
    .fetch_all(&mut **tx)
    .await?)
}

async fn store(
    tx: &mut Tx,
    ctx: &OrgContext,
    agreement_id: Uuid,
    kind: &str,
    filename: &str,
    data: &[u8],
) -> AppResult<Document> {
    let id = sqlx::query_scalar!(
        r#"INSERT INTO files (organization_id, entity, entity_id, kind, filename, content_type, size_bytes, sha256,
                              data, created_by)
           VALUES ($1, 'agreement', $2, $3, $4, 'application/pdf', $5, $6, $7, $8)
           RETURNING id"#,
        ctx.org_id,
        agreement_id,
        kind,
        filename,
        data.len() as i32,
        Sha256::digest(data).to_vec(),
        data,
        ctx.user.id,
    )
    .fetch_one(&mut **tx)
    .await?;
    let doc = list_for(tx, "agreement", agreement_id)
        .await?
        .into_iter()
        .find(|d| d.id == id)
        .ok_or(AppError::NotFound)?;
    let after = json!({ "agreement_id": agreement_id, "filename": doc.filename, "kind": kind,
                        "size_bytes": doc.size_bytes });
    audit::record(tx, ctx.audit("file.create", "file", id, None::<&()>, Some(&after))).await?;
    Ok(doc)
}

/// Gjør et filnavn trygt å lagre og sende i Content-Disposition.
fn safe_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || " ._-()".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.');
    let mut name = if cleaned.is_empty() {
        "avtale".to_string()
    } else {
        cleaned.chars().take(120).collect()
    };
    if !name.to_lowercase().ends_with(".pdf") {
        name.push_str(".pdf");
    }
    name
}

#[utoipa::path(get, operation_id = "dokumenter_list", path = "/api/sesongdrift/avtaler/{id}/dokumenter",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 200, body = [Document]), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Vec<Document>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    avtaler::fetch_one(&mut tx, id).await?;
    let docs = list_for(&mut tx, "agreement", id).await?;
    tx.commit().await?;
    Ok(Json(docs))
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct UploadQuery {
    /// Filnavnet, f.eks. «Avtale Coop Lia.pdf».
    pub navn: String,
}

/// Last opp en egen avtale som PDF (maks 10 MB). Send filen som rå body med Content-Type application/pdf.
#[utoipa::path(post, operation_id = "dokumenter_upload", path = "/api/sesongdrift/avtaler/{id}/dokumenter",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), UploadQuery),
    request_body(content = Vec<u8>, content_type = "application/pdf"),
    responses((status = 200, body = Document), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn upload(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<UploadQuery>,
    headers: HeaderMap,
    body: Body,
) -> AppResult<Json<Document>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    if !content_type.starts_with("application/pdf") {
        return Err(AppError::BadRequest("Avtalen må være en PDF".into()));
    }
    let data = to_bytes(body, MAX_FILE_BYTES)
        .await
        .map_err(|_| AppError::BadRequest("Filen er for stor. Maks 10 MB.".into()))?;
    if !data.starts_with(b"%PDF-") {
        return Err(AppError::BadRequest("Filen er ikke en gyldig PDF".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    avtaler::fetch_one(&mut tx, id).await?;
    let doc = store(&mut tx, &ctx, id, "opplastet", &safe_filename(&q.navn), &data).await?;
    tx.commit().await?;
    Ok(Json(doc))
}

/// Lag en avtale-PDF i SpjelkDrift-design ut fra prisavtalen, og lagre den på avtalen.
#[utoipa::path(post, operation_id = "dokumenter_generate", path = "/api/sesongdrift/avtaler/{id}/lag-avtale",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 200, body = Document), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn generate(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Document>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let agreement = avtaler::fetch_one(&mut tx, id).await?;
    let customer = kunder::fetch_one(&mut tx, agreement.customer_id).await?;
    let org = profil::fetch(&mut tx, ctx.org_id).await?;
    let logo = profil::logo(&mut tx, ctx.org_id).await?;
    let sites: Vec<steder::Site> = steder::fetch(&mut tx, None, false)
        .await?
        .into_iter()
        .filter(|s| s.customer_id == Some(customer.id))
        .collect();
    let today = Utc::now().with_timezone(&chrono_tz()).date_naive();
    let data = agreement_pdf(AgreementDoc {
        org: &org,
        logo,
        agreement: &agreement,
        customer: &customer,
        sites: &sites,
        today,
    })?;
    let filename = safe_filename(&format!("Avtale {} - {}.pdf", customer.name, agreement.name));
    let doc = store(&mut tx, &ctx, id, "generert", &filename, &data).await?;
    tx.commit().await?;
    Ok(Json(doc))
}

/// Norsk tid (vintertid). Datoen på avtalen er det eneste som bruker den.
fn chrono_tz() -> chrono::FixedOffset {
    chrono::FixedOffset::east_opt(3600).expect("gyldig")
}

/// Beløp i kroner med mellomrom som tusenskille, f.eks. «15 000,00 kr».
pub fn kroner(ore: i64) -> String {
    let kr = (ore.abs() / 100).to_string();
    let mut grouped = String::new();
    for (i, c) in kr.chars().enumerate() {
        if i > 0 && (kr.len() - i).is_multiple_of(3) {
            grouped.push('\u{a0}');
        }
        grouped.push(c);
    }
    let sign = if ore < 0 { "-" } else { "" };
    format!("{sign}{grouped},{:02}\u{a0}kr", ore.abs() % 100)
}

fn date(d: NaiveDate) -> String {
    d.format("%d.%m.%Y").to_string()
}

fn site_kind(kind: crate::kinds::SiteKind) -> &'static str {
    use crate::kinds::SiteKind::*;
    match kind {
        Vei => "Vei",
        Parkering => "Parkering",
        Naering => "Næringsbygg",
        Privat => "Privat",
        Annet => "Annet",
    }
}

fn line_text(l: &AgreementLine) -> String {
    let base = match (l.kind, l.after_visits.filter(|n| *n > 0)) {
        (PriceKind::Fastpris, _) => "Fastpris for avtaleperioden".to_string(),
        (PriceKind::PerTur, Some(n)) => format!("Per tur, etter de første {n} turene i perioden"),
        (PriceKind::PerTur, None) => "Per tur".to_string(),
        (PriceKind::PerTime, _) => "Per time".to_string(),
        (PriceKind::PerJobb, _) => "Per utført jobb".to_string(),
    };
    let base = match l.activity {
        Some(a) => format!("{base}, {}", a.label()),
        None => base,
    };
    match &l.note {
        Some(note) => format!("{base}. {note}"),
        None => base,
    }
}

pub struct AgreementDoc<'a> {
    pub org: &'a profil::OrgProfile,
    pub logo: Option<OrgLogo>,
    pub agreement: &'a Agreement,
    pub customer: &'a kunder::Customer,
    pub sites: &'a [steder::Site],
    pub today: NaiveDate,
}

/// Selve avtale-PDF-en. Ren funksjon av dataene, så den kan testes uten database.
pub fn agreement_pdf(d: AgreementDoc) -> AppResult<Vec<u8>> {
    let a = d.agreement;
    let c = d.customer;
    let org = d.org;
    let mut pdf = Pdf::new(
        format!("Avtale: {} – {}", c.name, a.name),
        format!("{} · {} · laget med SpjelkDrift", org.name, date(d.today)),
    );
    let mut info = vec![org.name.clone()];
    if let Some(n) = &org.org_number {
        info.push(format!("Org.nr. {n}"));
    }
    info.extend(org.address.clone());
    let contact: Vec<String> = [org.phone.clone(), org.email.clone()].into_iter().flatten().collect();
    if !contact.is_empty() {
        info.push(contact.join(" · "));
    }
    pdf.letterhead(d.logo, &org.name, &info);
    pdf.text("AVTALE OM BRØYTING OG VINTERDRIFT", Weight::SemiBold, 8.5, color::LINK);
    pdf.space(4.0);
    pdf.text(&a.name, Weight::Bold, 24.0, color::TEXT);
    pdf.space(2.0);
    pdf.text(
        &format!("Mellom {} og {}", org.name, c.name),
        Weight::Regular,
        11.5,
        color::MUTED,
    );

    pdf.heading("Partene");
    let mut customer_info = vec![c.name.clone()];
    customer_info.extend(c.address.clone());
    let contact: Vec<String> = [c.phone.clone(), c.email.clone()].into_iter().flatten().collect();
    if !contact.is_empty() {
        customer_info.push(contact.join(" · "));
    }
    let mut supplier = vec![org.name.clone()];
    if let Some(n) = &org.org_number {
        supplier.push(format!("Org.nr. {n}"));
    }
    supplier.extend(org.address.clone());
    let mut facts = vec![("Leverandør", supplier.join("\n")), ("Kunde", customer_info.join("\n"))];
    if let Some(n) = &c.customer_number {
        facts.push(("Kundenummer", n.clone()));
    }
    let period = match (a.valid_from, a.valid_to) {
        (Some(f), Some(t)) => format!("{} – {}", date(f), date(t)),
        (Some(f), None) => format!("Fra {} og til den sies opp", date(f)),
        (None, Some(t)) => format!("Til {}", date(t)),
        (None, None) => "Løpende, til den sies opp".to_string(),
    };
    facts.push(("Periode", period));
    pdf.facts(&facts);

    pdf.heading("Steder som omfattes");
    let named: Vec<&steder::Site> = {
        let specific: Vec<Uuid> = a.lines.iter().filter_map(|l| l.site_id).collect();
        let all = a.lines.iter().any(|l| l.site_id.is_none());
        d.sites.iter().filter(|s| all || specific.contains(&s.id)).collect()
    };
    if named.is_empty() {
        pdf.text(
            "Ingen steder er registrert på kunden ennå.",
            Weight::Regular,
            10.0,
            color::MUTED,
        );
    } else {
        let rows: Vec<Vec<String>> = named
            .iter()
            .map(|s| {
                let size = match (s.length_m, s.area_m2) {
                    (Some(m), _) => format!("{m:.0} m"),
                    (_, Some(m2)) => format!("{m2:.0} m²"),
                    _ => String::new(),
                };
                vec![
                    s.name.clone(),
                    site_kind(s.kind).into(),
                    s.address.clone().unwrap_or_default(),
                    size,
                ]
            })
            .collect();
        pdf.table(
            &[
                Column {
                    title: "Sted",
                    width: CONTENT_W * 0.34,
                    right: false,
                },
                Column {
                    title: "Type",
                    width: CONTENT_W * 0.16,
                    right: false,
                },
                Column {
                    title: "Adresse",
                    width: CONTENT_W * 0.34,
                    right: false,
                },
                Column {
                    title: "Størrelse",
                    width: CONTENT_W * 0.16,
                    right: true,
                },
            ],
            &rows,
        );
    }

    pdf.heading("Priser");
    let site_name = |id: Option<Uuid>| match id {
        Some(id) => d
            .sites
            .iter()
            .find(|s| s.id == id)
            .map_or("Ett sted".into(), |s| s.name.clone()),
        None => "Alle steder".to_string(),
    };
    let rows: Vec<Vec<String>> = a
        .lines
        .iter()
        .map(|l| vec![line_text(l), site_name(l.site_id), kroner(l.amount_ore)])
        .collect();
    pdf.table(
        &[
            Column {
                title: "Pris",
                width: CONTENT_W * 0.52,
                right: false,
            },
            Column {
                title: "Gjelder",
                width: CONTENT_W * 0.26,
                right: false,
            },
            Column {
                title: "Beløp eks. mva.",
                width: CONTENT_W * 0.22,
                right: true,
            },
        ],
        &rows,
    );
    pdf.text(
        "Alle beløp er eksklusive merverdiavgift.",
        Weight::Regular,
        9.0,
        color::MUTED,
    );

    if let Some(terms) = a.terms.as_deref().filter(|t| !t.trim().is_empty()) {
        pdf.heading("Vilkår");
        pdf.rich_text(terms);
    }

    pdf.heading("Slik registreres arbeidet");
    pdf.text(
        "Utført arbeid registreres i SpjelkDrift. Sjåføren starter og stopper hver tur selv, og bilens \
         posisjon lagres bare mens turen pågår. Turer og timer danner grunnlaget for fakturaen.",
        Weight::Regular,
        10.0,
        color::TEXT,
    );

    // Hold overskrift, tekst og underskriftsfelt samlet på samme side.
    pdf.ensure(190.0);
    pdf.heading("Underskrift");
    pdf.text(
        "Avtalen signeres digitalt i SpjelkDrift, eller for hånd i to eksemplarer, ett til hver part.",
        Weight::Regular,
        10.0,
        color::MUTED,
    );
    pdf.space(14.0);
    pdf.signatures(&format!("For {}", org.name), &format!("For {}", c.name));

    pdf.render().map_err(AppError::Other)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kroner_med_tusenskille() {
        assert_eq!(kroner(1_500_000), "15\u{a0}000,00\u{a0}kr");
        assert_eq!(kroner(45_050), "450,50\u{a0}kr");
        assert_eq!(kroner(123_456_789), "1\u{a0}234\u{a0}567,89\u{a0}kr");
    }

    #[test]
    fn trygge_filnavn() {
        assert_eq!(safe_filename("../../etc/passwd"), "_.._etc_passwd.pdf");
        assert_eq!(safe_filename("Avtale «Lia».PDF"), "Avtale _Lia_.PDF");
        assert_eq!(safe_filename(""), "avtale.pdf");
        assert_eq!(safe_filename("a\"b\r\n.pdf"), "a_b__.pdf");
    }
}
