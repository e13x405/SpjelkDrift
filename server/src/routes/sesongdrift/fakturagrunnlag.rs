//! Fakturagrunnlag: hva hver kunde skal faktureres for i en periode, regnet ut fra prisavtalene,
//! turene (besøk på steder) og timene. Leveres per kunde til «Å fakturere», og som linjer i JSON, CSV og PDF
//! som regnskapsføreren kan lese inn (Duett, Tripletex osv.) eller åpne i Excel.
//!
//! Regler:
//! - **Et besøk teller** når det er merket ferdig, av sjåføren eller av lederen etterpå. Kjørte bilen bare forbi,
//!   teller det ikke. Står stedet under «Bør sjekkes», holdes det utenfor til lederen har svart, og vi sier fra.
//!   Kjørte to kolleger samme rute sammen, er det ett besøk.
//! - **Per tur:** antall besøk. Med «etter N turer» telles turer fra avtalens startdato, så terskelen gjelder
//!   hele sesongen selv om det faktureres månedlig.
//! - **Per time:** tiden lederen har godkjent for besøket, ellers godkjente timer på stedet i perioden.
//!   Mangler begge, sier vi fra og foreslår tiden bilen var på stedet.
//! - **Per jobb:** utførte oppgaver i modulen sesongdrift på stedene i perioden (sommerdrift:
//!   gressklipp, feiing og lignende, typisk fra en ukentlig plan i årshjulet).
//! - **Aktivitet:** en linje for per tur eller per time kan gjelde bare én aktivitet (f.eks. strøing).
//!   Da telles bare besøk der sjåføren hadde den aktiviteten, og bare timer med den. Et besøk med
//!   både brøyting og strøing telles på begge linjene.
//! - **Fastpris:** tas med én gang, i perioden som inneholder avtalens startdato. Besøk som dekkes av
//!   fastprisen, vises som inkludert. Fastpris uten startdato tas ikke med, og vi sier fra.
//! - **Mangler pris:** et besøk ingen avtale dekker den dagen, blir aldri 0 kr i stillhet. En pris per tur eller
//!   per time på 0 kr regnes som at prisen mangler.

use std::collections::{BTreeMap, HashMap, HashSet};

