//! Digital signering av avtaledokumenter.
//!
//! Bedriften signerer innlogget i web. Kunden får en lenke (gyldig i 30 dager) og signerer uten
//! konto. Dette er en enkel elektronisk signatur: vi lagrer hvem, når, IP-adresse, nettleser og
//! kontrollsummen (SHA-256) av dokumentet som ble signert. Når begge har signert lages en signert
//! PDF: originalen med et signeringsbevis til slutt.

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    response::IntoResponse,
};
use chrono::{DateTime, Datelike, Duration, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::{OrgContext, hash_token, new_token},
    db::{self, Tx},
    error::{AppError, AppResult, ErrorBody},
    modules::Module,
    pdf::{Pdf, Weight, color},
    routes::{filer::disposition, leads::client_ip},
};

/// Hvor lenge kundens signeringslenke virker.
pub const LINK_DAYS: i64 = 30;

#[derive(Serialize, ToSchema, Clone)]
pub struct Signature {
    /// `leverandor` (bedriften) eller `kunde`.
    pub party: String,
    pub signer_name: String,
    pub signed_at: DateTime<Utc>,
    /// IP-adressen det ble signert fra. Vises bare for bedriften.
    pub ip: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct LinkInfo {
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
}

#[derive(Serialize, ToSchema)]
pub struct SigningStatus {
    pub file_id: Uuid,
    pub filename: String,
    pub signatures: Vec<Signature>,
    /// Begge parter har signert.
    pub complete: bool,
    /// Den signerte PDF-en (originalen med signeringsbevis), når begge har signert.
    pub signed_file_id: Option<Uuid>,
    /// Aktiv lenke til kunden, hvis det finnes en.
    pub link: Option<LinkInfo>,
}

#[derive(Serialize, ToSchema)]
pub struct SigningLink {
    /// Vises bare nå. Send lenken til kunden selv, f.eks. på SMS eller e-post.
    pub token: String,
    /// Stien i web-appen, f.eks. `/signer/abc…`.
    pub path: String,
    /// Full lenke når serveren vet adressen sin (`APP_URL`).
    pub url: Option<String>,
    pub expires_at: DateTime<Utc>,
}

#[derive(Deserialize, ToSchema)]
pub struct SignInput {
    /// Navnet som står på signaturen. Tomt betyr ditt eget navn.
    #[serde(default)]
    pub navn: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct PublicSignInput {
    pub navn: String,
    /// Kunden har krysset av for at de har lest og godtar avtalen.
    pub godtar: bool,
}

#[derive(Serialize, ToSchema)]
pub struct PublicSigning {
    pub org_name: String,
    pub customer_name: String,
    pub agreement_name: String,
    pub filename: String,
    pub signatures: Vec<Signature>,
    pub complete: bool,
    /// Kunden har allerede signert.
    pub customer_signed: bool,
}

/// Dokumentet som kan signeres: en avtale-PDF som er laget eller lastet opp (ikke en signert kopi).
struct Doc {
    id: Uuid,
    agreement_id: Uuid,
    filename: String,
    sha256: Vec<u8>,
}

async fn doc(tx: &mut Tx, file_id: Uuid) -> AppResult<Doc> {
    sqlx::query_as!(
        Doc,
        r#"SELECT id, entity_id AS agreement_id, filename, sha256 FROM files
            WHERE id = $1 AND entity = 'agreement' AND kind IN ('generert', 'opplastet')"#,
        file_id
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(AppError::NotFound)
}

async fn signatures(tx: &mut Tx, file_id: Uuid, with_ip: bool) -> AppResult<Vec<Signature>> {
    let mut list = sqlx::query_as!(
        Signature,
        r#"SELECT party, signer_name, signed_at, ip FROM agreement_signatures WHERE file_id = $1
            ORDER BY CASE party WHEN 'leverandor' THEN 0 ELSE 1 END"#,
        file_id
    )
    .fetch_all(&mut **tx)
    .await?;
    if !with_ip {
        for s in &mut list {
            s.ip = None;
        }
    }
    Ok(list)
}

async fn signed_copy(tx: &mut Tx, file_id: Uuid) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar!(
        "SELECT id FROM files WHERE source_file_id = $1 AND kind = 'signert' ORDER BY created_at DESC LIMIT 1",
        file_id
    )
    .fetch_optional(&mut **tx)
    .await?)
}

async fn status(tx: &mut Tx, d: &Doc) -> AppResult<SigningStatus> {
    let signatures = signatures(tx, d.id, true).await?;
    let link = sqlx::query_as!(
        LinkInfo,
        r#"SELECT created_at, expires_at FROM signing_links
            WHERE file_id = $1 AND revoked_at IS NULL AND expires_at > now()
            ORDER BY created_at DESC LIMIT 1"#,
        d.id
    )
    .fetch_optional(&mut **tx)
    .await?;
    Ok(SigningStatus {
        file_id: d.id,
        filename: d.filename.clone(),
        complete: signatures.len() == 2,
        signatures,
        signed_file_id: signed_copy(tx, d.id).await?,
        link,
    })
}

/// Hvem som signerer, og fra hvor.
struct Signer<'a> {
    org_id: Uuid,
    party: &'a str,
    name: &'a str,
    user_id: Option<Uuid>,
    ip: Option<String>,
    user_agent: Option<String>,
}

