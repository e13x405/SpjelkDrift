//! Feilmelding: beboere, leietakere og innbyggere skanner en QR-kode på stedet og melder fra uten konto.
//! Meldingen blir en oppgave på stedet. Den som meldte får en kvitteringslenke der de kan følge saken,
//! så vi ikke trenger e-post for å gi beskjed tilbake.
//!
//! Driftsleder lager lenken per sted og skriver ut en plakat (PDF) med QR-koden.

use std::time::Duration;

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::IntoResponse,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{
    leads::{Treff, client_ip, limit},
    profil,
};
use crate::{
    app::AppState,
    audit,
    auth::{OrgContext, new_token},
    db,
    error::{AppError, AppResult, ErrorBody},
    kinds::TaskStatus,
    modules::Module,
    pdf::{Pdf, Weight, color},
};

static TREFF: Treff = std::sync::LazyLock::new(Default::default);
const PER_IP: (usize, Duration) = (10, Duration::from_secs(10 * 60));
const TOTALT: (usize, Duration) = (300, Duration::from_secs(60 * 60));

#[derive(Serialize, ToSchema)]
pub struct ReportLink {
    /// Tokenet i lenken `/meld/{token}`. Tom når feilmelding er slått av for stedet.
    pub token: Option<String>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PosterQuery {
    /// Adressen til web-appen, f.eks. `https://app.spjelkdrift.no`. Lenken i QR-koden blir `{base}/meld/{token}`.
    pub base: String,
}

async fn site_token(tx: &mut db::Tx, site_id: Uuid) -> AppResult<(String, Option<String>)> {
    let r = sqlx::query!("SELECT name, report_token FROM sites WHERE id = $1", site_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok((r.name, r.report_token))
}

/// Feilmeldingslenken for et sted.
#[utoipa::path(get, operation_id = "feilmelding_link_get", path = "/api/steder/{id}/feilmelding", tag = "feilmelding",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = ReportLink), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn link_get(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<ReportLink>> {
    ctx.require_module(Module::Feilmelding)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let (_, token) = site_token(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(ReportLink { token }))
}

/// Lag en ny feilmeldingslenke for stedet. En gammel lenke (og plakat) slutter å virke.
#[utoipa::path(post, operation_id = "feilmelding_link_create", path = "/api/steder/{id}/feilmelding", tag = "feilmelding",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = ReportLink), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn link_create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<ReportLink>> {
    ctx.require_module(Module::Feilmelding)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let (_, before) = site_token(&mut tx, id).await?;
    // 16 tegn er nok mot gjetting og gir en QR-kode som er lett å skanne.
    let token: String = new_token()
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(16)
        .collect();
    sqlx::query!("UPDATE sites SET report_token = $2 WHERE id = $1", id, token)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "site.report_link",
            "site",
            id,
            Some(&json!({ "aktiv": before.is_some() })),
            Some(&json!({ "aktiv": true })),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(ReportLink { token: Some(token) }))
}

