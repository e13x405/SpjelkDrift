//! Kontrollrapport (PDF) for én runde: det eieren legger fram ved tilsyn som dokumentasjon på egenkontrollen
//! (forskrift om brannforebygging § 5 og § 10).
//!
//! Side 1 er oversikten: nøkkeltall, det som må følges opp (med bilder), det som ble fikset, utstyret per
//! etasje, neste kontroll og tegningene der det er avvik. Bakerst står hver enhet med klokkeslett.

use std::collections::{BTreeMap, HashMap};

use axum::{
    Json,
    extract::{Path, Query, State},
    response::IntoResponse,
};
use chrono::{DateTime, Months, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::{oppgaver::Answer, sjekklister::items_from_db};
use crate::{
    app::AppState,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    pdf::{CONTENT_W, Column, Pdf, PlanDot, Weight, color},
    routes::{
        brannvern::pdf_response,
        profil,
        sesongdrift::signering::{oslo, oslo_offset, oslo_today},
    },
};

/// Standard intervall når typen ikke har et: kvartalsvis.
const STANDARD_MANEDER: i32 = 3;

fn col(title: &str, share: f32) -> Column<'_> {
    Column {
        title,
        width: CONTENT_W * share,
        right: false,
    }
}

fn dato(d: chrono::NaiveDate) -> String {
    d.format("%d.%m.%Y").to_string()
}

fn klokke(t: DateTime<Utc>) -> String {
    t.with_timezone(&oslo_offset(t)).format("%H.%M").to_string()
}

fn intervall(maneder: i32) -> String {
    match maneder {
        1 => "Hver måned".into(),
        3 => "Kvartalsvis".into(),
        6 => "Halvårlig".into(),
        12 => "Årlig".into(),
        n => format!("Hver {n}. måned"),
    }
}

/// En kontrollrunde i lista over rapporter.
#[derive(Serialize, ToSchema)]
pub struct RoundSummary {
    pub id: Uuid,
    pub started_at: DateTime<Utc>,
    pub finished_at: Option<DateTime<Utc>>,
    pub checked: i64,
    /// Punkter som fortsatt må følges opp fra runden.
    pub deviations: i64,
}

/// Rundene på stedet, nyeste først (høyst 50).
#[utoipa::path(get, operation_id = "runder_list", path = "/api/steder/{id}/runder", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = Vec<RoundSummary>), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(site_id): Path<Uuid>,
) -> AppResult<Json<Vec<RoundSummary>>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let rows = summaries(&mut tx, Some(site_id), None).await?;
    tx.commit().await?;
    Ok(Json(rows))
}

/// Rundene for ett sted, eller for alle stedene til en kunde.
pub(crate) async fn summaries(
    tx: &mut Tx,
    site_id: Option<Uuid>,
    customer_id: Option<Uuid>,
) -> AppResult<Vec<RoundSummary>> {
    Ok(sqlx::query!(
        r#"SELECT r.id, r.started_at, r.finished_at,
                  (SELECT count(*) FROM object_checks c WHERE c.round_id = r.id) AS "checked!",
                  (SELECT count(*) FROM object_checks c, jsonb_array_elements(c.answers) a
                    WHERE c.round_id = r.id AND (a->>'fixed')::boolean IS NOT TRUE) AS "deviations!"
             FROM control_rounds r JOIN sites s ON s.id = r.site_id
            WHERE ($1::uuid IS NULL OR r.site_id = $1) AND ($2::uuid IS NULL OR s.customer_id = $2)
              AND EXISTS (SELECT 1 FROM object_checks c WHERE c.round_id = r.id)
            ORDER BY r.started_at DESC
            LIMIT 50"#,
        site_id,
        customer_id,
    )
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|r| RoundSummary {
        id: r.id,
        started_at: r.started_at,
        finished_at: r.finished_at,
        checked: r.checked,
        deviations: r.deviations,
    })
    .collect())
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ReportQuery {
    /// Ta med tegningene og alle enhetene med klokkeslett. Standard er den korte rapporten på én side.
    pub detaljer: Option<bool>,
}

/// Kontrollrapporten for en runde som PDF. Kort som standard; `detaljer=true` tar med tegninger og alle enheter.
#[utoipa::path(get, operation_id = "runder_report", path = "/api/runder/{id}/rapport", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path), ReportQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn report(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<ReportQuery>,
) -> AppResult<impl IntoResponse> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let (title, data) = build(&mut tx, ctx.org_id, id, q.detaljer == Some(true)).await?;
    tx.commit().await?;
    Ok(pdf_response(&title, data))
}

