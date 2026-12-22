//! Fakturagrunnlag: hva hver kunde skal faktureres for i en periode, regnet ut fra prisavtalene,
//! turene (besøk på steder) og godkjente timer. Leveres som JSON til web-appen og som CSV som
//! regnskapsføreren kan lese inn (Duett, Tripletex osv.) eller åpne i Excel.
//!
//! Regler:
//! - **Per tur:** antall turer der stedet ble besøkt (GPS eller merket ferdig, ikke hoppet over).
//!   Med «etter N turer» telles turer fra avtalens startdato, så terskelen gjelder hele sesongen
//!   selv om det faktureres månedlig.
//! - **Per time:** godkjente timer på stedene i perioden.
//! - **Per jobb:** utførte oppgaver i modulen sesongdrift på stedene i perioden (sommerdrift:
//!   gressklipp, feiing og lignende, typisk fra en ukentlig plan i årshjulet).
//! - **Aktivitet:** en linje for per tur eller per time kan gjelde bare én aktivitet (f.eks. strøing).
//!   Da telles bare besøk der sjåføren hadde den aktiviteten, og bare timer med den. Et besøk med
//!   både brøyting og strøing telles på begge linjene.
//! - **Fastpris:** tas med én gang, i perioden som inneholder avtalens startdato.
//!   Fastpris uten startdato tas ikke med, og gir en advarsel.

use std::collections::{BTreeMap, HashMap, HashSet};

use axum::{
    Json,
    extract::{Query, State},
    http::header,
    response::IntoResponse,
};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::avtaler::{self, Agreement};
use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    kinds::{PriceKind, TripActivity},
    modules::Module,
};

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct PeriodQuery {
    /// Fra og med dato (norsk tid).
    pub fra: NaiveDate,
    /// Til og med dato (norsk tid).
    pub til: NaiveDate,
}

#[derive(Serialize, ToSchema, Debug, Clone, PartialEq)]
pub struct InvoiceLine {
    pub customer_id: Uuid,
    pub customer_name: String,
    /// Kundenummeret i regnskapssystemet, hvis det er fylt ut.
    pub customer_number: Option<String>,
    pub agreement_id: Uuid,
    pub agreement_name: String,
    pub site_name: Option<String>,
    pub kind: PriceKind,
    pub description: String,
    /// Antall turer, antall timer (to desimaler) eller 1 for fastpris.
    pub quantity: f64,
    /// «stk» eller «timer».
    pub unit: String,
    /// Øre eks. mva.
    pub unit_price_ore: i64,
    /// Øre eks. mva.
    pub amount_ore: i64,
}

#[derive(Serialize, ToSchema)]
pub struct InvoiceBasis {
    pub from: NaiveDate,
    pub to: NaiveDate,
    pub lines: Vec<InvoiceLine>,
    pub total_ore: i64,
    /// Ting regnskapsføreren eller driftslederen bør se på, f.eks. turer på steder uten avtale.
    pub warnings: Vec<String>,
}

/// Et besøk: sted og dato (norsk tid), og hva sjåføren gjorde der.
#[derive(Debug, Clone)]
pub struct VisitDay {
    pub site_id: Uuid,
    pub date: NaiveDate,
    /// Tom for besøk uten aktivitet og for jobber.
    pub activities: Vec<TripActivity>,
}

/// Godkjente minutter på et sted en dag.
#[derive(Debug, Clone)]
pub struct WorkDay {
    pub site_id: Uuid,
    pub date: NaiveDate,
    pub minutes: i64,
    pub activity: Option<TripActivity>,
}

/// Alt utregningen trenger, hentet fra databasen.
pub struct Input<'a> {
    pub from: NaiveDate,
    pub to: NaiveDate,
    pub agreements: &'a [Agreement],
    pub customer_numbers: &'a HashMap<Uuid, Option<String>>,
    /// Stedene til hver kunde.
    pub customer_sites: &'a HashMap<Uuid, Vec<Uuid>>,
    pub site_names: &'a HashMap<Uuid, String>,
    /// Besøk fra tidligste avtalestart til og med `to`.
    pub visits: &'a [VisitDay],
    /// Godkjente timer i perioden.
    pub work: &'a [WorkDay],
    /// Utførte jobber (oppgaver i sesongdrift) i perioden, med sted og dato.
    pub jobs: &'a [VisitDay],
}

