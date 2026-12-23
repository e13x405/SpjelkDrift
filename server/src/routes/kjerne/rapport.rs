//! Rapport per sted (PDF): brøyting, objekter, faste kontroller, utførte oppgaver og avvik i en periode.
//! Det man legger fram når brannvesenet kommer på tilsyn, eller sender til styret i borettslaget.

use axum::{
    extract::{Path, Query, State},
    http::header,
    response::IntoResponse,
};
use chrono::{NaiveDate, Utc};
use serde::Deserialize;
use utoipa::IntoParams;
use uuid::Uuid;

use super::{Scope, scope};
use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    kinds::IntervalUnit,
    modules::Module,
    pdf::{CONTENT_W, Column, Pdf, Weight, color},
    routes::{filer::disposition, profil},
};

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ReportQuery {
    /// Første dag i perioden. Standard ett år tilbake.
    pub fra: Option<NaiveDate>,
    /// Siste dag i perioden. Standard i dag.
    pub til: Option<NaiveDate>,
}

fn dato(d: NaiveDate) -> String {
    d.format("%d.%m.%Y").to_string()
}

fn intervall(unit: &str, n: i32) -> String {
    let (en, flere) = match IntervalUnit::from_db(unit) {
        Ok(IntervalUnit::Dag) => ("Hver dag", "dag"),
        Ok(IntervalUnit::Uke) => ("Hver uke", "uke"),
        Ok(IntervalUnit::Maaned) => ("Hver måned", "måned"),
        _ => ("Hvert år", "år"),
    };
    if n == 1 {
        en.to_string()
    } else {
        format!("Hver {n}. {flere}")
    }
}