fn request_info(headers: &HeaderMap) -> (Option<String>, Option<String>) {
    let ip = client_ip(headers).map(|ip| ip.to_string());
    let ua = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.chars().take(300).collect());
    (ip, ua)
}

/// Lagrer signaturen og lager den signerte PDF-en når begge har signert.
async fn sign(tx: &mut Tx, d: &Doc, s: Signer<'_>) -> AppResult<()> {
    let name = s.name.trim();
    if name.is_empty() {
        return Err(AppError::BadRequest("Skriv inn navnet ditt".into()));
    }
    if name.chars().count() > 200 {
        return Err(AppError::BadRequest("Navnet er for langt".into()));
    }
    let inserted = sqlx::query_scalar!(
        r#"INSERT INTO agreement_signatures (organization_id, file_id, party, signer_name, user_id, ip, user_agent,
                                             document_sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (file_id, party) DO NOTHING
           RETURNING id"#,
        s.org_id,
        d.id,
        s.party,
        name,
        s.user_id,
        s.ip,
        s.user_agent,
        d.sha256,
    )
    .fetch_optional(&mut **tx)
    .await?;
    let Some(sig_id) = inserted else {
        return Err(AppError::Conflict(match s.party {
            "kunde" => "Kunden har allerede signert".into(),
            _ => "Bedriften har allerede signert".into(),
        }));
    };
    let after = json!({ "file_id": d.id, "party": s.party, "signer_name": name, "ip": s.ip,
                        "sha256": hex(&d.sha256) });
    match s.user_id {
        Some(user_id) => {
            audit::record(
                tx,
                audit::Entry {
                    org_id: s.org_id,
                    user_id,
                    action: "signature.create",
                    entity: "signature",
                    entity_id: sig_id.to_string(),
                    before: None,
                    after: Some(after),
                },
            )
            .await?
        }
        None => {
            audit::record_public(
                tx,
                s.org_id,
                "signature.create",
                "signature",
                &sig_id.to_string(),
                Some(after),
            )
            .await?
        }
    }

    let all = signatures(tx, d.id, true).await?;
    if all.len() == 2 && signed_copy(tx, d.id).await?.is_none() {
        finish(tx, d, &all, s.org_id, s.user_id).await?;
    }
    Ok(())
}