/// Et punkt med avvik: (punkt, notat, avviks-id, fikset på stedet).
type Fault = (String, Option<String>, Option<Uuid>, bool);
/// En enhet på tegningen: (x, y, må følges opp, i orden (None: ikke kontrollert), navn).
type PlacedUnit = (f64, f64, bool, Option<bool>, String);
/// Status på et avvik nå: (status, lukkenotat, lukket).
type DevStatus = (String, Option<String>, Option<DateTime<Utc>>);
/// Per type i en etasje: (antall, kontrollert, må følges opp).
type Counts = HashMap<String, (usize, usize, usize)>;

struct Unit {
    name: String,
    floor: String,
    floor_order: i32,
    kind: String,
    checked_at: Option<DateTime<Utc>>,
    faults: Vec<Fault>,
}

/// Lager rapporten. Kontrollørens navn er med, andre ansatte ikke.
pub(crate) async fn build(tx: &mut Tx, org_id: Uuid, id: Uuid, detailed: bool) -> AppResult<(String, Vec<u8>)> {
    let r = sqlx::query!(
        r#"SELECT r.site_id, r.started_at, r.finished_at, s.name AS site_name, s.address AS "address?",
                  k.name AS "customer?", u.name AS "controller?"
             FROM control_rounds r
             JOIN sites s ON s.id = r.site_id
             LEFT JOIN customers k ON k.id = s.customer_id
             LEFT JOIN users u ON u.id = r.created_by
            WHERE r.id = $1"#,
        id
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(AppError::NotFound)?;

    // Alle enheter på stedet, med svaret fra runden for dem som ble kontrollert.
    let rows = sqlx::query!(
        r#"SELECT o.id, o.name, o.floor_id, o.pos_x_m, o.pos_y_m, o.archived_at IS NOT NULL AS "archived!",
                  f.name AS "floor?", f.sort_order AS "floor_order?",
                  t.equipment_type AS "kind?", t.items AS "items?",
                  c.checked_at AS "checked_at?", c.answers AS "answers?"
             FROM objects o
             LEFT JOIN site_floors f ON f.id = o.floor_id
             LEFT JOIN checklist_templates t ON t.id = o.template_id
             LEFT JOIN LATERAL (SELECT checked_at, answers FROM object_checks
                                 WHERE round_id = $2 AND object_id = o.id
                                 ORDER BY checked_at DESC LIMIT 1) c ON true
            WHERE o.site_id = $1 AND o.template_id IS NOT NULL
              AND (o.archived_at IS NULL OR c.checked_at IS NOT NULL)
            ORDER BY f.sort_order NULLS LAST, o.round_order NULLS LAST, o.created_at"#,
        r.site_id,
        id,
    )
    .fetch_all(&mut **tx)
    .await?;
    let mut units: Vec<Unit> = Vec::new();
    let mut by_floor: HashMap<Uuid, Vec<PlacedUnit>> = HashMap::new();
    for row in rows {
        let mut faults = Vec::new();
        if let Some(a) = row.answers {
            let answers: Vec<Answer> = serde_json::from_value(a).map_err(anyhow::Error::from)?;
            let items = match row.items {
                Some(i) => items_from_db(i)?,
                None => Vec::new(),
            };
            for a in answers {
                let text = items
                    .iter()
                    .find(|i| i.id == a.item_id)
                    .map(|i| i.text.clone())
                    .unwrap_or_else(|| a.item_id.clone());
                faults.push((text, a.note, a.deviation_id, a.fixed == Some(true)));
            }
        }
        let checked = row.checked_at.is_some();
        if let (Some(f), Some(x), Some(y)) = (row.floor_id, row.pos_x_m, row.pos_y_m)
            && !row.archived
        {
            // Rød: må følges opp. Grønn: i orden eller fikset. Hul: ikke kontrollert i runden.
            let open = faults.iter().any(|f| !f.3);
            let state = checked.then_some(!open);
            by_floor
                .entry(f)
                .or_default()
                .push((x, y, open, state, row.name.clone()));
        }
        units.push(Unit {
            name: row.name,
            floor: row.floor.unwrap_or_else(|| "Uten etasje".into()),
            floor_order: row.floor_order.unwrap_or(i32::MAX),
            kind: row.kind.unwrap_or_else(|| "Annet".into()),
            checked_at: row.checked_at,
            faults,
        });
    }

    // Status på avvikene nå: et avvik fra runden kan være lukket siden.
    let dev_ids: Vec<Uuid> = units.iter().flat_map(|u| u.faults.iter().filter_map(|f| f.2)).collect();
    let status: HashMap<Uuid, DevStatus> = sqlx::query!(
        "SELECT id, status, closing_note, closed_at FROM deviations WHERE id = ANY($1)",
        &dev_ids
    )
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|d| (d.id, (d.status, d.closing_note, d.closed_at)))
    .collect();
    let mut photos: HashMap<Uuid, Vec<(String, Vec<u8>)>> = HashMap::new();
    for f in sqlx::query!(
        "SELECT entity_id, content_type, data FROM files
          WHERE entity = 'deviation' AND entity_id = ANY($1) ORDER BY created_at",
        &dev_ids
    )
    .fetch_all(&mut **tx)
    .await?
    {
        let list = photos.entry(f.entity_id).or_default();
        if list.len() < 4 {
            list.push((f.content_type, f.data));
        }
    }

    let types = sqlx::query!(
        r#"SELECT DISTINCT t.equipment_type AS "kind!", t.interval_months
             FROM objects o JOIN checklist_templates t ON t.id = o.template_id
            WHERE o.site_id = $1 AND o.archived_at IS NULL AND t.equipment_type IS NOT NULL
            ORDER BY 1"#,
        r.site_id
    )
    .fetch_all(&mut **tx)
    .await?;
    let floors = sqlx::query!(
        r#"SELECT f.id, f.name, f.drawing_width_px AS "w?", f.drawing_height_px AS "h?",
                  f.drawing_m_per_px AS "s?", f.drawing_rotation AS "rot?",
                  f.drawing_origin_x_m AS "ox?", f.drawing_origin_y_m AS "oy?",
                  d.content_type AS "content_type?", d.data AS "data?"
             FROM site_floors f LEFT JOIN files d ON d.id = f.drawing_file_id
            WHERE f.site_id = $1 ORDER BY f.sort_order, f.created_at"#,
        r.site_id
    )
    .fetch_all(&mut **tx)
    .await?;
    let org = profil::fetch(tx, org_id).await?;
    let logo = profil::logo(tx, org_id).await?;

    let checked: Vec<&Unit> = units.iter().filter(|u| u.checked_at.is_some()).collect();
    let n_checked = checked.len();
    let n_ok = checked.iter().filter(|u| u.faults.is_empty()).count();
    let n_fixed = checked
        .iter()
        .map(|u| u.faults.iter().filter(|f| f.3).count())
        .sum::<usize>();
    let open: Vec<(&Unit, &Fault)> = checked
        .iter()
        .flat_map(|u| u.faults.iter().filter(|f| !f.3).map(move |f| (*u, f)))
        .collect();
    let not_checked = units.iter().filter(|u| u.checked_at.is_none()).count();

    let day = oslo_offset(r.started_at);
    let started = r.started_at.with_timezone(&day).date_naive();
    let title = format!("Kontrollrapport – {} {}", r.site_name, dato(started));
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
    pdf.brand_mark();
    pdf.letterhead(logo, &org.name, &info);
    pdf.text("Kontrollrapport", Weight::Bold, 26.0, color::TEXT);
    pdf.text("Egenkontroll av brannutstyr", Weight::Regular, 11.0, color::MUTED);
    pdf.space(6.0);
    let mut facts = vec![("Sted", r.site_name.clone())];
    if let Some(a) = r.address {
        facts.push(("Adresse", a));
    }
    if let Some(k) = r.customer {
        facts.push(("Eier", k));
    }
    let when = match r.finished_at {
        Some(f) if f.with_timezone(&oslo_offset(f)).date_naive() == started => {
            format!("{}–{}", oslo(r.started_at), klokke(f))
        }
        Some(f) => format!("{} – {}", oslo(r.started_at), oslo(f)),
        None => format!("{} (ikke avsluttet)", oslo(r.started_at)),
    };
    facts.push(("Kontrollert", when));
    if let Some(c) = r.controller {
        facts.push(("Kontrollør", c));
    }
    let n_open = open.len();
    let mut sub = format!("{n_ok} av {n_checked} kontrollerte enheter er i orden");
    if not_checked > 0 {
        sub.push_str(&format!(" · {not_checked} ikke kontrollert"));
    }
    if n_open > 0 {
        pdf.banner(
            &format!("{n_open} avvik må følges opp"),
            &sub,
            color::CRIT,
            color::CRIT_BG,
        );
    } else {
        pdf.banner("Alt er i orden", &sub, color::OK, color::OK_BG);
    }
    pdf.facts(&facts);
    pdf.space(8.0);
    pdf.figures(&[
        (
            n_checked.to_string(),
            if not_checked > 0 {
                format!("kontrollert av {}", n_checked + not_checked)
            } else {
                "kontrollert".into()
            },
            color::TEXT,
            color::SURFACE,
        ),
        (n_ok.to_string(), "i orden".into(), color::OK, color::OK_BG),
        (
            n_fixed.to_string(),
            "fikset på stedet".into(),
            color::LINK,
            color::ACCENT_BG,
        ),
        (
            n_open.to_string(),
            "må følges opp".into(),
            if n_open > 0 { color::CRIT } else { color::TEXT },
            if n_open > 0 { color::CRIT_BG } else { color::SURFACE },
        ),
    ]);

    if !open.is_empty() {
        pdf.heading("Må følges opp");
        for (u, (point, note, dev, _)) in &open {
            // Teksten og bildene holdes sammen på siden.
            let pics = dev.and_then(|d| photos.get(&d));
            pdf.ensure(if pics.is_some() { 150.0 } else { 50.0 });
            pdf.text(
                &format!("{} · {}", u.name, u.floor),
                Weight::SemiBold,
                10.5,
                color::TEXT,
            );
            pdf.text(&format!("Avvik: {point}"), Weight::Regular, 9.5, color::TEXT);
            let state = match dev.and_then(|d| status.get(&d)) {
                Some((s, closing, closed)) if s == "lukket" => format!(
                    "Rettet{}{}",
                    closed
                        .map(|c| format!(" {}", dato(c.with_timezone(&oslo_offset(c)).date_naive())))
                        .unwrap_or_default(),
                    closing.as_ref().map(|n| format!(": {n}")).unwrap_or_default()
                ),
                _ => "Åpen".into(),
            };
            let line = match note {
                Some(n) => format!("{n} · Status: {state}"),
                None => format!("Status: {state}"),
            };
            pdf.text(&line, Weight::Regular, 9.5, color::MUTED);
            pdf.space(4.0);
            if let Some(p) = pics {
                pdf.thumbnails(&p[..p.len().min(if detailed { 4 } else { 2 })]);
            }
        }
    }
    let fixed: Vec<String> = checked
        .iter()
        .flat_map(|u| {
            u.faults.iter().filter(|f| f.3).map(|(p, n, _, _)| {
                let note = n.as_ref().map(|n| format!(" ({n})")).unwrap_or_default();
                format!("{} · {}: {p}{note}", u.name, u.floor)
            })
        })
        .collect();
    if !fixed.is_empty() {
        pdf.heading("Fikset på stedet");
        for line in &fixed {
            pdf.text(line, Weight::Regular, 9.5, color::TEXT);
        }
    }

    // Utstyret per etasje og type: etasjene nedover, typene bortover.
    let kinds: Vec<String> = {
        let mut k: Vec<String> = units.iter().map(|u| u.kind.clone()).collect();
        k.sort();
        k.dedup();
        k
    };
    let mut grid: BTreeMap<(i32, String), Counts> = BTreeMap::new();
    for u in &units {
        let e = grid
            .entry((u.floor_order, u.floor.clone()))
            .or_default()
            .entry(u.kind.clone())
            .or_default();
        e.0 += 1;
        if u.checked_at.is_some() {
            e.1 += 1;
        }
        e.2 += u.faults.iter().filter(|f| !f.3).count();
    }
    if !grid.is_empty() && kinds.len() <= 6 {
        pdf.heading("Utstyr per etasje (kontrollert/antall, avvik i parentes)");
        let first = 0.22;
        let share = (1.0 - first) / kinds.len() as f32;
        let mut cols = vec![col("Etasje", first)];
        cols.extend(kinds.iter().map(|k| col(k, share)));
        let rows: Vec<Vec<String>> = grid
            .into_iter()
            .map(|((_, floor), per)| {
                let mut row = vec![floor];
                for k in &kinds {
                    row.push(match per.get(k) {
                        None => "–".into(),
                        Some((total, done, 0)) => format!("{done}/{total}"),
                        Some((total, done, f)) => format!("{done}/{total} ({f})"),
                    });
                }
                row
            })
            .collect();
        pdf.table(&cols, &rows);
    }

    if !types.is_empty() {
        let base = r.finished_at.unwrap_or(r.started_at);
        let base = base.with_timezone(&oslo_offset(base)).date_naive();
        let next = |m: i32| {
            base.checked_add_months(Months::new(m.max(1) as u32))
                .map(dato)
                .unwrap_or_default()
        };
        let months: Vec<i32> = types
            .iter()
            .map(|t| t.interval_months.unwrap_or(STANDARD_MANEDER))
            .collect();
        pdf.heading("Neste kontroll");
        if months.iter().all(|m| *m == months[0]) {
            pdf.text(
                &format!("{}, senest {}", intervall(months[0]), next(months[0])),
                Weight::Regular,
                10.0,
                color::TEXT,
            );
        } else {
            let rows: Vec<Vec<String>> = types
                .iter()
                .zip(&months)
                .map(|(t, m)| vec![t.kind.clone(), intervall(*m), next(*m)])
                .collect();
            pdf.table(&[col("Type", 0.4), col("Egenkontroll", 0.3), col("Senest", 0.3)], &rows);
        }
    }

    // Tegningene for etasjene med noe som må følges opp.
    for f in floors.iter().filter(|_| detailed) {
        let (Some(w), Some(h), Some(s), Some(rot), Some(ox), Some(oy), Some(ct), Some(data)) = (
            f.w,
            f.h,
            f.s,
            f.rot,
            f.ox,
            f.oy,
            f.content_type.as_ref(),
            f.data.as_ref(),
        ) else {
            continue;
        };
        let Some(list) = by_floor.get(&f.id) else { continue };
        if !list.iter().any(|u| u.2) || w <= 0 || h <= 0 || s <= 0.0 {
            continue;
        }
        let (c, sn) = (rot.cos(), rot.sin());
        let dots: Vec<PlanDot> = list
            .iter()
            .map(|(x, y, open, state, name)| {
                let (dx, dy) = (x - ox, y - oy);
                let px = (c * dx + sn * dy) / s;
                let py = (-sn * dx + c * dy) / s;
                PlanDot {
                    fx: (px / w as f64) as f32,
                    fy: (py / h as f64) as f32,
                    color: match state {
                        Some(false) => color::CRIT,
                        Some(true) => color::OK,
                        None => color::MUTED,
                    },
                    hollow: state.is_none(),
                    label: open.then(|| name.clone()),
                }
            })
            .collect();
        pdf.heading(&format!("Tegning: {}", f.name));
        pdf.text(
            "Rød: må følges opp. Grønn: i orden. Hul ring: ikke kontrollert i runden.",
            Weight::Regular,
            9.0,
            color::MUTED,
        );
        pdf.space(4.0);
        pdf.plan(ct, data, &dots);
    }

    pdf.space(10.0);
    pdf.text(
        "Egenkontroll etter forskrift om brannforebygging § 5 og § 10. Kommer i tillegg til fagkyndig kontroll og \
         service, for eksempel av håndslokkere etter NS 3910.",
        Weight::Regular,
        8.5,
        color::MUTED,
    );

    // Bakerst, bare i den lange rapporten: hver enhet med klokkeslett.
    if detailed {
        pdf.page_break();
        pdf.heading("Alle enheter");
        let rows: Vec<Vec<String>> = units
            .iter()
            .map(|u| {
                let result = match (u.checked_at, u.faults.is_empty()) {
                    (None, _) => "Ikke kontrollert".to_string(),
                    (Some(_), true) => "OK".to_string(),
                    (Some(_), false) => u
                        .faults
                        .iter()
                        .map(|(p, _, _, fixed)| {
                            if *fixed {
                                format!("Fikset: {p}")
                            } else {
                                format!("Ikke i orden: {p}")
                            }
                        })
                        .collect::<Vec<_>>()
                        .join("; "),
                };
                vec![
                    u.floor.clone(),
                    u.name.clone(),
                    result,
                    u.checked_at.map(klokke).unwrap_or_default(),
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Etasje", 0.2),
                col("Enhet", 0.25),
                col("Resultat", 0.43),
                col("Kl.", 0.12),
            ],
            &rows,
        );
    }

    Ok((title, pdf.render()?))
}
