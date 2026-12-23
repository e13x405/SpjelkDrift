//! Meldingen kunden får når stedet er ferdig, med lenke til turrapporten.
//!
//! Den er av til bedriften slår den på (`organizations.visit_messages`), og gjelder da kundene som har
//! `customers.notify_visits`. Push går til kundens brukere, e-post til dem og til kundens e-postadresse.
//!
//! Heller ingen melding enn feil melding:
//! - Bare steder sjåføren selv har meldt ferdig, aldri steder bilen bare har vært innom.
//! - Den venter i [`DELAY_MINUTES`], så et feiltrykk kan angres. Angres det senere, får kunden en rettelse.
//! - Så ikke GPS-en bilen på stedet, venter den til turen er avsluttet. Står stedet da under «Bør sjekkes»,
//!   eller manglet GPS-en, sendes ingenting, heller ikke når lederen svarer i ettertid.
//! - Den sier «meldt ferdig av», for det er det vi vet.
//!
//! Kunden får én melding for alle stedene sine på turen: når det siste er ferdig, eller når turen er avsluttet.
//! Er stedet gjort på en annen tur samme natt (byttet telefon, startet på nytt), står det ikke som ugjort. Krysser to
//! sjåfører av samme sted på turer som går samtidig, får kunden vite det én gang.
//!
//! Alt som kan endre svaret, legger en jobb i køen ([`changed`]), og [`run`] regner ut hva som skal sendes da.
//! Lenken virker uten innlogging og gir bare tilgang til denne kundens steder på denne turen.

use std::collections::{BTreeSet, HashMap};

