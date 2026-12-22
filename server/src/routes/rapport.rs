//! Rapport og økonomi (modulen rapport): nøkkeltall for driftslederen.
//!
//! Timer, turer, besøk, utførte oppgaver og avvik for en periode, per måned, per sted og per objekt.
//! Timer per sted og objekt er grunnlaget for «hva koster dette bygget/anlegget oss». Alt leses fra
//! tabellene som finnes, uten egne tellere som kan komme i utakt.

use std::collections::{BTreeMap, HashMap};

use axum::{
    Json,
    extract::{Query, State},
    http::header,
    response::IntoResponse,
};
use chrono::{Datelike, NaiveDate};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::kjerne::{Scope, scope};
use super::sesongdrift::fakturagrunnlag::{cell, decimal};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    modules::Module,
};

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct KeyFiguresQuery {
    /// Fra og med dato (norsk tid). Standard: 1. januar i år.
    pub fra: Option<NaiveDate>,
    /// Til og med dato (norsk tid). Standard: i dag.
    pub til: Option<NaiveDate>,
}

#[derive(Serialize, ToSchema, Default, Clone)]
pub struct Figures {
    pub hours: f64,
    /// Av timene: de som er godkjent.
    pub approved_hours: f64,
    /// Fullførte turer (brøyting).
    pub trips: i64,
    /// Steder brøytet eller besøkt på tur.
    pub visits: i64,
    pub tasks_done: i64,
    pub deviations_reported: i64,
    /// Arbeidskostnad i kroner: timer × bedriftens interne timepris. Tom når timeprisen ikke er satt.
    pub labor_cost_kr: Option<f64>,
}

#[derive(Serialize, ToSchema)]
pub struct MonthFigures {
    /// «2026-12».
    pub month: String,
    #[serde(flatten)]
    pub figures: Figures,
}

#[derive(Serialize, ToSchema)]
pub struct SiteFigures {
    pub site_id: Uuid,
    pub site_name: String,
    pub customer_name: Option<String>,
    #[serde(flatten)]
    pub figures: Figures,
    /// Avvik som er åpne nå, uansett når de ble meldt.
    pub deviations_open: i64,
}

#[derive(Serialize, ToSchema)]
pub struct ObjectFigures {
    pub object_id: Uuid,
    pub object_name: String,
    pub site_id: Uuid,
    pub site_name: String,
    #[serde(flatten)]
    pub figures: Figures,
    pub deviations_open: i64,
}

#[derive(Serialize, ToSchema)]
pub struct KeyFigures {
    pub from: NaiveDate,
    pub to: NaiveDate,
    pub totals: Figures,
    /// Avvik som er åpne nå.
    pub deviations_open: i64,
    /// Åpne oppgaver med frist før i dag.
    pub tasks_overdue: i64,
    /// Hver måned i perioden, også de uten aktivitet.
    pub months: Vec<MonthFigures>,
    /// Steder med aktivitet eller åpne avvik, flest timer først.
    pub sites: Vec<SiteFigures>,
    /// Objekter med aktivitet eller åpne avvik, flest timer først.
    pub objects: Vec<ObjectFigures>,
}

/// Én hendelse fra en av tabellene. Summeres i Rust.
struct Fact {
    kind: String,
    site_id: Option<Uuid>,
    object_id: Option<Uuid>,
    month: Option<String>,
    minutes: f64,
    approved: bool,
}

impl Figures {
    fn add(&mut self, f: &Fact) {
        match f.kind.as_str() {
            "timer" => {
                self.hours += f.minutes / 60.0;
                if f.approved {
                    self.approved_hours += f.minutes / 60.0;
                }
            }
            "tur" => self.trips += 1,
            "besok" => self.visits += 1,
            "oppgave" => self.tasks_done += 1,
            "avvik" => self.deviations_reported += 1,
            _ => {}
        }
    }

    fn round(mut self, rate_ore: Option<i64>) -> Self {
        self.labor_cost_kr = rate_ore.map(|r| (self.hours * r as f64 / 100.0).round());
        self.hours = (self.hours * 100.0).round() / 100.0;
        self.approved_hours = (self.approved_hours * 100.0).round() / 100.0;
        self
    }
}

