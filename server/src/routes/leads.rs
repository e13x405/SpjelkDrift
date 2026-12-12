//! «Book demo» fra nettsiden. Offentlig: ingen innlogging, og leaden hører ikke til noen kunde.
//!
//! Vern mot spam: et skjult honningkrukkefelt (`nettsted`) som mennesker ikke fyller ut,
//! en enkel grense per IP-adresse og en grense for alle til sammen, alt i minnet.

use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

use axum::{Json, extract::State, http::HeaderMap, http::StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit, db,
    error::{AppError, AppResult, ErrorBody},
    varsel::{self, Varsel},
};

#[derive(Deserialize, ToSchema)]
pub struct NewLead {
    pub navn: String,
    pub firma: String,
    pub tlf: String,
    #[serde(default)]
    pub epost: Option<String>,
    /// «1–5», «6–25», «Over 25» eller «Vi er en kommune», slik det står i skjemaet.
    #[serde(default)]
    pub forere: Option<String>,
    #[serde(default)]
    pub msg: Option<String>,
    #[serde(default)]
    pub kilde: Option<String>,
    /// Honningkrukke. Skjult i skjemaet, så bare roboter fyller det ut.
    #[serde(default)]
    pub nettsted: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct LeadCreated {
    pub id: Uuid,
}

const PER_IP: (usize, Duration) = (5, Duration::from_secs(10 * 60));
const TOTALT: (usize, Duration) = (60, Duration::from_secs(60 * 60));

static TREFF: Treff = LazyLock::new(Default::default);

/// Tidspunkter for kall per klientadresse, til enkel begrensning av offentlige skjemaer.
pub(crate) type Treff = LazyLock<Mutex<HashMap<Option<IpAddr>, Vec<Instant>>>>;

/// Klientens adresse. Caddy legger den sist i X-Forwarded-For; det som står foran kan klienten ha diktet opp.
pub(crate) fn client_ip(headers: &HeaderMap) -> Option<IpAddr> {
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit(',').next())
        .and_then(|v| v.trim().parse().ok())
}

fn rate_limited(ip: Option<IpAddr>) -> bool {
    limit(&TREFF, ip, PER_IP, TOTALT)
}

/// Gir true hvis `ip` har brukt opp kvoten sin (antall per tidsrom), eller alle til sammen har det.
pub(crate) fn limit(treff: &Treff, ip: Option<IpAddr>, per_ip: (usize, Duration), totalt: (usize, Duration)) -> bool {
    let now = Instant::now();
    let mut map = treff.lock().unwrap_or_else(|e| e.into_inner());
    map.retain(|_, v| {
        v.retain(|t| now.duration_since(*t) < totalt.1.max(per_ip.1));
        !v.is_empty()
    });
    let alle = map
        .values()
        .flatten()
        .filter(|t| now.duration_since(**t) < totalt.1)
        .count();
    let fra_ip = map
        .get(&ip)
        .map(|v| v.iter().filter(|t| now.duration_since(**t) < per_ip.1).count())
        .unwrap_or(0);
    if alle >= totalt.0 || fra_ip >= per_ip.0 {
        return true;
    }
    map.entry(ip).or_default().push(now);
    false
}

fn fleet_size(s: &str) -> Option<&'static str> {
    let s = s.trim().to_lowercase().replace(['–', '—'], "-");
    Some(match s.as_str() {
        "1-5" => "1-5",
        "6-25" => "6-25",
        "over 25" | "over-25" => "over-25",
        "vi er en kommune" | "kommune" => "kommune",
        _ => return None,
    })
}

fn required(value: &str, label: &str, max: usize) -> AppResult<String> {
    let v = value.trim();
    if v.is_empty() {
        return Err(AppError::Invalid(format!("Fyll inn {label}")));
    }
    if v.chars().count() > max {
        return Err(AppError::Invalid(format!("{label} er for lang")));
    }
    Ok(v.to_string())
}

fn optional(value: Option<&str>, label: &str, max: usize) -> AppResult<Option<String>> {
    match value.map(str::trim).filter(|v| !v.is_empty()) {
        None => Ok(None),
        Some(v) if v.chars().count() > max => Err(AppError::Invalid(format!("{label} er for lang"))),
        Some(v) => Ok(Some(v.to_string())),
    }
}

/// Send inn «Book demo»-skjemaet. Offentlig.
#[utoipa::path(post, path = "/api/leads", tag = "nettside",
    request_body = NewLead, security(()),
    responses((status = 201, body = LeadCreated), (status = 422, body = ErrorBody), (status = 429, body = ErrorBody)))]
pub async fn create_lead(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<NewLead>,
) -> AppResult<(StatusCode, Json<LeadCreated>)> {
    let id = Uuid::new_v4();
    if req.nettsted.as_deref().is_some_and(|v| !v.trim().is_empty()) {
        // Roboten skal tro at det gikk bra.
        return Ok((StatusCode::CREATED, Json(LeadCreated { id })));
    }

    let name = required(&req.navn, "navn", 200)?;
    let company = required(&req.firma, "firma", 200)?;
    let phone = required(&req.tlf, "telefon", 40)?;
    if phone.chars().filter(char::is_ascii_digit).count() < 8 {
        return Err(AppError::Invalid("Telefonnummeret ser ikke riktig ut".into()));
    }
    let email = optional(req.epost.as_deref(), "e-post", 200)?;
    if email.as_deref().is_some_and(|e| !e.contains('@')) {
        return Err(AppError::Invalid("E-postadressen ser ikke riktig ut".into()));
    }
    let fleet = match optional(req.forere.as_deref(), "antall førere", 40)? {
        None => None,
        Some(f) => Some(fleet_size(&f).ok_or_else(|| AppError::Invalid("Velg antall førere".into()))?),
    };
    let message = optional(req.msg.as_deref(), "meldingen", 4000)?;
    let source = optional(req.kilde.as_deref(), "kilde", 40)?.unwrap_or_else(|| "nettside".into());

    if rate_limited(client_ip(&headers)) {
        return Err(AppError::TooManyRequests);
    }

    let mut tx = db::anon_tx(&state.pool).await?;
    sqlx::query!(
        r#"INSERT INTO leads (id, name, company, phone, email, fleet_size, message, source)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)"#,
        id,
        name,
        company,
        phone,
        email,
        fleet,
        message,
        source,
    )
    .execute(&mut *tx)
    .await?;
    audit::record_platform(
        &mut tx,
        None,
        "lead.create",
        "lead",
        &id.to_string(),
        None,
        Some(json!({ "company": company, "source": source })),
    )
    .await?;
    varsel::enqueue(
        &mut tx,
        &Varsel {
            tittel: "Ny demoforespørsel".into(),
            tekst: format!(
                "{company}{}. Åpne dashbordet for kontaktinfo.",
                fleet.map(|f| format!(" ({f} førere)")).unwrap_or_default()
            ),
            sti: Some("/plattform".into()),
        },
    )
    .await?;
    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(LeadCreated { id })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn foreretall_fra_skjemaet() {
        assert_eq!(fleet_size("1–5"), Some("1-5"));
        assert_eq!(fleet_size("Over 25"), Some("over-25"));
        assert_eq!(fleet_size("Vi er en kommune"), Some("kommune"));
        assert_eq!(fleet_size("mange"), None);
    }

    #[test]
    fn ip_fra_caddy_er_den_siste() {
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-for", "1.2.3.4, 9.9.9.9".parse().unwrap());
        assert_eq!(client_ip(&h), Some("9.9.9.9".parse().unwrap()));
    }
}
