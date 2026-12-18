//! HMS (modulen hms): uønskede hendelser (RUH). Alle ansatte melder fra mobilen på under et halvt
//! minutt, også uten dekning: id-en lages av appen, og samme hendelse sendt på nytt lagres én gang.
//! Administrator og driftsleder får push, og følger opp med årsak, tiltak, ansvarlig og frist.
//!
//! En hendelse kan si noe om en skade, altså helseopplysninger. Derfor ser bare ledelsen alle
//! hendelsene. Andre ser det de selv har meldt eller har ansvar for å følge opp.

use axum::{
    Json,
    body::Body,
    extract::{Path, Query, State},
    http::header,
    response::IntoResponse,
};
use chrono::{DateTime, Datelike, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use super::kjerne::{
    bilder::{self, Image, UploadQuery},
    can_work, check_place, check_staff_user,
};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{DeviationStatus, IncidentKind, clean},
    modules::Module,
    pdf::{CONTENT_W, Column, Pdf, Weight, color},
    routes::{filer::disposition, profil},
};

#[derive(Serialize, ToSchema)]
pub struct Incident {
    pub id: Uuid,
    pub kind: IncidentKind,
    pub title: String,
    pub description: Option<String>,
    pub occurred_at: DateTime<Utc>,
    /// Datoen det skjedde, i norsk tid.
    pub occurred_on: NaiveDate,
    pub site_id: Option<Uuid>,
    pub site_name: Option<String>,
    pub location: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub immediate_action: Option<String>,
    /// Personskade med fravær ut over skadedagen.
    pub absence: bool,
    pub status: DeviationStatus,
    pub responsible_id: Option<Uuid>,
    pub responsible_name: Option<String>,
    pub due_date: Option<NaiveDate>,
    pub cause: Option<String>,
    pub measures: Option<String>,
    pub reported_by_name: Option<String>,
    pub reported_at: DateTime<Utc>,
    pub closed_at: Option<DateTime<Utc>>,
    pub closing_note: Option<String>,
    /// Bilder (hent med `/api/bilder/{id}`).
    pub image_ids: Vec<Uuid>,
}

#[derive(Deserialize, ToSchema)]
pub struct NewIncident {
    /// Lages av appen, så hendelsen kan sendes på nytt uten å bli dobbelt.
    pub id: Uuid,
    pub kind: IncidentKind,
    pub title: String,
    pub description: Option<String>,
    /// Når det skjedde. Standard nå.
    pub occurred_at: Option<DateTime<Utc>>,
    pub site_id: Option<Uuid>,
    pub location: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub immediate_action: Option<String>,
    pub absence: Option<bool>,
}