fn months(from: NaiveDate, to: NaiveDate) -> Vec<String> {
    let mut out = vec![];
    let (mut y, mut m) = (from.year(), from.month());
    while (y, m) <= (to.year(), to.month()) {
        out.push(format!("{y:04}-{m:02}"));
        (y, m) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    }
    out
}

async fn build(state: &AppState, ctx: &OrgContext, q: &KeyFiguresQuery) -> AppResult<KeyFigures> {
    ctx.require_module(Module::Rapport)?;
    if !matches!(scope(ctx.role)?, Scope::All) {
        return Err(AppError::Forbidden);
    }
    let today = super::sesongdrift::signering::oslo_today();
    let to = q.til.unwrap_or(today);
    let from = q
        .fra
        .unwrap_or_else(|| NaiveDate::from_ymd_opt(to.year(), 1, 1).unwrap_or(to));
    if to < from {
        return Err(AppError::BadRequest("Til-dato er før fra-dato".into()));
    }
    if (to - from).num_days() > 731 {
        return Err(AppError::BadRequest("Perioden kan være høyst to år".into()));
    }

    let mut tx = ctx.begin(&state.pool).await?;
    let rate = sqlx::query_scalar!(
        "SELECT internal_hour_rate_ore FROM organizations WHERE id = $1",
        ctx.org_id
    )
    .fetch_one(&mut *tx)
    .await?;
    // Timer hører til stedet på timeføringen, ellers stedet og objektet på oppgaven den kom fra.
    // Et besøk teller når føreren har markert stedet ferdig, eller bilen har vært innom og kjørt videre.
    let facts = sqlx::query_as!(
        Fact,
        r#"SELECT 'timer' AS "kind!", COALESCE(e.site_id, t.site_id) AS site_id, t.object_id,
                  to_char(e.started_at AT TIME ZONE 'Europe/Oslo', 'YYYY-MM') AS month,
                  (EXTRACT(EPOCH FROM e.ended_at - e.started_at) / 60)::float8 AS "minutes!",
                  e.status = 'godkjent' AS "approved!"
             FROM time_entries e LEFT JOIN tasks t ON t.id = e.task_id
            WHERE (e.started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2
           UNION ALL
           SELECT 'tur', NULL, NULL, to_char(started_at AT TIME ZONE 'Europe/Oslo', 'YYYY-MM'), 0, false
             FROM trips
            WHERE ended_at IS NOT NULL AND (started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2
           UNION ALL
           SELECT 'besok', v.site_id, NULL,
                  to_char(COALESCE(v.status_at, v.left_at) AT TIME ZONE 'Europe/Oslo', 'YYYY-MM'), 0, false
             FROM site_visits v
            WHERE v.status IS DISTINCT FROM 'hoppet_over' AND (v.status = 'ferdig' OR v.left_at IS NOT NULL)
              AND (COALESCE(v.status_at, v.left_at) AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2
           UNION ALL
           SELECT 'oppgave', site_id, object_id, to_char(completed_at AT TIME ZONE 'Europe/Oslo', 'YYYY-MM'), 0, false
             FROM tasks
            WHERE status = 'utfort' AND (completed_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2
           UNION ALL
           SELECT 'avvik', site_id, object_id, to_char(reported_at AT TIME ZONE 'Europe/Oslo', 'YYYY-MM'), 0, false
             FROM deviations
            WHERE (reported_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2
           UNION ALL
           SELECT 'apent_avvik', site_id, object_id, NULL, 0, false
             FROM deviations WHERE status = 'apen'"#,
        from,
        to,
    )
    .fetch_all(&mut *tx)
    .await?;
    let tasks_overdue = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM tasks
            WHERE status IN ('apen', 'pagar') AND due_date < (now() AT TIME ZONE 'Europe/Oslo')::date"#
    )
    .fetch_one(&mut *tx)
    .await?;

    let mut totals = Figures::default();
    let mut open_total = 0;
    let mut per_month: BTreeMap<String, Figures> =
        months(from, to).into_iter().map(|m| (m, Figures::default())).collect();
    let mut per_site: HashMap<Uuid, (Figures, i64)> = HashMap::new();
    let mut per_object: HashMap<Uuid, (Figures, i64)> = HashMap::new();
    for f in &facts {
        if f.kind == "apent_avvik" {
            open_total += 1;
            if let Some(s) = f.site_id {
                per_site.entry(s).or_default().1 += 1;
            }
            if let Some(o) = f.object_id {
                per_object.entry(o).or_default().1 += 1;
            }
            continue;
        }
        totals.add(f);
        if let Some(m) = f.month.as_ref().and_then(|m| per_month.get_mut(m)) {
            m.add(f);
        }
        if let Some(s) = f.site_id {
            per_site.entry(s).or_default().0.add(f);
        }
        if let Some(o) = f.object_id {
            per_object.entry(o).or_default().0.add(f);
        }
    }

    let site_ids: Vec<Uuid> = per_site.keys().copied().collect();
    let site_rows = sqlx::query!(
        r#"SELECT s.id AS "id!", s.name AS "name!", c.name AS "customer_name?"
             FROM sites s LEFT JOIN customers c ON c.id = s.customer_id
            WHERE s.id = ANY($1)"#,
        &site_ids,
    )
    .fetch_all(&mut *tx)
    .await?;
    let object_ids: Vec<Uuid> = per_object.keys().copied().collect();
    let object_rows = sqlx::query!(
        r#"SELECT o.id, o.name, o.site_id, s.name AS site_name
             FROM objects o JOIN sites s ON s.id = o.site_id
            WHERE o.id = ANY($1)"#,
        &object_ids,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;

    let mut sites: Vec<SiteFigures> = site_rows
        .into_iter()
        .filter_map(|r| {
            let (figures, open) = per_site.remove(&r.id)?;
            Some(SiteFigures {
                site_id: r.id,
                site_name: r.name,
                customer_name: r.customer_name,
                figures: figures.round(rate),
                deviations_open: open,
            })
        })
        .collect();
    sites.sort_by(|a, b| {
        b.figures
            .hours
            .total_cmp(&a.figures.hours)
            .then_with(|| a.site_name.cmp(&b.site_name))
    });
    let mut objects: Vec<ObjectFigures> = object_rows
        .into_iter()
        .filter_map(|r| {
            let (figures, open) = per_object.remove(&r.id)?;
            Some(ObjectFigures {
                object_id: r.id,
                object_name: r.name,
                site_id: r.site_id,
                site_name: r.site_name,
                figures: figures.round(rate),
                deviations_open: open,
            })
        })
        .collect();
    objects.sort_by(|a, b| {
        b.figures
            .hours
            .total_cmp(&a.figures.hours)
            .then_with(|| a.site_name.cmp(&b.site_name))
            .then_with(|| a.object_name.cmp(&b.object_name))
    });

    Ok(KeyFigures {
        from,
        to,
        totals: totals.round(rate),
        deviations_open: open_total,
        tasks_overdue,
        months: per_month
            .into_iter()
            .map(|(month, figures)| MonthFigures {
                month,
                figures: figures.round(rate),
            })
            .collect(),
        sites,
        objects,
    })
}

/// Nøkkeltall for perioden: i alt, per måned, per sted og per objekt.
#[utoipa::path(get, operation_id = "rapport_key_figures", path = "/api/rapport/nokkeltall", tag = "rapport",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), KeyFiguresQuery),
    responses((status = 200, body = KeyFigures), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn key_figures(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<KeyFiguresQuery>,
) -> AppResult<Json<KeyFigures>> {
    Ok(Json(build(&state, &ctx, &q).await?))
}

/// Lager CSV med én linje per sted og per objekt, med semikolon og desimalkomma for norsk Excel.
pub fn to_csv(k: &KeyFigures) -> String {
    let mut out = String::from("\u{feff}");
    out.push_str(
        "Nivå;Sted;Kunde;Objekt;Timer;Godkjente timer;Arbeidskostnad (kr);Besøk;Oppgaver utført;Avvik meldt;Avvik åpne;Fra;Til\r\n",
    );
    let period = [
        k.from.format("%d.%m.%Y").to_string(),
        k.to.format("%d.%m.%Y").to_string(),
    ];
    let mut line = |level: &str, site: &str, customer: &str, object: &str, f: &Figures, open: i64| {
        let row = [
            level.to_string(),
            cell(site),
            cell(customer),
            cell(object),
            decimal(f.hours),
            decimal(f.approved_hours),
            f.labor_cost_kr.map(decimal).unwrap_or_default(),
            f.visits.to_string(),
            f.tasks_done.to_string(),
            f.deviations_reported.to_string(),
            open.to_string(),
            period[0].clone(),
            period[1].clone(),
        ];
        out.push_str(&row.join(";"));
        out.push_str("\r\n");
    };
    for s in &k.sites {
        line(
            "Sted",
            &s.site_name,
            s.customer_name.as_deref().unwrap_or(""),
            "",
            &s.figures,
            s.deviations_open,
        );
    }
    for o in &k.objects {
        line(
            "Objekt",
            &o.site_name,
            "",
            &o.object_name,
            &o.figures,
            o.deviations_open,
        );
    }
    out
}

/// Nøkkeltallene per sted og objekt som CSV (åpnes i Excel).
#[utoipa::path(get, operation_id = "rapport_key_figures_csv", path = "/api/rapport/nokkeltall.csv", tag = "rapport",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), KeyFiguresQuery),
    responses((status = 200, content_type = "text/csv", body = String), (status = 400, body = ErrorBody),
              (status = 403, body = ErrorBody)))]
pub async fn key_figures_csv(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<KeyFiguresQuery>,
) -> AppResult<impl IntoResponse> {
    let k = build(&state, &ctx, &q).await?;
    let filename = format!("nokkeltall-{}-{}.csv", k.from, k.to);
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{filename}\""),
            ),
        ],
        to_csv(&k),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maneder_over_nyttar() {
        let d = |y, m, day| NaiveDate::from_ymd_opt(y, m, day).unwrap();
        assert_eq!(
            months(d(2026, 11, 15), d(2027, 2, 1)),
            ["2026-11", "2026-12", "2027-01", "2027-02"]
        );
        assert_eq!(months(d(2026, 12, 1), d(2026, 12, 31)), ["2026-12"]);
    }
}

#[derive(Serialize, Deserialize, ToSchema)]
pub struct HourRate {
    /// Intern timepris i øre (lønn + sosiale kostnader + påslag). Tom = ikke satt.
    pub rate_ore: Option<i64>,
}

/// Bedriftens interne timepris, som gir arbeidskostnad per sted og objekt i nøkkeltallene.
#[utoipa::path(get, operation_id = "rapport_hour_rate_get", path = "/api/org/timepris", tag = "rapport",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = HourRate), (status = 403, body = ErrorBody)))]
pub async fn hour_rate_get(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<HourRate>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let rate_ore = sqlx::query_scalar!(
        "SELECT internal_hour_rate_ore FROM organizations WHERE id = $1",
        ctx.org_id
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(HourRate { rate_ore }))
}

/// Sett den interne timeprisen. Bare administrator.
#[utoipa::path(put, operation_id = "rapport_hour_rate_set", path = "/api/org/timepris", tag = "rapport",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = HourRate,
    responses((status = 200, body = HourRate), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn hour_rate_set(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<HourRate>,
) -> AppResult<Json<HourRate>> {
    ctx.require_admin()?;
    if input.rate_ore.is_some_and(|r| !(0..=10_000_000).contains(&r)) {
        return Err(AppError::BadRequest("Timeprisen må være mellom 0 og 100 000 kr".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = sqlx::query_scalar!(
        "SELECT internal_hour_rate_ore FROM organizations WHERE id = $1",
        ctx.org_id
    )
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query!(
        "UPDATE organizations SET internal_hour_rate_ore = $2 WHERE id = $1",
        ctx.org_id,
        input.rate_ore
    )
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "organization.hour_rate",
            "organization",
            ctx.org_id,
            Some(&HourRate { rate_ore: before }),
            Some(&input),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(input))
}
