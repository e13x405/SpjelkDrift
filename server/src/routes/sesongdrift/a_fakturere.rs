//! «Å fakturere»: hva hver kunde skal betale etter snøfallet, og det lederen må svare på før summen er riktig.
//! Tallene kommer fra `fakturagrunnlag`, så de er de samme som i PDF-en og CSV-filen. Her kan lederen også sette
//! prisen som mangler og godkjenne tiden for besøk som er priset per time.

use std::collections::HashMap;

use axum::{
    Json,
    extract::{Query, State},
};
use chrono::{Days, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use super::{
    avtaler::{self, Agreement},
    fakturagrunnlag::{self as grunnlag, IncludedVisits, InvoiceIssue, InvoiceLine, PeriodQuery, Visit, Work},
};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    kinds::{InvoiceIssueKind, PriceKind, TripActivity},
    modules::Module,
};

/// Det én kunde skal betale for perioden.
#[derive(Serialize, ToSchema)]
pub struct CustomerBill {
    pub customer_id: Uuid,
    pub customer_name: String,
    pub customer_number: Option<String>,
    /// Øre eks. mva. Bare det som er klart.
    pub amount_ore: i64,
    /// Så mye mer blir det hvis alt som venter på svar er kjørt, med tiden vi foreslår. Øre eks. mva.
    pub pending_ore: i64,
    /// Besøk som teller, enten de gir en egen sum eller er inkludert.
    pub visits: i64,
    pub lines: Vec<InvoiceLine>,
    pub included: Vec<IncludedVisits>,
    pub issues: Vec<InvoiceIssue>,
}

#[derive(Serialize, ToSchema)]
pub struct InvoiceOverview {
    pub from: NaiveDate,
    pub to: NaiveDate,
    /// Øre eks. mva.
    pub total_ore: i64,
    pub pending_ore: i64,
    /// Kundene som ble kjørt til eller skal betale noe i perioden.
    pub customers: Vec<CustomerBill>,
    /// Kjørte steder uten kunde, så ingen får regningen.
    pub without_customer: Vec<InvoiceIssue>,
    /// Turer som ikke er avsluttet. Da kan tallene endre seg.
    pub ongoing_trips: i64,
}

/// Besøk som venter på svar regnes som kjørt, og manglende tid settes til forslaget.
fn if_confirmed(visits: &[Visit], work: &[Work], issues: &[InvoiceIssue]) -> (Vec<Visit>, Vec<Work>) {
    let visits: Vec<Visit> = visits.iter().cloned().map(|v| Visit { check: None, ..v }).collect();
    let mut work = work.to_vec();
    for v in &visits {
        let waits = issues.iter().any(|i| {
            matches!(i.kind, InvoiceIssueKind::BorSjekkes | InvoiceIssueKind::ManglerTid)
                && i.trip_id == Some(v.trip_id)
                && i.site_id == Some(v.site_id)
        });
        let has_time = work
            .iter()
            .any(|w| w.trip_id == Some(v.trip_id) && w.site_id == v.site_id);
        if let Some(minutes) = v.driver_minutes.or(v.gps_minutes)
            && waits
            && !has_time
        {
            work.push(Work {
                trip_id: Some(v.trip_id),
                site_id: v.site_id,
                date: v.date,
                at: v.at,
                driver: v.driver.clone(),
                minutes,
                activity: v.activities.first().copied(),
            });
        }
    }
    (visits, work)
}

fn sums(lines: &[InvoiceLine]) -> HashMap<Uuid, i64> {
    let mut out = HashMap::new();
    for l in lines {
        *out.entry(l.customer_id).or_default() += l.amount_ore;
    }
    out
}

