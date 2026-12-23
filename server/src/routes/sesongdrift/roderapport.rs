//! Brøyterapport per rode, og lenker som deler den uten innlogging.
//!
//! Kommunen (eller en annen oppdragsgiver) vil se at roden er brøytet: når, hvor lenge og hvilke steder.
//! Entreprenøren lager en lenke per mottaker. Lenken viser rapporten som PDF, for en fast periode eller
//! løpende for sesongen. Førerens navn er ikke med: mottakeren trenger å vite at jobben er gjort, ikke hvem
//! som kjørte.

use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
    response::IntoResponse,
};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::{OrgContext, hash_token, new_token},
    db::{self, Tx},
    error::{AppError, AppResult, ErrorBody},
    kinds::clean,
    pdf::{CONTENT_W, Column, Pdf, Weight, color},
    routes::{brannvern::pdf_response, profil},
};

/// Hvor lenge en lenke virker når ingenting annet er valgt: en hel vintersesong.
const DEFAULT_DAYS: i64 = 200;
const MAX_DAYS: i64 = 400;
/// Lengste periode i én rapport.
const MAX_PERIOD_DAYS: i64 = 400;

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct RouteReportQuery {
    /// Første dag (YYYY-MM-DD). Standard: 1. oktober før `til`.
    pub fra: Option<NaiveDate>,
    /// Siste dag. Standard: i dag.
    pub til: Option<NaiveDate>,
}