use axum::{
    Json,
    extract::{Path, State},
    response::IntoResponse,
};
use chrono::{DateTime, Duration, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;
use utoipa::ToSchema;
use uuid::Uuid;

use super::{
    signering::{oslo_offset, oslo_today},
    sjekk, turer, turrapport,
};
use crate::{
    app::AppState,
    audit,
    auth::{OrgContext, hash_token, new_token},
    db::{self, Tx},
    epost,
    error::{AppError, AppResult, ErrorBody},
    kinds::StopStatus,
    modules::Module,
    push,
    routes::{brannvern::pdf_response, feilmelding::looks_like_email, profil},
};

pub const JOB_KIND: &str = "kundemelding";
/// Så lenge kan sjåføren angre før kunden får beskjed.
pub const DELAY_MINUTES: i32 = 10;
/// Eldre markeringer enn dette sier vi ikke fra om. Da har kunden sett det selv.
const MAX_AGE_HOURS: i32 = 12;
/// Så lenge etter meldingen sender vi en rettelse.
const CORRECTION_HOURS: i32 = 24;
/// Så lenge virker lenken.
pub const LINK_DAYS: i64 = 30;
/// Høyst så mange steder ramses opp i meldingen.
const MAX_LISTED: usize = 10;

/// Sjåføren eller lederen har endret markeringen av et sted. Kalles etter endringen, i samme transaksjon.
pub(crate) async fn mark_changed(tx: &mut Tx, org_id: Uuid, trip_id: Uuid, site_id: Uuid) -> AppResult<()> {
    // Er meldingen av nå, skal ikke stedet dukke opp i en melding hvis den slås på senere.
    sqlx::query!(
        r#"UPDATE site_visits v
              SET message_queued_at = CASE
                    WHEN v.message_id IS NOT NULL THEN now()
                    WHEN v.status = 'ferdig' AND v.notified_at IS NULL AND EXISTS (
                        SELECT 1 FROM sites s
                          JOIN customers c ON c.id = s.customer_id
                          JOIN organizations o ON o.id = s.organization_id
                         WHERE s.id = v.site_id AND c.notify_visits AND o.visit_messages) THEN now()
                  END
            WHERE v.trip_id = $1 AND v.site_id = $2"#,
        trip_id,
        site_id,
    )
    .execute(&mut **tx)
    .await?;
    changed(tx, org_id, trip_id).await
}

/// Noe på turen er endret, så det kan være noe å si til en kunde. Legger en jobb i køen for turen og for
/// de andre på samme rute i natt, som kan ha gjort det siste stedet kunden ventet på.
pub(crate) async fn changed(tx: &mut Tx, org_id: Uuid, trip_id: Uuid) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO jobs (organization_id, kind, payload, run_at)
           SELECT o.id, $3, jsonb_build_object('org_id', o.id, 'trip_id', g.id),
                  -- Litt ekstra, så markeringen er gammel nok når jobben kjører.
                  now() + make_interval(mins => $4, secs => 5)
             FROM organizations o
             JOIN trips t ON t.id = $2
             JOIN trips g ON g.id = t.id OR g.id = t.helps_trip_id
                          OR g.helps_trip_id = COALESCE(t.helps_trip_id, t.id)
                          OR (g.route_id = t.route_id AND g.started_at > now() - make_interval(hours => $5))
            WHERE o.id = $1 AND o.visit_messages
              -- Uten steder som venter på turen er det ingenting å si.
              AND EXISTS (SELECT 1 FROM site_visits v WHERE v.trip_id = g.id AND v.message_queued_at IS NOT NULL)"#,
        org_id,
        trip_id,
        JOB_KIND,
        DELAY_MINUTES,
        MAX_AGE_HOURS,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[derive(Deserialize)]
struct Job {
    org_id: Uuid,
    trip_id: Uuid,
}

struct Site {
    id: Uuid,
    name: String,
    on_route: bool,
    /// Markeringen på denne turen, uten kollegaens.
    done: bool,
    done_at: Option<DateTime<Utc>>,
    /// Endret for kort tid siden. Da venter vi til jobben for den endringen.
    fresh: bool,
    /// Klar for melding, hvis GPS-en er enig.
    ready: bool,
    /// Meldt ferdig til kunden, og angret etterpå.
    retracted: bool,
    /// Meldt ferdig på en annen tur samme natt.
    done_elsewhere: bool,
    seen: bool,
}

struct Recipient {
    name: String,
    email: Option<String>,
    sites: Vec<Site>,
}

/// Sender det som er klart for turen. Kalles fra jobbkøen, og er trygg å kjøre flere ganger.
pub async fn run(pool: &PgPool, payload: &Value) -> anyhow::Result<()> {
    let job: Job = serde_json::from_value(payload.clone())?;
    let mut tx = db::public_org_tx(pool, job.org_id).await?;
    send_ready(&mut tx, job.org_id, job.trip_id)
        .await
        .map_err(|e| anyhow::anyhow!("{e:?}"))?;
    tx.commit().await?;
    Ok(())
}

async fn send_ready(tx: &mut Tx, org_id: Uuid, trip_id: Uuid) -> AppResult<()> {
    if !active(tx, org_id).await? {
        return Ok(());
    }
    // To jobber for samme tur, eller for to kolleger på samme sted, skal ikke sende det samme.
    sqlx::query!(
        "SELECT pg_advisory_xact_lock(hashtextextended('kundemelding' || $1::text, 0))",
        org_id.to_string()
    )
    .execute(&mut **tx)
    .await?;
    let Some(trip) = sqlx::query!(
        r#"SELECT t.route_id, t.ended_at,
                  EXISTS (SELECT 1 FROM trips g
                           WHERE g.id <> t.id AND g.ended_at IS NULL
                             AND (g.id = t.helps_trip_id OR g.helps_trip_id = COALESCE(t.helps_trip_id, t.id)
                                  OR g.route_id = t.route_id)
                         ) AS "route_active!"
             FROM trips t WHERE t.id = $1"#,
        trip_id
    )
    .fetch_optional(&mut **tx)
    .await?
    else {
        return Ok(());
    };
    let rows = sqlx::query!(
        r#"SELECT s.id AS "id!", s.name AS "name!", c.id AS "customer_id!", c.name AS "customer!", c.email,
                  (rs.site_id IS NOT NULL) AS "on_route!",
                  COALESCE(v.status = 'ferdig', false) AS "done!",
                  v.status_at AS "status_at?", (v.arrived_at IS NOT NULL) AS "seen!",
                  COALESCE(v.message_queued_at > now() - make_interval(mins => $3), false) AS "fresh!",
                  COALESCE(v.status = 'ferdig' AND v.message_queued_at IS NOT NULL AND v.message_id IS NULL
                           AND v.notified_at IS NULL AND v.resolved_at IS NULL
                           AND v.status_at > now() - make_interval(hours => $4)
                           AND NOT COALESCE(o.told, false), false) AS "ready!",
                  COALESCE(m.created_at > now() - make_interval(hours => $5)
                           AND v.status IS DISTINCT FROM 'ferdig'
                           AND NOT COALESCE(o.done_together, false), false) AS "retracted!",
                  COALESCE(o.done, false) AS "done_elsewhere!"
             FROM sites s
             JOIN customers c ON c.id = s.customer_id
             LEFT JOIN route_sites rs ON rs.site_id = s.id AND rs.route_id = $2
             LEFT JOIN site_visits v ON v.site_id = s.id AND v.trip_id = $1
             LEFT JOIN visit_messages m ON m.id = v.message_id
             -- Samme sted på andre turer i natt. `together`: turen gikk samtidig med denne. En ny runde senere på
             -- natten er noe nytt å si fra om.
             LEFT JOIN LATERAL (
                  SELECT bool_or(x.status = 'ferdig') AS done,
                         bool_or(x.status = 'ferdig' AND x.together) AS done_together,
                         bool_or(x.message_id IS NOT NULL AND x.together) AS told
                    FROM (SELECT ov.status, ov.message_id,
                                 g.started_at < COALESCE(t.ended_at, 'infinity')
                                     AND COALESCE(g.ended_at, 'infinity') > t.started_at AS together
                            FROM site_visits ov
                            JOIN trips g ON g.id = ov.trip_id
                            JOIN trips t ON t.id = $1
                           WHERE ov.site_id = s.id AND ov.trip_id <> $1
                             AND ov.status_at > now() - make_interval(hours => $4)) x
             ) o ON true
            WHERE c.notify_visits AND c.archived_at IS NULL AND s.archived_at IS NULL
              AND (rs.site_id IS NOT NULL OR v.site_id IS NOT NULL)
            ORDER BY rs.position NULLS LAST, v.status_at, s.name"#,
        trip_id,
        trip.route_id,
        DELAY_MINUTES,
        MAX_AGE_HOURS,
        CORRECTION_HOURS,
    )
    .fetch_all(&mut **tx)
    .await?;
    let mut customers: HashMap<Uuid, Recipient> = HashMap::new();
    for r in rows {
        let c = customers.entry(r.customer_id).or_insert_with(|| Recipient {
            name: r.customer,
            email: r.email,
            sites: Vec::new(),
        });
        c.sites.push(Site {
            id: r.id,
            name: r.name,
            on_route: r.on_route,
            done: r.done,
            done_at: r.status_at,
            fresh: r.fresh,
            ready: r.ready,
            retracted: r.retracted,
            done_elsewhere: r.done_elsewhere,
            seen: r.seen,
        });
    }
    customers.retain(|_, c| c.sites.iter().any(|s| s.ready || s.retracted) && !c.sites.iter().any(|s| s.fresh));
    if customers.is_empty() {
        return Ok(());
    }

    let ended = trip.ended_at.is_some();
    let checks = sjekk::load(tx, &[trip_id]).await?;
    // Statusen her er også kollegaens, så et sted hen har gjort ikke er noe vi venter på.
    let status: HashMap<Uuid, StopStatus> = turer::stops(tx, trip_id, trip.route_id)
        .await?
        .into_iter()
        .map(|s| (s.site_id, s.status))
        .collect();
    let org = profil::fetch(tx, org_id).await?;

    for (customer_id, c) in customers {
        // GPS-en så bilen der, eller turen er ferdig og ingenting tyder på at noe er feil.
        let trusted = |s: &Site| s.seen || (ended && !checks.contains_key(&(trip_id, s.id)));
        let undecided = |s: &Site| matches!(status.get(&s.id), None | Some(StopStatus::Venter | StopStatus::Besokt));
        let waiting = !ended
            && c.sites
                .iter()
                .any(|s| (s.on_route && undecided(s)) || (s.done && s.ready && !trusted(s)));
        let retracted: Vec<&Site> = c.sites.iter().filter(|s| s.retracted).collect();
        let done: Vec<&Site> = if waiting {
            Vec::new()
        } else {
            c.sites.iter().filter(|s| s.ready && trusted(s)).collect()
        };
        if done.is_empty() && retracted.is_empty() {
            continue;
        }
        // Kjører noen ruten fortsatt, kan resten bli ferdig på den turen.
        let missing: Vec<String> = c
            .sites
            .iter()
            .filter(|_| !waiting && !trip.route_active && !done.is_empty())
            .filter(|s| !s.retracted && !s.done_elsewhere)
            .filter(|s| match status.get(&s.id) {
                Some(StopStatus::Ferdig) => s.done && !trusted(s),
                Some(StopStatus::HoppetOver) => true,
                _ => s.on_route,
            })
            .map(|s| s.name.clone())
            .collect();
        let handled: Vec<Uuid> = done.iter().chain(&retracted).map(|s| s.id).collect();
        let shown: Vec<Uuid> = c
            .sites
            .iter()
            .filter(|s| s.on_route || !undecided(s) || s.retracted)
            .map(|s| s.id)
            .collect();
        let message = Message {
            org: &org,
            done: done
                .iter()
                .map(|s| (s.name.clone(), s.done_at.unwrap_or_else(Utc::now)))
                .collect(),
            missing,
            retracted: retracted.iter().map(|s| s.name.clone()).collect(),
        };
        let sent = deliver(tx, org_id, trip_id, customer_id, c.email, &message, &shown).await?;
        if let Some((_, to)) = &sent {
            audit::record_public(
                tx,
                org_id,
                "customer.visit_message",
                "customer",
                &customer_id.to_string(),
                Some(json!({
                    "name": c.name, "subject": message.subject(), "recipients": to, "trip_id": trip_id,
                })),
            )
            .await?;
        }
        let message_id = sent.map(|(id, _)| id);
        sqlx::query!(
            r#"UPDATE site_visits
                  SET message_queued_at = NULL,
                      message_id = CASE WHEN status = 'ferdig' THEN $3::uuid END,
                      -- Etter en rettelse kan stedet bli meldt ferdig på nytt.
                      notified_at = CASE WHEN status = 'ferdig' AND $3::uuid IS NOT NULL THEN now() END
                WHERE trip_id = $1 AND site_id = ANY($2)"#,
            trip_id,
            &handled,
            message_id,
        )
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// Er meldingen på, og har bedriften fortsatt Sesong?
async fn active(tx: &mut Tx, org_id: Uuid) -> AppResult<bool> {
    Ok(sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM organizations o
                            JOIN organization_modules m ON m.organization_id = o.id
                           WHERE o.id = $1 AND o.visit_messages AND m.module = 'sesongdrift' AND m.enabled) AS "on!""#,
        org_id
    )
    .fetch_one(&mut **tx)
    .await?)
}

/// Lagrer meldingen og legger push og e-post i køen. Gir id-en og antall mottakere, eller None når kunden
/// verken har brukere eller e-post.
async fn deliver(
    tx: &mut Tx,
    org_id: Uuid,
    trip_id: Uuid,
    customer_id: Uuid,
    email: Option<String>,
    message: &Message<'_>,
    site_ids: &[Uuid],
) -> AppResult<Option<(Uuid, usize)>> {
    let users = sqlx::query!(
        r#"SELECT u.id, u.email::text AS "email!" FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = $1 AND m.role = 'kunde' AND m.customer_id = $2
              AND u.disabled_at IS NULL"#,
        org_id,
        customer_id,
    )
    .fetch_all(&mut **tx)
    .await?;
    let mut to: BTreeSet<String> = BTreeSet::new();
    if epost::enabled() {
        to.extend(
            users
                .iter()
                .map(|u| u.email.to_lowercase())
                .chain(email.map(|e| e.trim().to_lowercase()))
                .filter(|e| looks_like_email(e)),
        );
    }
    if users.is_empty() && to.is_empty() {
        return Ok(None);
    }
    let token = new_token();
    let id = sqlx::query_scalar!(
        r#"INSERT INTO visit_messages (organization_id, trip_id, customer_id, site_ids, token_sha256, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id"#,
        org_id,
        trip_id,
        customer_id,
        site_ids,
        hash_token(&token),
        Utc::now() + Duration::days(LINK_DAYS),
    )
    .fetch_one(&mut **tx)
    .await?;
    // Lenken er ikke med i push: kunden er innlogget i appen, og varselet blir liggende i varsellisten.
    push::enqueue(
        tx,
        org_id,
        &push::Push {
            user_ids: users.iter().map(|u| u.id).collect(),
            title: message.org.name.clone(),
            body: message.short(),
            path: Some("/kunde".into()),
        },
    )
    .await?;
    let body = message.body(epost::link(&format!("/tur/{token}")).as_deref());
    let recipients = to.len().max(users.len());
    for to in to {
        epost::enqueue(
            tx,
            Some(org_id),
            &epost::Epost {
                to,
                subject: message.subject(),
                body: body.clone(),
                from_name: Some(message.org.name.clone()),
            },
        )
        .await?;
    }
    Ok(Some((id, recipients)))
}

/// Det kunden får vite, og teksten det blir til.
struct Message<'a> {
    org: &'a profil::OrgProfile,
    done: Vec<(String, DateTime<Utc>)>,
    missing: Vec<String>,
    retracted: Vec<String>,
}

