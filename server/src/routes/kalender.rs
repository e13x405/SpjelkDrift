//! Kalenderabonnement (iCal). Hver ansatt kan lage en hemmelig lenke som kalenderen på telefonen
//! abonnerer på. Strømmen viser åpne oppgaver med frist som heldagshendelser, med de samme reglene for
//! hvem som ser hva som i appen. Kalenderen henter strømmen selv, uten innlogging: lenken er nøkkelen.
//! Bare hash av lenken lagres, og en ny lenke stopper den gamle.

use axum::{
    Json,
    extract::{Path, State},
    http::{StatusCode, header},
    response::IntoResponse,
};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::Serialize;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::{OrgContext, hash_token, new_token},
    db,
    error::{AppError, AppResult, ErrorBody},
    roles::Role,
    routes::kjerne::{Scope, scope},
    routes::sesongdrift::signering::oslo_today,
};

/// Hvor langt tilbake forfalte oppgaver vises.
const BACK_DAYS: i64 = 60;
/// Hvor langt fram.
const AHEAD_DAYS: i64 = 400;

#[derive(Serialize, ToSchema)]
pub struct CalendarFeed {
    /// Om brukeren har en aktiv lenke.
    pub active: bool,
    pub created_at: Option<DateTime<Utc>>,
    /// Sist kalenderen hentet strømmen.
    pub last_opened_at: Option<DateTime<Utc>>,
}

#[derive(Serialize, ToSchema)]
pub struct CalendarFeedCreated {
    /// Stien til strømmen. Vises bare nå.
    pub path: String,
    /// Hele adressen, når serveren kjenner sin egen adresse (APP_URL).
    pub url: Option<String>,
    /// Samme adresse med webcal://, som åpner kalenderappen direkte.
    pub webcal_url: Option<String>,
}

/// Om jeg har et kalenderabonnement.
#[utoipa::path(get, operation_id = "kalender_get", path = "/api/kalender", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = CalendarFeed), (status = 403, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<CalendarFeed>> {
    scope(ctx.role)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let row = sqlx::query!(
        "SELECT created_at, last_opened_at FROM calendar_feeds WHERE user_id = $1 AND revoked_at IS NULL",
        ctx.user.id
    )
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(CalendarFeed {
        active: row.is_some(),
        created_at: row.as_ref().map(|r| r.created_at),
        last_opened_at: row.and_then(|r| r.last_opened_at),
    }))
}

/// Lag en ny kalenderlenke. En lenke jeg hadde fra før slutter å virke.
#[utoipa::path(post, operation_id = "kalender_create", path = "/api/kalender", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = CalendarFeedCreated), (status = 403, body = ErrorBody)))]
pub async fn create(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<CalendarFeedCreated>> {
    scope(ctx.role)?;
    let mut tx = ctx.begin(&state.pool).await?;
    revoke_active(&mut tx, ctx.user.id).await?;
    let token = new_token();
    let id = sqlx::query_scalar!(
        "INSERT INTO calendar_feeds (organization_id, user_id, token_sha256) VALUES ($1, $2, $3) RETURNING id",
        ctx.org_id,
        ctx.user.id,
        hash_token(&token),
    )
    .fetch_one(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        ctx.audit("calendar_feed.create", "calendar_feed", id, None::<&()>, None::<&()>),
    )
    .await?;
    tx.commit().await?;
    let path = format!("/api/delt/kalender/{token}.ics");
    let url = state
        .cfg
        .app_url
        .as_deref()
        .map(|u| format!("{}{path}", u.trim_end_matches('/')));
    let webcal_url = url.as_deref().map(|u| {
        let rest = u
            .strip_prefix("https://")
            .or_else(|| u.strip_prefix("http://"))
            .unwrap_or(u);
        format!("webcal://{rest}")
    });
    Ok(Json(CalendarFeedCreated { path, url, webcal_url }))
}

/// Stopp kalenderlenken min.
#[utoipa::path(delete, operation_id = "kalender_delete", path = "/api/kalender", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, ctx: OrgContext) -> AppResult<StatusCode> {
    scope(ctx.role)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let id = revoke_active(&mut tx, ctx.user.id).await?.ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit("calendar_feed.revoke", "calendar_feed", id, None::<&()>, None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn revoke_active(tx: &mut db::Tx, user: Uuid) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar!(
        "UPDATE calendar_feeds SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING id",
        user
    )
    .fetch_optional(&mut **tx)
    .await?)
}

/// Kalenderstrømmen (iCal), uten innlogging. Lenken er det eneste som gir tilgang.
#[utoipa::path(get, operation_id = "delt_kalender", path = "/api/delt/kalender/{token}", tag = "kjerne",
    security(()), params(("token" = String, Path, description = "Lenken, gjerne med .ics på slutten.")),
    responses((status = 200, content_type = "text/calendar", body = String), (status = 404, body = ErrorBody)))]