#[derive(Serialize, ToSchema)]
pub struct RouteShare {
    pub id: Uuid,
    pub route_id: Uuid,
    pub recipient: String,
    pub from_date: NaiveDate,
    /// Tom: løpende til og med dagen rapporten åpnes.
    pub to_date: Option<NaiveDate>,
    pub created_at: DateTime<Utc>,
    pub expires_at: DateTime<Utc>,
    pub last_opened_at: Option<DateTime<Utc>>,
    pub created_by_name: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct RouteShareInput {
    /// Hvem lenken er til, for eksempel «Trondheim kommune, bydrift».
    pub recipient: String,
    pub from_date: NaiveDate,
    pub to_date: Option<NaiveDate>,
    /// Hvor mange dager lenken virker. Standard 200, høyst 400.
    pub days: Option<i64>,
}

#[derive(Serialize, ToSchema)]
pub struct RouteShareCreated {
    pub share: RouteShare,
    /// Vises bare nå. Bare en hash lagres.
    pub token: String,
    pub path: String,
    /// Full lenke når serveren vet adressen sin (`APP_URL`).
    pub url: Option<String>,
}

pub(crate) fn default_from(to: NaiveDate) -> NaiveDate {
    use chrono::Datelike;
    let year = if to.month() >= 10 { to.year() } else { to.year() - 1 };
    NaiveDate::from_ymd_opt(year, 10, 1).unwrap_or(to)
}

pub(crate) fn check_period(from: NaiveDate, to: NaiveDate) -> AppResult<()> {
    if to < from {
        return Err(AppError::BadRequest("Til-dato er før fra-dato".into()));
    }
    if (to - from).num_days() > MAX_PERIOD_DAYS {
        return Err(AppError::BadRequest("Perioden kan være høyst 400 dager".into()));
    }
    Ok(())
}

async fn route_name(tx: &mut Tx, id: Uuid) -> AppResult<String> {
    sqlx::query_scalar!("SELECT name FROM routes WHERE id = $1", id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(AppError::NotFound)
}

fn col(title: &'static str, share: f32, right: bool) -> Column<'static> {
    Column {
        title,
        width: CONTENT_W * share,
        right,
    }
}

fn hours(minutes: i64) -> String {
    format!("{} t {:02} min", minutes / 60, minutes % 60)
}

/// Lager PDF-en. Brukes både innlogget og fra en delt lenke.
async fn build(
    tx: &mut Tx,
    org_id: Uuid,
    route_id: Uuid,
    from: NaiveDate,
    to: NaiveDate,
    recipient: Option<&str>,
) -> AppResult<(String, Vec<u8>)> {
    let name = route_name(tx, route_id).await?;
    let sites = sqlx::query!(
        r#"SELECT s.id, s.name, s.address
             FROM route_sites rs JOIN sites s ON s.id = rs.site_id
            WHERE rs.route_id = $1
            ORDER BY rs.position"#,
        route_id,
    )
    .fetch_all(&mut **tx)
    .await?;
    // Et sted teller som brøytet når føreren har markert det, eller bilen har vært innom og kjørt videre
    // uten at stedet ble hoppet over (samme regel som kundesiden).
    let trips = sqlx::query!(
        r#"SELECT t.id,
                  (t.started_at AT TIME ZONE 'Europe/Oslo')::date AS "day!",
                  to_char(t.started_at AT TIME ZONE 'Europe/Oslo', 'HH24:MI') AS "start!",
                  to_char(t.ended_at AT TIME ZONE 'Europe/Oslo', 'HH24:MI') AS "end!",
                  (EXTRACT(EPOCH FROM t.ended_at - t.started_at) / 60)::bigint AS "minutes!",
                  (SELECT count(*) FROM site_visits v
                    WHERE v.trip_id = t.id AND v.status IS DISTINCT FROM 'hoppet_over'
                      AND (v.status = 'ferdig' OR v.left_at IS NOT NULL)
                      AND v.site_id IN (SELECT site_id FROM route_sites WHERE route_id = $1)) AS "done!",
                  -- Bare stedene som skulle ha det turen gjaldt, og de som likevel ble tatt.
                  (SELECT count(*) FROM route_sites rs
                    WHERE rs.route_id = $1
                      AND (rs.site_id IN (SELECT site_id FROM trip_route_sites WHERE trip_id = t.id)
                           OR rs.site_id IN (SELECT site_id FROM site_visits WHERE trip_id = t.id))) AS "total!",
                  (SELECT ST_Length(ST_MakeLine(p.position ORDER BY p.recorded_at)::geography)
                     FROM trip_points p WHERE p.trip_id = t.id) AS length_m
             FROM trips t
            WHERE t.route_id = $1 AND t.ended_at IS NOT NULL
              AND (t.started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $2 AND $3
            ORDER BY t.started_at"#,
        route_id,
        from,
        to,
    )
    .fetch_all(&mut **tx)
    .await?;
    let per_site = sqlx::query!(
        r#"SELECT v.site_id, count(*) AS "n!", max(COALESCE(v.status_at, v.left_at)) AS last_at,
                  to_char(max(COALESCE(v.status_at, v.left_at)) AT TIME ZONE 'Europe/Oslo', 'DD.MM.YYYY HH24:MI') AS last_text
             FROM site_visits v JOIN trips t ON t.id = v.trip_id
            WHERE t.route_id = $1 AND t.ended_at IS NOT NULL
              AND (t.started_at AT TIME ZONE 'Europe/Oslo')::date BETWEEN $2 AND $3
              AND v.status IS DISTINCT FROM 'hoppet_over' AND (v.status = 'ferdig' OR v.left_at IS NOT NULL)
            GROUP BY v.site_id"#,
        route_id,
        from,
        to,
    )
    .fetch_all(&mut **tx)
    .await?;
    let org = profil::fetch(tx, org_id).await?;
    let logo = profil::logo(tx, org_id).await?;

    let title = format!("Brøyterapport {name}");
    let today = super::signering::oslo_today();
    let mut pdf = Pdf::new(
        &title,
        format!("{} · laget med SpjelkDrift {}", org.name, today.format("%d.%m.%Y")),
    );
    let info: Vec<String> = [
        org.org_number.as_ref().map(|n| format!("Org.nr. {n}")),
        org.address.clone(),
        org.phone.clone(),
        org.email.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    pdf.letterhead(logo, &org.name, &info);
    pdf.text(&title, Weight::Bold, 22.0, color::TEXT);
    pdf.space(4.0);
    let total: i64 = trips.iter().map(|t| t.minutes).sum();
    let km: f64 = trips.iter().filter_map(|t| t.length_m).sum::<f64>() / 1000.0;
    let mut facts = vec![
        (
            "Periode",
            format!("{} – {}", from.format("%d.%m.%Y"), to.format("%d.%m.%Y")),
        ),
        ("Turer", trips.len().to_string()),
        ("Tid i alt", hours(total)),
        ("Steder på roden", sites.len().to_string()),
    ];
    if km > 0.0 {
        facts.push(("Kjørt", format!("{km:.1} km").replace('.', ",")));
    }
    if let Some(r) = recipient {
        facts.push(("Til", r.to_string()));
    }
    pdf.facts(&facts);

    pdf.heading("Turene");
    if trips.is_empty() {
        pdf.text("Ingen turer på roden i perioden.", Weight::Regular, 10.0, color::MUTED);
    } else {
        let rows: Vec<Vec<String>> = trips
            .iter()
            .map(|t| {
                vec![
                    t.day.format("%d.%m.%Y").to_string(),
                    format!("{}–{}", t.start, t.end),
                    hours(t.minutes),
                    format!("{} av {}", t.done.min(t.total), t.total),
                    t.length_m
                        .map(|m| format!("{:.1} km", m / 1000.0).replace('.', ","))
                        .unwrap_or_else(|| "–".into()),
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Dato", 0.2, false),
                col("Tid", 0.2, false),
                col("Varighet", 0.2, true),
                col("Steder brøytet", 0.2, true),
                col("Kjørt", 0.2, true),
            ],
            &rows,
        );
        pdf.text(
            "Kjørt lengde vises bare så lenge GPS-sporet er lagret (90 dager).",
            Weight::Regular,
            8.0,
            color::MUTED,
        );
    }

    pdf.heading("Stedene");
    if sites.is_empty() {
        pdf.text("Roden har ingen steder.", Weight::Regular, 10.0, color::MUTED);
    } else {
        let rows: Vec<Vec<String>> = sites
            .iter()
            .map(|s| {
                let v = per_site.iter().find(|v| v.site_id == s.id);
                let mut place = s.name.clone();
                if let Some(a) = &s.address {
                    place.push_str(&format!(", {a}"));
                }
                vec![
                    place,
                    v.map(|v| v.n.to_string()).unwrap_or_else(|| "0".into()),
                    v.and_then(|v| v.last_text.clone()).unwrap_or_else(|| "–".into()),
                ]
            })
            .collect();
        pdf.table(
            &[
                col("Sted", 0.56, false),
                col("Ganger", 0.14, true),
                col("Sist brøytet", 0.3, true),
            ],
            &rows,
        );
    }

    let data = pdf.render()?;
    Ok((title, data))
}

/// Brøyterapport for en rode som PDF.
#[utoipa::path(get, operation_id = "sesongdrift_route_report", path = "/api/sesongdrift/ruter/{id}/rapport",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), RouteReportQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 400, body = ErrorBody),
              (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn report(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Query(q): Query<RouteReportQuery>,
) -> AppResult<impl IntoResponse> {
    ctx.require_module(crate::modules::Module::Sesongdrift)?;
    ctx.require_manager()?;
    let to = q.til.unwrap_or_else(super::signering::oslo_today);
    let from = q.fra.unwrap_or_else(|| default_from(to));
    check_period(from, to)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let (title, data) = build(&mut tx, ctx.org_id, id, from, to, None).await?;
    tx.commit().await?;
    Ok(pdf_response(&title, data))
}

async fn fetch_shares(tx: &mut Tx, route_id: Option<Uuid>, id: Option<Uuid>) -> AppResult<Vec<RouteShare>> {
    let rows = sqlx::query_as!(
        RouteShare,
        r#"SELECT l.id, l.route_id, l.recipient, l.from_date, l.to_date, l.created_at, l.expires_at,
                  l.last_opened_at, u.name AS "created_by_name?"
             FROM route_share_links l LEFT JOIN users u ON u.id = l.created_by
            WHERE ($1::uuid IS NULL OR l.route_id = $1) AND ($2::uuid IS NULL OR l.id = $2)
              AND l.revoked_at IS NULL AND l.expires_at > now()
            ORDER BY l.created_at DESC"#,
        route_id,
        id,
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows)
}

/// Lenker som deler rodens rapport og fortsatt virker.
#[utoipa::path(get, operation_id = "sesongdrift_route_shares", path = "/api/sesongdrift/ruter/{id}/delinger",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 200, body = Vec<RouteShare>), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn list_shares(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Vec<RouteShare>>> {
    ctx.require_module(crate::modules::Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    route_name(&mut tx, id).await?;
    let list = fetch_shares(&mut tx, Some(id), None).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Del rodens rapport med en lenke, for eksempel med kommunen.
#[utoipa::path(post, operation_id = "sesongdrift_route_share_create", path = "/api/sesongdrift/ruter/{id}/delinger",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    request_body = RouteShareInput,
    responses((status = 200, body = RouteShareCreated), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn create_share(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<RouteShareInput>,
) -> AppResult<Json<RouteShareCreated>> {
    ctx.require_module(crate::modules::Module::Sesongdrift)?;
    ctx.require_manager()?;
    let recipient =
        clean(Some(input.recipient)).ok_or_else(|| AppError::BadRequest("Skriv hvem lenken er til".into()))?;
    if let Some(to) = input.to_date {
        check_period(input.from_date, to)?;
    }
    let days = input.days.unwrap_or(DEFAULT_DAYS);
    if !(1..=MAX_DAYS).contains(&days) {
        return Err(AppError::BadRequest("En lenke kan virke fra 1 til 400 dager".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    route_name(&mut tx, id).await?;
    let token = new_token();
    let share_id = sqlx::query_scalar!(
        r#"INSERT INTO route_share_links (organization_id, route_id, recipient, from_date, to_date, token_sha256,
                                          created_by, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id"#,
        ctx.org_id,
        id,
        recipient,
        input.from_date,
        input.to_date,
        hash_token(&token),
        ctx.user.id,
        Utc::now() + Duration::days(days),
    )
    .fetch_one(&mut *tx)
    .await?;
    let share = fetch_shares(&mut tx, None, Some(share_id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit("route_share.create", "route_share", share_id, None::<&()>, Some(&share)),
    )
    .await?;
    tx.commit().await?;
    let path = format!("/api/delt/rode/{token}");
    Ok(Json(RouteShareCreated {
        share,
        url: state
            .cfg
            .app_url
            .as_deref()
            .map(|u| format!("{}{path}", u.trim_end_matches('/'))),
        path,
        token,
    }))
}

/// Stopp en delt lenke.
#[utoipa::path(delete, operation_id = "sesongdrift_route_share_revoke", path = "/api/sesongdrift/delinger/{id}",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn revoke_share(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    ctx.require_module(crate::modules::Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    sqlx::query_scalar!(
        "UPDATE route_share_links SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING id",
        id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit("route_share.revoke", "route_share", id, None::<&()>, None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Delt brøyterapport, uten innlogging. Lenken er det eneste som gir tilgang.
#[utoipa::path(get, operation_id = "delt_rode", path = "/api/delt/rode/{token}", tag = "sesongdrift",
    security(()), params(("token" = String, Path)),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 404, body = ErrorBody)))]
pub async fn public_report(State(state): State<AppState>, Path(token): Path<String>) -> AppResult<impl IntoResponse> {
    let hash = hash_token(&token);
    let mut anon = db::anon_tx(&state.pool).await?;
    let org_id = sqlx::query_scalar!(r#"SELECT rodelenke_org($1) AS "org?""#, hash)
        .fetch_one(&mut *anon)
        .await?
        .ok_or(AppError::NotFound)?;
    anon.commit().await?;
    let mut tx = db::public_org_tx(&state.pool, org_id).await?;
    // Slås modulen av, slutter lenkene å virke.
    let enabled = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM organization_modules
                           WHERE organization_id = $1 AND module = 'sesongdrift' AND enabled) AS "on!""#,
        org_id
    )
    .fetch_one(&mut *tx)
    .await?;
    if !enabled {
        return Err(AppError::NotFound);
    }
    let link = sqlx::query!(
        r#"UPDATE route_share_links SET last_opened_at = now()
            WHERE token_sha256 = $1 AND revoked_at IS NULL AND expires_at > now()
            RETURNING id, route_id, recipient, from_date, to_date"#,
        hash
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let today = super::signering::oslo_today();
    let to = link.to_date.unwrap_or(today).min(today.max(link.from_date));
    let from = if (to - link.from_date).num_days() > MAX_PERIOD_DAYS {
        to - Duration::days(MAX_PERIOD_DAYS)
    } else {
        link.from_date
    };
    let (title, data) = build(&mut tx, org_id, link.route_id, from, to, Some(&link.recipient)).await?;
    audit::record_public(
        &mut tx,
        org_id,
        "route_share.open",
        "route_share",
        &link.id.to_string(),
        Some(json!({ "from": from, "to": to })),
    )
    .await?;
    tx.commit().await?;
    Ok(pdf_response(&title, data))
}
