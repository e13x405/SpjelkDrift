//! Varsler til plattform-administratoren (for eksempel «ny demoforespørsel»).
//!
//! Sendes som push via ntfy (https://ntfy.sh eller egen ntfy-server): appen på mobilen abonnerer
//! på et emne med et hemmelig navn. Ingen egen tjeneste å drifte. ntfy.sh kan også sende e-post.
//! Varslene inneholder aldri personopplysninger, bare firmanavn og en lenke til dashbordet.
//!
//! Varsler legges i jobbkøen i samme transaksjon som endringen, og sendes av arbeideren.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::db::Tx;

pub const JOB_KIND: &str = "varsle";

#[derive(Debug, Serialize, Deserialize)]
pub struct Varsel {
    pub tittel: String,
    pub tekst: String,
    /// Sti i web-appen, for eksempel `/plattform`. Blir til en lenke i varselet.
    pub sti: Option<String>,
}

/// Legger varselet i køen. Kalles i samme transaksjon som endringen som utløser det.
pub async fn enqueue(tx: &mut Tx, varsel: &Varsel) -> sqlx::Result<()> {
    let payload = serde_json::to_value(varsel).unwrap_or(Value::Null);
    sqlx::query!("INSERT INTO jobs (kind, payload) VALUES ($1, $2)", JOB_KIND, payload)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[derive(Clone, Debug, Default)]
pub struct VarselConfig {
    /// Full adresse til ntfy-emnet, for eksempel `https://ntfy.sh/spjelkdrift-<hemmelig>`.
    pub ntfy_url: Option<String>,
    /// Sendes også som e-post (ntfy.sh videresender). Valgfri.
    pub epost: Option<String>,
    /// Adressen til web-appen, for lenken i varselet. For eksempel `https://app.spjelkdrift.no`.
    pub app_url: Option<String>,
}

pub async fn send(cfg: &VarselConfig, payload: &Value) -> anyhow::Result<()> {
    let varsel: Varsel = serde_json::from_value(payload.clone())?;
    let Some(url) = cfg.ntfy_url.as_deref() else {
        tracing::info!(tittel = %varsel.tittel, "varsel (VARSEL_NTFY_URL er ikke satt, sendes ikke)");
        return Ok(());
    };
    let mut req = reqwest::Client::new()
        .post(url)
        .header("Title", ascii_header(&varsel.tittel))
        .header("Tags", "bell")
        .body(varsel.tekst.clone());
    if let (Some(base), Some(sti)) = (&cfg.app_url, &varsel.sti) {
        req = req.header("Click", format!("{}{}", base.trim_end_matches('/'), sti));
    }
    if let Some(epost) = &cfg.epost {
        req = req.header("Email", epost.as_str());
    }
    req.send().await?.error_for_status()?;
    Ok(())
}

/// HTTP-headere tåler ikke æøå. ntfy godtar RFC 2047-koding av tittelen.
fn ascii_header(s: &str) -> String {
    if s.is_ascii() {
        s.to_string()
    } else {
        use base64::{Engine, engine::general_purpose::STANDARD};
        format!("=?UTF-8?B?{}?=", STANDARD.encode(s))
    }
}