fn hours(minutes: i64) -> f64 {
    (minutes as f64 / 60.0 * 100.0).round() / 100.0
}

/// Regner ut fakturagrunnlaget. Ren funksjon, så reglene kan testes uten database.
pub fn compute(input: &Input) -> (Vec<InvoiceLine>, Vec<String>) {
    let mut lines = Vec::new();
    let mut warnings = Vec::new();
    // Steder med avtale, og aktiviteten linjen gjelder (None = alle).
    let mut billed: HashSet<(Uuid, Option<TripActivity>)> = HashSet::new();

    for a in input.agreements {
        // Avtalens del av perioden.
        let start = a.valid_from.map_or(input.from, |d| d.max(input.from));
        let end = a.valid_to.map_or(input.to, |d| d.min(input.to));
        if start > end {
            continue;
        }
        let all_sites = input.customer_sites.get(&a.customer_id).cloned().unwrap_or_default();
        for l in &a.lines {
            let sites: Vec<Uuid> = match l.site_id {
                Some(s) => vec![s],
                None => all_sites.clone(),
            };
            billed.extend(sites.iter().map(|s| (*s, l.activity)));
            let site_name = l.site_id.and_then(|s| input.site_names.get(&s).cloned());
            let count_visits = |from: NaiveDate, to: NaiveDate| -> i64 {
                input
                    .visits
                    .iter()
                    .filter(|v| sites.contains(&v.site_id) && v.date >= from && v.date <= to)
                    .filter(|v| l.activity.is_none_or(|a| v.activities.contains(&a)))
                    .count() as i64
            };
            // «strøing » foran «per tur» når linjen gjelder én aktivitet.
            let tag = l.activity.map(|a| format!("{} ", a.label())).unwrap_or_default();
            let base = |kind, description: String, quantity: f64, unit: &str, amount_ore: i64| InvoiceLine {
                customer_id: a.customer_id,
                customer_name: a.customer_name.clone(),
                customer_number: input.customer_numbers.get(&a.customer_id).cloned().flatten(),
                agreement_id: a.id,
                agreement_name: a.name.clone(),
                site_name: site_name.clone(),
                kind,
                description,
                quantity,
                unit: unit.to_string(),
                unit_price_ore: l.amount_ore,
                amount_ore,
            };
            let what = l.note.clone().unwrap_or_else(|| a.name.clone());
            match l.kind {
                PriceKind::Fastpris => match a.valid_from {
                    Some(d) if d >= input.from && d <= input.to => {
                        lines.push(base(
                            PriceKind::Fastpris,
                            format!("{what}, fastpris"),
                            1.0,
                            "stk",
                            l.amount_ore,
                        ));
                    }
                    Some(_) => {}
                    None => warnings.push(format!(
                        "{}: avtalen «{}» har fastpris uten startdato og er ikke tatt med",
                        a.customer_name, a.name
                    )),
                },
                PriceKind::PerTur => {
                    let (n, description) = match l.after_visits.filter(|n| *n > 0) {
                        Some(limit) => {
                            // Terskelen gjelder fra avtalens start, ikke bare denne perioden.
                            let season = a.valid_from.unwrap_or(start);
                            let limit = limit as i64;
                            let before = start.pred_opt().map_or(0, |d| count_visits(season, d));
                            let upto = count_visits(season, end);
                            let n = (upto - limit).max(0) - (before - limit).max(0);
                            (n, format!("{what}, {tag}turer over {limit} ({upto} turer i sesongen)"))
                        }
                        None => (count_visits(start, end), format!("{what}, {tag}per tur")),
                    };
                    if n > 0 {
                        lines.push(base(PriceKind::PerTur, description, n as f64, "stk", n * l.amount_ore));
                    }
                }
                PriceKind::PerJobb => {
                    let n = input
                        .jobs
                        .iter()
                        .filter(|j| sites.contains(&j.site_id) && j.date >= start && j.date <= end)
                        .count() as i64;
                    if n > 0 {
                        lines.push(base(
                            PriceKind::PerJobb,
                            format!("{what}, per jobb"),
                            n as f64,
                            "stk",
                            n * l.amount_ore,
                        ));
                    }
                }
                PriceKind::PerTime => {
                    let minutes: i64 = input
                        .work
                        .iter()
                        .filter(|w| sites.contains(&w.site_id) && w.date >= start && w.date <= end)
                        .filter(|w| l.activity.is_none_or(|a| w.activity == Some(a)))
                        .map(|w| w.minutes)
                        .sum();
                    if minutes > 0 {
                        let amount = ((minutes * l.amount_ore) as f64 / 60.0).round() as i64;
                        lines.push(base(
                            PriceKind::PerTime,
                            format!("{what}, {tag}per time"),
                            hours(minutes),
                            "timer",
                            amount,
                        ));
                    }
                }
            }
        }
    }

    // Turer på steder som ingen avtale dekker, slik at ingenting faller mellom stolene.
    // Har stedet avtale, men ikke for aktiviteten (f.eks. strøing), varsles det per aktivitet.
    let billed_sites: HashSet<Uuid> = billed.iter().map(|(s, _)| *s).collect();
    let covers = |site: Uuid, a: TripActivity| billed.contains(&(site, None)) || billed.contains(&(site, Some(a)));
    let mut unbilled: BTreeMap<(String, Option<TripActivity>), i64> = BTreeMap::new();
    for v in input
        .visits
        .iter()
        .filter(|v| v.date >= input.from && v.date <= input.to)
    {
        let name = || {
            input
                .site_names
                .get(&v.site_id)
                .cloned()
                .unwrap_or_else(|| "Ukjent sted".into())
        };
        if !billed_sites.contains(&v.site_id) {
            *unbilled.entry((name(), None)).or_default() += 1;
            continue;
        }
        for a in v.activities.iter().filter(|a| !covers(v.site_id, **a)) {
            *unbilled.entry((name(), Some(*a))).or_default() += 1;
        }
    }
    for ((name, activity), n) in unbilled {
        let turer = if n == 1 { "tur" } else { "turer" };
        match activity {
            Some(a) => warnings.push(format!("{name}: {n} {turer} med {} uten prisavtale", a.label())),
            None => warnings.push(format!("{name}: {n} {turer} uten prisavtale")),
        }
    }
    let mut unbilled_jobs: BTreeMap<String, i64> = BTreeMap::new();
    for j in input
        .jobs
        .iter()
        .filter(|j| j.date >= input.from && j.date <= input.to && !billed_sites.contains(&j.site_id))
    {
        let name = input
            .site_names
            .get(&j.site_id)
            .cloned()
            .unwrap_or_else(|| "Ukjent sted".into());
        *unbilled_jobs.entry(name).or_default() += 1;
    }
    for (name, n) in unbilled_jobs {
        let jobber = if n == 1 { "utført jobb" } else { "utførte jobber" };
        warnings.push(format!("{name}: {n} {jobber} uten prisavtale"));
    }
    (lines, warnings)
}