/// Lager den signerte PDF-en: originalen, og et signeringsbevis til slutt.
async fn finish(tx: &mut Tx, d: &Doc, sigs: &[Signature], org_id: Uuid, user_id: Option<Uuid>) -> AppResult<()> {
    let original = sqlx::query_scalar!("SELECT data FROM files WHERE id = $1", d.id)
        .fetch_one(&mut **tx)
        .await?;
    let info = sqlx::query!(
        r#"SELECT o.name AS org_name, c.name AS customer_name, a.name AS agreement_name
             FROM agreements a JOIN customers c ON c.id = a.customer_id JOIN organizations o ON o.id = a.organization_id
            WHERE a.id = $1"#,
        d.agreement_id
    )
    .fetch_one(&mut **tx)
    .await?;
    let cert = |embedded: bool| {
        certificate(&Certificate {
            org_name: &info.org_name,
            customer_name: &info.customer_name,
            agreement_name: &info.agreement_name,
            filename: &d.filename,
            sha256: &d.sha256,
            signatures: sigs,
            embedded,
        })
    };
    // En opplastet PDF som ikke lar seg lese, får signeringsbeviset alene.
    let data = match cert(true).render_after(Some(&original)) {
        Ok(data) => data,
        Err(e) => {
            tracing::warn!("kunne ikke ta med originalen i signert PDF: {e:#}");
            cert(false).render().map_err(AppError::Other)?
        }
    };
    let stem = d.filename.trim_end_matches(".pdf").trim_end_matches(".PDF");
    let filename = format!("{stem} (signert).pdf");
    let id = sqlx::query_scalar!(
        r#"INSERT INTO files (organization_id, entity, entity_id, kind, filename, content_type, size_bytes, sha256,
                              data, created_by, source_file_id)
           VALUES ($1, 'agreement', $2, 'signert', $3, 'application/pdf', $4, $5, $6, $7, $8)
           RETURNING id"#,
        org_id,
        d.agreement_id,
        filename,
        data.len() as i32,
        Sha256::digest(&data).to_vec(),
        data,
        user_id,
        d.id,
    )
    .fetch_one(&mut **tx)
    .await?;
    let after = json!({ "agreement_id": d.agreement_id, "filename": filename, "kind": "signert",
                        "source_file_id": d.id });
    match user_id {
        Some(user_id) => {
            audit::record(
                tx,
                audit::Entry {
                    org_id,
                    user_id,
                    action: "file.create",
                    entity: "file",
                    entity_id: id.to_string(),
                    before: None,
                    after: Some(after),
                },
            )
            .await?
        }
        None => audit::record_public(tx, org_id, "file.create", "file", &id.to_string(), Some(after)).await?,
    }
    Ok(())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Kontrollsum i grupper på åtte tegn, så den kan brytes over linjer.
fn grouped_hex(bytes: &[u8]) -> String {
    bytes.chunks(4).map(hex).collect::<Vec<_>>().join(" ")
}

/// Siste søndag i måneden kl. 01:00 UTC, når sommertiden starter eller slutter i Norge.
fn last_sunday_1utc(year: i32, month: u32) -> DateTime<Utc> {
    let mut day = Utc
        .with_ymd_and_hms(year, month, 31, 1, 0, 0)
        .single()
        .expect("gyldig dato");
    while day.weekday() != chrono::Weekday::Sun {
        day -= Duration::days(1);
    }
    day
}

pub fn oslo_offset(t: DateTime<Utc>) -> chrono::FixedOffset {
    let summer = t >= last_sunday_1utc(t.year(), 3) && t < last_sunday_1utc(t.year(), 10);
    chrono::FixedOffset::east_opt(if summer { 7200 } else { 3600 }).expect("gyldig")
}

/// Tidspunkt i norsk tid, f.eks. «12.12.2026 kl. 11.58».
pub fn oslo(t: DateTime<Utc>) -> String {
    t.with_timezone(&oslo_offset(t))
        .format("%d.%m.%Y kl. %H.%M")
        .to_string()
}

