//! Brannvern (modulen brannvern): brannopplysninger per bygg, logg over brannøvelser, oversikt og
//! brannperm som PDF.
//!
//! Selve kontrollene er vanlige planer i årshjulet (modul brannvern) med sjekkliste fra biblioteket, og
//! funn er vanlige avvik. Denne modulen samler det som hører til brannvernet per bygg, slik at eieren
//! kan vise tilsynet en oppdatert brannperm når som helst.

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::IntoResponse,
};
use chrono::{Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::kjerne::{Scope, check_place, check_staff_user, scope};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{DrillKind, clean},
    modules::Module,
    pdf::{CONTENT_W, Column, Pdf, Weight, color},
    roles::Role,
    routes::{filer::disposition, profil},
};

#[derive(Serialize, Deserialize, ToSchema, Default)]
pub struct FireProfile {
    pub site_id: Uuid,
    pub responsible_user_id: Option<Uuid>,
    /// Navnet på brannansvarlig: brukerens navn, eller navnet som er skrevet inn.
    pub responsible_name: Option<String>,
    pub responsible_phone: Option<String>,
    /// For eksempel «Boligblokk, 24 leiligheter».
    pub usage: Option<String>,
    /// Risikoklasse 1–6 (TEK17 § 11-2).
    pub risk_class: Option<i32>,
    /// Hvor mange som normalt er i bygget.
    pub persons: Option<i32>,
    pub escape_routes: Option<String>,
    pub meeting_point: Option<String>,
    pub notes: Option<String>,
    /// Satt når opplysningene er lagret minst én gang.
    pub updated_at: Option<chrono::DateTime<Utc>>,
}

