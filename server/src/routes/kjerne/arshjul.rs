//! Årshjulet som årsvisning: alt som skal gjøres fast på stedene ett år, med det som er gjort, det som er
//! forfalt og det som er planlagt. Kontrollen av utstyret i bygget står her av seg selv (fra intervallet på
//! utstyrstypene og rundene som er gått), sammen med de faste oppgavene.

use std::collections::BTreeMap;

use axum::{
    Json,
    extract::{Query, State},
};
use chrono::{Datelike, Months, NaiveDate};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    modules::Module,
    routes::sesongdrift::signering::oslo_today,
};

/// Standard intervall for kontroll av utstyret: kvartalsvis.
const STANDARD_MANEDER: i32 = 3;

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct YearQuery {
    /// Året. Standard i år.
    pub ar: Option<i32>,
}

#[derive(Serialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum YearStatus {
    Utfort,
    Forfalt,
    Planlagt,
}

#[derive(Serialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum YearKind {
    /// Kontroll av utstyret i bygget (runden).
    Kontroll,
    /// Fast oppgave fra årshjulet.
    Plan,
}

#[derive(Serialize, ToSchema)]
pub struct YearEntry {
    pub date: NaiveDate,
    pub title: String,
    pub kind: YearKind,
    /// Modulen det hører til. Kontrollen av utstyret er brannvern.
    pub module: Option<Module>,
    pub status: YearStatus,
    pub plan_id: Option<Uuid>,
    pub task_id: Option<Uuid>,
    pub round_id: Option<Uuid>,
}

/// Ett sted i årsvisningen. Faste oppgaver uten sted samles i en rad uten `site_id`.
#[derive(Serialize, ToSchema)]
pub struct YearRow {
    pub site_id: Option<Uuid>,
    pub site_name: String,
    pub entries: Vec<YearEntry>,
}

#[derive(Serialize, ToSchema)]
pub struct Year {
    pub year: i32,
    pub rows: Vec<YearRow>,
}

/// Status for noe som ikke er gjort: forfalt hvis datoen er passert.
fn open_status(date: NaiveDate, today: NaiveDate) -> YearStatus {
    if date < today {
        YearStatus::Forfalt
    } else {
        YearStatus::Planlagt
    }
}

/// Neste kontroller av utstyret i året: fra forrige runde (eller i dag, hvis bygget aldri er kontrollert) med
/// intervallet. En kontroll som er forfalt står én gang; de neste regnes fra i dag.
fn planned_controls(last: Option<NaiveDate>, months: i32, today: NaiveDate, year: i32) -> Vec<(NaiveDate, YearStatus)> {
    let step = Months::new(months.max(1) as u32);
    let mut out = Vec::new();
    let mut next = match last.and_then(|l| l.checked_add_months(step)) {
        Some(d) if d < today => {
            if d.year() == year {
                out.push((d, YearStatus::Forfalt));
            } else if d.year() < year && year == today.year() {
                // Forfalt siden i fjor: står først i året.
                out.push((NaiveDate::from_ymd_opt(year, 1, 1).unwrap_or(d), YearStatus::Forfalt));
            }
            today.checked_add_months(step)
        }
        Some(d) => Some(d),
        None => Some(today),
    };
    while let Some(d) = next {
        if d.year() > year || out.len() > 60 {
            break;
        }
        if d.year() == year {
            out.push((d, open_status(d, today)));
        }
        next = d.checked_add_months(step);
    }
    out
}