/// Datoen i Norge akkurat nå. Mellom midnatt og kl. 1 (2 om sommeren) er den en dag foran UTC.
pub fn oslo_today() -> chrono::NaiveDate {
    let now = Utc::now();
    now.with_timezone(&oslo_offset(now)).date_naive()
}

pub struct Certificate<'a> {
    pub org_name: &'a str,
    pub customer_name: &'a str,
    pub agreement_name: &'a str,
    pub filename: &'a str,
    pub sha256: &'a [u8],
    pub signatures: &'a [Signature],
    /// Originalen står foran beviset i samme fil.
    pub embedded: bool,
}

/// Signeringsbeviset som legges til slutt i den signerte PDF-en.
pub fn certificate(c: &Certificate) -> Pdf {
    let mut pdf = Pdf::new(
        format!("Signert: {}", c.filename),
        format!("{} · signeringsbevis · laget med SpjelkDrift", c.org_name),
    );
    pdf.text("SIGNERINGSBEVIS", Weight::SemiBold, 8.5, color::LINK);
    pdf.space(4.0);
    pdf.text(c.agreement_name, Weight::Bold, 22.0, color::TEXT);
    pdf.space(2.0);
    pdf.text(
        &format!("Mellom {} og {}", c.org_name, c.customer_name),
        Weight::Regular,
        11.5,
        color::MUTED,
    );
    pdf.heading("Dokumentet");
    pdf.facts(&[
        ("Fil", c.filename.to_string()),
        ("Kontrollsum (SHA-256)", grouped_hex(c.sha256)),
    ]);
    pdf.text(
        if c.embedded {
            "Avtalen står foran dette beviset i samme fil. Kontrollsummen gjelder avtalen slik den var da den \
             ble signert; en endring i avtalen gir en annen kontrollsum."
        } else {
            "Avtalen ligger som egen fil hos partene. Kontrollsummen gjelder den filen; en endring i avtalen \
             gir en annen kontrollsum."
        },
        Weight::Regular,
        9.0,
        color::MUTED,
    );
    for s in c.signatures {
        let (heading, who) = match s.party.as_str() {
            "leverandor" => ("Signert av leverandøren", c.org_name),
            _ => ("Signert av kunden", c.customer_name),
        };
        pdf.heading(heading);
        let mut facts = vec![
            ("Part", who.to_string()),
            ("Navn", s.signer_name.clone()),
            ("Tidspunkt", oslo(s.signed_at)),
            (
                "Måte",
                match s.party.as_str() {
                    "leverandor" => "Innlogget i SpjelkDrift".to_string(),
                    _ => "Personlig signeringslenke".to_string(),
                },
            ),
        ];
        if let Some(ip) = &s.ip {
            facts.push(("IP-adresse", ip.clone()));
        }
        pdf.facts(&facts);
    }
    pdf.space(10.0);
    pdf.text(
        "Avtalen er signert elektronisk i SpjelkDrift. Partene har bekreftet med navn at de har lest og godtar \
         avtalen. Tidspunkt, IP-adresse og kontrollsum er lagret i endringsloggen.",
        Weight::Regular,
        9.0,
        color::MUTED,
    );
    pdf
}

/// Status for signering av et avtaledokument.
#[utoipa::path(get, operation_id = "signering_status", path = "/api/filer/{id}/signering", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 200, body = SigningStatus), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn get_status(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<SigningStatus>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let d = doc(&mut tx, id).await?;
    let s = status(&mut tx, &d).await?;
    tx.commit().await?;
    Ok(Json(s))
}

/// Signer avtalen for bedriften.
#[utoipa::path(post, operation_id = "signering_sign", path = "/api/filer/{id}/signer", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    request_body = SignInput,
    responses((status = 200, body = SigningStatus), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody),
              (status = 409, body = ErrorBody)))]