/// «04.12», med dato når det ikke var i dag.
fn clock(t: DateTime<Utc>) -> String {
    let t = t.with_timezone(&oslo_offset(t));
    if t.date_naive() == oslo_today() {
        t.format("kl. %H.%M").to_string()
    } else {
        t.format("%d.%m. kl. %H.%M").to_string()
    }
}

/// «A», «A og B» eller «A, B og C». Mange blir til «A, B og 4 til».
fn listed(names: &[String]) -> String {
    match names {
        [] => String::new(),
        [one] => one.clone(),
        n if n.len() > MAX_LISTED => format!("{} og {} til", n[..MAX_LISTED].join(", "), n.len() - MAX_LISTED),
        [first @ .., last] => format!("{} og {last}", first.join(", ")),
    }
}

impl Message<'_> {
    fn last(&self) -> Option<DateTime<Utc>> {
        self.done.iter().map(|(_, t)| *t).max()
    }

    fn subject(&self) -> String {
        match (self.retracted.as_slice(), self.done.as_slice()) {
            ([], [(name, t)]) => format!("{name} er meldt ferdig {}", clock(*t)),
            ([], done) => format!("{} steder er meldt ferdig", done.len()),
            ([name], _) => format!("Rettelse: {name} er ikke ferdig"),
            (names, _) => format!("Rettelse: {} steder er ikke ferdige", names.len()),
        }
    }

    /// Til varselet på telefonen: én setning som sier alt.
    fn short(&self) -> String {
        if !self.retracted.is_empty() {
            return format!("Rettelse: {} er ikke ferdig likevel.", listed(&self.retracted));
        }
        let mut text = match (self.done.as_slice(), self.last()) {
            ([(name, t)], _) => format!("{name} er meldt ferdig {}.", clock(*t)),
            (done, Some(t)) => format!("{} steder er meldt ferdig, det siste {}.", done.len(), clock(t)),
            _ => String::new(),
        };
        if !self.missing.is_empty() {
            text.push_str(&format!(" Ikke meldt ferdig: {}.", listed(&self.missing)));
        }
        text
    }

    fn body(&self, link: Option<&str>) -> String {
        let org = &self.org.name;
        let mut parts: Vec<String> = vec!["Hei!".into()];
        if !self.retracted.is_empty() {
            parts.push(format!(
                "Vi skrev at {} var meldt ferdig. Det stemte ikke, og vi beklager.",
                listed(&self.retracted)
            ));
        }
        match self.done.as_slice() {
            [] => {}
            [(name, t)] => parts.push(format!("{org} har meldt {name} ferdig {}.", clock(*t))),
            done => {
                let mut lines: Vec<String> = done
                    .iter()
                    .take(MAX_LISTED)
                    .map(|(name, t)| format!("- {name}, {}", clock(*t)))
                    .collect();
                if done.len() > MAX_LISTED {
                    lines.push(format!("- og {} steder til", done.len() - MAX_LISTED));
                }
                parts.push(format!("{org} har meldt disse stedene ferdig:\n\n{}", lines.join("\n")));
            }
        }
        if !self.missing.is_empty() {
            parts.push(format!("Ikke meldt ferdig: {}.", listed(&self.missing)));
        }
        if let Some(link) = link {
            parts.push(format!(
                "Se turrapporten:\n{link}\n\nLenken viser bare stedene deres, og virker i {LINK_DAYS} dager."
            ));
        }
        let contact = match (&self.org.phone, &self.org.email) {
            (Some(p), _) => format!("Spørsmål? Ring {org} på {p}."),
            (None, Some(e)) => format!("Spørsmål? Skriv til {org} på {e}."),
            _ => format!("Spørsmål? Ta kontakt med {org}."),
        };
        parts.push(format!(
            "{contact} Gi også beskjed hvis du ikke vil ha disse meldingene."
        ));
        parts.join("\n\n") + "\n"
    }
}