/// Året: faste oppgaver og kontroll av utstyret per sted, måned for måned.
#[utoipa::path(get, operation_id = "arshjul_year", path = "/api/arshjul", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), YearQuery),
    responses((status = 200, body = Year), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn year(State(state): State<AppState>, ctx: OrgContext, Query(q): Query<YearQuery>) -> AppResult<Json<Year>> {
    ctx.require_manager()?;
    let today = oslo_today();
    let year = q.ar.unwrap_or(today.year());
    if !(2000..=2100).contains(&year) {
        return Err(AppError::BadRequest("Ugyldig år".into()));
    }
    let (start, end) = (
        NaiveDate::from_ymd_opt(year, 1, 1).expect("gyldig"),
        NaiveDate::from_ymd_opt(year, 12, 31).expect("gyldig"),
    );
    let mut tx = ctx.begin(&state.pool).await?;
    let mut rows: BTreeMap<(String, Option<Uuid>), Vec<YearEntry>> = BTreeMap::new();
    let mut push = |site_id: Option<Uuid>, site_name: Option<String>, e: YearEntry| {
        let name = site_name.unwrap_or_else(|| "Uten sted".into());
        rows.entry((name, site_id)).or_default().push(e);
    };

    // Oppgaver fra faste planer med forfall i året.
    for t in sqlx::query!(
        r#"SELECT t.id, t.title, t.status, t.due_date AS "due_date!", t.completed_at, t.plan_id AS "plan_id!",
                  p.module, t.site_id, s.name AS "site_name?"
             FROM tasks t JOIN task_plans p ON p.id = t.plan_id
             LEFT JOIN sites s ON s.id = t.site_id
            WHERE t.due_date BETWEEN $1 AND $2 AND t.status <> 'avbrutt'"#,
        start,
        end
    )
    .fetch_all(&mut *tx)
    .await?
    {
        let status = if t.status == "utfort" {
            YearStatus::Utfort
        } else {
            open_status(t.due_date, today)
        };
        push(
            t.site_id,
            t.site_name,
            YearEntry {
                date: t.due_date,
                title: t.title,
                kind: YearKind::Plan,
                module: t.module.as_deref().and_then(Module::parse),
                status,
                plan_id: Some(t.plan_id),
                task_id: Some(t.id),
                round_id: None,
            },
        );
    }
    // Forfall som ikke har fått oppgave ennå.
    for p in sqlx::query!(
        r#"SELECT p.id, p.title, p.module, p.site_id, s.name AS "site_name?", d::date AS "date!"
             FROM task_plans p
             LEFT JOIN sites s ON s.id = p.site_id
             CROSS JOIN LATERAL generate_series(p.next_due::timestamp, $2::date::timestamp,
                                                plan_interval(p.interval_unit, p.interval_count)) d
            WHERE p.active AND p.next_due <= $2 AND d >= $1::date
            LIMIT 20000"#,
        start,
        end
    )
    .fetch_all(&mut *tx)
    .await?
    {
        push(
            p.site_id,
            p.site_name,
            YearEntry {
                date: p.date,
                title: p.title,
                kind: YearKind::Plan,
                module: p.module.as_deref().and_then(Module::parse),
                status: open_status(p.date, today),
                plan_id: Some(p.id),
                task_id: None,
                round_id: None,
            },
        );
    }

    // Kontroll av utstyret: rundene som er gått, og de neste etter intervallet.
    let rounds = sqlx::query!(
        r#"SELECT r.id, r.site_id, s.name AS site_name, r.started_at
             FROM control_rounds r JOIN sites s ON s.id = r.site_id
            WHERE r.started_at >= $1::date - interval '1 day' AND r.started_at < $2::date + interval '2 days'
              AND EXISTS (SELECT 1 FROM object_checks c WHERE c.round_id = r.id)"#,
        start,
        end
    )
    .fetch_all(&mut *tx)
    .await?;
    for r in rounds {
        let date = r
            .started_at
            .with_timezone(&crate::routes::sesongdrift::signering::oslo_offset(r.started_at))
            .date_naive();
        if date.year() != year {
            continue;
        }
        push(
            Some(r.site_id),
            Some(r.site_name),
            YearEntry {
                date,
                title: "Kontroll av utstyret".into(),
                kind: YearKind::Kontroll,
                module: Some(Module::Brannvern),
                status: YearStatus::Utfort,
                plan_id: None,
                task_id: None,
                round_id: Some(r.id),
            },
        );
    }
    let buildings = sqlx::query!(
        r#"SELECT o.site_id, s.name AS site_name,
                  min(COALESCE(t.interval_months, $1)) AS "months!",
                  (SELECT max(c.checked_at) FROM object_checks c JOIN objects x ON x.id = c.object_id
                    WHERE x.site_id = o.site_id) AS last_checked
             FROM objects o
             JOIN sites s ON s.id = o.site_id
             JOIN checklist_templates t ON t.id = o.template_id
            WHERE o.archived_at IS NULL AND s.archived_at IS NULL AND t.equipment_type IS NOT NULL
            GROUP BY o.site_id, s.name"#,
        STANDARD_MANEDER
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    for b in buildings {
        let last = b.last_checked.map(|t| {
            t.with_timezone(&crate::routes::sesongdrift::signering::oslo_offset(t))
                .date_naive()
        });
        for (date, status) in planned_controls(last, b.months, today, year) {
            push(
                Some(b.site_id),
                Some(b.site_name.clone()),
                YearEntry {
                    date,
                    title: "Kontroll av utstyret".into(),
                    kind: YearKind::Kontroll,
                    module: Some(Module::Brannvern),
                    status,
                    plan_id: None,
                    task_id: None,
                    round_id: None,
                },
            );
        }
    }

    let mut rows: Vec<YearRow> = rows
        .into_iter()
        .map(|((site_name, site_id), mut entries)| {
            entries.sort_by(|a, b| a.date.cmp(&b.date).then(a.title.cmp(&b.title)));
            YearRow {
                site_id,
                site_name,
                entries,
            }
        })
        .collect();
    // Raden uten sted sist.
    rows.sort_by_key(|r| r.site_id.is_none());
    Ok(Json(Year { year, rows }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn kvartalsvis_fra_forrige_runde() {
        let p = planned_controls(Some(d(2026, 2, 10)), 3, d(2026, 3, 1), 2026);
        assert_eq!(
            p,
            vec![
                (d(2026, 5, 10), YearStatus::Planlagt),
                (d(2026, 8, 10), YearStatus::Planlagt),
                (d(2026, 11, 10), YearStatus::Planlagt)
            ]
        );
    }

    #[test]
    fn forfalt_kontroll_star_en_gang_og_resten_regnes_fra_i_dag() {
        let p = planned_controls(Some(d(2026, 1, 5)), 3, d(2026, 6, 1), 2026);
        assert_eq!(
            p,
            vec![
                (d(2026, 4, 5), YearStatus::Forfalt),
                (d(2026, 9, 1), YearStatus::Planlagt),
                (d(2026, 12, 1), YearStatus::Planlagt)
            ]
        );
    }

    #[test]
    fn aldri_kontrollert_starter_i_dag() {
        let p = planned_controls(None, 6, d(2026, 3, 1), 2026);
        assert_eq!(
            p,
            vec![
                (d(2026, 3, 1), YearStatus::Planlagt),
                (d(2026, 9, 1), YearStatus::Planlagt)
            ]
        );
    }
}