fn col(title: &'static str, share: f32) -> Column<'static> {
    Column {
        title,
        width: CONTENT_W * share,
        right: false,
    }
}

/// Rapport for et sted som PDF.
#[utoipa::path(get, operation_id = "steder_report", path = "/api/steder/{id}/rapport", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path),
           ReportQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn site_report(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<ReportQuery>,
) -> AppResult<impl IntoResponse> {
    if scope(ctx.role)? != Scope::All {
        return Err(AppError::Forbidden);
    }
    let today = Utc::now().date_naive();
    let til = q.til.unwrap_or(today);
    let fra = q.fra.unwrap_or(til - chrono::Days::new(365));
    if fra > til {
        return Err(AppError::BadRequest("Fra-datoen må være før til-datoen".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let site = sqlx::query!("SELECT name, address FROM sites WHERE id = $1", id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    let org = profil::fetch(&mut tx, ctx.org_id).await?;
    let logo = profil::logo(&mut tx, ctx.org_id).await?;
    let objects = sqlx::query!(
        r#"SELECT o.name, o.category, o.location,
                  (SELECT max(t.completed_at) FROM tasks t WHERE t.object_id = o.id AND t.status = 'utfort')
                      AS last_done
             FROM objects o WHERE o.site_id = $1 AND o.archived_at IS NULL
            ORDER BY o.category NULLS LAST, o.name"#,
        id
    )
    .fetch_all(&mut *tx)
    .await?;
    let plans = sqlx::query!(
        r#"SELECT p.title, o.name AS "object_name?", p.interval_unit, p.interval_count, p.next_due
             FROM task_plans p LEFT JOIN objects o ON o.id = p.object_id
            WHERE p.site_id = $1 AND p.active ORDER BY p.next_due"#,
        id
    )
    .fetch_all(&mut *tx)
    .await?;
    let tasks = sqlx::query!(
        r#"SELECT t.title, o.name AS "object_name?", u.name AS "done_by?", t.completed_at AS "completed_at!",
                  (SELECT count(*) FROM jsonb_array_elements(t.answers) a WHERE a->>'ok' = 'false') AS "not_ok!"
             FROM tasks t
             LEFT JOIN objects o ON o.id = t.object_id
             LEFT JOIN users u ON u.id = t.completed_by
            WHERE t.site_id = $1 AND t.status = 'utfort'
              AND (t.completed_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $2 AND $3
            ORDER BY t.completed_at DESC"#,
        id,
        fra,
        til,
    )
    .fetch_all(&mut *tx)
    .await?;
    let deviations = sqlx::query!(
        r#"SELECT d.title, d.severity, d.status, d.reported_at, d.closed_at, d.closing_note
             FROM deviations d
            WHERE d.site_id = $1
              AND ((d.reported_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $2 AND $3 OR d.status = 'apen')
            ORDER BY d.status, d.reported_at DESC"#,
        id,
        fra,
        til,
    )
    .fetch_all(&mut *tx)
    .await?;
    // Brøyting/sesongdrift: besøk på stedet registrert av GPS eller markert av sjåføren.
    let visits = sqlx::query!(
        r#"SELECT COALESCE(v.arrived_at, v.status_at, t.started_at) AS "at!", v.left_at, v.status,
                  u.name AS driver, r.name AS "route_name?"
             FROM site_visits v
             JOIN trips t ON t.id = v.trip_id
             JOIN users u ON u.id = t.user_id
             LEFT JOIN routes r ON r.id = t.route_id
            WHERE v.site_id = $1 AND (v.arrived_at IS NOT NULL OR v.status IS NOT NULL)
              AND (COALESCE(v.arrived_at, v.status_at, t.started_at) AT TIME ZONE 'Europe/Oslo')::date BETWEEN $2 AND $3
            ORDER BY 1 DESC"#,
        id,
        fra,
        til,
    )
    .fetch_all(&mut *tx)
    .await?;
    let documents = sqlx::query!(
        r#"SELECT COALESCE(f.title, f.filename) AS "title!", f.category, o.name AS "object_name?", f.valid_until
             FROM files f LEFT JOIN objects o ON o.id = f.object_id
            WHERE f.entity = 'site' AND f.kind = 'dokument' AND f.entity_id = $1
            ORDER BY f.category NULLS LAST, 1"#,
        id,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;

    let title = format!("Rapport – {}", site.name);
    let mut pdf = Pdf::new(&title, format!("{} · laget med SpjelkDrift {}", org.name, dato(today)));
    let info: Vec<String> = [
        org.org_number.as_ref().map(|n| format!("Org.nr. {n}")),
        org.address.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    pdf.letterhead(logo, &org.name, &info);
    // Avvik, kontroller, objekter og dokumenter hører til appen Bygg. Uten den handler rapporten bare om brøytingen.
    let bygg = ctx.has_module(Module::Bygg);
    let overskrift = if !bygg {
        "Brøyting og strøing"
    } else if visits.is_empty() {
        "Egenkontroll og vedlikehold"
    } else {
        "Drift, egenkontroll og vedlikehold"
    };
    pdf.title_block(Some("Rapport"), overskrift, None);
    let mut facts = vec![("Sted", site.name.clone())];
    if let Some(a) = site.address {
        facts.push(("Adresse", a));
    }
    facts.push(("Periode", format!("{} – {}", dato(fra), dato(til))));
    let open = deviations.iter().filter(|d| d.status == "apen").count();
    if bygg {
        facts.push((
            "Sammendrag",
            format!(
                "{}{} utførte kontroller og oppgaver, {} åpne avvik, {} objekter, {} faste kontroller",
                if visits.is_empty() {
                    String::new()
                } else {
                    format!("{} besøk med brøytebil, ", visits.len())
                },
                tasks.len(),
                open,
                objects.len(),
                plans.len()
            ),
        ));
    } else {
        facts.push(("Sammendrag", format!("{} besøk med brøytebil", visits.len())));
    }
    pdf.facts(&facts);

    if visits.is_empty() && !bygg {
        pdf.text("Ingen besøk i perioden.", Weight::Regular, 10.0, color::MUTED);
    }
    if !visits.is_empty() {
        pdf.heading("Brøyting og strøing");
        let oslo = |t: chrono::DateTime<Utc>| t.with_timezone(&chrono::FixedOffset::east_opt(3600).expect("gyldig"));
        let rows: Vec<Vec<String>> = visits
            .iter()
            .map(|v| {
                let fra = oslo(v.at);
                let tid = match v.left_at.map(oslo) {
                    Some(l) if l.format("%H.%M").to_string() != fra.format("%H.%M").to_string() => {
                        format!("{}–{}", fra.format("%H.%M"), l.format("%H.%M"))
                    }
                    _ => fra.format("%H.%M").to_string(),
                };
                let status = match v.status.as_deref() {
                    Some("ferdig") => "Ferdig",
                    Some("hoppet_over") => "Hoppet over",
                    _ => "Besøkt (GPS)",
                };
                vec![
                    dato(fra.date_naive()),
                    tid,
                    v.driver.clone(),
                    v.route_name.clone().unwrap_or_default(),
                    status.to_string(),
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Dato", 0.14),
                col("Tid", 0.16),
                col("Sjåfør", 0.26),
                col("Rute", 0.24),
                col("Status", 0.20),
            ],
            &rows,
        );
    }

    if bygg {
        pdf.heading("Åpne og lukkede avvik");
        if deviations.is_empty() {
            pdf.text("Ingen avvik i perioden.", Weight::Regular, 10.0, color::MUTED);
        } else {
            let rows: Vec<Vec<String>> = deviations
                .iter()
                .map(|d| {
                    let alvor = match d.severity.as_str() {
                        "hoy" => "høy",
                        s => s,
                    };
                    let status = match (&d.closed_at, &d.closing_note) {
                        (Some(c), Some(n)) => format!("Lukket {}: {n}", dato(c.date_naive())),
                        (Some(c), None) => format!("Lukket {}", dato(c.date_naive())),
                        _ => "Åpent".to_string(),
                    };
                    vec![
                        dato(d.reported_at.date_naive()),
                        d.title.clone(),
                        alvor.to_string(),
                        status,
                    ]
                })
                .collect();
            pdf.table(
                &[
                    col("Meldt", 0.14),
                    col("Avvik", 0.40),
                    col("Alvor", 0.11),
                    col("Status", 0.35),
                ],
                &rows,
            );
        }

        pdf.heading("Utførte kontroller og oppgaver");
        if tasks.is_empty() {
            pdf.text(
                "Ingen utførte oppgaver i perioden.",
                Weight::Regular,
                10.0,
                color::MUTED,
            );
        } else {
            let rows: Vec<Vec<String>> = tasks
                .iter()
                .map(|t| {
                    vec![
                        dato(t.completed_at.date_naive()),
                        t.title.clone(),
                        t.object_name.clone().unwrap_or_default(),
                        t.done_by.clone().unwrap_or_default(),
                        if t.not_ok == 0 {
                            "Alt OK".into()
                        } else {
                            format!("{} avvik", t.not_ok)
                        },
                    ]
                })
                .collect();
            pdf.table(
                &[
                    col("Dato", 0.14),
                    col("Oppgave", 0.34),
                    col("Objekt", 0.20),
                    col("Utført av", 0.18),
                    col("Resultat", 0.14),
                ],
                &rows,
            );
        }

        pdf.heading("Faste kontroller");
        if plans.is_empty() {
            pdf.text(
                "Ingen faste kontroller er satt opp.",
                Weight::Regular,
                10.0,
                color::MUTED,
            );
        } else {
            let rows: Vec<Vec<String>> = plans
                .iter()
                .map(|p| {
                    vec![
                        p.title.clone(),
                        p.object_name.clone().unwrap_or_default(),
                        intervall(&p.interval_unit, p.interval_count),
                        dato(p.next_due),
                    ]
                })
                .collect();
            pdf.table(
                &[
                    col("Kontroll", 0.40),
                    col("Objekt", 0.24),
                    col("Hvor ofte", 0.20),
                    col("Neste", 0.16),
                ],
                &rows,
            );
        }

        pdf.heading("Objekter");
        if objects.is_empty() {
            pdf.text(
                "Ingen objekter er registrert på stedet.",
                Weight::Regular,
                10.0,
                color::MUTED,
            );
        } else {
            let rows: Vec<Vec<String>> = objects
                .iter()
                .map(|o| {
                    vec![
                        o.name.clone(),
                        o.category.clone().unwrap_or_default(),
                        o.location.clone().unwrap_or_default(),
                        o.last_done.map(|d| dato(d.date_naive())).unwrap_or_else(|| "–".into()),
                    ]
                })
                .collect();
            pdf.table(
                &[
                    col("Objekt", 0.30),
                    col("Kategori", 0.20),
                    col("Plassering", 0.30),
                    col("Sist utført", 0.20),
                ],
                &rows,
            );
        }

        pdf.heading("Dokumenter");
        if documents.is_empty() {
            pdf.text(
                "Ingen dokumenter er lastet opp for stedet.",
                Weight::Regular,
                10.0,
                color::MUTED,
            );
        } else {
            let today = Utc::now().date_naive();
            let rows: Vec<Vec<String>> = documents
                .iter()
                .map(|d| {
                    let gyldig = match d.valid_until {
                        Some(v) if v < today => format!("{} (utløpt)", dato(v)),
                        Some(v) => dato(v),
                        None => "–".into(),
                    };
                    vec![
                        d.title.clone(),
                        d.category.clone().unwrap_or_default(),
                        d.object_name.clone().unwrap_or_default(),
                        gyldig,
                    ]
                })
                .collect();
            pdf.table(
                &[
                    col("Dokument", 0.35),
                    col("Kategori", 0.20),
                    col("Objekt", 0.25),
                    col("Gyldig til", 0.20),
                ],
                &rows,
            );
        }
    }

    let data = pdf.render()?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/pdf".to_string()),
            (header::CONTENT_DISPOSITION, disposition(&format!("{title}.pdf"))),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        data,
    ))
}

#[cfg(test)]
mod tests {
    #[test]
    fn intervall_tekst() {
        assert_eq!(super::intervall("maaned", 1), "Hver måned");
        assert_eq!(super::intervall("maaned", 3), "Hver 3. måned");
        assert_eq!(super::intervall("aar", 1), "Hvert år");
    }
}

fn tid(t: chrono::DateTime<Utc>) -> String {
    crate::routes::sesongdrift::signering::oslo(t)
}

/// Rapport for én utført oppgave (PDF): sjekklisten med svar, notat, avvik og bilder. Til kunden, styret
/// eller tilsynet som dokumentasjon på at jobben er gjort.
#[utoipa::path(get, operation_id = "oppgaver_report", path = "/api/oppgaver/{id}/rapport", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn task_report(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<impl IntoResponse> {
    let all = scope(ctx.role)? == Scope::All;
    let mut tx = ctx.begin(&state.pool).await?;
    let t = sqlx::query!("SELECT assigned_to, completed_by FROM tasks WHERE id = $1", id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    if !all && t.assigned_to != Some(ctx.user.id) && t.completed_by != Some(ctx.user.id) {
        return Err(AppError::NotFound);
    }
    let (title, data) = build_task_report(&mut tx, ctx.org_id, id, true).await?;
    tx.commit().await?;
    Ok(pdf_file(&title, data))
}

fn pdf_file(title: &str, data: Vec<u8>) -> impl IntoResponse + use<> {
    (
        [
            (header::CONTENT_TYPE, "application/pdf".to_string()),
            (header::CONTENT_DISPOSITION, disposition(&format!("{title}.pdf"))),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        data,
    )
}

/// Bygger arbeidsrapporten. Uten `names` er ingen ansattnavn med (kundens versjon).
pub(crate) async fn build_task_report(
    tx: &mut crate::db::Tx,
    org_id: Uuid,
    id: Uuid,
    names: bool,
) -> AppResult<(String, Vec<u8>)> {
    let t = sqlx::query!(
        r#"SELECT t.title, t.description, t.note, t.status, t.checklist, t.answers, t.started_at, t.completed_at,
                  t.due_date,
                  s.name AS "site_name?", s.address AS "site_address?", o.name AS "object_name?",
                  o.location AS "object_location?", u.name AS "done_by?"
             FROM tasks t
             LEFT JOIN sites s ON s.id = t.site_id
             LEFT JOIN objects o ON o.id = t.object_id
             LEFT JOIN users u ON u.id = t.completed_by
            WHERE t.id = $1"#,
        id
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let org = profil::fetch(tx, org_id).await?;
    let logo = profil::logo(tx, org_id).await?;
    let deviations = sqlx::query!(
        "SELECT title, severity, status, due_date, closing_note FROM deviations WHERE task_id = $1 ORDER BY reported_at",
        id
    )
    .fetch_all(&mut **tx)
    .await?;
    let photos: Vec<(String, Vec<u8>)> = sqlx::query!(
        "SELECT content_type, data FROM files WHERE entity = 'task' AND entity_id = $1 AND kind = 'bilde'
          ORDER BY created_at LIMIT 12",
        id
    )
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|f| (f.content_type, f.data))
    .collect();

    let today = crate::routes::sesongdrift::signering::oslo_today();
    let title = format!("Arbeidsrapport – {}", t.title);
    let mut pdf = Pdf::new(&title, format!("{} · laget med SpjelkDrift {}", org.name, dato(today)));
    let info: Vec<String> = [
        org.org_number.as_ref().map(|n| format!("Org.nr. {n}")),
        org.address.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    pdf.letterhead(logo, &org.name, &info);
    pdf.title_block(Some("Arbeidsrapport"), &t.title, None);
    let mut facts = Vec::new();
    if let Some(s) = t.site_name {
        facts.push(("Sted", s));
    }
    if let Some(a) = t.site_address {
        facts.push(("Adresse", a));
    }
    if let Some(o) = t.object_name {
        let o = match t.object_location {
            Some(l) => format!("{o} ({l})"),
            None => o,
        };
        facts.push(("Objekt", o));
    }
    let status = match t.status.as_str() {
        "utfort" => "Utført",
        "pagar" => "Pågår",
        "avbrutt" => "Avbrutt",
        _ => "Ikke startet",
    };
    facts.push(("Status", status.to_string()));
    if let Some(c) = t.completed_at {
        facts.push(("Utført", tid(c)));
    } else if let Some(d) = t.due_date {
        facts.push(("Frist", dato(d)));
    }
    if let Some(n) = t.done_by.filter(|_| names) {
        facts.push(("Utført av", n));
    }
    pdf.facts(&facts);
    if let Some(d) = t.description.filter(|d| !d.trim().is_empty()) {
        pdf.space(6.0);
        pdf.rich_text(&d);
    }

    // Sjekklisten med svar.
    let items = t.checklist.as_array().cloned().unwrap_or_default();
    if !items.is_empty() {
        let answers = t.answers.as_array().cloned().unwrap_or_default();
        let answer = |item_id: &str| answers.iter().find(|a| a["item_id"] == item_id);
        let rows: Vec<Vec<String>> = items
            .iter()
            .map(|it| {
                let a = answer(it["id"].as_str().unwrap_or_default());
                let svar = match (it["kind"].as_str(), a) {
                    (_, None) => "–".to_string(),
                    (Some("sjekk") | None, Some(a)) => match a["ok"].as_bool() {
                        Some(true) => "OK".into(),
                        Some(false) => "Ikke OK".into(),
                        None => "–".into(),
                    },
                    (_, Some(a)) => a["value"].as_str().unwrap_or("–").to_string(),
                };
                let note = a.and_then(|a| a["note"].as_str()).unwrap_or_default().to_string();
                vec![it["text"].as_str().unwrap_or_default().to_string(), svar, note]
            })
            .collect();
        pdf.heading("Sjekkliste");
        pdf.table(&[col("Punkt", 0.5), col("Svar", 0.15), col("Merknad", 0.35)], &rows);
    }
    if let Some(n) = t.note.filter(|n| !n.trim().is_empty()) {
        pdf.heading("Notat");
        pdf.rich_text(&n);
    }
    if !deviations.is_empty() {
        pdf.heading("Avvik");
        let rows: Vec<Vec<String>> = deviations
            .into_iter()
            .map(|d| {
                let alvor = match d.severity.as_str() {
                    "hoy" => "Høy",
                    "lav" => "Lav",
                    _ => "Middels",
                };
                let status = if d.status == "lukket" {
                    format!("Lukket{}", d.closing_note.map(|n| format!(": {n}")).unwrap_or_default())
                } else {
                    format!(
                        "Åpen{}",
                        d.due_date.map(|f| format!(", frist {}", dato(f))).unwrap_or_default()
                    )
                };
                vec![d.title, alvor.to_string(), status]
            })
            .collect();
        pdf.table(&[col("Avvik", 0.45), col("Alvor", 0.15), col("Status", 0.4)], &rows);
    }
    if !photos.is_empty() {
        pdf.heading("Bilder");
        pdf.photos(&photos);
    }

    Ok((title, pdf.render()?))
}

fn oslo_dag(t: chrono::DateTime<Utc>) -> NaiveDate {
    t.with_timezone(&crate::routes::sesongdrift::signering::oslo_offset(t))
        .date_naive()
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct DeviationReportQuery {
    /// Første dag (meldt). Standard ett år tilbake.
    pub fra: Option<NaiveDate>,
    /// Siste dag (meldt). Standard i dag.
    pub til: Option<NaiveDate>,
    /// Bare dette stedet.
    pub site_id: Option<Uuid>,
}

/// Avviksrapport (PDF): alle avvik meldt i perioden, pluss alle som fortsatt er åpne. For internkontroll,
/// styremøter og tilsyn.
#[utoipa::path(get, operation_id = "avvik_report", path = "/api/avvik/rapport", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), DeviationReportQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody)))]
pub async fn deviation_report(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<DeviationReportQuery>,
) -> AppResult<impl IntoResponse> {
    if scope(ctx.role)? != Scope::All {
        return Err(AppError::Forbidden);
    }
    let today = crate::routes::sesongdrift::signering::oslo_today();
    let til = q.til.unwrap_or(today);
    let fra = q.fra.unwrap_or(til - chrono::Days::new(365));
    if fra > til {
        return Err(AppError::BadRequest("Fra-datoen må være før til-datoen".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let site_name = match q.site_id {
        Some(id) => Some(
            sqlx::query_scalar!("SELECT name FROM sites WHERE id = $1", id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(AppError::NotFound)?,
        ),
        None => None,
    };
    let rows = sqlx::query!(
        r#"SELECT d.title, d.severity, d.status, d.reported_at, d.due_date, d.closed_at, d.closing_note,
                  s.name AS "site_name?", o.name AS "object_name?", u.name AS "responsible?"
             FROM deviations d
             LEFT JOIN sites s ON s.id = d.site_id
             LEFT JOIN objects o ON o.id = d.object_id
             LEFT JOIN users u ON u.id = d.responsible_id
            WHERE ($3::uuid IS NULL OR d.site_id = $3)
              AND ((d.reported_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $1 AND $2 OR d.status = 'apen')
            ORDER BY d.status, d.reported_at DESC"#,
        fra,
        til,
        q.site_id,
    )
    .fetch_all(&mut *tx)
    .await?;
    let org = profil::fetch(&mut tx, ctx.org_id).await?;
    let logo = profil::logo(&mut tx, ctx.org_id).await?;
    tx.commit().await?;

    let title = match &site_name {
        Some(s) => format!("Avviksrapport – {s}"),
        None => "Avviksrapport".to_string(),
    };
    let mut pdf = Pdf::new(&title, format!("{} · laget med SpjelkDrift {}", org.name, dato(today)));
    let info: Vec<String> = [
        org.org_number.as_ref().map(|n| format!("Org.nr. {n}")),
        org.address.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    pdf.letterhead(logo, &org.name, &info);
    pdf.title_block(Some("Avviksrapport"), &title, None);
    let apne = rows.iter().filter(|r| r.status == "apen").count();
    let forfalt = rows
        .iter()
        .filter(|r| r.status == "apen" && r.due_date.is_some_and(|d| d < today))
        .count();
    let i_perioden = rows
        .iter()
        .filter(|r| {
            let d = oslo_dag(r.reported_at);
            d >= fra && d <= til
        })
        .count();
    let lukket = rows.iter().filter(|r| r.status == "lukket").count();
    pdf.facts(&[
        ("Periode", format!("{} – {}", dato(fra), dato(til))),
        ("Meldt i perioden", i_perioden.to_string()),
        ("Lukket", lukket.to_string()),
        ("Åpne nå", apne.to_string()),
        ("Over fristen", forfalt.to_string()),
    ]);

    let alvor = |s: &str| match s {
        "hoy" => "Høy",
        "lav" => "Lav",
        _ => "Middels",
    };
    let sted = |s: &Option<String>, o: &Option<String>| match (s, o) {
        (Some(s), Some(o)) => format!("{s}, {o}"),
        (Some(s), None) => s.clone(),
        (None, Some(o)) => o.clone(),
        _ => "–".into(),
    };
    let (open, closed): (Vec<_>, Vec<_>) = rows.into_iter().partition(|r| r.status == "apen");
    if !open.is_empty() {
        pdf.heading("Åpne avvik");
        let rader: Vec<Vec<String>> = open
            .iter()
            .map(|r| {
                vec![
                    dato(oslo_dag(r.reported_at)),
                    r.title.clone(),
                    sted(&r.site_name, &r.object_name),
                    alvor(&r.severity).into(),
                    r.responsible.clone().unwrap_or_else(|| "–".into()),
                    r.due_date
                        .map(|d| {
                            if d < today {
                                format!("{} (passert)", dato(d))
                            } else {
                                dato(d)
                            }
                        })
                        .unwrap_or_else(|| "–".into()),
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Meldt", 0.12),
                col("Avvik", 0.3),
                col("Sted", 0.2),
                col("Alvor", 0.1),
                col("Ansvarlig", 0.13),
                col("Frist", 0.15),
            ],
            &rader,
        );
    }
    if !closed.is_empty() {
        pdf.heading("Lukkede avvik");
        let rader: Vec<Vec<String>> = closed
            .iter()
            .map(|r| {
                vec![
                    dato(oslo_dag(r.reported_at)),
                    r.title.clone(),
                    sted(&r.site_name, &r.object_name),
                    r.closed_at.map(|d| dato(oslo_dag(d))).unwrap_or_default(),
                    r.closing_note.clone().unwrap_or_default(),
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Meldt", 0.12),
                col("Avvik", 0.28),
                col("Sted", 0.2),
                col("Lukket", 0.12),
                col("Tiltak", 0.28),
            ],
            &rader,
        );
    }
    if open.is_empty() && closed.is_empty() {
        pdf.space(8.0);
        pdf.text("Ingen avvik i perioden.", Weight::Regular, 11.0, color::MUTED);
    }

    let data = pdf.render()?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/pdf".to_string()),
            (header::CONTENT_DISPOSITION, disposition(&format!("{title}.pdf"))),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        data,
    ))
}
