//! E-post over SMTP, valgfritt. Uten `SMTP_URL` sendes ingen e-post, og appen virker som før
//! (invitasjonslenker kopieres og sendes for hånd). Med den kan driftsleder sende invitasjoner på
//! e-post, og kunder får e-post når bedriften svarer på en forespørsel.
//!
//! Lean: hvilken som helst SMTP-konto (domenets e-post, eller et gratisnivå). Ingen egen tjeneste.
//! E-posten legges i jobbkøen i samme transaksjon som endringen, og sendes av arbeideren.
//! Innholdet tømmes fra køen når e-posten er sendt, siden en invitasjon inneholder en lenke som
//! virker som passord.

use std::sync::OnceLock;

use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    message::{Mailbox, header::ContentType},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use crate::db::Tx;

pub const JOB_KIND: &str = "epost";

#[derive(Clone, Debug, Default)]
pub struct EpostConfig {
    /// For eksempel `smtps://bruker:passord@smtp.domene.no` eller `smtp://...:587?tls=required`.
    pub smtp_url: Option<String>,
    /// Avsender, for eksempel `SpjelkDrift <ikke-svar@spjelkdrift.no>`.
    pub from: Option<String>,
    /// Adressen til web-appen, for lenker i e-posten.
    pub app_url: Option<String>,
}

static CONFIG: OnceLock<EpostConfig> = OnceLock::new();

pub fn init(cfg: EpostConfig) {
    let _ = CONFIG.set(cfg);
}

fn config() -> Option<&'static EpostConfig> {
    CONFIG
        .get()
        .filter(|c| c.smtp_url.is_some() && c.from.is_some() && c.app_url.is_some())
}

/// Er e-post satt opp på denne serveren?
pub fn enabled() -> bool {
    config().is_some()
}

/// Full lenke til en side i web-appen, når e-post er satt opp.
pub fn link(path: &str) -> Option<String> {
    config()
        .and_then(|c| c.app_url.as_deref())
        .map(|base| format!("{}{}", base.trim_end_matches('/'), path))
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Epost {
    pub to: String,
    pub subject: String,
    pub body: String,
    /// Navnet på bedriften e-posten sendes for. Vises som avsendernavn.
    pub from_name: Option<String>,
}

/// Legger e-posten i køen. Gjør ingenting når e-post ikke er satt opp. Gir true hvis den ble lagt i køen.
pub async fn enqueue(tx: &mut Tx, org_id: Option<Uuid>, epost: &Epost) -> sqlx::Result<bool> {
    // Kontoer med brukernavn i stedet for e-post har ingen adresse å sende til.
    if !enabled() || !epost.to.contains('@') {
        return Ok(false);
    }
    let payload = serde_json::to_value(epost).unwrap_or(Value::Null);
    sqlx::query!(
        "INSERT INTO jobs (organization_id, kind, payload) VALUES ($1, $2, $3)",
        org_id,
        JOB_KIND,
        payload
    )
    .execute(&mut **tx)
    .await?;
    Ok(true)
}

/// Sender en e-post fra køen. Kalles av arbeideren.
pub async fn send(payload: &Value) -> anyhow::Result<()> {
    let Some(cfg) = config() else {
        tracing::info!("e-post er ikke satt opp, hopper over");
        return Ok(());
    };
    let epost: Epost = serde_json::from_value(payload.clone())?;
    let mut from: Mailbox = cfg.from.as_deref().unwrap_or_default().parse()?;
    if let Some(name) = epost.from_name.as_deref().filter(|n| !n.trim().is_empty()) {
        from.name = Some(format!("{name} via SpjelkDrift"));
    }
    let message = Message::builder()
        .from(from)
        .to(epost.to.parse()?)
        .subject(epost.subject)
        .header(ContentType::TEXT_PLAIN)
        .body(epost.body)?;
    let transport =
        AsyncSmtpTransport::<Tokio1Executor>::from_url(cfg.smtp_url.as_deref().unwrap_or_default())?.build();
    transport.send(message).await?;
    Ok(())
}
