//! Maskiner og kjøretøy: register med teller (timer eller km), serviceintervall og EU-kontroll.
//! Føreren leser av telleren fra telefonen, og alle ser hva som snart trenger service. Ikke
//! modul-sperret, siden alle som har maskiner trenger det.

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use super::kjerne::{can_work, check_staff_user};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{EquipmentLogKind, MeterUnit, clean},
};

/// Hvor nær en frist er.
#[derive(Serialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum DueStatus {
    /// Ingen frist, eller god tid.
    Ok,
    /// Innen 14 dager (service), 30 dager (EU-kontroll) eller 10 % av intervallet.
    Snart,
    /// Fristen er passert.
    Forfalt,
}

#[derive(Serialize, ToSchema)]
pub struct Equipment {
    pub id: Uuid,
    pub name: String,
    pub category: Option<String>,
    pub reg_number: Option<String>,
    pub model_year: Option<i32>,
    pub meter_unit: Option<MeterUnit>,
    pub meter_value: Option<f64>,
    pub meter_read_at: Option<DateTime<Utc>>,
    pub service_interval: Option<i32>,
    pub last_service_meter: Option<f64>,
    pub last_service_on: Option<NaiveDate>,
    pub next_service_on: Option<NaiveDate>,
    /// Timer eller km igjen til neste service etter intervallet. Negativt når den er forfalt.
    pub service_remaining: Option<f64>,
    pub service_status: DueStatus,
    pub eu_control_due: Option<NaiveDate>,
    pub eu_status: DueStatus,
    pub driver_id: Option<Uuid>,
    pub driver_name: Option<String>,
    pub notes: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct EquipmentInput {
    pub name: String,
    pub category: Option<String>,
    pub reg_number: Option<String>,
    pub model_year: Option<i32>,
    pub meter_unit: Option<MeterUnit>,
    /// Telleren nå. Endres den her, føres det som en avlesning.
    pub meter_value: Option<f64>,
    pub service_interval: Option<i32>,
    pub last_service_meter: Option<f64>,
    pub last_service_on: Option<NaiveDate>,
    pub next_service_on: Option<NaiveDate>,
    pub eu_control_due: Option<NaiveDate>,
    pub driver_id: Option<Uuid>,
    pub notes: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct EquipmentLogEntry {
    pub id: Uuid,
    pub kind: EquipmentLogKind,
    pub meter_value: Option<f64>,
    pub note: Option<String>,
    pub happened_at: DateTime<Utc>,
    pub created_by_name: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct ReadingInput {
    /// Lages av appen, så avlesningen kan sendes på nytt uten å bli dobbel.
    pub id: Uuid,
    pub value: f64,
    /// Når den ble lest av. Standard nå.
    pub read_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize, ToSchema)]
pub struct ServiceInput {
    /// Lages av appen.
    pub id: Uuid,
    /// Datoen servicen ble gjort. Standard i dag.
    pub on: Option<NaiveDate>,
    /// Telleren ved service. Standard siste avlesning.
    pub meter_value: Option<f64>,
    pub note: Option<String>,
    /// Neste service på dato, for maskiner uten teller eller med årlig service.
    pub next_service_on: Option<NaiveDate>,
}

fn date_status(due: Option<NaiveDate>, today: NaiveDate, soon_days: i64) -> DueStatus {
    match due {
        Some(d) if d < today => DueStatus::Forfalt,
        Some(d) if d <= today + Duration::days(soon_days) => DueStatus::Snart,
        _ => DueStatus::Ok,
    }
}

/// Service etter teller eller dato: det strengeste av de to gjelder.
fn service_status(
    remaining: Option<f64>,
    interval: Option<i32>,
    next_on: Option<NaiveDate>,
    today: NaiveDate,
) -> DueStatus {
    let by_meter = match (remaining, interval) {
        (Some(r), _) if r <= 0.0 => DueStatus::Forfalt,
        (Some(r), Some(i)) if r <= f64::from(i) * 0.1 => DueStatus::Snart,
        _ => DueStatus::Ok,
    };
    let by_date = date_status(next_on, today, 14);
    match (by_meter, by_date) {
        (DueStatus::Forfalt, _) | (_, DueStatus::Forfalt) => DueStatus::Forfalt,
        (DueStatus::Snart, _) | (_, DueStatus::Snart) => DueStatus::Snart,
        _ => DueStatus::Ok,
    }
}

async fn fetch(tx: &mut Tx, id: Option<Uuid>) -> AppResult<Vec<Equipment>> {
    let today = Utc::now().date_naive();
    let rows = sqlx::query!(
        r#"SELECT e.id, e.name, e.category, e.reg_number, e.model_year, e.meter_unit, e.meter_value, e.meter_read_at,
                  e.service_interval, e.last_service_meter, e.last_service_on, e.next_service_on, e.eu_control_due,
                  e.driver_id, u.name AS "driver_name?", e.notes
             FROM equipment e
             LEFT JOIN users u ON u.id = e.driver_id
            WHERE e.archived_at IS NULL AND ($1::uuid IS NULL OR e.id = $1)
            ORDER BY e.name"#,
        id,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            let remaining = match (r.service_interval, r.meter_value) {
                (Some(i), Some(v)) => Some(r.last_service_meter.unwrap_or(0.0) + f64::from(i) - v),
                _ => None,
            };
            Ok(Equipment {
                service_status: service_status(remaining, r.service_interval, r.next_service_on, today),
                eu_status: date_status(r.eu_control_due, today, 30),
                service_remaining: remaining,
                id: r.id,
                name: r.name,
                category: r.category,
                reg_number: r.reg_number,
                model_year: r.model_year,
                meter_unit: r.meter_unit.as_deref().map(MeterUnit::from_db).transpose()?,
                meter_value: r.meter_value,
                meter_read_at: r.meter_read_at,
                service_interval: r.service_interval,
                last_service_meter: r.last_service_meter,
                last_service_on: r.last_service_on,
                next_service_on: r.next_service_on,
                eu_control_due: r.eu_control_due,
                driver_id: r.driver_id,
                driver_name: r.driver_name,
                notes: r.notes,
            })
        })
        .collect()
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<Equipment> {
    fetch(tx, Some(id)).await?.pop().ok_or(AppError::NotFound)
}

fn staff(ctx: &OrgContext) -> AppResult<()> {
    if ctx.role.is_staff() {
        Ok(())
    } else {
        Err(AppError::Forbidden)
    }
}

fn check_input(input: &EquipmentInput) -> AppResult<String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err(AppError::BadRequest("Maskinen må ha et navn".into()));
    }
    if [input.meter_value, input.last_service_meter]
        .iter()
        .flatten()
        .any(|v| !v.is_finite() || *v < 0.0)
    {
        return Err(AppError::BadRequest("Telleren kan ikke være negativ".into()));
    }
    if input.service_interval.is_some_and(|i| i <= 0) {
        return Err(AppError::BadRequest("Serviceintervallet må være over null".into()));
    }
    if input.model_year.is_some_and(|y| !(1950..=2100).contains(&y)) {
        return Err(AppError::BadRequest("Ugyldig årsmodell".into()));
    }
    Ok(name)
}