#[derive(Serialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum VisitPageStatus {
    /// Meldt ferdig.
    Ferdig,
    /// Meldt ferdig, men GPS-en så ikke bilen der, og ingen har avklart det ennå.
    Sjekkes,
    HoppetOver,
    IkkeFerdig,
}

#[derive(Serialize, ToSchema)]
pub struct VisitPageSite {
    pub name: String,
    pub address: Option<String>,
    pub status: VisitPageStatus,
    /// Når sjåføren meldte stedet ferdig.
    pub done_at: Option<DateTime<Utc>>,
}

/// Siden kunden åpner fra meldingen. Den viser alltid det som gjelder nå, også når noe er rettet.
#[derive(Serialize, ToSchema)]
pub struct VisitPage {
    pub org_name: String,
    pub org_phone: Option<String>,
    pub org_email: Option<String>,
    pub customer_name: String,
    pub started_at: DateTime<Utc>,
    /// Turen pågår fortsatt, så flere steder kan bli ferdige.
    pub ongoing: bool,
    pub sites: Vec<VisitPageSite>,
}

struct Link {
    trip_id: Uuid,
    customer_id: Uuid,
    site_ids: Vec<Uuid>,
}

/// Slår opp lenken. Er den ukjent, utløpt, kunden arkivert eller Sesong slått av, finnes den ikke.
async fn open_link(pool: &PgPool, token: &str) -> AppResult<(Tx, Uuid, Link)> {
    let hash = hash_token(token);
    let mut anon = db::anon_tx(pool).await?;
    let org_id = sqlx::query_scalar!(r#"SELECT kundemelding_org($1) AS "org?""#, hash)
        .fetch_one(&mut *anon)
        .await?
        .ok_or(AppError::NotFound)?;
    anon.commit().await?;
    let mut tx = db::public_org_tx(pool, org_id).await?;
    let link = sqlx::query_as!(
        Link,
        r#"UPDATE visit_messages l SET last_opened_at = now()
             FROM customers c, organization_modules m
            WHERE l.token_sha256 = $1 AND l.expires_at > now()
              AND c.id = l.customer_id AND c.archived_at IS NULL
              AND m.organization_id = l.organization_id AND m.module = 'sesongdrift' AND m.enabled
            RETURNING l.trip_id, l.customer_id, l.site_ids"#,
        hash
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    Ok((tx, org_id, link))
}

/// Siden kunden åpner fra meldingen, uten innlogging. Lenken er det eneste som gir tilgang.
#[utoipa::path(get, operation_id = "delt_tur", path = "/api/delt/tur/{token}", tag = "sesongdrift",
    security(()), params(("token" = String, Path)),
    responses((status = 200, body = VisitPage), (status = 404, body = ErrorBody)))]
