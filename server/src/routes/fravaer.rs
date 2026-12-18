//! Fravær (modulen «timer»): ferie, sykdom, egenmelding, avspasering og permisjon. Den ansatte fører
//! selv og kan rette til det er godkjent; driftsleder ser og godkjenner alle, og kan føre for andre.

use axum::{
    Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{TimeStatus, clean},
    modules::Module,
    push,
};

#[derive(Serialize, Deserialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum AbsenceKind {
    Ferie,
    Sykdom,
    Egenmelding,
    Avspasering,
    Permisjon,
}

impl AbsenceKind {
    fn key(self) -> &'static str {
        match self {
            Self::Ferie => "ferie",
            Self::Sykdom => "sykdom",
            Self::Egenmelding => "egenmelding",
            Self::Avspasering => "avspasering",
            Self::Permisjon => "permisjon",
        }
    }
    fn parse(s: &str) -> Self {
        match s {
            "sykdom" => Self::Sykdom,
            "egenmelding" => Self::Egenmelding,
            "avspasering" => Self::Avspasering,
            "permisjon" => Self::Permisjon,
            _ => Self::Ferie,
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Ferie => "Ferie",
            Self::Sykdom => "Sykdom",
            Self::Egenmelding => "Egenmelding",
            Self::Avspasering => "Avspasering",
            Self::Permisjon => "Permisjon",
        }
    }
}

#[derive(Serialize, ToSchema)]
pub struct Absence {
    pub id: Uuid,
    pub user_id: Uuid,
    pub user_name: String,
    pub kind: AbsenceKind,
    pub from: NaiveDate,
    pub to: NaiveDate,
    /// Timer per dag ved delvis fravær. Uten: hele dager.
    pub hours_per_day: Option<f64>,
    /// Hverdager (mandag–fredag) i perioden.
    pub weekdays: i64,
    pub note: Option<String>,
    pub status: TimeStatus,
    pub approved_by_name: Option<String>,
    pub approved_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize, ToSchema)]
pub struct AbsenceInput {
    /// Bare ved opprettelse: id fra appen, så samme fravær sendt to ganger bare lagres én gang.
    pub id: Option<Uuid>,
    /// Bare for driftsleder: fravær for en annen ansatt. Standard: meg.
    pub user_id: Option<Uuid>,
    pub kind: AbsenceKind,
    pub from: NaiveDate,
    pub to: NaiveDate,
    pub hours_per_day: Option<f64>,
    pub note: Option<String>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Fravær som overlapper perioden fra og med denne datoen.
    pub fra: Option<NaiveDate>,
    pub til: Option<NaiveDate>,
    /// Bare for driftsleder: én bestemt ansatt.
    pub user_id: Option<Uuid>,
}

async fn fetch(
    tx: &mut Tx,
    id: Option<Uuid>,
    user: Option<Uuid>,
    fra: Option<NaiveDate>,
    til: Option<NaiveDate>,
) -> AppResult<Vec<Absence>> {
    Ok(sqlx::query!(
        r#"SELECT a.id, a.user_id, u.name AS user_name, a.kind, a.from_date, a.to_date,
                  a.hours_per_day::float8 AS hours_per_day, a.note, a.status,
                  g.name AS "approved_by_name?", a.approved_at,
                  (SELECT count(*) FROM generate_series(a.from_date, a.to_date, interval '1 day') d
                    WHERE extract(isodow FROM d) < 6) AS "weekdays!"
             FROM absences a
             JOIN users u ON u.id = a.user_id
             LEFT JOIN users g ON g.id = a.approved_by
            WHERE ($1::uuid IS NULL OR a.id = $1)
              AND ($2::uuid IS NULL OR a.user_id = $2)
              AND ($3::date IS NULL OR a.to_date >= $3)
              AND ($4::date IS NULL OR a.from_date <= $4)
            ORDER BY a.from_date DESC, u.name
            LIMIT 1000"#,
        id,
        user,
        fra,
        til,
    )
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|r| Absence {
        id: r.id,
        user_id: r.user_id,
        user_name: r.user_name,
        kind: AbsenceKind::parse(&r.kind),
        from: r.from_date,
        to: r.to_date,
        hours_per_day: r.hours_per_day,
        weekdays: r.weekdays,
        note: r.note,
        status: if r.status == "godkjent" {
            TimeStatus::Godkjent
        } else {
            TimeStatus::Lagret
        },
        approved_by_name: r.approved_by_name,
        approved_at: r.approved_at,
    })
    .collect())
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<Absence> {
    fetch(tx, Some(id), None, None, None)
        .await?
        .pop()
        .ok_or(AppError::NotFound)
}