struct Line {
    id: Uuid,
    kind: EquipmentLogKind,
    value: Option<f64>,
    note: Option<String>,
    at: DateTime<Utc>,
}

/// Fører en linje i historikken. Gir false hvis id-en finnes fra før (sendt på nytt).
async fn log(tx: &mut Tx, ctx: &OrgContext, equipment_id: Uuid, l: Line) -> sqlx::Result<bool> {
    let Line {
        id,
        kind,
        value,
        note,
        at,
    } = l;
    let inserted = sqlx::query_scalar!(
        r#"INSERT INTO equipment_log (id, organization_id, equipment_id, kind, meter_value, note, happened_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO NOTHING
           RETURNING id"#,
        id,
        ctx.org_id,
        equipment_id,
        kind.as_str(),
        value,
        note,
        at,
        ctx.user.id,
    )
    .fetch_optional(&mut **tx)
    .await?;
    Ok(inserted.is_some())
}

/// Maskinene, med status for service og EU-kontroll.
#[utoipa::path(get, operation_id = "maskiner_list", path = "/api/maskiner", tag = "maskiner",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [Equipment]), (status = 403, body = ErrorBody)))]
pub async fn list(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<Equipment>>> {
    staff(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Legg til en maskin.
#[utoipa::path(post, operation_id = "maskiner_create", path = "/api/maskiner", tag = "maskiner",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = EquipmentInput,
    responses((status = 200, body = Equipment), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<EquipmentInput>,
) -> AppResult<Json<Equipment>> {
    ctx.require_manager()?;
    let name = check_input(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    check_staff_user(&mut tx, input.driver_id).await?;
    let read_at = input.meter_value.map(|_| Utc::now());
    let id = sqlx::query_scalar!(
        r#"INSERT INTO equipment (organization_id, name, category, reg_number, model_year, meter_unit, meter_value,
                                  meter_read_at, service_interval, last_service_meter, last_service_on, next_service_on,
                                  eu_control_due, driver_id, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
           RETURNING id"#,
        ctx.org_id,
        name,
        clean(input.category),
        clean(input.reg_number).map(|r| r.to_uppercase()),
        input.model_year,
        input.meter_unit.map(|u| u.as_str()),
        input.meter_value,
        read_at,
        input.service_interval,
        input.last_service_meter,
        input.last_service_on,
        input.next_service_on,
        input.eu_control_due,
        input.driver_id,
        clean(input.notes),
    )
    .fetch_one(&mut *tx)
    .await?;
    if let (Some(v), Some(at)) = (input.meter_value, read_at) {
        log(
            &mut tx,
            &ctx,
            id,
            Line {
                id: Uuid::new_v4(),
                kind: EquipmentLogKind::Avlesning,
                value: Some(v),
                note: None,
                at,
            },
        )
        .await?;
    }
    let created = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("equipment.create", "equipment", id, None::<&()>, Some(&created)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

/// Endre en maskin.
#[utoipa::path(put, operation_id = "maskiner_update", path = "/api/maskiner/{id}", tag = "maskiner",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = EquipmentInput,
    responses((status = 200, body = Equipment), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<EquipmentInput>,
) -> AppResult<Json<Equipment>> {
    ctx.require_manager()?;
    let name = check_input(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    check_staff_user(&mut tx, input.driver_id).await?;
    let meter_changed = input.meter_value.is_some() && input.meter_value != before.meter_value;
    sqlx::query!(
        r#"UPDATE equipment
              SET name = $2, category = $3, reg_number = $4, model_year = $5, meter_unit = $6, meter_value = $7,
                  meter_read_at = CASE WHEN $8 THEN now() ELSE meter_read_at END, service_interval = $9,
                  last_service_meter = $10, last_service_on = $11, next_service_on = $12, eu_control_due = $13,
                  driver_id = $14, notes = $15
            WHERE id = $1"#,
        id,
        name,
        clean(input.category),
        clean(input.reg_number).map(|r| r.to_uppercase()),
        input.model_year,
        input.meter_unit.map(|u| u.as_str()),
        input.meter_value,
        meter_changed,
        input.service_interval,
        input.last_service_meter,
        input.last_service_on,
        input.next_service_on,
        input.eu_control_due,
        input.driver_id,
        clean(input.notes),
    )
    .execute(&mut *tx)
    .await?;
    if meter_changed {
        log(
            &mut tx,
            &ctx,
            id,
            Line {
                id: Uuid::new_v4(),
                kind: EquipmentLogKind::Avlesning,
                value: input.meter_value,
                note: None,
                at: Utc::now(),
            },
        )
        .await?;
    }
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("equipment.update", "equipment", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Fjern en maskin (solgt eller vraket). Historikken beholdes.
#[utoipa::path(delete, operation_id = "maskiner_delete", path = "/api/maskiner/{id}", tag = "maskiner",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!("UPDATE equipment SET archived_at = now() WHERE id = $1", id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        ctx.audit("equipment.archive", "equipment", id, Some(&before), None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Historikken: avlesninger og service, nyeste først (høyst 200).
#[utoipa::path(get, operation_id = "maskiner_log", path = "/api/maskiner/{id}/logg", tag = "maskiner",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = [EquipmentLogEntry]), (status = 404, body = ErrorBody)))]
pub async fn history(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Vec<EquipmentLogEntry>>> {
    staff(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    fetch_one(&mut tx, id).await?;
    let rows = sqlx::query!(
        r#"SELECT l.id, l.kind, l.meter_value, l.note, l.happened_at, u.name AS "created_by_name?"
             FROM equipment_log l LEFT JOIN users u ON u.id = l.created_by
            WHERE l.equipment_id = $1
            ORDER BY l.happened_at DESC
            LIMIT 200"#,
        id
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    rows.into_iter()
        .map(|r| {
            Ok(EquipmentLogEntry {
                id: r.id,
                kind: EquipmentLogKind::from_db(&r.kind)?,
                meter_value: r.meter_value,
                note: r.note,
                happened_at: r.happened_at,
                created_by_name: r.created_by_name,
            })
        })
        .collect::<AppResult<Vec<_>>>()
        .map(Json)
}

/// Les av telleren. Trygt å sende flere ganger med samme id. Telleren kan ikke gå bakover,
/// unntatt for driftsleder (for å rette en feil).
#[utoipa::path(post, operation_id = "maskiner_reading", path = "/api/maskiner/{id}/avlesning", tag = "maskiner",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = ReadingInput,
    responses((status = 200, body = Equipment), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn reading(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<ReadingInput>,
) -> AppResult<Json<Equipment>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    if !input.value.is_finite() || input.value < 0.0 {
        return Err(AppError::BadRequest("Ugyldig tellerstand".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    if before.meter_unit.is_none() {
        return Err(AppError::BadRequest("Maskinen har ingen teller".into()));
    }
    let now = Utc::now();
    let at = input.read_at.filter(|t| *t <= now).unwrap_or(now);
    if !log(
        &mut tx,
        &ctx,
        id,
        Line {
            id: input.id,
            kind: EquipmentLogKind::Avlesning,
            value: Some(input.value),
            note: None,
            at,
        },
    )
    .await?
    {
        // Samme avlesning sendt på nytt.
        tx.commit().await?;
        return Ok(Json(before));
    }
    if before.meter_value.is_some_and(|v| input.value < v) && !ctx.role.can_manage() {
        return Err(AppError::BadRequest(format!(
            "Telleren står allerede på {}. Den kan ikke gå bakover.",
            before.meter_value.unwrap_or_default()
        )));
    }
    // En eldre avlesning som kommer sent fra en telefon uten dekning, skal ikke overskrive en nyere.
    sqlx::query!(
        r#"UPDATE equipment SET meter_value = $2, meter_read_at = $3
            WHERE id = $1 AND (meter_read_at IS NULL OR meter_read_at <= $3)"#,
        id,
        input.value,
        at,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("equipment.reading", "equipment", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Før utført service. Nullstiller nedtellingen til neste service.
#[utoipa::path(post, operation_id = "maskiner_service", path = "/api/maskiner/{id}/service", tag = "maskiner",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = ServiceInput,
    responses((status = 200, body = Equipment), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn service(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<ServiceInput>,
) -> AppResult<Json<Equipment>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let today = Utc::now().date_naive();
    let on = input.on.unwrap_or(today);
    if on > today {
        return Err(AppError::BadRequest("Service kan ikke føres før den er gjort".into()));
    }
    if input.meter_value.is_some_and(|v| !v.is_finite() || v < 0.0) {
        return Err(AppError::BadRequest("Ugyldig tellerstand".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    let meter = input.meter_value.or(before.meter_value);
    // Service i dag føres nå, så den havner etter dagens avlesninger i historikken. Eldre service får midt på dagen.
    let at = if on == today {
        Utc::now()
    } else {
        on.and_hms_opt(12, 0, 0).unwrap_or_default().and_utc()
    };
    if !log(
        &mut tx,
        &ctx,
        id,
        Line {
            id: input.id,
            kind: EquipmentLogKind::Service,
            value: meter,
            note: clean(input.note),
            at,
        },
    )
    .await?
    {
        tx.commit().await?;
        return Ok(Json(before));
    }
    sqlx::query!(
        r#"UPDATE equipment
              SET last_service_meter = $2, last_service_on = $3, next_service_on = $4,
                  meter_value = GREATEST(COALESCE(meter_value, $2), $2)
            WHERE id = $1"#,
        id,
        meter,
        on,
        input.next_service_on,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("equipment.service", "equipment", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

#[cfg(test)]
mod tests {
    use super::{DueStatus, service_status};
    use chrono::NaiveDate;

    #[test]
    fn service_etter_teller_og_dato() {
        let d = NaiveDate::from_ymd_opt(2026, 12, 13).unwrap();
        assert_eq!(service_status(Some(100.0), Some(500), None, d), DueStatus::Ok);
        assert_eq!(service_status(Some(40.0), Some(500), None, d), DueStatus::Snart);
        assert_eq!(service_status(Some(-1.0), Some(500), None, d), DueStatus::Forfalt);
        assert_eq!(
            service_status(None, None, NaiveDate::from_ymd_opt(2026, 12, 20), d),
            DueStatus::Snart
        );
        // Det strengeste gjelder.
        assert_eq!(
            service_status(Some(400.0), Some(500), NaiveDate::from_ymd_opt(2026, 12, 1), d),
            DueStatus::Forfalt
        );
    }
}