async fn build(state: &AppState, ctx: &OrgContext, q: &PeriodQuery) -> AppResult<InvoiceBasis> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    if q.til < q.fra {
        return Err(AppError::BadRequest("Til-dato er før fra-dato".into()));
    }
    if (q.til - q.fra).num_days() > 400 {
        return Err(AppError::BadRequest("Perioden kan være høyst ett år".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let agreements: Vec<Agreement> = avtaler::fetch(&mut tx, None, None, false)
        .await?
        .into_iter()
        .filter(|a| a.valid_from.is_none_or(|d| d <= q.til) && a.valid_to.is_none_or(|d| d >= q.fra))
        .collect();
    let season_start = agreements
        .iter()
        .filter_map(|a| a.valid_from)
        .min()
        .unwrap_or(q.fra)
        .min(q.fra);

    let mut customer_numbers = HashMap::new();
    let mut customer_sites: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    let mut site_names = HashMap::new();
    for r in sqlx::query!(
        r#"SELECT s.id AS "id!", s.name AS "name!", s.customer_id, c.customer_number AS "customer_number?"
             FROM sites s LEFT JOIN customers c ON c.id = s.customer_id"#
    )
    .fetch_all(&mut *tx)
    .await?
    {
        site_names.insert(r.id, r.name);
        if let Some(c) = r.customer_id {
            customer_sites.entry(c).or_default().push(r.id);
            customer_numbers.insert(c, r.customer_number);
        }
    }
    for r in sqlx::query!("SELECT id, customer_number FROM customers")
        .fetch_all(&mut *tx)
        .await?
    {
        customer_numbers.insert(r.id, r.customer_number);
    }

    let visit_rows = sqlx::query!(
        r#"SELECT v.site_id, v.trip_id, v.arrived_at, v.left_at, v.status, v.status_at,
                  (COALESCE(v.arrived_at, v.status_at, t.started_at) AT TIME ZONE 'Europe/Oslo')::date AS "date!"
             FROM site_visits v JOIN trips t ON t.id = v.trip_id
            WHERE (v.status = 'ferdig' OR (v.status IS NULL AND v.arrived_at IS NOT NULL))
              AND (COALESCE(v.arrived_at, v.status_at, t.started_at) AT TIME ZONE 'Europe/Oslo')::date
                  BETWEEN $1 AND $2"#,
        season_start,
        q.til,
    )
    .fetch_all(&mut *tx)
    .await?;
    let trip_ids: Vec<Uuid> = visit_rows
        .iter()
        .map(|r| r.trip_id)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let spans = super::aktivitet::load(&mut tx, &trip_ids).await?;
    let visits: Vec<VisitDay> = visit_rows
        .into_iter()
        .map(|r| {
            let s = spans.get(&r.trip_id).map(Vec::as_slice).unwrap_or_default();
            let activities = match (r.arrived_at, r.left_at, r.status_at) {
                (Some(a), Some(l), _) => super::aktivitet::between(s, a, l),
                (_, _, Some(t)) if r.status.as_deref() == Some("ferdig") => {
                    super::aktivitet::at(s, t).into_iter().collect()
                }
                _ => Vec::new(),
            };
            VisitDay {
                site_id: r.site_id,
                date: r.date,
                activities,
            }
        })
        .collect();

    let work: Vec<WorkDay> = sqlx::query!(
        r#"SELECT site_id AS "site_id!", (started_at AT TIME ZONE 'Europe/Oslo')::date AS "date!",
                  round(extract(epoch FROM ended_at - started_at) / 60)::bigint AS "minutes!", activity
             FROM time_entries
            WHERE status = 'godkjent' AND site_id IS NOT NULL
              AND (started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2"#,
        q.fra,
        q.til,
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|r| {
        Ok(WorkDay {
            site_id: r.site_id,
            date: r.date,
            minutes: r.minutes,
            activity: r.activity.as_deref().map(TripActivity::from_db).transpose()?,
        })
    })
    .collect::<AppResult<_>>()?;

    let jobs: Vec<VisitDay> = sqlx::query!(
        r#"SELECT site_id AS "site_id!", (completed_at AT TIME ZONE 'Europe/Oslo')::date AS "date!"
             FROM tasks
            WHERE status = 'utfort' AND module = 'sesongdrift' AND site_id IS NOT NULL
              AND (completed_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2"#,
        q.fra,
        q.til,
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|r| VisitDay {
        site_id: r.site_id,
        date: r.date,
        activities: Vec::new(),
    })
    .collect();

    let unapproved = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM time_entries
            WHERE status <> 'godkjent' AND (started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2"#,
        q.fra,
        q.til,
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;

    let (lines, mut warnings) = compute(&Input {
        from: q.fra,
        to: q.til,
        agreements: &agreements,
        customer_numbers: &customer_numbers,
        customer_sites: &customer_sites,
        site_names: &site_names,
        visits: &visits,
        work: &work,
        jobs: &jobs,
    });
    if unapproved > 0 {
        warnings.push(format!(
            "{unapproved} timeføringer i perioden er ikke godkjent og er ikke tatt med"
        ));
    }
    Ok(InvoiceBasis {
        from: q.fra,
        to: q.til,
        total_ore: lines.iter().map(|l| l.amount_ore).sum(),
        lines,
        warnings,
    })
}

/// Fakturagrunnlag for perioden. Bare driftsleder og administrator.
#[utoipa::path(get, operation_id = "fakturagrunnlag_get", path = "/api/sesongdrift/fakturagrunnlag",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), PeriodQuery),
    responses((status = 200, body = InvoiceBasis), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn get(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<PeriodQuery>,
) -> AppResult<Json<InvoiceBasis>> {
    Ok(Json(build(&state, &ctx, &q).await?))
}

fn kr(ore: i64) -> String {
    let sign = if ore < 0 { "-" } else { "" };
    format!("{sign}{},{:02}", ore.abs() / 100, ore.abs() % 100)
}

pub(crate) fn decimal(x: f64) -> String {
    let s = format!("{x:.2}");
    s.trim_end_matches('0').trim_end_matches('.').replace('.', ",")
}

pub(crate) fn cell(s: &str) -> String {
    // Semikolon, anførselstegn og linjeskift må stå i anførselstegn. Tekst som starter med = + - @
    // får en apostrof foran, så Excel ikke tolker den som en formel.
    let s = if s.starts_with(['=', '+', '-', '@']) {
        format!("'{s}")
    } else {
        s.to_string()
    };
    if s.contains([';', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

/// Lager CSV med semikolon og desimalkomma, slik norsk Excel og regnskapsprogram forventer.
pub fn to_csv(basis: &InvoiceBasis) -> String {
    let mut out = String::from("\u{feff}");
    out.push_str(
        "Kundenummer;Kunde;Avtale;Sted;Type;Beskrivelse;Antall;Enhet;Enhetspris eks. mva;Beløp eks. mva;Fra;Til\r\n",
    );
    for l in &basis.lines {
        let row = [
            cell(l.customer_number.as_deref().unwrap_or("")),
            cell(&l.customer_name),
            cell(&l.agreement_name),
            cell(l.site_name.as_deref().unwrap_or("")),
            l.kind.as_str().to_string(),
            cell(&l.description),
            decimal(l.quantity),
            l.unit.clone(),
            kr(l.unit_price_ore),
            kr(l.amount_ore),
            basis.from.format("%d.%m.%Y").to_string(),
            basis.to.format("%d.%m.%Y").to_string(),
        ];
        out.push_str(&row.join(";"));
        out.push_str("\r\n");
    }
    out
}

/// Fakturagrunnlaget som CSV-fil til regnskapsføreren (åpnes også i Excel).
#[utoipa::path(get, operation_id = "fakturagrunnlag_csv", path = "/api/sesongdrift/fakturagrunnlag.csv",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), PeriodQuery),
    responses((status = 200, content_type = "text/csv", body = String), (status = 400, body = ErrorBody),
              (status = 403, body = ErrorBody)))]
pub async fn csv(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<PeriodQuery>,
) -> AppResult<impl IntoResponse> {
    let basis = build(&state, &ctx, &q).await?;
    let filename = format!("fakturagrunnlag-{}-{}.csv", q.fra, q.til);
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{filename}\""),
            ),
        ],
        to_csv(&basis),
    ))
}

fn dato(d: NaiveDate) -> String {
    d.format("%d.%m.%Y").to_string()
}

/// «12 345,00»: tusenskille med hardt mellomrom og to desimaler.
fn belop(ore: i64) -> String {
    let kroner = (ore.abs() / 100).to_string();
    let mut ut = String::new();
    for (i, c) in kroner.chars().enumerate() {
        if i > 0 && (kroner.len() - i).is_multiple_of(3) {
            ut.push('\u{a0}');
        }
        ut.push(c);
    }
    format!("{}{ut},{:02}", if ore < 0 { "-" } else { "" }, ore.abs() % 100)
}

/// Fakturagrunnlaget som PDF: det som sendes til regnskapsføreren eller legges ved når kunden spør.
#[utoipa::path(get, operation_id = "fakturagrunnlag_pdf", path = "/api/sesongdrift/fakturagrunnlag.pdf",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), PeriodQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 400, body = ErrorBody),
              (status = 403, body = ErrorBody)))]
