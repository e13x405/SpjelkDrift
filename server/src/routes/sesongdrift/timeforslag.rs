//! Timeforslag etter tur, og lagring av timene sjåføren godtar.
//!
//! Forslaget lages fra besøkene GPS har sett, sortert etter når bilen kom fram. Hvert sted får
//! tiden fra forrige sted sluttet (eller turen startet) til bilen forlot stedet, men aldri lenger
//! enn til bilen kom til neste sted. Siste sted går til turen sluttet. Kjøring mellom steder
//! regnes altså med på stedet bilen kjører til, og summen blir hele turen.
//!
//! Byttet sjåføren aktivitet (f.eks. fra brøyting til strøing) mens bilen var på et sted, deles
//! stedets tid i én linje per aktivitet, så strøing kan prises for seg.

use std::collections::HashMap;

use axum::{
    Json,
    extract::{Path, State},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use super::{
    avtaler::{AgreementLine, price_label},
    turer::{TripRow, load_visible},
};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{PriceKind, TripActivity, clean},
    modules::Module,
    routes::timer::{TimeEntry, fetch_entries},
};

#[derive(Serialize, ToSchema, Debug, PartialEq)]
pub struct TimeLine {
    /// Tom når turen ikke traff noen steder.
    pub site_id: Option<Uuid>,
    pub site_name: Option<String>,
    pub customer_name: Option<String>,
    /// For eksempel «Fastpris + per tur over 20». Uten beløp.
    pub price_label: Option<String>,
    /// Brøyting, strøing osv. Null for turer uten aktivitet.
    pub activity: Option<TripActivity>,
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
    pub minutes: i64,
}

#[derive(Serialize, ToSchema)]
pub struct TimeSuggestion {
    pub lines: Vec<TimeLine>,
    pub total_minutes: i64,
    /// Timer som allerede er lagret for turen.
    pub saved: Vec<TimeEntry>,
}

/// Et besøk med tidsrom, til utregningen.
#[derive(Debug, Clone)]
pub struct VisitSpan {
    pub site_id: Uuid,
    pub arrived_at: DateTime<Utc>,
    pub left_at: DateTime<Utc>,
}

fn minutes(start: DateTime<Utc>, end: DateTime<Utc>) -> i64 {
    ((end - start).num_seconds() as f64 / 60.0).round() as i64
}

/// Deler turen mellom besøkene. Ren funksjon, så den kan testes uten database.
pub fn split_trip(
    started_at: DateTime<Utc>,
    ended_at: Option<DateTime<Utc>>,
    mut visits: Vec<VisitSpan>,
) -> Vec<(Option<Uuid>, DateTime<Utc>, DateTime<Utc>)> {
    visits.sort_by_key(|v| v.arrived_at);
    if visits.is_empty() {
        let end = ended_at.unwrap_or(started_at);
        return vec![(None, started_at, end)];
    }
    let mut out = Vec::with_capacity(visits.len());
    let mut cursor = started_at;
    for (i, v) in visits.iter().enumerate() {
        let start = cursor;
        let end = match visits.get(i + 1) {
            Some(next) => v.left_at.min(next.arrived_at).max(start),
            None => ended_at.unwrap_or(v.left_at).max(v.left_at).max(start),
        };
        out.push((Some(v.site_id), start, end));
        cursor = end;
    }
    out
}