pub async fn sign_supplier(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(input): Json<SignInput>,
) -> AppResult<Json<SigningStatus>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let (ip, user_agent) = request_info(&headers);
    let name = input
        .navn
        .filter(|n| !n.trim().is_empty())
        .unwrap_or_else(|| ctx.user.name.clone());
    let mut tx = ctx.begin(&state.pool).await?;
    let d = doc(&mut tx, id).await?;
    sign(
        &mut tx,
        &d,
        Signer {
            org_id: ctx.org_id,
            party: "leverandor",
            name: &name,
            user_id: Some(ctx.user.id),
            ip,
            user_agent,
        },
    )
    .await?;
    let s = status(&mut tx, &d).await?;
    tx.commit().await?;
    Ok(Json(s))
}

/// Lag en signeringslenke til kunden. En tidligere lenke slutter å virke.
#[utoipa::path(post, operation_id = "signering_link", path = "/api/filer/{id}/signeringslenke", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 200, body = SigningLink), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody),
              (status = 409, body = ErrorBody)))]
pub async fn create_link(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<SigningLink>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let d = doc(&mut tx, id).await?;
    if signatures(&mut tx, d.id, false)
        .await?
        .iter()
        .any(|s| s.party == "kunde")
    {
        return Err(AppError::Conflict("Kunden har allerede signert".into()));
    }
    sqlx::query!(
        "UPDATE signing_links SET revoked_at = now() WHERE file_id = $1 AND revoked_at IS NULL",
        d.id
    )
    .execute(&mut *tx)
    .await?;
    let token = new_token();
    let expires_at = Utc::now() + Duration::days(LINK_DAYS);
    let link_id = sqlx::query_scalar!(
        r#"INSERT INTO signing_links (organization_id, file_id, token_sha256, created_by, expires_at)
           VALUES ($1, $2, $3, $4, $5) RETURNING id"#,
        ctx.org_id,
        d.id,
        hash_token(&token),
        ctx.user.id,
        expires_at,
    )
    .fetch_one(&mut *tx)
    .await?;
    let after = json!({ "file_id": d.id, "expires_at": expires_at });
    audit::record(
        &mut tx,
        ctx.audit(
            "signing_link.create",
            "signing_link",
            link_id,
            None::<&()>,
            Some(&after),
        ),
    )
    .await?;
    tx.commit().await?;
    let path = format!("/signer/{token}");
    Ok(Json(SigningLink {
        url: state
            .cfg
            .app_url
            .as_deref()
            .map(|u| format!("{}{path}", u.trim_end_matches('/'))),
        path,
        token,
        expires_at,
    }))
}