use axum::{
    Json,
    extract::{Query, State},
    http::header,
    response::IntoResponse,
};
use chrono::{DateTime, Datelike, Days, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::avtaler::{self, Agreement, AgreementLine};
use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    kinds::{IncludedReason, InvoiceIssueKind, PriceKind, StopCheck, TripActivity},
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

/// Et besøk eller en timeføring bak en fakturalinje.
#[derive(Serialize, ToSchema, Debug, Clone, PartialEq)]
pub struct InvoiceVisit {
    /// Tom for timer som er ført uten tur.
    pub trip_id: Option<Uuid>,
    pub site_id: Uuid,
    pub site_name: String,
    pub at: DateTime<Utc>,
    pub driver: String,
    pub activities: Vec<TripActivity>,
    /// Tiden som faktureres, for linjer per time.
    pub minutes: Option<i64>,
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
    /// Turene bak summen, eldste først. Tom for fastpris og per jobb.
    pub visits: Vec<InvoiceVisit>,
}

/// Besøk som ikke gir en egen sum, fordi avtalen alt dekker dem.
#[derive(Serialize, ToSchema, Debug, Clone, PartialEq)]
pub struct IncludedVisits {
    #[serde(skip)]
    pub customer_id: Uuid,
    pub agreement_id: Uuid,
    pub agreement_name: String,
    pub reason: IncludedReason,
    /// Fastprisen i øre eks. mva. Tom når besøkene er under terskelen.
    pub fixed_price_ore: Option<i64>,
    /// Datoen fastprisen faktureres.
    pub fixed_price_from: Option<NaiveDate>,
    /// Turer som er inkludert, for «etter N turer».
    pub after_visits: Option<i64>,
    /// Turer siden avtalen startet, til og med perioden.
    pub visits_so_far: Option<i64>,
    pub visits: Vec<InvoiceVisit>,
}

/// Noe som må avklares før summen er riktig.
#[derive(Serialize, ToSchema, Debug, Clone, PartialEq)]
pub struct InvoiceIssue {
    pub kind: InvoiceIssueKind,
    /// Hele setningen, til CSV-varsler og PDF.
    pub text: String,
    pub customer_id: Option<Uuid>,
    pub customer_name: Option<String>,
    pub site_id: Option<Uuid>,
    pub site_name: Option<String>,
    pub agreement_id: Option<Uuid>,
    pub agreement_name: Option<String>,
    /// Aktiviteten som mangler pris.
    pub activity: Option<TripActivity>,
    /// Antall turer det gjelder.
    pub visits: i64,
    /// Første dag denne sesongen uten pris.
    pub from: Option<NaiveDate>,
    /// Turen, når det gjelder ett besøk.
    pub trip_id: Option<Uuid>,
    pub at: Option<DateTime<Utc>>,
    pub driver: Option<String>,
    pub check: Option<StopCheck>,
    /// Foreslått tid i minutter. Tom når vi ikke vet den.
    pub minutes: Option<i64>,
    /// Tiden er ført av sjåføren, men ikke godkjent. Ellers er den tiden bilen var på stedet.
    pub minutes_from_driver: bool,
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

/// Et besøk som er merket ferdig, eller som står under «Bør sjekkes».
#[derive(Debug, Clone)]
pub struct Visit {
    pub trip_id: Uuid,
    /// Turen det hjelpes til på, ellers turen selv. To kolleger på samme rute gjør ett besøk.
    pub job_id: Uuid,
    pub site_id: Uuid,
    /// Norsk dato.
    pub date: NaiveDate,
    pub at: DateTime<Utc>,
    pub driver: String,
    /// Tom for turer uten aktivitet.
    pub activities: Vec<TripActivity>,
    /// Satt når lederen må svare før besøket kan telles.
    pub check: Option<StopCheck>,
    /// Turen er avsluttet. Før det venter vi ikke at tiden er klar.
    pub ended: bool,
    /// Tiden sjåføren har ført uten at den er godkjent, og tiden bilen var på stedet.
    pub driver_minutes: Option<i64>,
    pub gps_minutes: Option<i64>,
}

/// Minutter på et sted som er godkjent for fakturering.
#[derive(Debug, Clone)]
pub struct Work {
    pub trip_id: Option<Uuid>,
    pub site_id: Uuid,
    pub date: NaiveDate,
    pub at: DateTime<Utc>,
    pub driver: String,
    pub minutes: i64,
    pub activity: Option<TripActivity>,
}

/// En utført oppgave i sesongdrift.
#[derive(Debug, Clone)]
pub struct Job {
    pub site_id: Uuid,
    pub date: NaiveDate,
}

/// Alt utregningen trenger, hentet fra databasen.
pub struct Input<'a> {
    pub from: NaiveDate,
    pub to: NaiveDate,
    pub agreements: &'a [Agreement],
    /// Navn og kundenummer.
    pub customers: &'a HashMap<Uuid, (String, Option<String>)>,
    /// Navnet på stedet og kunden det hører til.
    pub sites: &'a HashMap<Uuid, (String, Option<Uuid>)>,
    /// Besøk fra tidligste avtalestart, eller sesongstart, til og med `to`. Eldste først.
    pub visits: &'a [Visit],
    /// Godkjent tid i perioden.
    pub work: &'a [Work],
    /// Utførte jobber (oppgaver i sesongdrift) i perioden.
    pub jobs: &'a [Job],
}

#[derive(Debug, Default)]
pub struct Outcome {
    pub lines: Vec<InvoiceLine>,
    pub included: Vec<IncludedVisits>,
    pub issues: Vec<InvoiceIssue>,
}

impl Outcome {
    /// Setningene, uten gjentakelser.
    fn warnings(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for i in &self.issues {
            if !out.contains(&i.text) {
                out.push(i.text.clone());
            }
        }
        out
    }
}

/// Én advarsel per linje. Er det mange, sier vi hvor mange som ikke er med, så feltet ikke fyller hele siden.
fn warning_text(warnings: &[&String]) -> String {
    const MAX: usize = 12;
    let mut lines: Vec<String> = warnings.iter().take(MAX).map(|w| w.to_string()).collect();
    if warnings.len() > MAX {
        lines.push(format!("… og {} til. Se «Å fakturere».", warnings.len() - MAX));
    }
    lines.join("\n")
}

/// Sesongen starter 1. juli, så en vinter aldri deles i to.
fn season_start(d: NaiveDate) -> NaiveDate {
    let year = if d.month() >= 7 { d.year() } else { d.year() - 1 };
    NaiveDate::from_ymd_opt(year, 7, 1).unwrap_or(d)
}

/// Navnet på en avtale som lages underveis, f.eks. «Vinter 2026/27». Sommeren står for seg selv.
pub(super) fn season_name(d: NaiveDate) -> String {
    if (5..=8).contains(&d.month()) {
        return format!("Sommer {}", d.year());
    }
    let year = season_start(d).year();
    format!("Vinter {year}/{:02}", (year + 1) % 100)
}

fn hours(minutes: i64) -> f64 {
    (minutes as f64 / 60.0 * 100.0).round() / 100.0
}

fn trips(n: i64) -> String {
    format!("{n} {}", if n == 1 { "tur" } else { "turer" })
}

impl Agreement {
    pub(super) fn valid_on(&self, d: NaiveDate) -> bool {
        self.valid_from.is_none_or(|f| f <= d) && self.valid_to.is_none_or(|t| t >= d)
    }
}

/// Prisen er fylt ut. Fastpris kan være 0 kr, for det er slik man sier at noe er gratis.
fn has_price(l: &AgreementLine) -> bool {
    l.kind == PriceKind::Fastpris || l.amount_ore > 0
}

impl Input<'_> {
    fn site_name(&self, id: Uuid) -> String {
        self.sites
            .get(&id)
            .map_or_else(|| "Ukjent sted".into(), |s| s.0.clone())
    }

    fn customer_of(&self, site: Uuid) -> Option<Uuid> {
        self.sites.get(&site).and_then(|s| s.1)
    }

    /// Gjelder linjen dette stedet?
    fn at_site(&self, a: &Agreement, l: &AgreementLine, site: Uuid) -> bool {
        match l.site_id {
            Some(s) => s == site,
            None => self.customer_of(site) == Some(a.customer_id),
        }
    }

    /// Prislinjene som gjelder stedet den dagen, for aktiviteten. Uten aktivitet passer bare linjer for alle.
    fn prices(
        &self,
        site: Uuid,
        date: NaiveDate,
        activity: Option<TripActivity>,
    ) -> impl Iterator<Item = (&Agreement, &AgreementLine)> {
        self.agreements
            .iter()
            .filter(move |a| a.valid_on(date))
            .flat_map(|a| a.lines.iter().map(move |l| (a, l)))
            .filter(move |(a, l)| {
                l.kind != PriceKind::PerJobb
                    && has_price(l)
                    && self.at_site(a, l, site)
                    && (l.activity.is_none() || l.activity == activity)
            })
    }

    fn trace(&self, v: &Visit) -> InvoiceVisit {
        InvoiceVisit {
            trip_id: Some(v.trip_id),
            site_id: v.site_id,
            site_name: self.site_name(v.site_id),
            at: v.at,
            driver: v.driver.clone(),
            activities: v.activities.clone(),
            minutes: None,
        }
    }

    fn issue(&self, kind: InvoiceIssueKind, customer: Option<Uuid>, site: Option<Uuid>, text: String) -> InvoiceIssue {
        InvoiceIssue {
            kind,
            text,
            customer_id: customer,
            customer_name: customer.and_then(|c| self.customers.get(&c)).map(|c| c.0.clone()),
            site_id: site,
            site_name: site.map(|s| self.site_name(s)),
            agreement_id: None,
            agreement_name: None,
            activity: None,
            visits: 0,
            from: None,
            trip_id: None,
            at: None,
            driver: None,
            check: None,
            minutes: None,
            minutes_from_driver: false,
        }
    }
}

/// Aktivitetene til besøket, eller én tom når turen ikke har noen.
fn activities_of(v: &Visit) -> Vec<Option<TripActivity>> {
    if v.activities.is_empty() {
        vec![None]
    } else {
        v.activities.iter().copied().map(Some).collect()
    }
}