pub async fn public_page(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<impl IntoResponse> {
    let (mut tx, org_id, link) = open_link(&state.pool, &token).await?;
    let trip = turer::load(&mut tx, link.trip_id).await?.ok_or(AppError::NotFound)?;
    // Stedet må fortsatt være kundens. Er det flyttet til en annen, skal ikke lenken vise det.
    let rows = sqlx::query!(
        r#"SELECT s.id, v.status_at AS "status_at?", o.trip_id AS "other_trip?", o.status_at AS "other_at?" FROM sites s
             JOIN trips t ON t.id = $1
             LEFT JOIN site_visits v ON v.site_id = s.id AND v.trip_id = t.id
             -- Meldt ferdig på en annen tur samme natt, av en kollega eller etter at turen ble startet på nytt.
             LEFT JOIN LATERAL (
                  SELECT x.trip_id, CASE WHEN x.resolved_at IS NULL THEN x.status_at END AS status_at
                    FROM site_visits x
                   WHERE x.site_id = s.id AND x.trip_id <> t.id AND x.status = 'ferdig'
                     AND x.status_at BETWEEN t.started_at - make_interval(hours => $4)
                                         AND COALESCE(t.ended_at, now()) + make_interval(hours => $4)
                   ORDER BY x.status_at DESC
                   LIMIT 1
             ) o ON true
            WHERE s.id = ANY($2) AND s.customer_id = $3"#,
        trip.id,
        &link.site_ids,
        link.customer_id,
        MAX_AGE_HOURS,
    )
    .fetch_all(&mut *tx)
    .await?;
    let trips: Vec<Uuid> = rows.iter().filter_map(|r| r.other_trip).chain([trip.id]).collect();
    let checks = sjekk::load(&mut tx, &trips).await?;
    let own: HashMap<Uuid, _> = rows.into_iter().map(|r| (r.id, r)).collect();
    let sites = turer::stops(&mut tx, trip.id, trip.route_id)
        .await?
        .into_iter()
        .filter_map(|s| {
            let row = own.get(&s.site_id)?;
            // Sjåførens egen markering på denne turen gjelder. Ellers det som er gjort på en annen tur.
            let here = s.status == StopStatus::Ferdig && s.colleague.is_none();
            let (trip_id, at) = match row.other_trip {
                Some(other) if !here => (other, row.other_at),
                // Har lederen svart i ettertid, har vi ikke sjåførens klokkeslett.
                _ => (trip.id, row.status_at.filter(|_| here && s.resolved.is_none())),
            };
            let status = match s.status {
                _ if (here || row.other_trip.is_some()) && checks.contains_key(&(trip_id, s.site_id)) => {
                    VisitPageStatus::Sjekkes
                }
                _ if row.other_trip.is_some() => VisitPageStatus::Ferdig,
                StopStatus::Ferdig => VisitPageStatus::Ferdig,
                StopStatus::HoppetOver => VisitPageStatus::HoppetOver,
                StopStatus::Besokt | StopStatus::Venter => VisitPageStatus::IkkeFerdig,
            };
            Some(VisitPageSite {
                name: s.name,
                address: s.address,
                status,
                done_at: at.filter(|_| status == VisitPageStatus::Ferdig),
            })
        })
        .collect();
    let org = profil::fetch(&mut tx, org_id).await?;
    let customer_name = sqlx::query_scalar!("SELECT name FROM customers WHERE id = $1", link.customer_id)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok((
        [(axum::http::header::CACHE_CONTROL, "private, no-store")],
        Json(VisitPage {
            org_name: org.name,
            org_phone: org.phone,
            org_email: org.email,
            customer_name,
            started_at: trip.started_at,
            ongoing: trip.ended_at.is_none(),
            sites,
        }),
    ))
}

/// Turrapporten bak lenken i meldingen, som PDF. Den samme rapporten lederen kan sende, uten bilder.
#[utoipa::path(get, operation_id = "delt_tur_report", path = "/api/delt/tur/{token}/rapport", tag = "sesongdrift",
    security(()), params(("token" = String, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 404, body = ErrorBody)))]