/// Henter fraværet og sjekker at jeg kan se det. Andres fravær ser bare ledere.
async fn visible(tx: &mut Tx, ctx: &OrgContext, id: Uuid) -> AppResult<Absence> {
    let a = fetch_one(tx, id).await?;
    if a.user_id != ctx.user.id && !ctx.role.can_manage() {
        return Err(AppError::NotFound);
    }
    Ok(a)
}

fn check(input: &AbsenceInput) -> AppResult<()> {
    if input.to < input.from {
        return Err(AppError::BadRequest(
            "Til-datoen må være samme dag eller etter fra-datoen".into(),
        ));
    }
    if (input.to - input.from).num_days() > 366 {
        return Err(AppError::BadRequest(
            "Fravær kan føres for høyst ett år om gangen".into(),
        ));
    }
    if input.hours_per_day.is_some_and(|h| !(h > 0.0 && h <= 24.0)) {
        return Err(AppError::BadRequest("Timer per dag må være mellom 0 og 24".into()));
    }
    Ok(())
}

/// Fravær som overlapper perioden. Ansatte ser sitt eget, driftsleder alle.
#[utoipa::path(get, operation_id = "fravaer_list", path = "/api/fravaer", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Absence]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Absence>>> {
    ctx.require_module(Module::Timer)?;
    ctx.require_staff()?;
    let user = if ctx.role.can_manage() {
        q.user_id
    } else {
        Some(ctx.user.id)
    };
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, user, q.fra, q.til).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Før fravær. Ledelsen får push når en ansatt fører fravær selv.
#[utoipa::path(post, operation_id = "fravaer_create", path = "/api/fravaer", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = AbsenceInput,
    responses((status = 200, body = Absence), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<AbsenceInput>,
) -> AppResult<Json<Absence>> {
    ctx.require_module(Module::Timer)?;
    if !ctx.role.can_drive() && !ctx.role.can_manage() {
        return Err(AppError::Forbidden);
    }
    check(&input)?;
    let user = match input.user_id {
        Some(u) if u != ctx.user.id => {
            ctx.require_manager()?;
            u
        }
        _ => ctx.user.id,
    };
    let id = input.id.unwrap_or_else(Uuid::new_v4);
    let mut tx = ctx.begin(&state.pool).await?;
    if user != ctx.user.id {
        let member = sqlx::query_scalar!(
            r#"SELECT EXISTS (SELECT 1 FROM memberships WHERE organization_id = $1 AND user_id = $2 AND role <> 'kunde') AS "ok!""#,
            ctx.org_id,
            user
        )
        .fetch_one(&mut *tx)
        .await?;
        if !member {
            return Err(AppError::BadRequest("Fant ikke den ansatte".into()));
        }
    }
    let ny = sqlx::query_scalar!(
        r#"INSERT INTO absences (id, organization_id, user_id, kind, from_date, to_date, hours_per_day, note)
           VALUES ($1, $2, $3, $4, $5, $6, $7::float8::numeric, $8)
           ON CONFLICT (id) DO NOTHING RETURNING id"#,
        id,
        ctx.org_id,
        user,
        input.kind.key(),
        input.from,
        input.to,
        input.hours_per_day,
        clean(input.note),
    )
    .fetch_optional(&mut *tx)
    .await?;
    let created = visible(&mut tx, &ctx, id).await?;
    if ny.is_some() {
        audit::record(
            &mut tx,
            ctx.audit("absence.create", "absence", id, None::<&()>, Some(&created)),
        )
        .await?;
        if user == ctx.user.id && !ctx.role.can_manage() {
            let managers = push::managers(&mut tx, ctx.org_id, Some(ctx.user.id)).await?;
            let periode = if created.from == created.to {
                created.from.format("%-d.%-m.").to_string()
            } else {
                format!("{}–{}", created.from.format("%-d.%-m."), created.to.format("%-d.%-m."))
            };
            push::enqueue(
                &mut tx,
                ctx.org_id,
                &push::Push {
                    user_ids: managers,
                    title: format!("{}: {}", created.kind.label(), created.user_name),
                    body: periode,
                    path: Some("/godkjenn-timer".into()),
                },
            )
            .await?;
        }
    }
    tx.commit().await?;
    Ok(Json(created))
}

