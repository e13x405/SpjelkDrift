//! Brøyterapport per kunde (PDF): hver gang kundens steder ble brøytet i perioden. Borettslag og
//! næringskunder vil ha den til styret eller som bilag til fakturaen. Bedriften henter den for en kunde,
//! kunden selv fra kundesiden. Uten førerens navn, som roderapporten.

use axum::{
    extract::{Path, Query, State},
    response::IntoResponse,
};
use chrono::NaiveDate;
use uuid::Uuid;

use super::roderapport::{RouteReportQuery, check_period, default_from};
use crate::{
    app::AppState,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    pdf::{CONTENT_W, Column, Pdf, Weight, color},
    roles::Role,
    routes::{brannvern::pdf_response, profil},
};

fn col(title: &'static str, share: f32, right: bool) -> Column<'static> {
    Column {
        title,
        width: CONTENT_W * share,
        right,
    }
}

async fn build(
    tx: &mut Tx,
    org_id: Uuid,
    customer_id: Uuid,
    from: NaiveDate,
    to: NaiveDate,
) -> AppResult<(String, Vec<u8>)> {
    let customer = sqlx::query_scalar!("SELECT name FROM customers WHERE id = $1", customer_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(AppError::NotFound)?;
    let sites = sqlx::query!(
        "SELECT id, name, address FROM sites WHERE customer_id = $1 AND archived_at IS NULL ORDER BY name",
        customer_id
    )
    .fetch_all(&mut **tx)
    .await?;
    // Samme regel som kundesiden: ferdig markert, eller bilen var innom og kjørte videre uten å hoppe over.
    let visits = sqlx::query!(
        r#"SELECT s.name AS site_name,
                  to_char(COALESCE(v.status_at, v.left_at) AT TIME ZONE 'Europe/Oslo', 'DD.MM.YYYY') AS "day!",
                  to_char(COALESCE(v.arrived_at, v.status_at) AT TIME ZONE 'Europe/Oslo', 'HH24:MI') AS "from!",
                  to_char(COALESCE(v.status_at, v.left_at) AT TIME ZONE 'Europe/Oslo', 'HH24:MI') AS "to!",
                  v.site_id
             FROM site_visits v JOIN sites s ON s.id = v.site_id
            WHERE s.customer_id = $1 AND v.status IS DISTINCT FROM 'hoppet_over'
              AND (v.status = 'ferdig' OR v.left_at IS NOT NULL)
              AND COALESCE(v.status_at, v.left_at) IS NOT NULL
              AND (COALESCE(v.status_at, v.left_at) AT TIME ZONE 'Europe/Oslo')::date BETWEEN $2 AND $3
            ORDER BY COALESCE(v.status_at, v.left_at)"#,
        customer_id,
        from,
        to,
    )
    .fetch_all(&mut **tx)
    .await?;
    let org = profil::fetch(tx, org_id).await?;
    let logo = profil::logo(tx, org_id).await?;

    let title = format!("Brøyterapport {customer}");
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
    let days: std::collections::BTreeSet<&str> = visits.iter().map(|v| v.day.as_str()).collect();
    pdf.facts(&[
        ("Kunde", customer.clone()),
        (
            "Periode",
            format!("{} – {}", from.format("%d.%m.%Y"), to.format("%d.%m.%Y")),
        ),
        ("Dager med brøyting", days.len().to_string()),
        ("Besøk i alt", visits.len().to_string()),
    ]);

    pdf.heading("Per sted");
    if sites.is_empty() {
        pdf.text("Kunden har ingen steder.", Weight::Regular, 10.0, color::MUTED);
    } else {
        let rows: Vec<Vec<String>> = sites
            .iter()
            .map(|s| {
                let mine: Vec<_> = visits.iter().filter(|v| v.site_id == s.id).collect();
                let mut place = s.name.clone();
                if let Some(a) = &s.address {
                    place.push_str(&format!(", {a}"));
                }
                vec![
                    place,
                    mine.len().to_string(),
                    mine.last()
                        .map(|v| format!("{} kl. {}", v.day, v.to))
                        .unwrap_or_else(|| "–".into()),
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

    pdf.heading("Alle besøk");
    if visits.is_empty() {
        pdf.text(
            "Ingen brøyting registrert i perioden.",
            Weight::Regular,
            10.0,
            color::MUTED,
        );
    } else {
        let rows: Vec<Vec<String>> = visits
            .iter()
            .map(|v| {
                let tid = if v.from == v.to {
                    v.to.clone()
                } else {
                    format!("{}–{}", v.from, v.to)
                };
                vec![v.day.clone(), tid, v.site_name.clone()]
            })
            .collect();
        pdf.table(
            &[col("Dato", 0.2, false), col("Tid", 0.2, false), col("Sted", 0.6, false)],
            &rows,
        );
    }
    let data = pdf.render()?;
    Ok((title, data))
}

/// Brøyterapport for en kunde som PDF. For ledelsen.
#[utoipa::path(get, operation_id = "kunder_snow_report", path = "/api/kunder/{id}/broyterapport", tag = "sesongdrift",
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
    let (title, data) = build(&mut tx, ctx.org_id, id, from, to).await?;
    tx.commit().await?;
    Ok(pdf_response(&title, data))
}

/// Kundens egen brøyterapport som PDF, fra kundesiden.
#[utoipa::path(get, operation_id = "kundeside_snow_report", path = "/api/kundeside/broyterapport", tag = "kundeside",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), RouteReportQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 400, body = ErrorBody),
              (status = 403, body = ErrorBody)))]
pub async fn customer_report(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<RouteReportQuery>,
) -> AppResult<impl IntoResponse> {
    if ctx.role != Role::Kunde {
        return Err(AppError::Forbidden);
    }
    let to = q.til.unwrap_or_else(super::signering::oslo_today);
    let from = q.fra.unwrap_or_else(|| default_from(to));
    check_period(from, to)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = sqlx::query_scalar!(
        "SELECT customer_id FROM memberships WHERE organization_id = $1 AND user_id = $2",
        ctx.org_id,
        ctx.user.id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .flatten()
    .ok_or(AppError::Forbidden)?;
    let (title, data) = build(&mut tx, ctx.org_id, customer_id, from, to).await?;
    tx.commit().await?;
    Ok(pdf_response(&title, data))
}