async fn overview(state: &AppState, ctx: &OrgContext, q: &PeriodQuery) -> AppResult<InvoiceOverview> {
    let loaded = grunnlag::load(state, ctx, q).await?;
    let input = loaded.input(q);
    let result = grunnlag::compute(&input);
    let (visits, work) = if_confirmed(&loaded.visits, &loaded.work, &result.issues);
    let confirmed = sums(
        &grunnlag::compute(&grunnlag::Input {
            visits: &visits,
            work: &work,
            ..input
        })
        .lines,
    );

    let mut bills: HashMap<Uuid, CustomerBill> = HashMap::new();
    let mut without_customer = Vec::new();
    let bill = |bills: &mut HashMap<Uuid, CustomerBill>, id: Uuid| {
        bills.entry(id).or_insert_with(|| {
            let (name, number) = loaded.customers.get(&id).cloned().unwrap_or_default();
            CustomerBill {
                customer_id: id,
                customer_name: name,
                customer_number: number,
                amount_ore: 0,
                pending_ore: 0,
                visits: 0,
                lines: vec![],
                included: vec![],
                issues: vec![],
            }
        });
    };
    let mut counted = std::collections::HashSet::new();
    for v in loaded.visits.iter().filter(|v| v.date >= q.fra && v.check.is_none()) {
        if let Some(c) = loaded.sites.get(&v.site_id).and_then(|s| s.1)
            && counted.insert((v.job_id, v.site_id))
        {
            bill(&mut bills, c);
            bills.entry(c).and_modify(|b| b.visits += 1);
        }
    }
    for l in result.lines {
        bill(&mut bills, l.customer_id);
        bills.entry(l.customer_id).and_modify(|b| {
            b.amount_ore += l.amount_ore;
            b.lines.push(l);
        });
    }
    for i in result.included {
        bill(&mut bills, i.customer_id);
        bills.entry(i.customer_id).and_modify(|b| b.included.push(i));
    }
    for i in result.issues {
        match i.customer_id {
            Some(c) => {
                bill(&mut bills, c);
                bills.entry(c).and_modify(|b| b.issues.push(i));
            }
            None => without_customer.push(i),
        }
    }
    let mut customers: Vec<CustomerBill> = bills.into_values().collect();
    for b in &mut customers {
        b.pending_ore = confirmed.get(&b.customer_id).copied().unwrap_or(0) - b.amount_ore;
    }
    customers.sort_by_cached_key(|b| (b.customer_name.to_lowercase(), b.customer_id));
    Ok(InvoiceOverview {
        from: q.fra,
        to: q.til,
        total_ore: customers.iter().map(|b| b.amount_ore).sum(),
        pending_ore: customers.iter().map(|b| b.pending_ore).sum(),
        customers,
        without_customer,
        ongoing_trips: loaded.ongoing,
    })
}

