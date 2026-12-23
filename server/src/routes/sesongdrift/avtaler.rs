//! Prisavtaler med sluttkunden. En avtale har linjer, for eksempel fastpris for sesongen
//! pluss et beløp per tur over 20 turer.

use std::collections::HashMap;

use axum::{
    Json,
    extract::{Path, Query, State},
};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{PriceKind, TripActivity, clean, required_name},
    modules::Module,
};

#[derive(Serialize, Deserialize, ToSchema, Clone)]
pub struct AgreementLine {
    pub kind: PriceKind,
    /// Beløp i øre eks. mva.
    pub amount_ore: i64,
    /// Tom betyr alle kundens steder.
    pub site_id: Option<Uuid>,
    /// Bare for `per_tur`: betales først etter så mange turer i perioden.
    pub after_visits: Option<i32>,
    pub note: Option<String>,
    /// Bare for `per_tur` og `per_time`: linjen gjelder bare denne aktiviteten (f.eks. strøing).
    /// Tom betyr alle aktiviteter.
    #[serde(default)]
    pub activity: Option<TripActivity>,
}

#[derive(Serialize, ToSchema)]
pub struct Agreement {
    pub id: Uuid,
    pub customer_id: Uuid,
    pub customer_name: String,
    pub name: String,
    pub valid_from: Option<NaiveDate>,
    pub valid_to: Option<NaiveDate>,
    pub lines: Vec<AgreementLine>,
    /// Egne vilkår, f.eks. tidspunkter, snødybde, ansvar og oppsigelse. Står i avtale-PDF-en.
    pub terms: Option<String>,
    pub archived: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct AgreementInput {
    pub customer_id: Uuid,
    pub name: String,
    pub valid_from: Option<NaiveDate>,
    pub valid_to: Option<NaiveDate>,
    pub lines: Vec<AgreementLine>,
    /// Egne vilkår. Fritekst; avsnitt skilles med tom linje, og linjer som starter med «- » blir punkter.
    #[serde(default)]
    pub terms: Option<String>,
    #[serde(default)]
    pub archived: bool,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Ta med arkiverte.
    #[serde(default)]
    pub arkiverte: bool,
    /// Bare avtaler for denne kunden.
    pub kunde: Option<Uuid>,
}

pub(crate) async fn fetch(
    tx: &mut Tx,
    id: Option<Uuid>,
    customer: Option<Uuid>,
    include_archived: bool,
) -> AppResult<Vec<Agreement>> {
    let rows = sqlx::query!(
        r#"SELECT a.id, a.customer_id, c.name AS customer_name, a.name, a.valid_from, a.valid_to, a.terms,
                  a.archived_at IS NOT NULL AS "archived!"
             FROM agreements a JOIN customers c ON c.id = a.customer_id
            WHERE ($1::uuid IS NULL OR a.id = $1)
              AND ($2::uuid IS NULL OR a.customer_id = $2)
              AND ($3 OR a.archived_at IS NULL)
            ORDER BY c.name, a.name"#,
        id,
        customer,
        include_archived,
    )
    .fetch_all(&mut **tx)
    .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.id).collect();
    let line_rows = sqlx::query!(
        r#"SELECT agreement_id, kind, amount_ore, site_id, after_visits, note, activity
             FROM agreement_lines WHERE agreement_id = ANY($1) ORDER BY position"#,
        &ids,
    )
    .fetch_all(&mut **tx)
    .await?;
    let mut lines: HashMap<Uuid, Vec<AgreementLine>> = HashMap::new();
    for l in line_rows {
        lines.entry(l.agreement_id).or_default().push(AgreementLine {
            kind: PriceKind::from_db(&l.kind)?,
            amount_ore: l.amount_ore,
            site_id: l.site_id,
            after_visits: l.after_visits,
            note: l.note,
            activity: l.activity.as_deref().map(TripActivity::from_db).transpose()?,
        });
    }
    Ok(rows
        .into_iter()
        .map(|r| Agreement {
            lines: lines.remove(&r.id).unwrap_or_default(),
            id: r.id,
            customer_id: r.customer_id,
            customer_name: r.customer_name,
            name: r.name,
            valid_from: r.valid_from,
            valid_to: r.valid_to,
            terms: r.terms,
            archived: r.archived,
        })
        .collect())
}

pub(crate) async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<Agreement> {
    fetch(tx, Some(id), None, true).await?.pop().ok_or(AppError::NotFound)
}

/// Lengste vilkårstekst, i tegn (ca. 8 sider).
pub const MAX_TERMS: usize = 20_000;