/// Regner ut fakturagrunnlaget. Ren funksjon, så reglene kan testes uten database.
pub fn compute(input: &Input) -> Outcome {
    let mut out = Outcome::default();
    let in_period = |d: NaiveDate| d >= input.from && d <= input.to;
    // Besøkene som teller. Kjørte to sammen, teller det første av dem.
    let mut seen = HashSet::new();
    let counted: Vec<&Visit> = input
        .visits
        .iter()
        .filter(|v| v.date <= input.to && v.check.is_none() && seen.insert((v.job_id, v.site_id)))
        .collect();
    // Besøk som har fått en egen sum, og besøk under en terskel.
    let mut charged: HashSet<(Uuid, Uuid)> = HashSet::new();

    for a in input.agreements {
        // Avtalens del av perioden.
        let start = a.valid_from.map_or(input.from, |d| d.max(input.from));
        let end = a.valid_to.map_or(input.to, |d| d.min(input.to));
        if start > end {
            continue;
        }
        for l in &a.lines {
            let matches =
                |v: &Visit| input.at_site(a, l, v.site_id) && l.activity.is_none_or(|x| v.activities.contains(&x));
            // «strøing » foran «per tur» når linjen gjelder én aktivitet.
            let tag = l.activity.map(|a| format!("{} ", a.label())).unwrap_or_default();
            let base = |description: String, quantity: f64, unit: &str, amount_ore: i64, visits| InvoiceLine {
                customer_id: a.customer_id,
                customer_name: a.customer_name.clone(),
                customer_number: input.customers.get(&a.customer_id).and_then(|c| c.1.clone()),
                agreement_id: a.id,
                agreement_name: a.name.clone(),
                site_name: l.site_id.map(|s| input.site_name(s)),
                kind: l.kind,
                description,
                quantity,
                unit: unit.to_string(),
                unit_price_ore: l.amount_ore,
                amount_ore,
                visits,
            };
            let what = l.note.clone().unwrap_or_else(|| a.name.clone());
            match l.kind {
                PriceKind::Fastpris => match a.valid_from {
                    Some(d) if in_period(d) => {
                        out.lines
                            .push(base(format!("{what}, fastpris"), 1.0, "stk", l.amount_ore, vec![]));
                    }
                    Some(_) => {}
                    None => {
                        let mut issue = input.issue(
                            InvoiceIssueKind::ManglerStartdato,
                            Some(a.customer_id),
                            l.site_id,
                            format!(
                                "{}: avtalen «{}» har fastpris uten startdato og er ikke tatt med",
                                a.customer_name, a.name
                            ),
                        );
                        issue.agreement_id = Some(a.id);
                        issue.agreement_name = Some(a.name.clone());
                        out.issues.push(issue);
                    }
                },
                PriceKind::PerTur if l.amount_ore == 0 => {}
                PriceKind::PerTur => {
                    let limit = l.after_visits.unwrap_or(0).max(0) as usize;
                    // Terskelen gjelder fra avtalens start, ikke bare denne perioden.
                    let season = a.valid_from.unwrap_or_else(|| season_start(input.from));
                    let since = if limit > 0 { season.min(start) } else { start };
                    let all: Vec<&&Visit> = counted
                        .iter()
                        .filter(|v| v.date >= since && v.date <= end && matches(v))
                        .collect();
                    let (under, over) = all.split_at(limit.min(all.len()));
                    let over: Vec<&&&Visit> = over.iter().filter(|v| v.date >= start).collect();
                    charged.extend(over.iter().map(|v| (v.trip_id, v.site_id)));
                    let n = over.len() as i64;
                    if n > 0 {
                        let description = if limit > 0 {
                            format!("{what}, {tag}turer over {limit} ({} turer i sesongen)", all.len())
                        } else {
                            format!("{what}, {tag}per tur")
                        };
                        let visits = over.iter().map(|v| input.trace(v)).collect();
                        out.lines
                            .push(base(description, n as f64, "stk", n * l.amount_ore, visits));
                    }
                    let under: Vec<InvoiceVisit> = under
                        .iter()
                        .filter(|v| v.date >= start)
                        .map(|v| input.trace(v))
                        .collect();
                    if !under.is_empty() {
                        out.included.push(IncludedVisits {
                            customer_id: a.customer_id,
                            agreement_id: a.id,
                            agreement_name: a.name.clone(),
                            reason: IncludedReason::UnderTerskel,
                            fixed_price_ore: None,
                            fixed_price_from: None,
                            after_visits: Some(limit as i64),
                            visits_so_far: Some(all.len() as i64),
                            visits: under,
                        });
                    }
                }
                PriceKind::PerJobb => {
                    let n = input
                        .jobs
                        .iter()
                        .filter(|j| input.at_site(a, l, j.site_id) && j.date >= start && j.date <= end)
                        .count() as i64;
                    if n > 0 {
                        out.lines.push(base(
                            format!("{what}, per jobb"),
                            n as f64,
                            "stk",
                            n * l.amount_ore,
                            vec![],
                        ));
                    }
                }
                PriceKind::PerTime if l.amount_ore == 0 => {}
                PriceKind::PerTime => {
                    let work: Vec<&Work> = input
                        .work
                        .iter()
                        .filter(|w| input.at_site(a, l, w.site_id) && w.date >= start && w.date <= end)
                        .filter(|w| l.activity.is_none_or(|a| w.activity == Some(a)))
                        .collect();
                    charged.extend(work.iter().filter_map(|w| Some((w.trip_id?, w.site_id))));
                    let minutes: i64 = work.iter().map(|w| w.minutes).sum();
                    if minutes > 0 {
                        let amount = ((minutes * l.amount_ore) as f64 / 60.0).round() as i64;
                        let visits = work
                            .iter()
                            .map(|w| InvoiceVisit {
                                trip_id: w.trip_id,
                                site_id: w.site_id,
                                site_name: input.site_name(w.site_id),
                                at: w.at,
                                driver: w.driver.clone(),
                                activities: w.activity.into_iter().collect(),
                                minutes: Some(w.minutes),
                            })
                            .collect();
                        out.lines.push(base(
                            format!("{what}, {tag}per time"),
                            hours(minutes),
                            "timer",
                            amount,
                            visits,
                        ));
                    }
                }
            }
        }
    }

    fixed_price(input, &counted, &charged, &mut out);
    missing_prices(input, &counted, &mut out);
    visit_issues(input, &mut out);
    double_prices(input, &counted, &mut out);
    out
}

/// Besøk uten egen sum, som fastprisen dekker.
fn fixed_price(input: &Input, counted: &[&Visit], charged: &HashSet<(Uuid, Uuid)>, out: &mut Outcome) {
    let under: HashSet<(Option<Uuid>, Uuid)> = out
        .included
        .iter()
        .flat_map(|i| i.visits.iter().map(|v| (v.trip_id, v.site_id)))
        .collect();
    let mut groups: Vec<IncludedVisits> = Vec::new();
    for v in counted.iter().filter(|v| v.date >= input.from) {
        if charged.contains(&(v.trip_id, v.site_id)) || under.contains(&(Some(v.trip_id), v.site_id)) {
            continue;
        }
        // Dekkes bare noe av besøket av fastprisen, sier de andre reglene fra om resten.
        let Some((a, l)) = activities_of(v)
            .into_iter()
            .flat_map(|x| input.prices(v.site_id, v.date, x))
            .find(|(_, l)| l.kind == PriceKind::Fastpris)
        else {
            continue;
        };
        let visit = input.trace(v);
        match groups
            .iter_mut()
            .find(|g| g.agreement_id == a.id && g.fixed_price_ore == Some(l.amount_ore))
        {
            Some(g) => g.visits.push(visit),
            None => groups.push(IncludedVisits {
                customer_id: a.customer_id,
                agreement_id: a.id,
                agreement_name: a.name.clone(),
                reason: IncludedReason::Fastpris,
                fixed_price_ore: Some(l.amount_ore),
                fixed_price_from: a.valid_from,
                after_visits: None,
                visits_so_far: None,
                visits: vec![visit],
            }),
        }
    }
    out.included.extend(groups);
}