/// Stopp kundens signeringslenke.
#[utoipa::path(delete, operation_id = "signering_link_revoke", path = "/api/filer/{id}/signeringslenke",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn revoke_link(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let d = doc(&mut tx, id).await?;
    let revoked = sqlx::query_scalar!(
        "UPDATE signing_links SET revoked_at = now() WHERE file_id = $1 AND revoked_at IS NULL RETURNING id",
        d.id
    )
    .fetch_all(&mut *tx)
    .await?;
    for link_id in revoked {
        audit::record(
            &mut tx,
            ctx.audit("signing_link.revoke", "signing_link", link_id, None::<&()>, None::<&()>),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Slår opp lenken og åpner en transaksjon i organisasjonen den hører til.
async fn link_tx(state: &AppState, token: &str) -> AppResult<(Tx, Uuid, Doc)> {
    let hash = hash_token(token);
    let mut anon = db::anon_tx(&state.pool).await?;
    let org_id = sqlx::query_scalar!(r#"SELECT signeringslenke_org($1) AS "org?""#, hash)
        .fetch_one(&mut *anon)
        .await?
        .ok_or(AppError::NotFound)?;
    anon.commit().await?;
    let mut tx = db::public_org_tx(&state.pool, org_id).await?;
    let file_id = sqlx::query_scalar!(
        "SELECT file_id FROM signing_links WHERE token_sha256 = $1 AND revoked_at IS NULL AND expires_at > now()",
        hash
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let d = doc(&mut tx, file_id).await?;
    Ok((tx, org_id, d))
}

async fn public_view(tx: &mut Tx, d: &Doc) -> AppResult<PublicSigning> {
    let info = sqlx::query!(
        r#"SELECT o.name AS org_name, c.name AS customer_name, a.name AS agreement_name
             FROM agreements a JOIN customers c ON c.id = a.customer_id JOIN organizations o ON o.id = a.organization_id
            WHERE a.id = $1"#,
        d.agreement_id
    )
    .fetch_one(&mut **tx)
    .await?;
    let signatures = signatures(tx, d.id, false).await?;
    Ok(PublicSigning {
        org_name: info.org_name,
        customer_name: info.customer_name,
        agreement_name: info.agreement_name,
        filename: d.filename.clone(),
        complete: signatures.len() == 2,
        customer_signed: signatures.iter().any(|s| s.party == "kunde"),
        signatures,
    })
}

/// Avtalen kunden skal signere. Offentlig, lenken er nøkkelen.
#[utoipa::path(get, operation_id = "signering_public_get", path = "/api/signering/{token}", tag = "signering",
    security(()), params(("token" = String, Path)),
    responses((status = 200, body = PublicSigning), (status = 404, body = ErrorBody)))]
pub async fn public_get(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<Json<PublicSigning>> {
    let (mut tx, _, d) = link_tx(&state, &token).await?;
    let view = public_view(&mut tx, &d).await?;
    tx.commit().await?;
    Ok(Json(view))
}

/// PDF-en kunden skal lese. Når begge har signert, den signerte utgaven.
#[utoipa::path(get, operation_id = "signering_public_pdf", path = "/api/signering/{token}/pdf", tag = "signering",
    security(()), params(("token" = String, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 404, body = ErrorBody)))]
pub async fn public_pdf(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<impl IntoResponse> {
    let (mut tx, _, d) = link_tx(&state, &token).await?;
    let file_id = signed_copy(&mut tx, d.id).await?.unwrap_or(d.id);
    let f = sqlx::query!("SELECT filename, data FROM files WHERE id = $1", file_id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/pdf".to_string()),
            (
                header::CONTENT_DISPOSITION,
                disposition(&f.filename).replacen("attachment", "inline", 1),
            ),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        f.data,
    ))
}

/// Kunden signerer.
#[utoipa::path(post, operation_id = "signering_public_sign", path = "/api/signering/{token}", tag = "signering",
    security(()), params(("token" = String, Path)), request_body = PublicSignInput,
    responses((status = 200, body = PublicSigning), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody),
              (status = 409, body = ErrorBody)))]
pub async fn public_sign(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
    Json(input): Json<PublicSignInput>,
) -> AppResult<Json<PublicSigning>> {
    if !input.godtar {
        return Err(AppError::BadRequest(
            "Kryss av for at du har lest og godtar avtalen".into(),
        ));
    }
    let (ip, user_agent) = request_info(&headers);
    let (mut tx, org_id, d) = link_tx(&state, &token).await?;
    sign(
        &mut tx,
        &d,
        Signer {
            org_id,
            party: "kunde",
            name: &input.navn,
            user_id: None,
            ip,
            user_agent,
        },
    )
    .await?;
    let view = public_view(&mut tx, &d).await?;
    tx.commit().await?;
    Ok(Json(view))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn norsk_tid_med_sommertid() {
        let winter = Utc.with_ymd_and_hms(2026, 12, 12, 10, 58, 0).unwrap();
        assert_eq!(oslo(winter), "12.12.2026 kl. 11.58");
        let summer = Utc.with_ymd_and_hms(2026, 7, 1, 10, 0, 0).unwrap();
        assert_eq!(oslo(summer), "01.07.2026 kl. 12.00");
        // Sommertid 2026: 29. mars til 25. oktober.
        assert_eq!(last_sunday_1utc(2026, 3).day(), 29);
        assert_eq!(last_sunday_1utc(2026, 10).day(), 25);
    }
}