#[derive(Deserialize, ToSchema)]
pub struct IncidentUpdate {
    pub kind: IncidentKind,
    pub title: String,
    pub description: Option<String>,
    pub occurred_at: DateTime<Utc>,
    pub site_id: Option<Uuid>,
    pub location: Option<String>,
    pub immediate_action: Option<String>,
    pub absence: bool,
    pub responsible_id: Option<Uuid>,
    pub due_date: Option<NaiveDate>,
    pub cause: Option<String>,
    pub measures: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct IncidentClose {
    /// Hva som ble gjort.
    pub note: Option<String>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct IncidentQuery {
    /// Uten: alle.
    pub status: Option<DeviationStatus>,
    /// Fra og med dato (når det skjedde).
    pub fra: Option<NaiveDate>,
    /// Til og med dato.
    pub til: Option<NaiveDate>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct IncidentReportQuery {
    /// Året rapporten gjelder. Standard i år.
    pub ar: Option<i32>,
}

async fn fetch(
    tx: &mut Tx,
    ctx: &OrgContext,
    id: Option<Uuid>,
    status: Option<DeviationStatus>,
    from: Option<NaiveDate>,
    to: Option<NaiveDate>,
) -> AppResult<Vec<Incident>> {
    let rows = sqlx::query!(
        r#"SELECT i.id, i.kind, i.title, i.description, i.occurred_at,
                  (i.occurred_at AT TIME ZONE 'Europe/Oslo')::date AS "occurred_on!", i.site_id, s.name AS "site_name?", i.location,
                  i.lat, i.lon, i.immediate_action, i.absence, i.status, i.responsible_id, r.name AS "responsible_name?",
                  i.due_date, i.cause, i.measures, rb.name AS "reported_by_name?", i.reported_at, i.closed_at,
                  i.closing_note,
                  ARRAY(SELECT f.id FROM files f WHERE f.entity = 'incident' AND f.entity_id = i.id
                         ORDER BY f.created_at) AS "image_ids!"
             FROM incidents i
             LEFT JOIN sites s ON s.id = i.site_id
             LEFT JOIN users r ON r.id = i.responsible_id
             LEFT JOIN users rb ON rb.id = i.reported_by
            WHERE ($1::uuid IS NULL OR i.id = $1)
              AND ($2::text IS NULL OR i.status = $2)
              AND ($3::date IS NULL OR (i.occurred_at AT TIME ZONE 'Europe/Oslo')::date >= $3)
              AND ($4::date IS NULL OR (i.occurred_at AT TIME ZONE 'Europe/Oslo')::date <= $4)
              AND ($5 OR i.reported_by = $6 OR i.responsible_id = $6)
            ORDER BY i.status, i.occurred_at DESC"#,
        id,
        status.map(|s| s.as_str()),
        from,
        to,
        ctx.role.can_manage(),
        ctx.user.id,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(Incident {
                id: r.id,
                kind: IncidentKind::from_db(&r.kind)?,
                title: r.title,
                description: r.description,
                occurred_at: r.occurred_at,
                occurred_on: r.occurred_on,
                site_id: r.site_id,
                site_name: r.site_name,
                location: r.location,
                lat: r.lat,
                lon: r.lon,
                immediate_action: r.immediate_action,
                absence: r.absence,
                status: DeviationStatus::from_db(&r.status)?,
                responsible_id: r.responsible_id,
                responsible_name: r.responsible_name,
                due_date: r.due_date,
                cause: r.cause,
                measures: r.measures,
                reported_by_name: r.reported_by_name,
                reported_at: r.reported_at,
                closed_at: r.closed_at,
                closing_note: r.closing_note,
                image_ids: r.image_ids,
            })
        })
        .collect()
}

pub(crate) async fn fetch_visible(tx: &mut Tx, ctx: &OrgContext, id: Uuid) -> AppResult<Incident> {
    ctx.require_module(Module::Hms)?;
    fetch(tx, ctx, Some(id), None, None, None)
        .await?
        .pop()
        .ok_or(AppError::NotFound)
}

fn kind_text(k: IncidentKind) -> &'static str {
    match k {
        IncidentKind::Personskade => "Personskade",
        IncidentKind::Nestenulykke => "Nestenulykke",
        IncidentKind::Materiellskade => "Materiellskade",
        IncidentKind::Miljo => "Miljø",
        IncidentKind::Annet => "Annet",
    }
}

/// Hendelser brukeren ser: ledelsen ser alle, andre det de har meldt eller skal følge opp.
#[utoipa::path(get, operation_id = "hms_list", path = "/api/hms/hendelser", tag = "hms",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), IncidentQuery),
    responses((status = 200, body = [Incident]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<IncidentQuery>,
) -> AppResult<Json<Vec<Incident>>> {
    ctx.require_module(Module::Hms)?;
    if !ctx.role.is_staff() {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, &ctx, None, q.status, q.fra, q.til).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Meld en uønsket hendelse. Trygt å sende flere ganger med samme id.
#[utoipa::path(post, operation_id = "hms_create", path = "/api/hms/hendelser", tag = "hms",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = NewIncident,
    responses((status = 200, body = Incident), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<NewIncident>,
) -> AppResult<Json<Incident>> {
    ctx.require_module(Module::Hms)?;
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::BadRequest("Skriv kort hva som skjedde".into()));
    }
    if let (Some(lat), Some(lon)) = (input.lat, input.lon)
        && (!(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon))
    {
        return Err(AppError::BadRequest("Ugyldig posisjon".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    // Samme hendelse sendt på nytt fra en telefon som mistet svaret.
    if let Ok(existing) = fetch_visible(&mut tx, &ctx, input.id).await {
        tx.commit().await?;
        return Ok(Json(existing));
    }
    let site_id = check_place(&mut tx, input.site_id, None).await?;
    let now = Utc::now();
    let occurred_at = input.occurred_at.filter(|t| *t <= now).unwrap_or(now);
    let inserted = sqlx::query_scalar!(
        r#"INSERT INTO incidents (id, organization_id, kind, title, description, occurred_at, site_id, location, lat,
                                  lon, immediate_action, absence, reported_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           ON CONFLICT DO NOTHING
           RETURNING id"#,
        input.id,
        ctx.org_id,
        input.kind.as_str(),
        title,
        clean(input.description),
        occurred_at,
        site_id,
        clean(input.location),
        input.lat,
        input.lon,
        clean(input.immediate_action),
        input.absence.unwrap_or(false),
        ctx.user.id,
    )
    .fetch_optional(&mut *tx)
    .await?;
    if inserted.is_none() {
        return Err(AppError::Conflict("Id-en er allerede brukt".into()));
    }
    let created = fetch_visible(&mut tx, &ctx, input.id).await?;
    audit::record(
        &mut tx,
        ctx.audit("incident.create", "incident", input.id, None::<&()>, Some(&created)),
    )
    .await?;
    let to = crate::push::managers(&mut tx, ctx.org_id, Some(ctx.user.id)).await?;
    crate::push::enqueue(
        &mut tx,
        ctx.org_id,
        &crate::push::Push {
            user_ids: to,
            title: format!("Uønsket hendelse: {}", kind_text(input.kind).to_lowercase()),
            body: match &created.site_name {
                Some(s) => format!("{title} · {s}"),
                None => title,
            },
            path: Some(format!("/hendelse/{}", created.id)),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

/// Følg opp en hendelse: type, beskrivelse, årsak, tiltak, ansvarlig og frist. Bare ledelsen.
#[utoipa::path(put, operation_id = "hms_update", path = "/api/hms/hendelser/{id}", tag = "hms",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = IncidentUpdate,
    responses((status = 200, body = Incident), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<IncidentUpdate>,
) -> AppResult<Json<Incident>> {
    ctx.require_module(Module::Hms)?;
    ctx.require_manager()?;
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err(AppError::BadRequest("Hendelsen må ha en tittel".into()));
    }
    if input.occurred_at > Utc::now() {
        return Err(AppError::BadRequest("Tidspunktet kan ikke være fram i tid".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_visible(&mut tx, &ctx, id).await?;
    let site_id = check_place(&mut tx, input.site_id, None).await?;
    check_staff_user(&mut tx, input.responsible_id).await?;
    sqlx::query!(
        r#"UPDATE incidents
              SET kind = $2, title = $3, description = $4, occurred_at = $5, site_id = $6, location = $7,
                  immediate_action = $8, absence = $9, responsible_id = $10, due_date = $11, cause = $12, measures = $13
            WHERE id = $1"#,
        id,
        input.kind.as_str(),
        title,
        clean(input.description),
        input.occurred_at,
        site_id,
        clean(input.location),
        clean(input.immediate_action),
        input.absence,
        input.responsible_id,
        input.due_date,
        clean(input.cause),
        clean(input.measures),
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_visible(&mut tx, &ctx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("incident.update", "incident", id, Some(&before), Some(&after)),
    )
    .await?;
    if after.responsible_id.is_some() && after.responsible_id != before.responsible_id {
        crate::push::enqueue(
            &mut tx,
            ctx.org_id,
            &crate::push::Push {
                user_ids: after.responsible_id.filter(|u| *u != ctx.user.id).into_iter().collect(),
                title: "Du skal følge opp en hendelse".into(),
                body: after.title.clone(),
                path: Some(format!("/hendelse/{}", after.id)),
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(after))
}

/// Lukk en hendelse når tiltakene er gjort. Ledelsen eller den som har ansvaret.
#[utoipa::path(post, operation_id = "hms_close", path = "/api/hms/hendelser/{id}/lukk", tag = "hms",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = IncidentClose,
    responses((status = 200, body = Incident), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn close(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<IncidentClose>,
) -> AppResult<Json<Incident>> {
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_visible(&mut tx, &ctx, id).await?;
    if !ctx.role.can_manage() && before.responsible_id != Some(ctx.user.id) {
        return Err(AppError::Forbidden);
    }
    sqlx::query!(
        r#"UPDATE incidents SET status = 'lukket', closed_at = now(), closed_by = $2, closing_note = $3
            WHERE id = $1 AND status = 'apen'"#,
        id,
        ctx.user.id,
        clean(input.note),
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_visible(&mut tx, &ctx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("incident.close", "incident", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Legg et bilde på en hendelse.
#[utoipa::path(post, operation_id = "hms_add_image", path = "/api/hms/hendelser/{id}/bilder", tag = "hms",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), UploadQuery),
    request_body(content = Vec<u8>, content_type = "image/jpeg"),
    responses((status = 200, body = Image), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn add_image(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<UploadQuery>,
    body: Body,
) -> AppResult<Json<Image>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    fetch_visible(&mut tx, &ctx, id).await?;
    let image = bilder::store(&mut tx, &ctx, "incident", id, q.id, body).await?;
    tx.commit().await?;
    Ok(Json(image))
}

fn col(title: &'static str, share: f32, right: bool) -> Column<'static> {
    Column {
        title,
        width: CONTENT_W * share,
        right,
    }
}

const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Des",
];

/// Årsrapport over uønskede hendelser som PDF: antall per type og måned, og alle hendelsene med
/// status. Uten navn, klar for verneombud, AMU og styret.
#[utoipa::path(get, operation_id = "hms_report", path = "/api/hms/rapport", tag = "hms",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), IncidentReportQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 403, body = ErrorBody)))]
pub async fn report(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<IncidentReportQuery>,
) -> AppResult<impl IntoResponse> {
    ctx.require_module(Module::Hms)?;
    ctx.require_manager()?;
    let today = Utc::now().date_naive();
    let year = q.ar.unwrap_or(today.year()).clamp(2000, 2100);
    let from = NaiveDate::from_ymd_opt(year, 1, 1).ok_or_else(|| AppError::BadRequest("Ugyldig år".into()))?;
    let to = NaiveDate::from_ymd_opt(year, 12, 31).ok_or_else(|| AppError::BadRequest("Ugyldig år".into()))?;
    let mut tx = ctx.begin(&state.pool).await?;
    let mut list = fetch(&mut tx, &ctx, None, None, Some(from), Some(to)).await?;
    let org = profil::fetch(&mut tx, ctx.org_id).await?;
    let logo = profil::logo(&mut tx, ctx.org_id).await?;
    tx.commit().await?;
    list.sort_by_key(|i| i.occurred_at);

    let kinds = [
        IncidentKind::Personskade,
        IncidentKind::Nestenulykke,
        IncidentKind::Materiellskade,
        IncidentKind::Miljo,
        IncidentKind::Annet,
    ];
    let mut per_month = [[0u32; 12]; 5];
    for i in &list {
        let m = i.occurred_on.month0() as usize;
        if let Some(k) = kinds.iter().position(|k| *k == i.kind) {
            per_month[k][m] += 1;
        }
    }

    let title = format!("Uønskede hendelser {year}");
    let mut pdf = Pdf::new(
        &title,
        format!("{} · laget med SpjelkDrift {}", org.name, today.format("%d.%m.%Y")),
    );
    let info: Vec<String> = [
        org.org_number.as_ref().map(|n| format!("Org.nr. {n}")),
        org.address.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    pdf.letterhead(logo, &org.name, &info);
    pdf.text(&title, Weight::Bold, 22.0, color::TEXT);
    pdf.space(4.0);
    let open = list.iter().filter(|i| i.status == DeviationStatus::Apen).count();
    let absence = list.iter().filter(|i| i.absence).count();
    pdf.facts(&[
        ("Meldt", format!("{} hendelser", list.len())),
        ("Åpne", format!("{open} følges fortsatt opp")),
        ("Fraværsskader", absence.to_string()),
    ]);

    pdf.heading("Per type og måned");
    let mut columns = vec![col("Type", 0.22, false)];
    for m in MONTHS {
        columns.push(col(m, 0.06, true));
    }
    columns.push(col("Sum", 0.06, true));
    let rows: Vec<Vec<String>> = kinds
        .iter()
        .zip(per_month.iter())
        .map(|(k, months)| {
            let mut row = vec![kind_text(*k).to_string()];
            row.extend(months.iter().map(|n| if *n == 0 { "–".into() } else { n.to_string() }));
            row.push(months.iter().sum::<u32>().to_string());
            row
        })
        .collect();
    pdf.table(&columns, &rows);

    pdf.heading("Hendelsene");
    if list.is_empty() {
        pdf.text("Ingen hendelser er meldt.", Weight::Regular, 10.0, color::MUTED);
    } else {
        let rows: Vec<Vec<String>> = list
            .iter()
            .map(|i| {
                let mut what = i.title.clone();
                if let Some(m) = &i.measures {
                    what.push_str(&format!(" Tiltak: {m}"));
                }
                vec![
                    i.occurred_on.format("%d.%m").to_string(),
                    kind_text(i.kind).into(),
                    what,
                    i.site_name
                        .clone()
                        .or_else(|| i.location.clone())
                        .unwrap_or_else(|| "–".into()),
                    match i.status {
                        DeviationStatus::Apen => "Åpen".into(),
                        DeviationStatus::Lukket => "Lukket".into(),
                    },
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Dato", 0.09, false),
                col("Type", 0.16, false),
                col("Hva skjedde", 0.43, false),
                col("Sted", 0.16, false),
                col("Status", 0.16, false),
            ],
            &rows,
        );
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