/// Turer, timer og jobber som ingen avtale dekker, så ingenting faller mellom stolene.
/// Har stedet avtale, men ikke for aktiviteten (f.eks. strøing), sier vi hvilken.
fn missing_prices(input: &Input, counted: &[&Visit], out: &mut Outcome) {
    #[derive(Default)]
    struct Missing {
        from: Option<NaiveDate>,
        visits: i64,
        minutes: i64,
        /// Stedet har en annen pris som gjaldt den dagen.
        partly: bool,
    }
    let mut missing: BTreeMap<(String, Uuid, Option<TripActivity>), Missing> = BTreeMap::new();
    for v in counted {
        for x in activities_of(v) {
            if input.prices(v.site_id, v.date, x).next().is_some() {
                continue;
            }
            let m = missing.entry((input.site_name(v.site_id), v.site_id, x)).or_default();
            m.from = Some(m.from.map_or(v.date, |d| d.min(v.date)));
            if v.date >= input.from {
                m.visits += 1;
                m.partly |= input.agreements.iter().any(|a| {
                    a.valid_on(v.date)
                        && a.lines
                            .iter()
                            .any(|l| l.kind != PriceKind::PerJobb && has_price(l) && input.at_site(a, l, v.site_id))
                });
            }
        }
    }
    // Timer som er ført for hånd, uten noe besøk.
    for w in input.work {
        let has_visit = counted
            .iter()
            .any(|v| Some(v.trip_id) == w.trip_id && v.site_id == w.site_id);
        if !has_visit && input.prices(w.site_id, w.date, w.activity).next().is_none() {
            let m = missing
                .entry((input.site_name(w.site_id), w.site_id, w.activity))
                .or_default();
            m.from = Some(m.from.map_or(w.date, |d| d.min(w.date)));
            m.minutes += w.minutes;
        }
    }
    for ((name, site, activity), m) in missing {
        // Bare noe tidligere i sesongen: det hører til den perioden.
        if m.visits == 0 && m.minutes == 0 {
            continue;
        }
        let what = if m.visits > 0 {
            trips(m.visits)
        } else {
            format!("{} min", m.minutes)
        };
        let customer = input.customer_of(site);
        let text = match (customer, activity.filter(|_| m.partly)) {
            (None, _) => format!("{name}: {what} på et sted uten kunde"),
            (_, Some(a)) => format!("{name}: {what} med {} uten prisavtale", a.label()),
            (_, None) => format!("{name}: {what} uten prisavtale"),
        };
        let kind = if customer.is_none() {
            InvoiceIssueKind::UtenKunde
        } else {
            InvoiceIssueKind::ManglerPris
        };
        let mut issue = input.issue(kind, customer, Some(site), text);
        issue.activity = activity;
        issue.visits = m.visits;
        issue.from = m.from;
        issue.minutes = (m.visits == 0).then_some(m.minutes);
        out.issues.push(issue);
    }

    same_start(input, &mut out.issues);

    let mut jobs: BTreeMap<(String, Uuid), i64> = BTreeMap::new();
    for j in input.jobs.iter().filter(|j| j.date >= input.from && j.date <= input.to) {
        let covered = input.agreements.iter().any(|a| {
            a.valid_on(j.date)
                && a.lines.iter().any(|l| {
                    matches!(l.kind, PriceKind::PerJobb | PriceKind::Fastpris) && input.at_site(a, l, j.site_id)
                })
        });
        if !covered {
            *jobs.entry((input.site_name(j.site_id), j.site_id)).or_default() += 1;
        }
    }
    for ((name, site), n) in jobs {
        let what = if n == 1 { "utført jobb" } else { "utførte jobber" };
        let text = format!("{name}: {n} {what} uten prisavtale");
        out.issues.push(input.issue(
            InvoiceIssueKind::JobbUtenPris,
            input.customer_of(site),
            Some(site),
            text,
        ));
    }
}

/// Mangler flere steder hos samme kunde en avtale, begynner prisen samme dag for alle. Ellers ville den første
/// prisen laget en avtale som startet for sent for den neste.
fn same_start(input: &Input, issues: &mut [InvoiceIssue]) {
    let starts: Vec<(Option<Uuid>, Option<NaiveDate>)> = issues
        .iter()
        .filter(|i| i.kind == InvoiceIssueKind::ManglerPris)
        .map(|i| (i.customer_id, i.from))
        .collect();
    for i in issues.iter_mut().filter(|i| i.kind == InvoiceIssueKind::ManglerPris) {
        let first = starts.iter().filter(|s| s.0 == i.customer_id).filter_map(|s| s.1).min();
        let (Some(first), Some(own)) = (first, i.from) else {
            continue;
        };
        // Bare når kunden ikke har noen avtale i mellomtiden.
        let any = input.agreements.iter().any(|a| {
            Some(a.customer_id) == i.customer_id
                && a.valid_from.is_none_or(|d| d <= own)
                && a.valid_to.is_none_or(|d| d >= first)
        });
        if !any {
            i.from = Some(first);
        }
    }
}

/// Besøk lederen må svare på: ble det kjørt, og hvor lang tid tok det?
fn visit_issues(input: &Input, out: &mut Outcome) {
    for v in input
        .visits
        .iter()
        .filter(|v| v.date >= input.from && v.date <= input.to)
    {
        let name = input.site_name(v.site_id);
        let day = v.date.format("%d.%m.");
        let mut issue = if v.check.is_some() {
            input.issue(
                InvoiceIssueKind::BorSjekkes,
                input.customer_of(v.site_id),
                Some(v.site_id),
                format!("{name}: turen {day} bør sjekkes og er ikke tatt med"),
            )
        } else {
            // Priset per time, men ingen godkjent tid. Tiden kan gjelde en annen aktivitet enn prisen.
            let missing = v.ended
                && activities_of(v)
                    .into_iter()
                    .flat_map(|x| input.prices(v.site_id, v.date, x))
                    .filter(|(_, l)| l.kind == PriceKind::PerTime)
                    .any(|(_, l)| {
                        !input.work.iter().any(|w| {
                            w.trip_id == Some(v.trip_id)
                                && w.site_id == v.site_id
                                && (l.activity.is_none() || l.activity == w.activity)
                        })
                    });
            if !missing {
                continue;
            }
            let mut i = input.issue(
                InvoiceIssueKind::ManglerTid,
                input.customer_of(v.site_id),
                Some(v.site_id),
                format!("{name}: tiden på turen {day} er ikke godkjent og er ikke tatt med"),
            );
            i.minutes = v.driver_minutes.or(v.gps_minutes);
            i.minutes_from_driver = v.driver_minutes.is_some();
            i
        };
        issue.visits = 1;
        issue.trip_id = Some(v.trip_id);
        issue.at = Some(v.at);
        issue.driver = Some(v.driver.clone());
        issue.check = v.check;
        issue.activity = v.activities.first().copied();
        out.issues.push(issue);
    }
}