fn check(input: &AgreementInput) -> AppResult<String> {
    if let (Some(from), Some(to)) = (input.valid_from, input.valid_to)
        && to < from
    {
        return Err(AppError::BadRequest("Sluttdato er før startdato".into()));
    }
    if input.terms.as_deref().is_some_and(|t| t.chars().count() > MAX_TERMS) {
        return Err(AppError::BadRequest("Vilkårene er for lange".into()));
    }
    if input.lines.is_empty() {
        return Err(AppError::BadRequest("Avtalen må ha minst én prislinje".into()));
    }
    for l in &input.lines {
        if l.amount_ore < 0 {
            return Err(AppError::BadRequest("Beløp kan ikke være negativt".into()));
        }
        if l.after_visits.is_some() && l.kind != PriceKind::PerTur {
            return Err(AppError::BadRequest(
                "«Etter antall turer» gjelder bare pris per tur".into(),
            ));
        }
        if l.activity.is_some() && !matches!(l.kind, PriceKind::PerTur | PriceKind::PerTime) {
            return Err(AppError::BadRequest(
                "Aktivitet kan bare velges for pris per tur og per time".into(),
            ));
        }
        if l.after_visits.is_some_and(|n| n < 0) {
            return Err(AppError::BadRequest("Antall turer kan ikke være negativt".into()));
        }
    }
    required_name(&input.name, "Avtalen")
}

pub(super) async fn set_lines(tx: &mut Tx, org_id: Uuid, agreement_id: Uuid, lines: &[AgreementLine]) -> AppResult<()> {
    sqlx::query!("DELETE FROM agreement_lines WHERE agreement_id = $1", agreement_id)
        .execute(&mut **tx)
        .await?;
    for (i, l) in lines.iter().enumerate() {
        sqlx::query!(
            r#"INSERT INTO agreement_lines (organization_id, agreement_id, position, kind, amount_ore, site_id,
                                            after_visits, note, activity)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)"#,
            org_id,
            agreement_id,
            i as i32,
            l.kind.as_str(),
            l.amount_ore,
            l.site_id,
            l.after_visits,
            clean(l.note.clone()),
            l.activity.map(|a| a.as_str()),
        )
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// Kort tekst om prismodellen, f.eks. «Fastpris + per tur over 20». Vises til sjåføren uten beløp.
pub fn price_label(lines: &[&AgreementLine]) -> Option<String> {
    let mut parts: Vec<String> = Vec::new();
    for l in lines {
        let part = match (l.kind, l.after_visits) {
            (PriceKind::Fastpris, _) => "fastpris".to_string(),
            (PriceKind::PerTur, Some(n)) if n > 0 => format!("per tur over {n}"),
            (PriceKind::PerTur, _) => "per tur".to_string(),
            (PriceKind::PerTime, _) => "per time".to_string(),
            (PriceKind::PerJobb, _) => "per jobb".to_string(),
        };
        let part = match l.activity {
            Some(a) => format!("{part} ({})", a.label()),
            None => part,
        };
        if !parts.contains(&part) {
            parts.push(part);
        }
    }
    let mut label = parts.join(" + ");
    if let Some(first) = label.get_mut(0..1) {
        first.make_ascii_uppercase();
    }
    (!label.is_empty()).then_some(label)
}

#[utoipa::path(get, operation_id = "avtaler_list", path = "/api/sesongdrift/avtaler", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Agreement]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Agreement>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, q.kunde, q.arkiverte).await?;
    tx.commit().await?;
    Ok(Json(list))
}

#[utoipa::path(post, operation_id = "avtaler_create", path = "/api/sesongdrift/avtaler", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = AgreementInput,
    responses((status = 200, body = Agreement), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<AgreementInput>,
) -> AppResult<Json<Agreement>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let name = check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO agreements (organization_id, customer_id, name, valid_from, valid_to, archived_at, terms)
           VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN now() END, $7) RETURNING id"#,
        ctx.org_id,
        input.customer_id,
        name,
        input.valid_from,
        input.valid_to,
        input.archived,
        clean(input.terms.clone()),
    )
    .fetch_one(&mut *tx)
    .await?;
    set_lines(&mut tx, ctx.org_id, id, &input.lines).await?;
    let created = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("agreement.create", "agreement", id, None::<&()>, Some(&created)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

#[utoipa::path(put, operation_id = "avtaler_update", path = "/api/sesongdrift/avtaler/{id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = AgreementInput,
    responses((status = 200, body = Agreement), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<AgreementInput>,
) -> AppResult<Json<Agreement>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let name = check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!(
        r#"UPDATE agreements
              SET customer_id = $2, name = $3, valid_from = $4, valid_to = $5,
                  archived_at = CASE WHEN $6 THEN COALESCE(archived_at, now()) END, terms = $7
            WHERE id = $1"#,
        id,
        input.customer_id,
        name,
        input.valid_from,
        input.valid_to,
        input.archived,
        clean(input.terms.clone()),
    )
    .execute(&mut *tx)
    .await?;
    set_lines(&mut tx, ctx.org_id, id, &input.lines).await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("agreement.update", "agreement", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}