pub async fn public_report(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<impl IntoResponse> {
    let (tx, org_id, link) = open_link(&state.pool, &token).await?;
    let (name, data) = turrapport::for_customer(
        tx,
        org_id,
        link.trip_id,
        link.customer_id,
        &link.site_ids,
        &state.cfg.kart_flis_url,
    )
    .await?;
    Ok(pdf_response(&name, data))
}

#[derive(Serialize, ToSchema)]
pub struct VisitMessageExample {
    pub subject: String,
    pub body: String,
    pub page: VisitPage,
}

#[derive(Serialize, ToSchema)]
pub struct VisitMessageSettings {
    /// Om bedriften sender melding til kundene i det hele tatt.
    pub enabled: bool,
    /// Om serveren kan sende e-post. Uten den går meldingen bare som push til kundens brukere.
    pub email_enabled: bool,
    /// Så mange kunder har meldingen på.
    pub customers: i64,
    /// Slik ser meldingen og siden ut. Laget med oppdiktede steder.
    pub example: VisitMessageExample,
}

#[derive(Deserialize, ToSchema)]
pub struct VisitMessageInput {
    pub enabled: bool,
}

async fn settings_of(tx: &mut Tx, org_id: Uuid) -> AppResult<VisitMessageSettings> {
    let row = sqlx::query!(
        r#"SELECT visit_messages,
                  (SELECT count(*) FROM customers WHERE notify_visits AND archived_at IS NULL) AS "customers!"
             FROM organizations WHERE id = $1"#,
        org_id
    )
    .fetch_one(&mut **tx)
    .await?;
    let org = profil::fetch(tx, org_id).await?;
    // I dag klokka 04.12 og 04.31 norsk tid.
    let at = |h, m| {
        let local = oslo_today().and_hms_opt(h, m, 0).expect("gyldig klokkeslett");
        let utc = Utc.from_utc_datetime(&local);
        utc - Duration::seconds(oslo_offset(utc).local_minus_utc().into())
    };
    let sites = [
        ("Storgata 1, parkering", at(4, 12)),
        ("Storgata 3, innkjøring", at(4, 31)),
    ];
    let message = Message {
        org: &org,
        done: sites.iter().map(|(n, t)| (n.to_string(), *t)).collect(),
        missing: Vec::new(),
        retracted: Vec::new(),
    };
    let link = epost::link("/tur/eksempel").unwrap_or_else(|| "https://…/tur/eksempel".into());
    let (subject, body) = (message.subject(), message.body(Some(&link)));
    Ok(VisitMessageSettings {
        enabled: row.visit_messages,
        email_enabled: epost::enabled(),
        customers: row.customers,
        example: VisitMessageExample {
            subject,
            body,
            page: VisitPage {
                customer_name: "Storgata borettslag".into(),
                started_at: at(2, 5),
                ongoing: false,
                sites: sites
                    .into_iter()
                    .map(|(name, t)| VisitPageSite {
                        name: name.into(),
                        address: None,
                        status: VisitPageStatus::Ferdig,
                        done_at: Some(t),
                    })
                    .collect(),
                org_name: org.name,
                org_phone: org.phone,
                org_email: org.email,
            },
        },
    })
}

/// Om kundene får melding når stedet er ferdig, og hvordan den ser ut.
#[utoipa::path(get, operation_id = "kundemelding_get", path = "/api/sesongdrift/kundemelding", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = VisitMessageSettings), (status = 403, body = ErrorBody)))]
pub async fn settings(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<VisitMessageSettings>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let settings = settings_of(&mut tx, ctx.org_id).await?;
    tx.commit().await?;
    Ok(Json(settings))
}

/// Slå meldingen til kundene av eller på for hele bedriften. Bare administrator.
#[utoipa::path(put, operation_id = "kundemelding_set", path = "/api/sesongdrift/kundemelding", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = VisitMessageInput,
    responses((status = 200, body = VisitMessageSettings), (status = 403, body = ErrorBody)))]