pub async fn public_feed(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<impl IntoResponse> {
    let hash = hash_token(token.strip_suffix(".ics").unwrap_or(&token));
    let mut anon = db::anon_tx(&state.pool).await?;
    let org_id = sqlx::query_scalar!(r#"SELECT kalenderlenke_org($1) AS "org?""#, hash)
        .fetch_one(&mut *anon)
        .await?
        .ok_or(AppError::NotFound)?;
    anon.commit().await?;
    let mut tx = db::public_org_tx(&state.pool, org_id).await?;
    // Rollen leses på nytt hver gang: den som slutter eller blir kunde, ser ingenting lenger.
    let feed = sqlx::query!(
        r#"UPDATE calendar_feeds f SET last_opened_at = now()
             FROM memberships m
            WHERE f.token_sha256 = $1 AND f.revoked_at IS NULL
              AND m.organization_id = f.organization_id AND m.user_id = f.user_id
            RETURNING f.user_id, m.role"#,
        hash
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let scope = Role::parse(&feed.role)
        .ok_or(AppError::NotFound)
        .and_then(|r| scope(r).map_err(|_| AppError::NotFound))?;
    let org_name = sqlx::query_scalar!("SELECT name FROM organizations WHERE id = $1", org_id)
        .fetch_one(&mut *tx)
        .await?;
    let today = oslo_today();
    let rows = sqlx::query!(
        r#"SELECT t.id, t.title, t.description, t.due_date AS "due_date!", t.status, t.updated_at,
                  s.name AS "site_name?", s.address AS "site_address?", o.name AS "object_name?"
             FROM tasks t
             LEFT JOIN sites s ON s.id = t.site_id
             LEFT JOIN objects o ON o.id = t.object_id
            WHERE t.status IN ('apen', 'pagar') AND t.due_date BETWEEN $1 AND $2
              AND ($3 = 'all' OR t.assigned_to = $4 OR ($3 = 'mine_unassigned' AND t.assigned_to IS NULL))
            ORDER BY t.due_date, t.created_at
            LIMIT 2000"#,
        today - Duration::days(BACK_DAYS),
        today + Duration::days(AHEAD_DAYS),
        match scope {
            Scope::All => "all",
            Scope::MineAndUnassigned => "mine_unassigned",
            Scope::Mine => "mine",
        },
        feed.user_id,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;

    let app_url = state
        .cfg
        .app_url
        .as_deref()
        .map(|u| u.trim_end_matches('/').to_string());
    let stamp = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
    let mut cal = Ical::default();
    cal.line("BEGIN:VCALENDAR");
    cal.line("VERSION:2.0");
    cal.line("PRODID:-//SpjelkDrift//Oppgaver//NO");
    cal.line("CALSCALE:GREGORIAN");
    cal.line("METHOD:PUBLISH");
    cal.prop("X-WR-CALNAME", &format!("Oppgaver – {org_name}"));
    cal.line("X-WR-TIMEZONE:Europe/Oslo");
    // Be kalenderen hente på nytt hver time.
    cal.line("REFRESH-INTERVAL;VALUE=DURATION:PT1H");
    cal.line("X-PUBLISHED-TTL:PT1H");
    for r in rows {
        let place = [r.site_name.as_deref(), r.object_name.as_deref()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(", ");
        let summary = if r.status == "pagar" {
            format!("{} (pågår)", r.title)
        } else {
            r.title.clone()
        };
        let link = app_url.as_ref().map(|u| format!("{u}/oppgaver?id={}", r.id));
        let mut desc = r.description.clone().unwrap_or_default();
        if let Some(l) = &link {
            if !desc.is_empty() {
                desc.push_str("\n\n");
            }
            desc.push_str(l);
        }
        cal.line("BEGIN:VEVENT");
        cal.prop("UID", &format!("{}@spjelkdrift", r.id));
        cal.line(&format!("DTSTAMP:{stamp}"));
        cal.line(&format!("LAST-MODIFIED:{}", r.updated_at.format("%Y%m%dT%H%M%SZ")));
        cal.line(&format!("DTSTART;VALUE=DATE:{}", ical_date(r.due_date)));
        cal.line(&format!(
            "DTEND;VALUE=DATE:{}",
            ical_date(r.due_date + Duration::days(1))
        ));
        cal.prop("SUMMARY", &summary);
        let location = match (&r.site_address, place.is_empty()) {
            (Some(a), false) => format!("{place}, {a}"),
            (Some(a), true) => a.clone(),
            (None, _) => place,
        };
        if !location.is_empty() {
            cal.prop("LOCATION", &location);
        }
        if !desc.is_empty() {
            cal.prop("DESCRIPTION", &desc);
        }
        if let Some(l) = &link {
            cal.line(&format!("URL:{l}"));
        }
        cal.line("TRANSP:TRANSPARENT");
        cal.line("END:VEVENT");
    }
    cal.line("END:VCALENDAR");
    Ok((
        [
            (header::CONTENT_TYPE, "text/calendar; charset=utf-8"),
            (header::CACHE_CONTROL, "private, max-age=300"),
        ],
        cal.out,
    ))
}

fn ical_date(d: NaiveDate) -> String {
    d.format("%Y%m%d").to_string()
}

/// Bygger iCal-tekst etter RFC 5545: CRLF, tekst escapet og linjer brettet ved 75 byte.
#[derive(Default)]
struct Ical {
    out: String,
}

impl Ical {
    fn line(&mut self, s: &str) {
        let mut len = 0;
        for ch in s.chars() {
            let n = ch.len_utf8();
            if len + n > 75 {
                self.out.push_str("\r\n ");
                len = 1;
            }
            self.out.push(ch);
            len += n;
        }
        self.out.push_str("\r\n");
    }

    fn prop(&mut self, name: &str, value: &str) {
        self.line(&format!("{name}:{}", escape(value)));
    }
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\n' => out.push_str("\\n"),
            '\r' => {}
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tekst_escapes_og_brettes() {
        assert_eq!(escape("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
        let mut cal = Ical::default();
        cal.prop("SUMMARY", &"æ".repeat(60));
        for l in cal.out.split("\r\n") {
            assert!(l.len() <= 75, "for lang linje: {} byte", l.len());
        }
        let joined = cal.out.replace("\r\n ", "");
        assert_eq!(joined, format!("SUMMARY:{}\r\n", "æ".repeat(60)));
    }
}