#[derive(Deserialize, ToSchema)]
pub struct FireProfileInput {
    /// En bruker i organisasjonen. Ellers navn og telefon under.
    pub responsible_user_id: Option<Uuid>,
    pub responsible_name: Option<String>,
    pub responsible_phone: Option<String>,
    pub usage: Option<String>,
    pub risk_class: Option<i32>,
    pub persons: Option<i32>,
    pub escape_routes: Option<String>,
    pub meeting_point: Option<String>,
    pub notes: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct FireDrill {
    pub id: Uuid,
    pub site_id: Uuid,
    pub site_name: String,
    pub held_on: NaiveDate,
    pub kind: DrillKind,
    pub participants: Option<i32>,
    pub duration_minutes: Option<i32>,
    pub notes: Option<String>,
    pub findings: Option<String>,
    pub created_by_name: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct FireDrillInput {
    /// Lages av appen, så samme øvelse kan sendes på nytt fra køen uten å bli dobbel.
    pub id: Option<Uuid>,
    pub site_id: Uuid,
    pub held_on: NaiveDate,
    pub kind: DrillKind,
    pub participants: Option<i32>,
    pub duration_minutes: Option<i32>,
    pub notes: Option<String>,
    pub findings: Option<String>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct FireDrillQuery {
    pub site_id: Option<Uuid>,
}

/// Status for brannvernet i ett bygg.
#[derive(Serialize, ToSchema)]
pub struct FireSiteStatus {
    pub site_id: Uuid,
    pub site_name: String,
    pub responsible_name: Option<String>,
    pub last_drill: Option<NaiveDate>,
    /// Ingen øvelse siste 12 måneder.
    pub drill_overdue: bool,
    pub open_deviations: i64,
    /// Brannvern-oppgaver som har passert fristen uten å være utført.
    pub overdue_tasks: i64,
    /// Neste forfall i årshjulet for brannvern på stedet.
    pub next_control: Option<NaiveDate>,
}

fn can_read(ctx: &OrgContext) -> AppResult<()> {
    ctx.require_module(Module::Brannvern)?;
    if scope(ctx.role)? != Scope::All {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

/// Driftsleder, administrator og brannvernleder kan endre brannvernet.
fn can_write(ctx: &OrgContext) -> AppResult<()> {
    ctx.require_module(Module::Brannvern)?;
    if ctx.role.can_manage() || ctx.role == Role::Brannvernleder {
        Ok(())
    } else {
        Err(AppError::Forbidden)
    }
}

async fn fetch_profile(tx: &mut Tx, site_id: Uuid) -> AppResult<FireProfile> {
    sqlx::query_scalar!("SELECT id FROM sites WHERE id = $1", site_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(AppError::NotFound)?;
    let row = sqlx::query!(
        r#"SELECT p.responsible_user_id, COALESCE(u.name, p.responsible_name) AS responsible_name,
                  p.responsible_phone, p.usage, p.risk_class, p.persons, p.escape_routes, p.meeting_point, p.notes,
                  p.updated_at
             FROM fire_profiles p
             LEFT JOIN users u ON u.id = p.responsible_user_id
            WHERE p.site_id = $1"#,
        site_id
    )
    .fetch_optional(&mut **tx)
    .await?;
    Ok(match row {
        Some(r) => FireProfile {
            site_id,
            responsible_user_id: r.responsible_user_id,
            responsible_name: r.responsible_name,
            responsible_phone: r.responsible_phone,
            usage: r.usage,
            risk_class: r.risk_class,
            persons: r.persons,
            escape_routes: r.escape_routes,
            meeting_point: r.meeting_point,
            notes: r.notes,
            updated_at: Some(r.updated_at),
        },
        None => FireProfile {
            site_id,
            ..Default::default()
        },
    })
}

/// Brannopplysningene for et bygg. Tomme felt hvis ingenting er fylt ut ennå.
#[utoipa::path(get, operation_id = "brannvern_profile", path = "/api/steder/{id}/brannvern", tag = "brannvern",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = FireProfile), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn profile(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<FireProfile>> {
    can_read(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let p = fetch_profile(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(p))
}

/// Lagre brannopplysningene for et bygg.
#[utoipa::path(put, operation_id = "brannvern_profile_save", path = "/api/steder/{id}/brannvern", tag = "brannvern",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = FireProfileInput,
    responses((status = 200, body = FireProfile), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn save_profile(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<FireProfileInput>,
) -> AppResult<Json<FireProfile>> {
    can_write(&ctx)?;
    if input.risk_class.is_some_and(|r| !(1..=6).contains(&r)) {
        return Err(AppError::BadRequest("Risikoklassen må være fra 1 til 6".into()));
    }
    if input.persons.is_some_and(|p| p < 0) {
        return Err(AppError::BadRequest("Antall personer kan ikke være negativt".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_profile(&mut tx, id).await?;
    check_staff_user(&mut tx, input.responsible_user_id).await?;
    // Er brannansvarlig en bruker, er det brukerens navn som gjelder.
    let name = if input.responsible_user_id.is_some() {
        None
    } else {
        clean(input.responsible_name)
    };
    sqlx::query!(
        r#"INSERT INTO fire_profiles (site_id, organization_id, responsible_user_id, responsible_name, responsible_phone,
                                      usage, risk_class, persons, escape_routes, meeting_point, notes, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           ON CONFLICT (site_id) DO UPDATE
              SET responsible_user_id = EXCLUDED.responsible_user_id, responsible_name = EXCLUDED.responsible_name,
                  responsible_phone = EXCLUDED.responsible_phone, usage = EXCLUDED.usage,
                  risk_class = EXCLUDED.risk_class, persons = EXCLUDED.persons,
                  escape_routes = EXCLUDED.escape_routes, meeting_point = EXCLUDED.meeting_point,
                  notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now()"#,
        id,
        ctx.org_id,
        input.responsible_user_id,
        name,
        clean(input.responsible_phone),
        clean(input.usage),
        input.risk_class,
        input.persons,
        clean(input.escape_routes),
        clean(input.meeting_point),
        clean(input.notes),
        ctx.user.id,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_profile(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("fire_profile.save", "site", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

async fn fetch_drills(
    tx: &mut Tx,
    id: Option<Uuid>,
    site_id: Option<Uuid>,
    since: Option<NaiveDate>,
) -> AppResult<Vec<FireDrill>> {
    let rows = sqlx::query!(
        r#"SELECT d.id, d.site_id, s.name AS site_name, d.held_on, d.kind, d.participants, d.duration_minutes,
                  d.notes, d.findings, u.name AS "created_by_name?"
             FROM fire_drills d
             JOIN sites s ON s.id = d.site_id
             LEFT JOIN users u ON u.id = d.created_by
            WHERE ($1::uuid IS NULL OR d.id = $1)
              AND ($2::uuid IS NULL OR d.site_id = $2)
              AND ($3::date IS NULL OR d.held_on >= $3)
            ORDER BY d.held_on DESC, d.created_at DESC"#,
        id,
        site_id,
        since,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(FireDrill {
                id: r.id,
                site_id: r.site_id,
                site_name: r.site_name,
                held_on: r.held_on,
                kind: DrillKind::from_db(&r.kind)?,
                participants: r.participants,
                duration_minutes: r.duration_minutes,
                notes: r.notes,
                findings: r.findings,
                created_by_name: r.created_by_name,
            })
        })
        .collect()
}

/// Brannøvelser, nyeste først.
#[utoipa::path(get, operation_id = "brannvern_drills", path = "/api/brannvern/ovelser", tag = "brannvern",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), FireDrillQuery),
    responses((status = 200, body = [FireDrill]), (status = 403, body = ErrorBody)))]
pub async fn drills(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<FireDrillQuery>,
) -> AppResult<Json<Vec<FireDrill>>> {
    can_read(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch_drills(&mut tx, None, q.site_id, None).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Før inn en brannøvelse.
#[utoipa::path(post, operation_id = "brannvern_drill_create", path = "/api/brannvern/ovelser", tag = "brannvern",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = FireDrillInput,
    responses((status = 200, body = FireDrill), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create_drill(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<FireDrillInput>,
) -> AppResult<Json<FireDrill>> {
    can_write(&ctx)?;
    if input.held_on > Utc::now().date_naive() + Duration::days(1) {
        return Err(AppError::BadRequest("En øvelse kan ikke føres før den er holdt".into()));
    }
    if input.participants.is_some_and(|p| p < 0) || input.duration_minutes.is_some_and(|d| !(0..=1440).contains(&d)) {
        return Err(AppError::BadRequest("Ugyldig antall deltakere eller varighet".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    if let Some(id) = input.id {
        // Sendt før: svar med den som ble lagret.
        if let Some(drill) = fetch_drills(&mut tx, Some(id), None, None).await?.pop() {
            tx.commit().await?;
            return Ok(Json(drill));
        }
    }
    check_place(&mut tx, Some(input.site_id), None).await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO fire_drills (id, organization_id, site_id, held_on, kind, participants, duration_minutes, notes,
                                    findings, created_by)
           VALUES (COALESCE($10, gen_random_uuid()), $1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id"#,
        ctx.org_id,
        input.site_id,
        input.held_on,
        input.kind.as_str(),
        input.participants,
        input.duration_minutes,
        clean(input.notes),
        clean(input.findings),
        ctx.user.id,
        input.id,
    )
    .fetch_one(&mut *tx)
    .await?;
    let drill = fetch_drills(&mut tx, Some(id), None, None)
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit("fire_drill.create", "fire_drill", id, None::<&()>, Some(&drill)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(drill))
}

/// Slett en øvelse som ble ført feil.
#[utoipa::path(delete, operation_id = "brannvern_drill_delete", path = "/api/brannvern/ovelser/{id}", tag = "brannvern",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn delete_drill(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    can_write(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_drills(&mut tx, Some(id), None, None)
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    sqlx::query!("DELETE FROM fire_drills WHERE id = $1", id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        ctx.audit("fire_drill.delete", "fire_drill", id, Some(&before), None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Status for brannvernet per bygg: brannansvarlig, siste øvelse, åpne avvik, forfalte kontroller og neste
/// kontroll. Tar med steder som har brannopplysninger, øvelser eller brannvern i årshjulet.
#[utoipa::path(get, operation_id = "brannvern_overview", path = "/api/brannvern/oversikt", tag = "brannvern",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [FireSiteStatus]), (status = 403, body = ErrorBody)))]
pub async fn overview(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<FireSiteStatus>>> {
    can_read(&ctx)?;
    let today = Utc::now().date_naive();
    let mut tx = ctx.begin(&state.pool).await?;
    let rows = sqlx::query!(
        r#"SELECT s.id, s.name,
                  COALESCE(u.name, p.responsible_name) AS responsible_name,
                  (SELECT max(d.held_on) FROM fire_drills d WHERE d.site_id = s.id) AS last_drill,
                  (SELECT count(*) FROM deviations v WHERE v.site_id = s.id AND v.status = 'apen') AS "open_deviations!",
                  (SELECT count(*) FROM tasks t
                    WHERE t.site_id = s.id AND t.module = 'brannvern' AND t.status IN ('apen', 'pagar')
                      AND t.due_date < $1) AS "overdue_tasks!",
                  (SELECT min(tp.next_due) FROM task_plans tp
                    WHERE tp.site_id = s.id AND tp.module = 'brannvern' AND tp.active) AS next_control
             FROM sites s
             LEFT JOIN fire_profiles p ON p.site_id = s.id
             LEFT JOIN users u ON u.id = p.responsible_user_id
            WHERE p.site_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM fire_drills d WHERE d.site_id = s.id)
               OR EXISTS (SELECT 1 FROM task_plans tp WHERE tp.site_id = s.id AND tp.module = 'brannvern')
            ORDER BY s.name"#,
        today,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let year_ago = today - Duration::days(365);
    Ok(Json(
        rows.into_iter()
            .map(|r| FireSiteStatus {
                site_id: r.id,
                site_name: r.name,
                responsible_name: r.responsible_name,
                drill_overdue: r.last_drill.is_none_or(|d| d < year_ago),
                last_drill: r.last_drill,
                open_deviations: r.open_deviations,
                overdue_tasks: r.overdue_tasks,
                next_control: r.next_control,
            })
            .collect(),
    ))
}

fn col(title: &'static str, share: f32, right: bool) -> Column<'static> {
    Column {
        title,
        width: CONTENT_W * share,
        right,
    }
}

fn date(d: NaiveDate) -> String {
    d.format("%d.%m.%Y").to_string()
}

/// «hver måned», «hver 3. måned», «hvert år».
fn interval(unit: &str, count: i32) -> String {
    let (one, many) = match unit {
        "dag" => ("hver dag", "dag"),
        "uke" => ("hver uke", "uke"),
        "maaned" => ("hver måned", "måned"),
        _ => ("hvert år", "år"),
    };
    if count == 1 {
        one.to_string()
    } else if unit == "aar" {
        format!("hvert {count}. år")
    } else {
        format!("hver {count}. {many}")
    }
}

fn drill_kind(k: DrillKind) -> &'static str {
    match k {
        DrillKind::Evakuering => "Evakuering",
        DrillKind::Slukking => "Slukking",
        DrillKind::Varsling => "Varsling",
        DrillKind::Gjennomgang => "Gjennomgang",
    }
}

/// Brannpermen for et bygg som PDF: opplysninger, kontroller i årshjulet, utførte kontroller, åpne avvik,
/// utstyr, øvelser og brannvernsdokumenter. Til tilsyn og styret.
#[utoipa::path(get, operation_id = "brannvern_pdf", path = "/api/steder/{id}/brannperm", tag = "brannvern",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn pdf(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<impl IntoResponse> {
    can_read(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let (title, data) = brannperm(&mut tx, ctx.org_id, id).await?;
    tx.commit().await?;
    Ok(pdf_response(&title, data))
}

/// Lager brannpermen for et sted. Brukes også av kundesiden.
pub(crate) async fn brannperm(tx: &mut Tx, org_id: Uuid, id: Uuid) -> AppResult<(String, Vec<u8>)> {
    let today = Utc::now().date_naive();
    let year_ago = today - Duration::days(365);
    let site = sqlx::query!("SELECT name, address FROM sites WHERE id = $1", id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(AppError::NotFound)?;
    let prof = fetch_profile(tx, id).await?;
    let org = profil::fetch(tx, org_id).await?;
    let logo = profil::logo(tx, org_id).await?;
    let plans = sqlx::query!(
        r#"SELECT tp.title, tp.interval_unit, tp.interval_count, tp.next_due,
                  (SELECT max(t.completed_at) FROM tasks t WHERE t.plan_id = tp.id AND t.status = 'utfort') AS last_done
             FROM task_plans tp
            WHERE tp.site_id = $1 AND tp.module = 'brannvern' AND tp.active
            ORDER BY tp.next_due, tp.title"#,
        id
    )
    .fetch_all(&mut **tx)
    .await?;
    let done = sqlx::query!(
        r#"SELECT t.title, t.completed_at AS "completed_at!", u.name AS "by_name?",
                  (SELECT count(*) FROM deviations v WHERE v.task_id = t.id) AS "deviations!"
             FROM tasks t
             LEFT JOIN users u ON u.id = t.completed_by
            WHERE t.site_id = $1 AND t.module = 'brannvern' AND t.status = 'utfort' AND t.completed_at IS NOT NULL
              AND t.completed_at::date >= $2
            ORDER BY t.completed_at DESC"#,
        id,
        year_ago,
    )
    .fetch_all(&mut **tx)
    .await?;
    let deviations = sqlx::query!(
        r#"SELECT v.title, v.severity, v.due_date, v.reported_at
             FROM deviations v
            WHERE v.site_id = $1 AND v.status = 'apen'
            ORDER BY v.due_date NULLS LAST, v.reported_at"#,
        id
    )
    .fetch_all(&mut **tx)
    .await?;
    let objects = sqlx::query!(
        r#"SELECT name, category, location FROM objects
            WHERE site_id = $1 AND archived_at IS NULL
            ORDER BY category NULLS LAST, name"#,
        id
    )
    .fetch_all(&mut **tx)
    .await?;
    let drills = fetch_drills(tx, None, Some(id), Some(today - Duration::days(730))).await?;
    let documents = sqlx::query!(
        r#"SELECT COALESCE(title, filename) AS "title!", category, valid_until
             FROM files
            WHERE entity = 'site' AND kind = 'dokument' AND entity_id = $1 AND category ILIKE '%brann%'
            ORDER BY COALESCE(title, filename)"#,
        id
    )
    .fetch_all(&mut **tx)
    .await?;

    let title = format!("Brannperm – {}", site.name);
    let mut pdf = Pdf::new(&title, format!("{} · laget med SpjelkDrift {}", org.name, date(today)));
    let info: Vec<String> = [
        org.org_number.as_ref().map(|n| format!("Org.nr. {n}")),
        org.address.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    pdf.letterhead(logo, &org.name, &info);
    pdf.text("Brannperm", Weight::Bold, 22.0, color::TEXT);
    pdf.space(4.0);
    let mut facts = vec![("Bygg", site.name.clone())];
    if let Some(a) = site.address {
        facts.push(("Adresse", a));
    }
    let ansvarlig = match (&prof.responsible_name, &prof.responsible_phone) {
        (Some(n), Some(t)) => format!("{n}, tlf. {t}"),
        (Some(n), None) => n.clone(),
        (None, Some(t)) => format!("Tlf. {t}"),
        (None, None) => "Ikke satt".into(),
    };
    facts.push(("Brannansvarlig", ansvarlig));
    if let Some(u) = &prof.usage {
        facts.push(("Bruk", u.clone()));
    }
    if let Some(r) = prof.risk_class {
        facts.push(("Risikoklasse", r.to_string()));
    }
    if let Some(p) = prof.persons {
        facts.push(("Personer i bygget", p.to_string()));
    }
    if let Some(e) = &prof.escape_routes {
        facts.push(("Rømningsveier", e.clone()));
    }
    if let Some(m) = &prof.meeting_point {
        facts.push(("Møteplass", m.clone()));
    }
    if let Some(n) = &prof.notes {
        facts.push(("Merknad", n.clone()));
    }
    facts.push(("Oppdatert", date(today)));
    pdf.facts(&facts);

    let empty = |pdf: &mut Pdf, text: &str| {
        pdf.text(text, Weight::Regular, 10.0, color::MUTED);
        pdf.space(4.0);
    };

    pdf.heading("Faste kontroller");
    if plans.is_empty() {
        empty(&mut pdf, "Ingen brannkontroller er lagt inn i årshjulet for bygget.");
    } else {
        let rows: Vec<Vec<String>> = plans
            .iter()
            .map(|p| {
                let neste = if p.next_due < today {
                    format!("{} (forfalt)", date(p.next_due))
                } else {
                    date(p.next_due)
                };
                vec![
                    p.title.clone(),
                    interval(&p.interval_unit, p.interval_count),
                    p.last_done.map(|d| date(d.date_naive())).unwrap_or_else(|| "–".into()),
                    neste,
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Kontroll", 0.40, false),
                col("Hyppighet", 0.20, false),
                col("Sist utført", 0.20, false),
                col("Neste", 0.20, false),
            ],
            &rows,
        );
    }

    pdf.heading("Utførte kontroller siste 12 måneder");
    if done.is_empty() {
        empty(&mut pdf, "Ingen utførte brannkontroller siste 12 måneder.");
    } else {
        let rows: Vec<Vec<String>> = done
            .iter()
            .map(|t| {
                vec![
                    date(t.completed_at.date_naive()),
                    t.title.clone(),
                    t.by_name.clone().unwrap_or_else(|| "–".into()),
                    if t.deviations == 0 {
                        "Ingen".into()
                    } else {
                        t.deviations.to_string()
                    },
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Dato", 0.16, false),
                col("Kontroll", 0.44, false),
                col("Utført av", 0.26, false),
                col("Avvik", 0.14, true),
            ],
            &rows,
        );
    }

    pdf.heading("Åpne avvik");
    if deviations.is_empty() {
        empty(&mut pdf, "Ingen åpne avvik.");
    } else {
        let rows: Vec<Vec<String>> = deviations
            .iter()
            .map(|v| {
                vec![
                    v.title.clone(),
                    match v.severity.as_str() {
                        "hoy" => "Høy",
                        "lav" => "Lav",
                        _ => "Middels",
                    }
                    .into(),
                    date(v.reported_at.date_naive()),
                    v.due_date.map(date).unwrap_or_else(|| "–".into()),
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Avvik", 0.48, false),
                col("Alvor", 0.14, false),
                col("Meldt", 0.19, false),
                col("Frist", 0.19, false),
            ],
            &rows,
        );
    }

    pdf.heading("Utstyr");
    if objects.is_empty() {
        empty(&mut pdf, "Ingen objekter er registrert på bygget.");
    } else {
        let rows: Vec<Vec<String>> = objects
            .iter()
            .map(|o| {
                vec![
                    o.name.clone(),
                    o.category.clone().unwrap_or_else(|| "–".into()),
                    o.location.clone().unwrap_or_else(|| "–".into()),
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Objekt", 0.38, false),
                col("Kategori", 0.24, false),
                col("Plassering", 0.38, false),
            ],
            &rows,
        );
    }

    pdf.heading("Brannøvelser siste 2 år");
    if drills.is_empty() {
        empty(&mut pdf, "Ingen øvelser er ført.");
    } else {
        let rows: Vec<Vec<String>> = drills
            .iter()
            .map(|d| {
                let mut merknad = d.notes.clone().unwrap_or_default();
                if let Some(f) = &d.findings {
                    if !merknad.is_empty() {
                        merknad.push(' ');
                    }
                    merknad.push_str(&format!("Funn: {f}"));
                }
                vec![
                    date(d.held_on),
                    drill_kind(d.kind).into(),
                    d.participants.map_or("–".into(), |p| p.to_string()),
                    if merknad.is_empty() { "–".into() } else { merknad },
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Dato", 0.15, false),
                col("Type", 0.17, false),
                col("Deltakere", 0.13, true),
                col("Merknad", 0.55, false),
            ],
            &rows,
        );
    }
    if drills.first().is_none_or(|d| d.held_on < year_ago) {
        pdf.text(
            "Det er mer enn 12 måneder siden siste øvelse. Øvelser bør holdes minst én gang i året.",
            Weight::Regular,
            10.0,
            color::MUTED,
        );
    }

    if !documents.is_empty() {
        pdf.heading("Dokumenter");
        let rows: Vec<Vec<String>> = documents
            .iter()
            .map(|d| {
                vec![
                    d.title.clone(),
                    d.category.clone().unwrap_or_default(),
                    d.valid_until.map(date).unwrap_or_else(|| "–".into()),
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Dokument", 0.52, false),
                col("Kategori", 0.26, false),
                col("Gyldig til", 0.22, false),
            ],
            &rows,
        );
    }

    Ok((title, pdf.render()?))
}

/// PDF-svar med filnavn fra tittelen.
pub(crate) fn pdf_response(title: &str, data: Vec<u8>) -> impl IntoResponse + use<> {
    (
        [
            (header::CONTENT_TYPE, "application/pdf".to_string()),
            (header::CONTENT_DISPOSITION, disposition(&format!("{title}.pdf"))),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        data,
    )
}

#[cfg(test)]
mod tests {
    #[test]
    fn hyppighet_som_tekst() {
        assert_eq!(super::interval("maaned", 1), "hver måned");
        assert_eq!(super::interval("maaned", 3), "hver 3. måned");
        assert_eq!(super::interval("aar", 1), "hvert år");
        assert_eq!(super::interval("aar", 5), "hvert 5. år");
        assert_eq!(super::interval("uke", 2), "hver 2. uke");
    }
}