pub async fn set(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<VisitMessageInput>,
) -> AppResult<Json<VisitMessageSettings>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_admin()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = sqlx::query_scalar!(
        "SELECT visit_messages FROM organizations WHERE id = $1 FOR UPDATE",
        ctx.org_id
    )
    .fetch_one(&mut *tx)
    .await?;
    if before != input.enabled {
        sqlx::query!(
            "UPDATE organizations SET visit_messages = $2 WHERE id = $1",
            ctx.org_id,
            input.enabled
        )
        .execute(&mut *tx)
        .await?;
        audit::record(
            &mut tx,
            ctx.audit(
                "org.visit_messages",
                "organization",
                ctx.org_id,
                Some(&json!({ "visit_messages": before })),
                Some(&json!({ "visit_messages": input.enabled })),
            ),
        )
        .await?;
    }
    let settings = settings_of(&mut tx, ctx.org_id).await?;
    tx.commit().await?;
    Ok(Json(settings))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(n: usize) -> Vec<String> {
        (1..=n).map(|i| format!("S{i}")).collect()
    }

    #[test]
    fn mange_steder_ramses_ikke_opp() {
        assert_eq!(listed(&names(1)), "S1");
        assert_eq!(listed(&names(2)), "S1 og S2");
        assert_eq!(listed(&names(3)), "S1, S2 og S3");
        assert!(listed(&names(14)).ends_with("S10 og 4 til"));
    }

    #[test]
    fn teksten_sier_hva_som_mangler_og_hva_som_er_rettet() {
        let org = profil::OrgProfile {
            name: "Troas".into(),
            org_number: None,
            address: None,
            phone: Some("900 00 000".into()),
            email: None,
            has_logo: false,
        };
        let mut m = Message {
            org: &org,
            done: vec![("Lia vei".into(), Utc::now()), ("Lia p-plass".into(), Utc::now())],
            missing: vec!["Lia bakgård".into()],
            retracted: vec![],
        };
        assert_eq!(m.subject(), "2 steder er meldt ferdig");
        let body = m.body(Some("https://x.no/tur/abc"));
        assert!(
            body.contains("- Lia vei, kl. ") && body.contains("Ikke meldt ferdig: Lia bakgård."),
            "{body}"
        );
        assert!(
            body.contains("https://x.no/tur/abc") && body.contains("Ring Troas på 900 00 000."),
            "{body}"
        );
        assert!(!body.contains("bekreftet"), "{body}");
        m.retracted = vec!["Lia vei".into()];
        m.done.clear();
        assert_eq!(m.subject(), "Rettelse: Lia vei er ikke ferdig");
        assert!(m.body(None).contains("Det stemte ikke"));
    }
}