/// Slå av feilmelding for stedet. Plakaten slutter å virke.
#[utoipa::path(delete, operation_id = "feilmelding_link_delete", path = "/api/steder/{id}/feilmelding", tag = "feilmelding",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn link_delete(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    ctx.require_module(Module::Feilmelding)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    site_token(&mut tx, id).await?;
    sqlx::query!("UPDATE sites SET report_token = NULL WHERE id = $1", id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "site.report_link",
            "site",
            id,
            None::<&()>,
            Some(&json!({ "aktiv": false })),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// QR-koden som modulene (svart/hvit) rad for rad, og bredden.
pub(crate) fn qr_modules(url: &str) -> AppResult<(Vec<bool>, usize)> {
    let code = qrcode::QrCode::with_error_correction_level(url.as_bytes(), qrcode::EcLevel::M)
        .map_err(|e| AppError::Other(anyhow::anyhow!("QR-kode: {e}")))?;
    let width = code.width();
    let dark = code.to_colors().into_iter().map(|c| c == qrcode::Color::Dark).collect();
    Ok((dark, width))
}

/// Plakat (A4-PDF) med QR-kode til å henge opp på stedet.
#[utoipa::path(get, operation_id = "feilmelding_poster", path = "/api/steder/{id}/feilmelding/plakat", tag = "feilmelding",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path),
           PosterQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 400, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn poster(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<PosterQuery>,
) -> AppResult<impl IntoResponse> {
    ctx.require_module(Module::Feilmelding)?;
    ctx.require_manager()?;
    let base = q.base.trim().trim_end_matches('/');
    if !(base.starts_with("https://") || base.starts_with("http://")) || base.len() > 200 {
        return Err(AppError::BadRequest("Ugyldig adresse til web-appen".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let (site_name, token) = site_token(&mut tx, id).await?;
    let token = token.ok_or_else(|| AppError::BadRequest("Lag en feilmeldingslenke for stedet først".into()))?;
    let org = profil::fetch(&mut tx, ctx.org_id).await?;
    let logo = profil::logo(&mut tx, ctx.org_id).await?;
    tx.commit().await?;

    let url = format!("{base}/meld/{token}");
    let (dark, width) = qr_modules(&url)?;
    let mut pdf = Pdf::new(
        format!("Meld feil – {site_name}"),
        format!("{} · laget med SpjelkDrift", org.name),
    );
    pdf.letterhead(logo, &org.name, &[]);
    pdf.space(40.0);
    pdf.centered("Ser du noe som er feil?", Weight::Bold, 34.0, color::TEXT);
    pdf.space(6.0);
    pdf.centered(&site_name, Weight::SemiBold, 20.0, color::MUTED);
    pdf.space(30.0);
    pdf.qr(&dark, width, 260.0);
    pdf.space(24.0);
    pdf.centered(
        "Skann koden med kameraet på mobilen og meld fra.",
        Weight::Regular,
        16.0,
        color::TEXT,
    );
    pdf.centered(
        "Du trenger ingen konto, og du kan følge saken etterpå.",
        Weight::Regular,
        16.0,
        color::TEXT,
    );
    pdf.space(16.0);
    pdf.centered(&url, Weight::Regular, 11.0, color::MUTED);
    let data = pdf.render()?;
    let filename = format!("Plakat feilmelding {site_name}.pdf");
    Ok((
        [
            (header::CONTENT_TYPE, "application/pdf".to_string()),
            (header::CONTENT_DISPOSITION, super::filer::disposition(&filename)),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        data,
    ))
}

// ---------- Offentlig, uten innlogging ----------

#[derive(Serialize, ToSchema)]
pub struct PublicPlace {
    pub org_name: String,
    pub site_name: String,
}

#[derive(Deserialize, ToSchema)]
pub struct PublicReport {
    /// Hva er feil?
    pub description: String,
    pub name: Option<String>,
    /// E-post eller telefon, hvis driftsleder skal kunne ta kontakt.
    pub contact: Option<String>,
    /// Honningkrukke: skjult felt som bare roboter fyller ut.
    pub nettsted: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct ReportReceipt {
    /// Nøkkelen til kvitteringssiden `/meld/kvittering/{receipt}`. Vises bare nå.
    pub receipt: String,
}

#[derive(Serialize, ToSchema)]
pub struct PublicStatus {
    pub org_name: String,
    pub site_name: Option<String>,
    pub description: Option<String>,
    pub status: TaskStatus,
    pub reported_at: DateTime<Utc>,
    pub started_at: Option<DateTime<Utc>>,
    pub completed_at: Option<DateTime<Utc>>,
}

struct Place {
    org_id: Uuid,
    site_id: Uuid,
    org_name: String,
    site_name: String,
}

async fn place(state: &AppState, token: &str) -> AppResult<Place> {
    if token.len() > 64 {
        return Err(AppError::NotFound);
    }
    let mut tx = db::anon_tx(&state.pool).await?;
    let r = sqlx::query!(
        r#"SELECT organization_id AS "org_id!", site_id AS "site_id!", org_name AS "org_name!", site_name AS "site_name!"
             FROM feilmelding_sted($1)"#,
        token
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Place {
        org_id: r.org_id,
        site_id: r.site_id,
        org_name: r.org_name,
        site_name: r.site_name,
    })
}

/// Stedet en QR-kode gjelder. Offentlig.
#[utoipa::path(get, operation_id = "feilmelding_public_get", path = "/api/feilmelding/{token}", tag = "feilmelding",
    security(()), params(("token" = String, Path)),
    responses((status = 200, body = PublicPlace), (status = 404, body = ErrorBody)))]
pub async fn public_get(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Json<PublicPlace>> {
    let p = place(&state, &token).await?;
    Ok(Json(PublicPlace {
        org_name: p.org_name,
        site_name: p.site_name,
    }))
}

fn optional(v: Option<String>, max: usize, what: &str) -> AppResult<Option<String>> {
    match v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(s) if s.chars().count() > max => Err(AppError::Invalid(format!("{what} er for lang"))),
        other => Ok(other),
    }
}

/// Lager en kort tittel av meldingen: første linje, maks 80 tegn.
fn title_of(description: &str) -> String {
    let first = description.lines().next().unwrap_or(description).trim();
    if first.chars().count() <= 80 {
        first.to_string()
    } else {
        let cut: String = first.chars().take(77).collect();
        format!("{}…", cut.trim_end())
    }
}

/// Meld en feil. Offentlig. Blir en oppgave på stedet.
#[utoipa::path(post, operation_id = "feilmelding_public_create", path = "/api/feilmelding/{token}", tag = "feilmelding",
    security(()), params(("token" = String, Path)), request_body = PublicReport,
    responses((status = 200, body = ReportReceipt), (status = 404, body = ErrorBody), (status = 422, body = ErrorBody),
              (status = 429, body = ErrorBody)))]
pub async fn public_create(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
    Json(req): Json<PublicReport>,
) -> AppResult<Json<ReportReceipt>> {
    let description = req.description.trim().to_string();
    if description.chars().count() < 3 {
        return Err(AppError::Invalid("Skriv kort hva som er feil".into()));
    }
    if description.chars().count() > 4000 {
        return Err(AppError::Invalid("Meldingen er for lang".into()));
    }
    let name = optional(req.name, 120, "Navnet")?;
    let contact = optional(req.contact, 200, "Kontaktinformasjonen")?;
    let receipt = new_token();
    // Roboter får en kvittering som ikke virker, så de ikke prøver noe annet.
    if req.nettsted.as_deref().is_some_and(|v| !v.trim().is_empty()) {
        return Ok(Json(ReportReceipt { receipt }));
    }
    let p = place(&state, &token).await?;
    if limit(&TREFF, client_ip(&headers), PER_IP, TOTALT) {
        return Err(AppError::TooManyRequests);
    }
    let mut tx = db::public_org_tx(&state.pool, p.org_id).await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO tasks (organization_id, title, description, site_id, source, module, reporter_name,
                              reporter_contact, receipt_sha256)
           VALUES ($1, $2, $3, $4, 'feilmelding', 'feilmelding', $5, $6, $7)
           RETURNING id"#,
        p.org_id,
        title_of(&description),
        description,
        p.site_id,
        name,
        contact,
        Sha256::digest(receipt.as_bytes()).to_vec(),
    )
    .fetch_one(&mut *tx)
    .await?;
    audit::record_public(
        &mut tx,
        p.org_id,
        "task.create_from_report",
        "task",
        &id.to_string(),
        Some(json!({ "site_id": p.site_id, "title": title_of(&description) })),
    )
    .await?;
    let managers = crate::push::managers(&mut tx, p.org_id, None).await?;
    crate::push::enqueue(
        &mut tx,
        p.org_id,
        &crate::push::Push {
            user_ids: managers,
            title: "Ny feilmelding".into(),
            body: title_of(&description),
            path: Some(format!("/oppgave/{id}")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(ReportReceipt { receipt }))
}

/// Status for en melding. Offentlig, kvitteringen er nøkkelen.
#[utoipa::path(get, operation_id = "feilmelding_public_status", path = "/api/feilmelding/kvittering/{receipt}",
    tag = "feilmelding", security(()), params(("receipt" = String, Path)),
    responses((status = 200, body = PublicStatus), (status = 404, body = ErrorBody)))]
pub async fn public_status(
    State(state): State<AppState>,
    Path(receipt): Path<String>,
) -> AppResult<Json<PublicStatus>> {
    if receipt.len() > 64 {
        return Err(AppError::NotFound);
    }
    let hash = Sha256::digest(receipt.as_bytes()).to_vec();
    let mut tx = db::anon_tx(&state.pool).await?;
    let org_id = sqlx::query_scalar!(r#"SELECT feilmelding_kvittering($1) AS "org_id?""#, hash)
        .fetch_one(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    let mut tx = db::public_org_tx(&state.pool, org_id).await?;
    let r = sqlx::query!(
        r#"SELECT o.name AS org_name, s.name AS "site_name?", t.description, t.status, t.created_at, t.started_at,
                  t.completed_at
             FROM tasks t
             JOIN organizations o ON o.id = t.organization_id
             LEFT JOIN sites s ON s.id = t.site_id
            WHERE t.receipt_sha256 = $1"#,
        hash
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(PublicStatus {
        org_name: r.org_name,
        site_name: r.site_name,
        description: r.description,
        status: TaskStatus::from_db(&r.status)?,
        reported_at: r.created_at,
        started_at: r.started_at,
        completed_at: r.completed_at,
    }))
}

/// En enkel sjekk av om kontaktfeltet er en e-postadresse (det kan også være et telefonnummer).
pub(crate) fn looks_like_email(s: &str) -> bool {
    let s = s.trim();
    match s.split_once('@') {
        Some((local, domain)) => {
            !local.is_empty()
                && domain.contains('.')
                && !domain.starts_with('.')
                && !domain.ends_with('.')
                && !s.contains(char::is_whitespace)
                && s.matches('@').count() == 1
        }
        None => false,
    }
}

/// Kalles når en oppgave er utført. Kom den fra en feilmelding og den som meldte la igjen e-post, får
/// de beskjed om at saken er utført. Uten e-post satt opp på serveren skjer ingenting.
pub(crate) async fn task_completed(tx: &mut db::Tx, org_id: Uuid, task_id: Uuid) -> AppResult<()> {
    let r = sqlx::query!(
        r#"SELECT t.title, t.source, t.reporter_contact, s.name AS "site_name?", o.name AS org_name
             FROM tasks t JOIN organizations o ON o.id = t.organization_id
             LEFT JOIN sites s ON s.id = t.site_id
            WHERE t.id = $1"#,
        task_id
    )
    .fetch_optional(&mut **tx)
    .await?;
    let Some(r) = r else { return Ok(()) };
    let Some(to) = r
        .reporter_contact
        .filter(|c| r.source == "feilmelding" && looks_like_email(c))
    else {
        return Ok(());
    };
    let place = r.site_name.map(|s| format!(" ved {s}")).unwrap_or_default();
    crate::epost::enqueue(
        tx,
        Some(org_id),
        &crate::epost::Epost {
            to: to.trim().to_string(),
            subject: format!("Utført: {}", r.title),
            body: format!(
                "Hei!\n\nSaken du meldte{place} er utført:\n\n«{}»\n\nTakk for at du sa fra.\n\nHilsen {}\n",
                r.title, r.org_name
            ),
            from_name: Some(r.org_name.clone()),
        },
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn tittel_er_forste_linje_og_kort() {
        assert_eq!(super::title_of("Lyset er gått\ni oppgang B"), "Lyset er gått");
        let lang = "a".repeat(200);
        assert_eq!(super::title_of(&lang).chars().count(), 78);
    }

    #[test]
    fn qr_kode_har_riktig_storrelse() {
        let (dark, width) = super::qr_modules("https://app.spjelkdrift.no/meld/abcdefghijklmnop").unwrap();
        assert_eq!(dark.len(), width * width);
        assert!(dark.iter().any(|d| *d));
    }

    #[test]
    fn kontakt_som_epost() {
        assert!(super::looks_like_email("ola@example.no"));
        assert!(super::looks_like_email(" kari.nordmann@firma.com "));
        assert!(!super::looks_like_email("99887766"));
        assert!(!super::looks_like_email("ola@localhost"));
        assert!(!super::looks_like_email("ola @example.no"));
        assert!(!super::looks_like_email("a@b@c.no"));
        assert!(!super::looks_like_email("@example.no"));
    }
}