/// Rett fravær. Eget fravær kan rettes til det er godkjent; driftsleder kan rette alt.
#[utoipa::path(put, operation_id = "fravaer_update", path = "/api/fravaer/{id}", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = AbsenceInput,
    responses((status = 200, body = Absence), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<AbsenceInput>,
) -> AppResult<Json<Absence>> {
    ctx.require_module(Module::Timer)?;
    check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = visible(&mut tx, &ctx, id).await?;
    if before.status == TimeStatus::Godkjent && !ctx.role.can_manage() {
        return Err(AppError::Conflict(
            "Fraværet er godkjent og kan bare rettes av driftsleder".into(),
        ));
    }
    sqlx::query!(
        "UPDATE absences SET kind = $2, from_date = $3, to_date = $4, hours_per_day = $5::float8::numeric, note = $6 WHERE id = $1",
        id,
        input.kind.key(),
        input.from,
        input.to,
        input.hours_per_day,
        clean(input.note),
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("absence.update", "absence", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Slett fravær. Eget kan slettes til det er godkjent; driftsleder kan slette alt.
#[utoipa::path(delete, operation_id = "fravaer_delete", path = "/api/fravaer/{id}", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    ctx.require_module(Module::Timer)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = visible(&mut tx, &ctx, id).await?;
    if before.status == TimeStatus::Godkjent && !ctx.role.can_manage() {
        return Err(AppError::Conflict(
            "Fraværet er godkjent og kan bare slettes av driftsleder".into(),
        ));
    }
    sqlx::query!("DELETE FROM absences WHERE id = $1", id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        ctx.audit("absence.delete", "absence", id, Some(&before), None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Godkjenn fravær. Bare driftsleder og administrator.
#[utoipa::path(post, operation_id = "fravaer_approve", path = "/api/fravaer/{id}/godkjenn", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = Absence), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn approve(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<Json<Absence>> {
    set_approved(state, ctx, id, true).await
}

/// Angre godkjenning av fravær.
#[utoipa::path(delete, operation_id = "fravaer_unapprove", path = "/api/fravaer/{id}/godkjenn", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = Absence), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn unapprove(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Absence>> {
    set_approved(state, ctx, id, false).await
}

async fn set_approved(state: AppState, ctx: OrgContext, id: Uuid, on: bool) -> AppResult<Json<Absence>> {
    ctx.require_module(Module::Timer)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    if on {
        sqlx::query!(
            "UPDATE absences SET status = 'godkjent', approved_by = $2, approved_at = now() WHERE id = $1 AND status <> 'godkjent'",
            id,
            ctx.user.id
        )
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query!(
            "UPDATE absences SET status = 'lagret', approved_by = NULL, approved_at = NULL WHERE id = $1",
            id
        )
        .execute(&mut *tx)
        .await?;
    }
    let after = fetch_one(&mut tx, id).await?;
    let action = if on { "absence.approve" } else { "absence.unapprove" };
    audit::record(&mut tx, ctx.audit(action, "absence", id, Some(&before), Some(&after))).await?;
    tx.commit().await?;
    Ok(Json(after))
}