pub async fn pdf(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<PeriodQuery>,
) -> AppResult<impl IntoResponse> {
    use crate::pdf::{CONTENT_W, Column, Pdf, Weight, color};
    use crate::routes::{brannvern::pdf_response, profil, sesongdrift::signering::oslo_today};

    let basis = build(&state, &ctx, &q).await?;
    let mut tx = ctx.begin(&state.pool).await?;
    let org = profil::fetch(&mut tx, ctx.org_id).await?;
    let logo = profil::logo(&mut tx, ctx.org_id).await?;
    tx.commit().await?;

    let mut per_customer: BTreeMap<String, Vec<&InvoiceLine>> = BTreeMap::new();
    for l in &basis.lines {
        per_customer.entry(l.customer_name.clone()).or_default().push(l);
    }
    let title = format!("Fakturagrunnlag {} – {}", dato(basis.from), dato(basis.to));
    let mut pdf = Pdf::new(
        &title,
        format!("{} · laget med SpjelkDrift {}", org.name, dato(oslo_today())),
    );
    let info: Vec<String> = [
        org.org_number.as_ref().map(|n| format!("Org.nr. {n}")),
        org.address.clone(),
        org.phone.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    pdf.letterhead(logo, &org.name, &info);
    pdf.text("Fakturagrunnlag", Weight::Bold, 26.0, color::TEXT);
    pdf.text(
        &format!("Perioden {} – {}", dato(basis.from), dato(basis.to)),
        Weight::Regular,
        11.0,
        color::MUTED,
    );
    pdf.space(8.0);
    pdf.figures(&[
        (
            format!("{} kr", belop(basis.total_ore)),
            "Totalt eks. mva".into(),
            color::TEXT,
            color::SURFACE,
        ),
        (
            per_customer.len().to_string(),
            "Kunder å fakturere".into(),
            color::TEXT,
            color::SURFACE,
        ),
        (
            basis.lines.len().to_string(),
            "Fakturalinjer".into(),
            color::TEXT,
            color::SURFACE,
        ),
    ]);
    let mut warnings: Vec<&String> = Vec::new();
    for w in &basis.warnings {
        if !warnings.contains(&w) {
            warnings.push(w);
        }
    }
    if !warnings.is_empty() {
        pdf.banner(
            "Sjekk før du fakturerer",
            &warnings.iter().map(|w| w.as_str()).collect::<Vec<_>>().join(" · "),
            color::CRIT,
            color::CRIT_BG,
        );
    }
    let col = |title, share: f32, right| Column {
        title,
        width: CONTENT_W * share,
        right,
    };
    let columns = [
        col("Beskrivelse", 0.5, false),
        col("Antall", 0.18, true),
        col("Pris", 0.16, true),
        col("Beløp", 0.16, true),
    ];
    for (kunde, linjer) in &per_customer {
        let nummer = linjer[0].customer_number.as_deref();
        pdf.heading(&match nummer {
            Some(n) => format!("{kunde} · kundenr. {n}"),
            None => format!("{kunde} · mangler kundenummer"),
        });
        let mut rader: Vec<Vec<String>> = linjer
            .iter()
            .map(|l| {
                // Avtalenavnet står ofte alt i beskrivelsen, og skal ikke gjentas.
                let under = [
                    Some(l.agreement_name.as_str()).filter(|a| !l.description.contains(a)),
                    l.site_name.as_deref(),
                ]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" · ");
                vec![
                    if under.is_empty() {
                        l.description.clone()
                    } else {
                        format!("{} ({under})", l.description)
                    },
                    format!("{} {}", decimal(l.quantity), l.unit),
                    belop(l.unit_price_ore),
                    belop(l.amount_ore),
                ]
            })
            .collect();
        rader.push(vec![
            "Sum eks. mva".into(),
            String::new(),
            String::new(),
            belop(linjer.iter().map(|l| l.amount_ore).sum()),
        ]);
        pdf.table(&columns, &rader);
    }
    if per_customer.is_empty() {
        pdf.text("Ingenting å fakturere i perioden.", Weight::Regular, 11.0, color::MUTED);
    }
    pdf.space(10.0);
    pdf.text(
        "Beløp i kroner eks. mva. Fastpris, turer og godkjente timer er regnet ut fra prisavtalene.",
        Weight::Regular,
        9.0,
        color::MUTED,
    );
    let data = pdf.render()?;
    Ok(pdf_response(&format!("fakturagrunnlag-{}-{}", q.fra, q.til), data))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::sesongdrift::avtaler::AgreementLine;

    fn d(m: u32, day: u32) -> NaiveDate {
        let y = if m >= 10 { 2026 } else { 2027 };
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    fn line(kind: PriceKind, amount_ore: i64, after_visits: Option<i32>) -> AgreementLine {
        AgreementLine {
            kind,
            amount_ore,
            site_id: None,
            after_visits,
            note: None,
            activity: None,
        }
    }

    fn visit(site_id: Uuid, date: NaiveDate) -> VisitDay {
        VisitDay {
            site_id,
            date,
            activities: vec![TripActivity::Broyting],
        }
    }

    #[test]
    fn fastpris_og_per_tur_over_terskel_gjennom_sesongen() {
        let kunde = Uuid::new_v4();
        let sted = Uuid::new_v4();
        let uten_avtale = Uuid::new_v4();
        let avtale = Agreement {
            id: Uuid::new_v4(),
            customer_id: kunde,
            customer_name: "Borettslaget Lia".into(),
            name: "Vinter".into(),
            valid_from: Some(d(11, 1)),
            valid_to: Some(d(4, 30)),
            terms: None,
            lines: vec![
                line(PriceKind::Fastpris, 1_500_000, None),
                line(PriceKind::PerTur, 45_000, Some(3)),
                line(PriceKind::PerTime, 90_000, None),
            ],
            archived: false,
        };
        // 2 turer i november, 3 i desember, og én tur på et sted uten avtale.
        let mut visits: Vec<VisitDay> = [d(11, 10), d(11, 20), d(12, 1), d(12, 2), d(12, 3)]
            .into_iter()
            .map(|date| visit(sted, date))
            .collect();
        visits.push(visit(uten_avtale, d(12, 5)));
        let work = vec![WorkDay {
            site_id: sted,
            date: d(12, 2),
            minutes: 50,
            activity: Some(TripActivity::Broyting),
        }];
        let numbers = HashMap::from([(kunde, Some("10042".to_string()))]);
        let sites = HashMap::from([(kunde, vec![sted])]);
        let names = HashMap::from([(sted, "Lia".to_string()), (uten_avtale, "Naboen".to_string())]);
        let agreements = vec![avtale];
        let input = |from, to| Input {
            from,
            to,
            agreements: &agreements,
            customer_numbers: &numbers,
            customer_sites: &sites,
            site_names: &names,
            visits: &visits,
            work: &work,
            jobs: &[],
        };

        // November: fastpris (startdato i perioden), 2 turer er under terskelen på 3.
        let (nov, _) = compute(&input(d(11, 1), d(11, 30)));
        assert_eq!(nov.len(), 1);
        assert_eq!(nov[0].kind, PriceKind::Fastpris);
        assert_eq!(nov[0].customer_number.as_deref(), Some("10042"));

        // Desember: ingen fastpris, sesongen har 5 turer, så 2 over terskelen. 50 min à 900 kr = 750 kr.
        let (des, advarsler) = compute(&input(d(12, 1), d(12, 31)));
        assert_eq!(des.len(), 2, "{des:?}");
        assert_eq!(des[0].kind, PriceKind::PerTur);
        assert_eq!(des[0].quantity, 2.0);
        assert_eq!(des[0].amount_ore, 90_000);
        assert_eq!(des[1].kind, PriceKind::PerTime);
        assert_eq!(des[1].quantity, 0.83);
        assert_eq!(des[1].amount_ore, 75_000);
        assert_eq!(advarsler, vec!["Naboen: 1 tur uten prisavtale".to_string()]);
    }

    #[test]
    fn per_jobb_teller_utforte_jobber_i_perioden() {
        let kunde = Uuid::new_v4();
        let sted = Uuid::new_v4();
        let annet = Uuid::new_v4();
        let agreements = vec![Agreement {
            id: Uuid::new_v4(),
            customer_id: kunde,
            customer_name: "Sameiet Bryggen".into(),
            name: "Sommer".into(),
            valid_from: Some(d(5, 1)),
            valid_to: Some(d(9, 30)),
            terms: None,
            lines: vec![line(PriceKind::PerJobb, 65_000, None)],
            archived: false,
        }];
        // Klipping hver uke i juni på stedet, og én jobb et sted uten avtale.
        let mut jobs: Vec<VisitDay> = [d(6, 2), d(6, 9), d(6, 16), d(6, 23), d(7, 1)]
            .into_iter()
            .map(|date| visit(sted, date))
            .collect();
        jobs.push(visit(annet, d(6, 5)));
        let numbers = HashMap::new();
        let sites = HashMap::from([(kunde, vec![sted])]);
        let names = HashMap::from([(sted, "Bryggen".to_string()), (annet, "Torget".to_string())]);
        let (juni, advarsler) = compute(&Input {
            from: d(6, 1),
            to: d(6, 30),
            agreements: &agreements,
            customer_numbers: &numbers,
            customer_sites: &sites,
            site_names: &names,
            visits: &[],
            work: &[],
            jobs: &jobs,
        });
        assert_eq!(juni.len(), 1);
        assert_eq!(juni[0].kind, PriceKind::PerJobb);
        assert_eq!(juni[0].quantity, 4.0);
        assert_eq!(juni[0].amount_ore, 260_000);
        assert_eq!(advarsler, vec!["Torget: 1 utført jobb uten prisavtale".to_string()]);
    }

    #[test]
    fn stroing_prises_for_seg() {
        use TripActivity::*;
        let kunde = Uuid::new_v4();
        let sted = Uuid::new_v4();
        let mut broyting = line(PriceKind::PerTur, 50_000, None);
        broyting.activity = Some(Broyting);
        let mut stroing = line(PriceKind::PerTur, 30_000, None);
        stroing.activity = Some(Stroing);
        let mut stroing_time = line(PriceKind::PerTime, 60_000, None);
        stroing_time.activity = Some(Stroing);
        let agreements = vec![Agreement {
            id: Uuid::new_v4(),
            customer_id: kunde,
            customer_name: "Lia".into(),
            name: "Vinter".into(),
            valid_from: Some(d(11, 1)),
            valid_to: None,
            terms: None,
            lines: vec![broyting, stroing, stroing_time],
            archived: false,
        }];
        let v = |date, activities: Vec<TripActivity>| VisitDay {
            site_id: sted,
            date,
            activities,
        };
        // To turer med bare brøyting, én med begge, én med bare strøing og én med høvling.
        let visits = vec![
            v(d(12, 1), vec![Broyting]),
            v(d(12, 2), vec![Broyting]),
            v(d(12, 3), vec![Broyting, Stroing]),
            v(d(12, 4), vec![Stroing]),
            v(d(12, 5), vec![Hovling]),
        ];
        let work = vec![
            WorkDay {
                site_id: sted,
                date: d(12, 3),
                minutes: 30,
                activity: Some(Stroing),
            },
            WorkDay {
                site_id: sted,
                date: d(12, 3),
                minutes: 45,
                activity: Some(Broyting),
            },
        ];
        let numbers = HashMap::new();
        let sites = HashMap::from([(kunde, vec![sted])]);
        let names = HashMap::from([(sted, "Lia".to_string())]);
        let (lines, advarsler) = compute(&Input {
            from: d(12, 1),
            to: d(12, 31),
            agreements: &agreements,
            customer_numbers: &numbers,
            customer_sites: &sites,
            site_names: &names,
            visits: &visits,
            work: &work,
            jobs: &[],
        });
        assert_eq!(lines.len(), 3, "{lines:?}");
        assert_eq!((lines[0].quantity, lines[0].amount_ore), (3.0, 150_000));
        assert_eq!(lines[0].description, "Vinter, brøyting per tur");
        assert_eq!((lines[1].quantity, lines[1].amount_ore), (2.0, 60_000));
        assert_eq!(lines[1].description, "Vinter, strøing per tur");
        // Bare de 30 minuttene med strøing.
        assert_eq!((lines[2].quantity, lines[2].amount_ore), (0.5, 30_000));
        assert_eq!(advarsler, vec!["Lia: 1 tur med høvling uten prisavtale".to_string()]);
    }

    #[test]
    fn csv_for_norsk_excel() {
        let basis = InvoiceBasis {
            from: d(12, 1),
            to: d(12, 31),
            lines: vec![InvoiceLine {
                customer_id: Uuid::nil(),
                customer_name: "Lia; borettslag".into(),
                customer_number: None,
                agreement_id: Uuid::nil(),
                agreement_name: "=SUM(A1)".into(),
                site_name: None,
                kind: PriceKind::PerTime,
                description: "Brøyting, per time".into(),
                quantity: 1.5,
                unit: "timer".into(),
                unit_price_ore: 90_000,
                amount_ore: 135_050,
            }],
            total_ore: 135_050,
            warnings: vec![],
        };
        let csv = to_csv(&basis);
        assert!(csv.starts_with('\u{feff}'));
        let rad = csv.lines().nth(1).unwrap();
        assert_eq!(
            rad,
            ";\"Lia; borettslag\";'=SUM(A1);;per_time;Brøyting, per time;1,5;timer;900,00;1350,50;01.12.2026;31.12.2026"
        );
    }
}