async fn suggest(tx: &mut Tx, trip: &TripRow) -> AppResult<Vec<TimeLine>> {
    let visits = sqlx::query!(
        // Et sted som er gjort på under ett minutt, eller uten GPS, har bare tidspunktet sjåføren markerte det.
        r#"SELECT v.site_id, COALESCE(v.arrived_at, v.status_at) AS "arrived_at!", COALESCE(v.left_at, v.status_at) AS "left_at!"
             FROM site_visits v
            WHERE v.trip_id = $1 AND v.status IS DISTINCT FROM 'hoppet_over'
              AND (v.arrived_at IS NOT NULL OR v.status = 'ferdig')"#,
        trip.id,
    )
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|r| VisitSpan {
        site_id: r.site_id,
        arrived_at: r.arrived_at,
        left_at: r.left_at,
    })
    .collect();
    let spans = split_trip(trip.started_at, trip.ended_at, visits);
    let activities = super::aktivitet::load(tx, &[trip.id])
        .await?
        .remove(&trip.id)
        .unwrap_or_default();
    let site_ids: Vec<Uuid> = spans.iter().filter_map(|s| s.0).collect();

    let sites: HashMap<Uuid, (String, Option<String>)> = sqlx::query!(
        r#"SELECT s.id AS "id!", s.name AS "name!", c.name AS "customer_name?"
             FROM sites s LEFT JOIN customers c ON c.id = s.customer_id
            WHERE s.id = ANY($1)"#,
        &site_ids,
    )
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|r| (r.id, (r.name, r.customer_name)))
    .collect();

    // Prislinjer som gjelder stedet på turens dato (norsk tid).
    let mut prices: HashMap<Uuid, Vec<AgreementLine>> = HashMap::new();
    for r in sqlx::query!(
        r#"SELECT s.id AS site_id, al.kind, al.amount_ore, al.site_id AS line_site_id, al.after_visits, al.note,
                  al.activity
             FROM sites s
             JOIN agreements a ON a.customer_id = s.customer_id AND a.archived_at IS NULL
              AND (a.valid_from IS NULL OR a.valid_from <= ($2 AT TIME ZONE 'Europe/Oslo')::date)
              AND (a.valid_to IS NULL OR a.valid_to >= ($2 AT TIME ZONE 'Europe/Oslo')::date)
             JOIN agreement_lines al ON al.agreement_id = a.id AND (al.site_id IS NULL OR al.site_id = s.id)
            WHERE s.id = ANY($1)
            ORDER BY a.name, al.position"#,
        &site_ids,
        trip.started_at,
    )
    .fetch_all(&mut **tx)
    .await?
    {
        prices.entry(r.site_id).or_default().push(AgreementLine {
            kind: PriceKind::from_db(&r.kind)?,
            amount_ore: r.amount_ore,
            site_id: r.line_site_id,
            after_visits: r.after_visits,
            note: r.note,
            activity: r.activity.as_deref().map(TripActivity::from_db).transpose()?,
        });
    }

    Ok(spans
        .into_iter()
        .flat_map(|(site_id, start, end)| {
            super::aktivitet::split(&activities, start, end)
                .into_iter()
                .map(move |(activity, start, end)| (site_id, activity, start, end))
        })
        .map(|(site_id, activity, start, end)| {
            let site = site_id.and_then(|id| sites.get(&id));
            // Prislinjer for en annen aktivitet gjelder ikke denne linjen.
            let label = site_id.and_then(|id| prices.get(&id)).and_then(|lines| {
                price_label(
                    &lines
                        .iter()
                        .filter(|l| l.activity.is_none() || l.activity == activity)
                        .collect::<Vec<_>>(),
                )
            });
            TimeLine {
                site_id,
                site_name: site.map(|s| s.0.clone()),
                customer_name: site.and_then(|s| s.1.clone()),
                price_label: label,
                activity,
                start,
                end,
                minutes: minutes(start, end),
            }
        })
        .collect())
}