/// Hva hver kunde skal betale i perioden, og det som mangler. Bare driftsleder og administrator.
#[utoipa::path(get, operation_id = "a_fakturere_get", path = "/api/sesongdrift/a-fakturere", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), PeriodQuery),
    responses((status = 200, body = InvoiceOverview), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn get(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<PeriodQuery>,
) -> AppResult<Json<InvoiceOverview>> {
    Ok(Json(overview(&state, &ctx, &q).await?))
}

/// Sammenhengende dager med kjøring.
#[derive(Serialize, ToSchema, Debug, PartialEq)]
pub struct Snowfall {
    pub from: NaiveDate,
    pub to: NaiveDate,
}

/// Slår sammen dager som følger etter hverandre. Dagene kommer eldste først, svaret er nyeste først.
fn group_days(days: impl IntoIterator<Item = NaiveDate>) -> Vec<Snowfall> {
    let mut out: Vec<Snowfall> = Vec::new();
    for day in days {
        match out.last_mut() {
            Some(s) if s.to.checked_add_days(Days::new(1)) == Some(day) => {
                s.to = day;
            }
            _ => out.push(Snowfall { from: day, to: day }),
        }
    }
    out.reverse();
    out
}

/// Snøfallene det siste året, nyeste først: sammenhengende dager der noen har vært ute og kjørt.
#[utoipa::path(get, operation_id = "a_fakturere_snofall", path = "/api/sesongdrift/a-fakturere/snofall", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [Snowfall]), (status = 403, body = ErrorBody)))]
pub async fn snowfalls(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<Snowfall>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    // Samme dag som besøket får i fakturagrunnlaget.
    let days = sqlx::query_scalar!(
        r#"SELECT DISTINCT (COALESCE(v.arrived_at, v.status_at, t.started_at) AT TIME ZONE 'Europe/Oslo')::date AS "day!"
             FROM site_visits v JOIN trips t ON t.id = v.trip_id
            WHERE t.started_at > now() - interval '1 year'
              AND (v.status = 'ferdig' OR (v.status IS NULL AND v.arrived_at IS NOT NULL))
            ORDER BY 1"#
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(group_days(days)))
}

#[derive(Deserialize, ToSchema)]
pub struct VisitTime {
    pub trip_id: Uuid,
    pub site_id: Uuid,
    /// Minutter kunden skal betale for. Tom fjerner lederens svar.
    pub minutes: Option<i32>,
}

#[derive(Deserialize, ToSchema)]
pub struct VisitTimes {
    pub visits: Vec<VisitTime>,
}

/// Godkjenn eller rett tiden kunden skal betale for. Timene til sjåføren endres ikke.
#[utoipa::path(put, operation_id = "a_fakturere_set_time", path = "/api/sesongdrift/a-fakturere/tid", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = VisitTimes,
    responses((status = 204), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn set_time(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<VisitTimes>,
) -> AppResult<axum::http::StatusCode> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    if input
        .visits
        .iter()
        .any(|v| v.minutes.is_some_and(|m| !(0..=1440).contains(&m)))
    {
        return Err(AppError::BadRequest("Tiden må være mellom 0 og 24 timer".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    for v in &input.visits {
        let before = sqlx::query_scalar!(
            "SELECT billed_minutes FROM site_visits WHERE trip_id = $1 AND site_id = $2 AND status = 'ferdig' FOR UPDATE",
            v.trip_id,
            v.site_id,
        )
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
        if before == v.minutes {
            continue;
        }
        sqlx::query!(
            "UPDATE site_visits SET billed_minutes = $3 WHERE trip_id = $1 AND site_id = $2",
            v.trip_id,
            v.site_id,
            v.minutes,
        )
        .execute(&mut *tx)
        .await?;
        let before = json!({ "site_id": v.site_id, "billed_minutes": before });
        let after = json!({ "site_id": v.site_id, "billed_minutes": v.minutes });
        audit::record(
            &mut tx,
            ctx.audit("trip.billed_time", "trip", v.trip_id, Some(&before), Some(&after)),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

#[derive(Deserialize, ToSchema)]
pub struct MissingPrice {
    pub site_id: Uuid,
    /// Fastpris, per tur eller per time.
    pub kind: PriceKind,
    /// Øre eks. mva.
    pub amount_ore: i64,
    /// Aktiviteten prisen gjelder. Fastpris gjelder alltid alt.
    #[serde(default)]
    pub activity: Option<TripActivity>,
    /// Prisen gjelder fra denne dagen.
    pub from: NaiveDate,
}

/// Legg inn prisen som mangler for et sted. Har kunden en avtale den dagen, får den en linje til. Ellers lages
/// en ny avtale som gjelder fra dagen, og til neste avtale begynner.
#[utoipa::path(post, operation_id = "a_fakturere_set_price", path = "/api/sesongdrift/a-fakturere/pris", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = MissingPrice,
    responses((status = 200, body = Agreement), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn set_price(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<MissingPrice>,
) -> AppResult<Json<Agreement>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    if input.amount_ore <= 0 {
        return Err(AppError::BadRequest("Skriv en pris som er høyere enn 0 kr".into()));
    }
    if input.kind == PriceKind::PerJobb {
        return Err(AppError::BadRequest("Velg fastpris, per tur eller per time".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let site = sqlx::query!(
        r#"SELECT s.customer_id,
                  (SELECT count(*) FROM sites o WHERE o.customer_id = s.customer_id AND o.archived_at IS NULL) AS "siblings!"
             FROM sites s WHERE s.id = $1"#,
        input.site_id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let customer = site
        .customer_id
        .ok_or_else(|| AppError::BadRequest("Stedet må ha en kunde før det kan få en pris".into()))?;
    // To svar samtidig for samme kunde skal ikke gi to avtaler.
    sqlx::query!("SELECT id FROM customers WHERE id = $1 FOR UPDATE", customer)
        .fetch_one(&mut *tx)
        .await?;
    let agreements = avtaler::fetch(&mut tx, None, Some(customer), false).await?;
    let line = avtaler::AgreementLine {
        kind: input.kind,
        amount_ore: input.amount_ore,
        // Har kunden flere steder, gjelder prisen bare her. De andre kan koste noe annet.
        site_id: (site.siblings > 1).then_some(input.site_id),
        after_visits: None,
        note: None,
        activity: input.activity.filter(|_| input.kind != PriceKind::Fastpris),
    };
    let before = agreements
        .iter()
        .find(|a| a.valid_on(input.from) && a.valid_from.is_some())
        .or_else(|| agreements.iter().find(|a| a.valid_on(input.from)));
    let (id, action) = match before {
        Some(a) => (a.id, "agreement.update"),
        None => {
            let until = agreements
                .iter()
                .filter_map(|a| a.valid_from)
                .filter(|d| *d > input.from)
                .min()
                .and_then(|d| d.checked_sub_days(Days::new(1)));
            let id = sqlx::query_scalar!(
                "INSERT INTO agreements (organization_id, customer_id, name, valid_from, valid_to)
                 VALUES ($1, $2, $3, $4, $5) RETURNING id",
                ctx.org_id,
                customer,
                grunnlag::season_name(input.from),
                input.from,
                until,
            )
            .fetch_one(&mut *tx)
            .await?;
            (id, "agreement.create")
        }
    };
    let mut lines = before.map(|a| a.lines.clone()).unwrap_or_default();
    lines.push(line);
    avtaler::set_lines(&mut tx, ctx.org_id, id, &lines).await?;
    let after = avtaler::fetch_one(&mut tx, id).await?;
    audit::record(&mut tx, ctx.audit(action, "agreement", id, before, Some(&after))).await?;
    tx.commit().await?;
    Ok(Json(after))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dager_etter_hverandre_er_ett_snofall() {
        let d = |day| NaiveDate::from_ymd_opt(2026, 12, day).unwrap();
        let s = group_days([d(2), d(3), d(9)]);
        let fall = |from, to| Snowfall {
            from: d(from),
            to: d(to),
        };
        assert_eq!(s, vec![fall(9, 9), fall(2, 3)]);
    }
}