/// Samme besøk priset to ganger på samme måte. Det kan være meningen, så summen står, men lederen får vite det.
fn double_prices(input: &Input, counted: &[&Visit], out: &mut Outcome) {
    let mut double: BTreeMap<(String, Uuid), i64> = BTreeMap::new();
    for v in counted.iter().filter(|v| v.date >= input.from) {
        let twice = activities_of(v).into_iter().any(|x| {
            [PriceKind::PerTur, PriceKind::PerTime]
                .iter()
                .any(|k| input.prices(v.site_id, v.date, x).filter(|(_, l)| l.kind == *k).count() > 1)
        });
        if twice {
            *double.entry((input.site_name(v.site_id), v.site_id)).or_default() += 1;
        }
    }
    for ((name, site), n) in double {
        let text = format!("{name}: to priser gjelder for {}, og begge er tatt med", trips(n));
        let mut issue = input.issue(InvoiceIssueKind::ToPriser, input.customer_of(site), Some(site), text);
        issue.visits = n;
        out.issues.push(issue);
    }
}

/// Alt til utregningen, hentet for perioden.
pub(super) struct Loaded {
    pub agreements: Vec<Agreement>,
    pub customers: HashMap<Uuid, (String, Option<String>)>,
    pub sites: HashMap<Uuid, (String, Option<Uuid>)>,
    pub visits: Vec<Visit>,
    pub work: Vec<Work>,
    pub jobs: Vec<Job>,
    /// Timeføringer i perioden som ikke er godkjent.
    pub unapproved: i64,
    /// Turer i perioden som ikke er avsluttet.
    pub ongoing: i64,
}

impl Loaded {
    pub fn input(&self, q: &PeriodQuery) -> Input<'_> {
        Input {
            from: q.fra,
            to: q.til,
            agreements: &self.agreements,
            customers: &self.customers,
            sites: &self.sites,
            visits: &self.visits,
            work: &self.work,
            jobs: &self.jobs,
        }
    }
}