/// Timeforslag for turen. Hent det etter at appen har sendt alle punktene.
#[utoipa::path(get, operation_id = "timeforslag_get", path = "/api/sesongdrift/turer/{id}/timeforslag", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = TimeSuggestion), (status = 404, body = ErrorBody)))]
pub async fn get(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<TimeSuggestion>> {
    ctx.require_module(Module::Sesongdrift)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let trip = load_visible(&mut tx, &ctx, id).await?;
    let lines = suggest(&mut tx, &trip).await?;
    let saved = if ctx.has_module(Module::Timer) {
        fetch_entries(&mut tx, None, Some(trip.id), None, None, None).await?
    } else {
        Vec::new()
    };
    tx.commit().await?;
    Ok(Json(TimeSuggestion {
        total_minutes: lines.iter().map(|l| l.minutes).sum(),
        lines,
        saved,
    }))
}

#[derive(Deserialize, ToSchema)]
pub struct SaveLine {
    pub site_id: Option<Uuid>,
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
    pub note: Option<String>,
    /// Aktiviteten fra forslaget.
    #[serde(default)]
    pub activity: Option<TripActivity>,
}

#[derive(Deserialize, ToSchema)]
pub struct SaveTimes {
    pub lines: Vec<SaveLine>,
}

/// Lagre timene for turen, slik sjåføren har godtatt eller rettet dem. Erstatter timer som er
/// lagret for turen fra før, så lenge ingen av dem er godkjent.
#[utoipa::path(post, operation_id = "timeforslag_save", path = "/api/sesongdrift/turer/{id}/timer", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = SaveTimes,
    responses((status = 200, body = [TimeEntry]), (status = 400, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn save(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<SaveTimes>,
) -> AppResult<Json<Vec<TimeEntry>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_module(Module::Timer)?;
    for l in &input.lines {
        if l.end <= l.start {
            return Err(AppError::BadRequest("Sluttid må være etter starttid".into()));
        }
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let trip = load_visible(&mut tx, &ctx, id).await?;
    if trip.user_id != ctx.user.id {
        return Err(AppError::Forbidden);
    }
    let approved = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM time_entries WHERE trip_id = $1 AND status = 'godkjent'"#,
        trip.id
    )
    .fetch_one(&mut *tx)
    .await?;
    if approved > 0 {
        return Err(AppError::Conflict("Timene for turen er allerede godkjent".into()));
    }
    let before = fetch_entries(&mut tx, None, Some(trip.id), None, None, None).await?;
    sqlx::query!("DELETE FROM time_entries WHERE trip_id = $1", trip.id)
        .execute(&mut *tx)
        .await?;
    for l in input.lines {
        sqlx::query!(
            r#"INSERT INTO time_entries (organization_id, user_id, trip_id, site_id, started_at, ended_at, note,
                                        activity)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)"#,
            ctx.org_id,
            ctx.user.id,
            trip.id,
            l.site_id,
            l.start,
            l.end,
            clean(l.note),
            l.activity.map(|a| a.as_str()),
        )
        .execute(&mut *tx)
        .await?;
    }
    let after = fetch_entries(&mut tx, None, Some(trip.id), None, None, None).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "time.save_trip",
            "trip",
            trip.id,
            Some(&json!({ "entries": before })),
            Some(&json!({ "entries": after })),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn t(h: u32, m: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 12, h, m, 0).unwrap()
    }

    #[test]
    fn hele_turen_fordeles_paa_stedene() {
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let spans = split_trip(
            t(6, 0),
            Some(t(8, 0)),
            vec![
                VisitSpan {
                    site_id: b,
                    arrived_at: t(7, 0),
                    left_at: t(7, 30),
                },
                VisitSpan {
                    site_id: a,
                    arrived_at: t(6, 10),
                    left_at: t(6, 40),
                },
            ],
        );
        assert_eq!(spans, vec![(Some(a), t(6, 0), t(6, 40)), (Some(b), t(6, 40), t(8, 0))]);
    }

    #[test]
    fn overlapp_naar_bilen_kjorer_forbi_igjen() {
        // Bilen var ved A, så B, og kjørte forbi A igjen på vei hjem.
        let a = Uuid::new_v4();
        let b = Uuid::new_v4();
        let spans = split_trip(
            t(6, 0),
            Some(t(7, 0)),
            vec![
                VisitSpan {
                    site_id: a,
                    arrived_at: t(6, 5),
                    left_at: t(6, 55),
                },
                VisitSpan {
                    site_id: b,
                    arrived_at: t(6, 20),
                    left_at: t(6, 40),
                },
            ],
        );
        assert_eq!(spans, vec![(Some(a), t(6, 0), t(6, 20)), (Some(b), t(6, 20), t(7, 0))]);
    }

    #[test]
    fn uten_besok_blir_det_en_linje() {
        let spans = split_trip(t(6, 0), Some(t(6, 45)), vec![]);
        assert_eq!(spans, vec![(None, t(6, 0), t(6, 45))]);
        assert_eq!(minutes(t(6, 0), t(6, 45)), 45);
    }
}
