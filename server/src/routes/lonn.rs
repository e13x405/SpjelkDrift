//! Lønnsarter og normal arbeidsdag (modulen «timer»). Brukes til å merke timeføringer (overtid, tillegg)
//! og til lønnsgrunnlaget som eksporteres til regnskap/lønn.

use std::collections::HashSet;

use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    modules::Module,
};

#[derive(Serialize, Deserialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum WageKind {
    /// Ordinær tid.
    Normal,
    /// Overtid med 50 % tillegg.
    Overtid50,
    /// Overtid med 100 % tillegg.
    Overtid100,
    /// Annet tillegg (f.eks. brøytetillegg, helg).
    Tillegg,
}

impl WageKind {
    fn key(self) -> &'static str {
        match self {
            WageKind::Normal => "normal",
            WageKind::Overtid50 => "overtid50",
            WageKind::Overtid100 => "overtid100",
            WageKind::Tillegg => "tillegg",
        }
    }

    fn parse(s: &str) -> AppResult<Self> {
        Ok(match s {
            "normal" => WageKind::Normal,
            "overtid50" => WageKind::Overtid50,
            "overtid100" => WageKind::Overtid100,
            "tillegg" => WageKind::Tillegg,
            _ => return Err(AppError::Other(anyhow::anyhow!("ukjent lønnsart-type {s}"))),
        })
    }
}

#[derive(Serialize, Deserialize, ToSchema, Clone, Debug)]
pub struct WageType {
    /// Lønnsartnummeret i lønnssystemet, f.eks. «100» eller «OT50».
    pub code: String,
    pub name: String,
    pub kind: WageKind,
}

async fn fetch(tx: &mut Tx) -> AppResult<Vec<WageType>> {
    let rows = sqlx::query!("SELECT code, name, kind FROM wage_types ORDER BY sort, code")
        .fetch_all(&mut **tx)
        .await?;
    rows.into_iter()
        .map(|r| {
            Ok(WageType {
                code: r.code,
                name: r.name,
                kind: WageKind::parse(&r.kind)?,
            })
        })
        .collect()
}

/// Sjekker at en lønnsart finnes i bedriften. Brukes når timer føres.
pub(crate) async fn check_code(tx: &mut Tx, code: Option<&str>) -> AppResult<()> {
    let Some(code) = code else { return Ok(()) };
    let finnes = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM wage_types WHERE code = $1) AS "finnes!""#,
        code
    )
    .fetch_one(&mut **tx)
    .await?;
    if finnes {
        Ok(())
    } else {
        Err(AppError::BadRequest(format!("Ukjent lønnsart «{code}»")))
    }
}

/// Bedriftens lønnsarter. Alle ansatte kan lese dem, så appen kan tilby dem ved timeføring.
#[utoipa::path(get, operation_id = "lonn_wage_types", path = "/api/org/lonnsarter", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [WageType]), (status = 403, body = ErrorBody)))]
pub async fn wage_types(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<WageType>>> {
    ctx.require_module(Module::Timer)?;
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Erstatt lista med lønnsarter (rekkefølgen beholdes). Bare administrator. Gamle timeføringer beholder
/// koden selv om lønnsarten tas bort.
#[utoipa::path(put, operation_id = "lonn_wage_types_set", path = "/api/org/lonnsarter", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = [WageType],
    responses((status = 200, body = [WageType]), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn wage_types_set(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<Vec<WageType>>,
) -> AppResult<Json<Vec<WageType>>> {
    ctx.require_module(Module::Timer)?;
    ctx.require_admin()?;
    if input.len() > 100 {
        return Err(AppError::BadRequest("Høyst 100 lønnsarter".into()));
    }
    let mut seen = HashSet::new();
    let mut clean = Vec::with_capacity(input.len());
    for w in input {
        let code = w.code.trim().to_string();
        let name = w.name.trim().to_string();
        if code.is_empty() || code.chars().count() > 20 {
            return Err(AppError::BadRequest("Koden må ha 1–20 tegn".into()));
        }
        if name.is_empty() || name.chars().count() > 80 {
            return Err(AppError::BadRequest("Navnet må ha 1–80 tegn".into()));
        }
        if !seen.insert(code.clone()) {
            return Err(AppError::BadRequest(format!("Koden «{code}» står to ganger")));
        }
        clean.push(WageType {
            code,
            name,
            kind: w.kind,
        });
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch(&mut tx).await?;
    sqlx::query!("DELETE FROM wage_types").execute(&mut *tx).await?;
    for (i, w) in clean.iter().enumerate() {
        sqlx::query!(
            "INSERT INTO wage_types (organization_id, code, name, kind, sort) VALUES ($1, $2, $3, $4, $5)",
            ctx.org_id,
            w.code,
            w.name,
            w.kind.key(),
            i as i32,
        )
        .execute(&mut *tx)
        .await?;
    }
    let after = fetch(&mut tx).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "organization.wage_types",
            "organization",
            ctx.org_id,
            Some(&before),
            Some(&after),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

#[derive(Serialize, Deserialize, ToSchema)]
pub struct WorkTime {
    /// Normal arbeidsdag i minutter (standard 450 = 7,5 t). Tid utover dette per dag regnes som overtid.
    pub normal_day_minutes: i32,
}

/// Normal arbeidsdag. Alle ansatte kan lese den.
#[utoipa::path(get, operation_id = "lonn_work_time", path = "/api/org/arbeidstid", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = WorkTime), (status = 403, body = ErrorBody)))]
pub async fn work_time(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<WorkTime>> {
    ctx.require_module(Module::Timer)?;
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let normal_day_minutes =
        sqlx::query_scalar!("SELECT normal_day_minutes FROM organizations WHERE id = $1", ctx.org_id)
            .fetch_one(&mut *tx)
            .await?;
    tx.commit().await?;
    Ok(Json(WorkTime { normal_day_minutes }))
}

/// Sett normal arbeidsdag. Bare administrator.
#[utoipa::path(put, operation_id = "lonn_work_time_set", path = "/api/org/arbeidstid", tag = "timer",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = WorkTime,
    responses((status = 200, body = WorkTime), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn work_time_set(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<WorkTime>,
) -> AppResult<Json<WorkTime>> {
    ctx.require_module(Module::Timer)?;
    ctx.require_admin()?;
    if !(60..=1440).contains(&input.normal_day_minutes) {
        return Err(AppError::BadRequest("Arbeidsdagen må være mellom 1 og 24 timer".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = sqlx::query_scalar!("SELECT normal_day_minutes FROM organizations WHERE id = $1", ctx.org_id)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query!(
        "UPDATE organizations SET normal_day_minutes = $2 WHERE id = $1",
        ctx.org_id,
        input.normal_day_minutes
    )
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "organization.work_time",
            "organization",
            ctx.org_id,
            Some(&WorkTime {
                normal_day_minutes: before,
            }),
            Some(&input),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(input))
}