pub(super) async fn load(state: &AppState, ctx: &OrgContext, q: &PeriodQuery) -> AppResult<Loaded> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    if q.til < q.fra {
        return Err(AppError::BadRequest("Til-dato er før fra-dato".into()));
    }
    if (q.til - q.fra).num_days() > 400 {
        return Err(AppError::BadRequest("Perioden kan være høyst ett år".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let season = season_start(q.fra);
    // Avtaler som er gått ut tidligere i sesongen, må med for å vite når prisen begynte å mangle.
    let agreements: Vec<Agreement> = avtaler::fetch(&mut tx, None, None, false)
        .await?
        .into_iter()
        .filter(|a| a.valid_from.is_none_or(|d| d <= q.til) && a.valid_to.is_none_or(|d| d >= season))
        .collect();
    let first = agreements
        .iter()
        .filter_map(|a| a.valid_from)
        .min()
        .unwrap_or(season)
        .min(season);

    let sites = sqlx::query!("SELECT id, name, customer_id FROM sites")
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(|r| (r.id, (r.name, r.customer_id)))
        .collect();
    let customers = sqlx::query!("SELECT id, name, customer_number FROM customers")
        .fetch_all(&mut *tx)
        .await?
        .into_iter()
        .map(|r| (r.id, (r.name, r.customer_number)))
        .collect();

    let rows = sqlx::query!(
        r#"SELECT v.site_id, v.trip_id, v.arrived_at, v.left_at, v.status, v.status_at, v.resolved_at, v.billed_minutes,
                  COALESCE(t.helps_trip_id, t.id) AS "job_id!", u.name AS driver, (t.ended_at IS NOT NULL) AS "ended!",
                  COALESCE(v.arrived_at, v.status_at, t.started_at) AS "at!",
                  (COALESCE(v.arrived_at, v.status_at, t.started_at) AT TIME ZONE 'Europe/Oslo')::date AS "date!"
             FROM site_visits v
             JOIN trips t ON t.id = v.trip_id
             JOIN users u ON u.id = t.user_id
            WHERE (v.status = 'ferdig' OR (v.status IS NULL AND v.arrived_at IS NOT NULL AND t.ended_at IS NOT NULL))
              AND (COALESCE(v.arrived_at, v.status_at, t.started_at) AT TIME ZONE 'Europe/Oslo')::date
                  BETWEEN $1 AND $2
            ORDER BY "at!", v.trip_id, v.site_id"#,
        first,
        q.til,
    )
    .fetch_all(&mut *tx)
    .await?;
    let trip_ids: Vec<Uuid> = rows
        .iter()
        .map(|r| r.trip_id)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let spans = super::aktivitet::load(&mut tx, &trip_ids).await?;
    let mut checks = super::sjekk::load(&mut tx, &trip_ids).await?;

    // Timene i perioden. Godkjente telles, resten er bare et forslag.
    let mut work: Vec<Work> = Vec::new();
    let mut waiting: HashMap<(Uuid, Uuid), i64> = HashMap::new();
    let mut unapproved = 0;
    for r in sqlx::query!(
        r#"SELECT e.trip_id, e.site_id, e.started_at, e.status, e.activity, u.name AS driver,
                  (e.started_at AT TIME ZONE 'Europe/Oslo')::date AS "date!",
                  round(extract(epoch FROM e.ended_at - e.started_at) / 60)::bigint AS "minutes!"
             FROM time_entries e JOIN users u ON u.id = e.user_id
            WHERE (e.started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2
            ORDER BY e.started_at"#,
        q.fra.checked_sub_days(Days::new(1)).unwrap_or(q.fra),
        q.til,
    )
    .fetch_all(&mut *tx)
    .await?
    {
        let in_period = r.date >= q.fra;
        if r.status != "godkjent" {
            unapproved += i64::from(in_period);
            if let (Some(t), Some(s)) = (r.trip_id, r.site_id) {
                *waiting.entry((t, s)).or_default() += r.minutes;
            }
        } else if let Some(site_id) = r.site_id {
            work.push(Work {
                trip_id: r.trip_id,
                site_id,
                date: r.date,
                at: r.started_at,
                driver: r.driver,
                minutes: r.minutes,
                activity: r.activity.as_deref().map(TripActivity::from_db).transpose()?,
            });
        }
    }

    let mut visits: Vec<Visit> = Vec::with_capacity(rows.len());
    for r in rows {
        let key = (r.trip_id, r.site_id);
        let check = checks.remove(&key).filter(|c| *c != StopCheck::GpsMangler);
        // Ikke markert, og ikke noe å sjekke: bilen kjørte bare forbi, eller en kollega tok stedet.
        if r.status.is_none() && check.is_none() {
            continue;
        }
        let s = spans.get(&r.trip_id).map(Vec::as_slice).unwrap_or_default();
        let activities = match (r.arrived_at, r.left_at, r.status_at) {
            (Some(a), Some(l), _) => super::aktivitet::between(s, a, l),
            (_, _, Some(t)) => super::aktivitet::at(s, t).into_iter().collect(),
            _ => super::aktivitet::at(s, r.at).into_iter().collect(),
        };
        // Tiden hører til dagen besøket ble regnet på, også når turen gikk over midnatt.
        for w in work
            .iter_mut()
            .filter(|w| (w.trip_id, w.site_id) == (Some(key.0), key.1))
        {
            w.date = r.date;
            w.activity = w.activity.or(activities.first().copied());
        }
        // Lederens tid gjelder foran timene til sjåføren.
        if let Some(minutes) = r.billed_minutes
            && check.is_none()
        {
            work.retain(|w| (w.trip_id, w.site_id) != (Some(key.0), key.1));
            work.push(Work {
                trip_id: Some(r.trip_id),
                site_id: r.site_id,
                date: r.date,
                at: r.at,
                driver: r.driver.clone(),
                minutes: minutes.into(),
                activity: activities.first().copied(),
            });
        }
        visits.push(Visit {
            trip_id: r.trip_id,
            job_id: r.job_id,
            site_id: r.site_id,
            date: r.date,
            at: r.at,
            driver: r.driver,
            activities,
            check,
            ended: r.ended,
            driver_minutes: waiting.get(&key).copied(),
            gps_minutes: r
                .arrived_at
                .zip(r.left_at)
                .map(|(a, l)| ((l - a).num_seconds() as f64 / 60.0).round() as i64)
                .filter(|m| *m > 0),
        });
    }
    work.retain(|w| w.date >= q.fra && w.date <= q.til);
    work.sort_by_key(|w| w.at);

    let jobs: Vec<Job> = sqlx::query!(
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
    .map(|r| Job {
        site_id: r.site_id,
        date: r.date,
    })
    .collect();
    let ongoing = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM trips
            WHERE ended_at IS NULL AND (started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2"#,
        q.fra.checked_sub_days(Days::new(1)).unwrap_or(q.fra),
        q.til,
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Loaded {
        agreements,
        customers,
        sites,
        visits,
        work,
        jobs,
        unapproved,
        ongoing,
    })
}

async fn build(state: &AppState, ctx: &OrgContext, q: &PeriodQuery) -> AppResult<InvoiceBasis> {
    let loaded = load(state, ctx, q).await?;
    let result = compute(&loaded.input(q));
    let mut warnings = result.warnings();
    if loaded.unapproved > 0 {
        warnings.push(format!(
            "{} timeføringer i perioden er ikke godkjent og er ikke tatt med",
            loaded.unapproved
        ));
    }
    if loaded.ongoing > 0 {
        warnings.push(format!(
            "{} pågår fortsatt, så tallene kan endre seg",
            trips(loaded.ongoing)
        ));
    }
    Ok(InvoiceBasis {
        from: q.fra,
        to: q.til,
        total_ore: result.lines.iter().map(|l| l.amount_ore).sum(),
        lines: result.lines,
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
            &warning_text(&warnings),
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
    use TripActivity::*;

    fn d(m: u32, day: u32) -> NaiveDate {
        let y = if m >= 7 { 2026 } else { 2027 };
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    /// En kunde med ett sted (Lia), og et sted som hører til en annen kunde uten avtale (Naboen).
    struct Case {
        kunde: Uuid,
        sted: Uuid,
        nabo: Uuid,
        agreements: Vec<Agreement>,
        customers: HashMap<Uuid, (String, Option<String>)>,
        sites: HashMap<Uuid, (String, Option<Uuid>)>,
        visits: Vec<Visit>,
        work: Vec<Work>,
        jobs: Vec<Job>,
    }

    fn line(kind: PriceKind, amount_ore: i64) -> AgreementLine {
        AgreementLine {
            kind,
            amount_ore,
            site_id: None,
            after_visits: None,
            note: None,
            activity: None,
        }
    }

    impl Case {
        fn new(from: Option<NaiveDate>, to: Option<NaiveDate>, lines: Vec<AgreementLine>) -> Self {
            let [kunde, annen, sted, nabo] = [(); 4].map(|()| Uuid::new_v4());
            let mut c = Case {
                kunde,
                sted,
                nabo,
                agreements: vec![],
                customers: HashMap::from([
                    (kunde, ("Borettslaget Lia".into(), Some("10042".into()))),
                    (annen, ("Naboen AS".into(), None)),
                ]),
                sites: HashMap::from([
                    (sted, ("Lia".into(), Some(kunde))),
                    (nabo, ("Naboen".into(), Some(annen))),
                ]),
                visits: vec![],
                work: vec![],
                jobs: vec![],
            };
            c.avtale(from, to, lines);
            c
        }

        fn avtale(&mut self, from: Option<NaiveDate>, to: Option<NaiveDate>, lines: Vec<AgreementLine>) {
            self.agreements.push(Agreement {
                id: Uuid::new_v4(),
                customer_id: self.kunde,
                customer_name: "Borettslaget Lia".into(),
                name: "Vinter".into(),
                valid_from: from,
                valid_to: to,
                terms: None,
                lines,
                archived: false,
            });
        }

        fn tur(&mut self, site_id: Uuid, date: NaiveDate, activities: &[TripActivity]) -> &mut Visit {
            let trip_id = Uuid::new_v4();
            self.visits.push(Visit {
                trip_id,
                job_id: trip_id,
                site_id,
                date,
                at: date.and_hms_opt(4, 0, 0).unwrap().and_utc(),
                driver: "Ola".into(),
                activities: activities.to_vec(),
                check: None,
                ended: true,
                driver_minutes: None,
                gps_minutes: Some(14),
            });
            self.visits.last_mut().unwrap()
        }

        /// Godkjent tid på det siste besøket.
        fn tid(&mut self, minutes: i64, activity: TripActivity) {
            let v = self.visits.last().unwrap();
            self.work.push(Work {
                trip_id: Some(v.trip_id),
                site_id: v.site_id,
                date: v.date,
                at: v.at,
                driver: v.driver.clone(),
                minutes,
                activity: Some(activity),
            });
        }

        fn regn(&self, from: NaiveDate, to: NaiveDate) -> Outcome {
            compute(&Input {
                from,
                to,
                agreements: &self.agreements,
                customers: &self.customers,
                sites: &self.sites,
                visits: &self.visits,
                work: &self.work,
                jobs: &self.jobs,
            })
        }
    }

    fn sum(o: &Outcome) -> i64 {
        o.lines.iter().map(|l| l.amount_ore).sum()
    }

    fn slag(o: &Outcome) -> Vec<InvoiceIssueKind> {
        o.issues.iter().map(|i| i.kind).collect()
    }

    #[test]
    fn blanding_av_fastpris_terskel_og_time_gjennom_sesongen() {
        let mut per_tur = line(PriceKind::PerTur, 45_000);
        per_tur.after_visits = Some(3);
        let mut c = Case::new(
            Some(d(11, 1)),
            Some(d(4, 30)),
            vec![
                line(PriceKind::Fastpris, 1_500_000),
                per_tur,
                line(PriceKind::PerTime, 90_000),
            ],
        );
        // 2 turer i november, 3 i desember, og én tur på et sted uten avtale.
        for (dato, min) in [
            (d(11, 10), 10),
            (d(11, 20), 10),
            (d(12, 1), 10),
            (d(12, 2), 20),
            (d(12, 3), 20),
        ] {
            c.tur(c.sted, dato, &[Broyting]);
            // Som i databasen: bare timene i perioden er med.
            if dato >= d(12, 1) {
                c.tid(min, Broyting);
            }
        }
        c.tur(c.nabo, d(12, 5), &[Broyting]);

        // November: fastpris (startdato i perioden). De 2 turene er under terskelen, og mangler godkjent tid.
        let nov = c.regn(d(11, 1), d(11, 30));
        assert_eq!(nov.lines.len(), 1);
        assert_eq!(nov.lines[0].kind, PriceKind::Fastpris);
        assert_eq!(nov.lines[0].customer_number.as_deref(), Some("10042"));
        assert_eq!(nov.included.len(), 1);
        assert_eq!(nov.included[0].reason, IncludedReason::UnderTerskel);
        assert_eq!(
            (nov.included[0].after_visits, nov.included[0].visits_so_far),
            (Some(3), Some(2))
        );
        assert_eq!(slag(&nov), vec![InvoiceIssueKind::ManglerTid; 2]);
        assert_eq!(nov.issues[0].minutes, Some(14));

        // Desember: ingen fastpris, sesongen har 5 turer, så 2 over terskelen. 50 min à 900 kr = 750 kr.
        let des = c.regn(d(12, 1), d(12, 31));
        assert_eq!(des.lines.len(), 2, "{des:?}");
        assert_eq!(des.lines[0].kind, PriceKind::PerTur);
        assert_eq!((des.lines[0].quantity, des.lines[0].amount_ore), (2.0, 90_000));
        // Bak summen står akkurat de to siste turene.
        let bak: Vec<_> = des.lines[0].visits.iter().map(|v| v.at.date_naive()).collect();
        assert_eq!(bak, vec![d(12, 2), d(12, 3)]);
        assert_eq!(des.lines[1].kind, PriceKind::PerTime);
        assert_eq!((des.lines[1].quantity, des.lines[1].amount_ore), (0.83, 75_000));
        assert_eq!(des.lines[1].visits.len(), 3);
        assert_eq!(des.warnings(), vec!["Naboen: 1 tur uten prisavtale".to_string()]);
    }

    #[test]
    fn delt_i_snofall_blir_summen_den_samme_som_for_maneden() {
        let mut per_tur = line(PriceKind::PerTur, 45_000);
        per_tur.after_visits = Some(2);
        let mut c = Case::new(Some(d(11, 1)), None, vec![line(PriceKind::Fastpris, 500_000), per_tur]);
        for dag in [3, 4, 10, 11, 20] {
            c.tur(c.sted, d(12, dag), &[Broyting]);
        }
        let deler = [(1, 5), (6, 15), (16, 31)].map(|(a, b)| sum(&c.regn(d(12, a), d(12, b))));
        assert_eq!(deler, [0, 90_000, 45_000]);
        assert_eq!(sum(&c.regn(d(12, 1), d(12, 31))), 135_000);
    }

    #[test]
    fn fastpris_dekker_turene_og_sier_naar_den_faktureres() {
        let mut c = Case::new(Some(d(11, 1)), None, vec![line(PriceKind::Fastpris, 1_500_000)]);
        c.tur(c.sted, d(12, 2), &[Stroing]);
        let o = c.regn(d(12, 1), d(12, 31));
        assert!(o.lines.is_empty() && o.issues.is_empty(), "{o:?}");
        assert_eq!(o.included[0].reason, IncludedReason::Fastpris);
        assert_eq!(o.included[0].fixed_price_ore, Some(1_500_000));
        assert_eq!(o.included[0].fixed_price_from, Some(d(11, 1)));
        assert_eq!(o.included[0].visits.len(), 1);

        // Uten startdato vet vi ikke når den skal faktureres. Da sier vi fra.
        c.agreements[0].valid_from = None;
        assert_eq!(
            slag(&c.regn(d(12, 1), d(12, 31))),
            vec![InvoiceIssueKind::ManglerStartdato]
        );
    }

    #[test]
    fn avtale_som_er_gatt_ut_gir_manglende_pris() {
        let mut c = Case::new(Some(d(11, 1)), Some(d(12, 10)), vec![line(PriceKind::PerTur, 50_000)]);
        for dag in [5, 12, 20] {
            c.tur(c.sted, d(12, dag), &[Broyting]);
        }
        let o = c.regn(d(12, 15), d(12, 31));
        assert!(o.lines.is_empty());
        assert_eq!(slag(&o), vec![InvoiceIssueKind::ManglerPris]);
        // Bare turen i perioden telles, men prisen har manglet siden 12. desember.
        assert_eq!((o.issues[0].visits, o.issues[0].from), (1, Some(d(12, 12))));
    }

    #[test]
    fn to_steder_uten_avtale_faar_pris_fra_samme_dag() {
        let mut c = Case::new(Some(d(11, 1)), Some(d(11, 30)), vec![line(PriceKind::PerTur, 50_000)]);
        let to = Uuid::new_v4();
        c.sites.insert(to, ("Lia garasje".into(), Some(c.kunde)));
        c.tur(c.sted, d(12, 5), &[Broyting]);
        c.tur(to, d(12, 9), &[Broyting]);
        let o = c.regn(d(12, 1), d(12, 31));
        assert_eq!(
            o.issues.iter().map(|i| i.from).collect::<Vec<_>>(),
            vec![Some(d(12, 5)); 2]
        );
    }

    #[test]
    fn null_kroner_er_en_pris_som_mangler() {
        let mut c = Case::new(Some(d(11, 1)), None, vec![line(PriceKind::PerTur, 0)]);
        c.tur(c.sted, d(12, 2), &[Broyting]);
        let o = c.regn(d(12, 1), d(12, 31));
        assert!(o.lines.is_empty());
        assert_eq!(slag(&o), vec![InvoiceIssueKind::ManglerPris]);
    }

    #[test]
    fn det_som_bor_sjekkes_holdes_utenfor_og_sies_fra_om() {
        let mut c = Case::new(Some(d(11, 1)), None, vec![line(PriceKind::PerTur, 50_000)]);
        c.tur(c.sted, d(12, 2), &[Broyting]);
        c.tur(c.sted, d(12, 3), &[Broyting]).check = Some(StopCheck::IkkeSett);
        let o = c.regn(d(12, 1), d(12, 31));
        assert_eq!(sum(&o), 50_000);
        assert_eq!(slag(&o), vec![InvoiceIssueKind::BorSjekkes]);
        assert_eq!(o.issues[0].check, Some(StopCheck::IkkeSett));
    }

    #[test]
    fn to_kolleger_paa_samme_rute_er_ett_besok() {
        let mut c = Case::new(Some(d(11, 1)), None, vec![line(PriceKind::PerTur, 50_000)]);
        let vert = c.tur(c.sted, d(12, 2), &[Broyting]).trip_id;
        c.tur(c.sted, d(12, 2), &[Broyting]).job_id = vert;
        assert_eq!(sum(&c.regn(d(12, 1), d(12, 31))), 50_000);
        // En ny tur samme dag er et nytt besøk.
        c.tur(c.sted, d(12, 2), &[Broyting]);
        assert_eq!(sum(&c.regn(d(12, 1), d(12, 31))), 100_000);
    }

    #[test]
    fn to_like_priser_paa_samme_sted_sies_fra_om() {
        let mut c = Case::new(Some(d(11, 1)), None, vec![line(PriceKind::PerTur, 50_000)]);
        c.avtale(Some(d(12, 1)), None, vec![line(PriceKind::PerTur, 90_000)]);
        c.tur(c.sted, d(12, 2), &[Broyting]);
        let o = c.regn(d(12, 1), d(12, 31));
        assert_eq!(sum(&o), 140_000);
        assert_eq!(slag(&o), vec![InvoiceIssueKind::ToPriser]);
    }

    #[test]
    fn sted_uten_kunde() {
        let mut c = Case::new(Some(d(11, 1)), None, vec![line(PriceKind::PerTur, 50_000)]);
        c.sites.get_mut(&c.nabo).unwrap().1 = None;
        c.tur(c.nabo, d(12, 2), &[Broyting]);
        let o = c.regn(d(12, 1), d(12, 31));
        assert_eq!(slag(&o), vec![InvoiceIssueKind::UtenKunde]);
        assert_eq!(o.issues[0].customer_id, None);
    }

    #[test]
    fn per_jobb_teller_utforte_jobber_i_perioden() {
        let mut c = Case::new(Some(d(5, 1)), Some(d(6, 30)), vec![line(PriceKind::PerJobb, 65_000)]);
        // Klipping hver uke i juni på stedet, og én jobb et sted uten avtale.
        for dag in [2, 9, 16, 23] {
            c.jobs.push(Job {
                site_id: c.sted,
                date: d(6, dag),
            });
        }
        c.jobs.push(Job {
            site_id: c.nabo,
            date: d(6, 5),
        });
        let juni = c.regn(d(6, 1), d(6, 30));
        assert_eq!(juni.lines.len(), 1);
        assert_eq!(juni.lines[0].kind, PriceKind::PerJobb);
        assert_eq!((juni.lines[0].quantity, juni.lines[0].amount_ore), (4.0, 260_000));
        assert_eq!(
            juni.warnings(),
            vec!["Naboen: 1 utført jobb uten prisavtale".to_string()]
        );
    }

    #[test]
    fn stroing_prises_for_seg() {
        let med = |kind, ore, a| AgreementLine {
            activity: Some(a),
            ..line(kind, ore)
        };
        let mut c = Case::new(
            Some(d(11, 1)),
            None,
            vec![
                med(PriceKind::PerTur, 50_000, Broyting),
                med(PriceKind::PerTur, 30_000, Stroing),
                med(PriceKind::PerTime, 60_000, Stroing),
            ],
        );
        // To turer med bare brøyting, én med begge, én med bare strøing og én med høvling.
        c.tur(c.sted, d(12, 1), &[Broyting]);
        c.tur(c.sted, d(12, 2), &[Broyting]);
        c.tur(c.sted, d(12, 3), &[Broyting, Stroing]);
        c.tid(30, Stroing);
        c.tid(45, Broyting);
        c.tur(c.sted, d(12, 4), &[Stroing]);
        c.tid(15, Stroing);
        c.tur(c.sted, d(12, 5), &[Hovling]);
        let o = c.regn(d(12, 1), d(12, 31));
        let l = &o.lines;
        assert_eq!(l.len(), 3, "{l:?}");
        assert_eq!((l[0].quantity, l[0].amount_ore), (3.0, 150_000));
        assert_eq!(l[0].description, "Vinter, brøyting per tur");
        assert_eq!((l[1].quantity, l[1].amount_ore), (2.0, 60_000));
        assert_eq!(l[1].description, "Vinter, strøing per tur");
        // Bare de 45 minuttene med strøing.
        assert_eq!((l[2].quantity, l[2].amount_ore), (0.75, 45_000));
        assert_eq!(o.warnings(), vec!["Lia: 1 tur med høvling uten prisavtale".to_string()]);
        assert_eq!(o.issues[0].activity, Some(Hovling));
    }

    #[test]
    fn navn_paa_ny_avtale() {
        assert_eq!(season_name(d(12, 22)), "Vinter 2026/27");
        assert_eq!(season_name(d(2, 1)), "Vinter 2026/27");
        assert_eq!(season_name(d(6, 1)), "Sommer 2027");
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
                visits: vec![],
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
