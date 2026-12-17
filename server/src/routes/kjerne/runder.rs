//! Runden: kontroll av utstyret i et bygg, etasje for etasje.
//!
//! Appen sender ett kall per enhet når OK (eller Avvik) trykkes, med id-er laget på telefonen, så runden
//! virker uten dekning og ingenting lagres to ganger. Runden lages av den første enheten som kommer inn.
//! Punktene sendes bare ved avvik: uten punkter var alt i orden. Samme feil på samme enhet som allerede har
//! et åpent avvik, blir ikke et nytt avvik.

use axum::{
    Json,
    extract::{Path, State},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use super::{bygget, can_work, oppgaver::Answer, sjekklister::items_from_db};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{ChecklistItemKind, clean},
};

#[derive(Deserialize, ToSchema)]
pub struct CheckInput {
    /// Id fra appen.
    pub id: Uuid,
    /// Runden, med id fra appen. Lages av første enhet som kommer inn.
    pub round_id: Uuid,
    pub object_id: Uuid,
    /// Bare punktene med avvik (`ok: false`), med avviks-id, notat og «fikset på stedet». Tom: alt i orden.
    #[serde(default)]
    pub answers: Vec<Answer>,
    /// Klokkeslettet på telefonen. Standard nå.
    pub checked_at: Option<DateTime<Utc>>,
}

#[derive(Serialize, ToSchema)]
pub struct ObjectCheck {
    pub id: Uuid,
    pub round_id: Uuid,
    pub object_id: Uuid,
    pub ok: bool,
    pub answers: Vec<Answer>,
    pub checked_at: DateTime<Utc>,
}

#[derive(Deserialize, ToSchema)]
pub struct FinishRoundInput {
    /// Klokkeslettet på telefonen. Standard nå.
    pub finished_at: Option<DateTime<Utc>>,
}

#[derive(Serialize, ToSchema)]
pub struct Round {
    pub id: Uuid,
    pub site_id: Uuid,
    pub started_at: DateTime<Utc>,
    pub finished_at: Option<DateTime<Utc>>,
    /// Enheter kontrollert i runden.
    pub checked: i64,
    /// Av dem: i orden.
    pub ok: i64,
    /// Punkter som ble fikset på stedet.
    pub fixed: i64,
    /// Punkter som må følges opp.
    pub deviations: i64,
}

#[derive(Deserialize, ToSchema)]
pub struct NewUnitInput {
    /// Id fra appen, så samme enhet sendt flere ganger lages én gang.
    pub id: Uuid,
    pub floor_id: Uuid,
    pub type_id: Uuid,
}

async fn round(tx: &mut Tx, id: Uuid) -> AppResult<Round> {
    let r = sqlx::query!(
        r#"SELECT r.id, r.site_id, r.started_at, r.finished_at,
                  (SELECT count(*) FROM object_checks c WHERE c.round_id = r.id) AS "checked!",
                  (SELECT count(*) FROM object_checks c WHERE c.round_id = r.id AND c.ok) AS "ok!",
                  (SELECT count(*) FROM object_checks c, jsonb_array_elements(c.answers) a
                    WHERE c.round_id = r.id AND (a->>'fixed')::boolean IS TRUE) AS "fixed!",
                  (SELECT count(*) FROM object_checks c, jsonb_array_elements(c.answers) a
                    WHERE c.round_id = r.id AND (a->>'fixed')::boolean IS NOT TRUE) AS "deviations!"
             FROM control_rounds r WHERE r.id = $1"#,
        id
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(AppError::NotFound)?;
    Ok(Round {
        id: r.id,
        site_id: r.site_id,
        started_at: r.started_at,
        finished_at: r.finished_at,
        checked: r.checked,
        ok: r.ok,
        fixed: r.fixed,
        deviations: r.deviations,
    })
}

async fn fetch_check(tx: &mut Tx, id: Uuid) -> AppResult<Option<ObjectCheck>> {
    let Some(r) = sqlx::query!(
        "SELECT id, round_id, object_id, ok, answers, checked_at FROM object_checks WHERE id = $1",
        id
    )
    .fetch_optional(&mut **tx)
    .await?
    else {
        return Ok(None);
    };
    Ok(Some(ObjectCheck {
        id: r.id,
        round_id: r.round_id,
        object_id: r.object_id,
        ok: r.ok,
        answers: serde_json::from_value(r.answers).map_err(anyhow::Error::from)?,
        checked_at: r.checked_at,
    }))
}

/// Én enhet kontrollert i runden: OK, eller punktene med avvik. Avvikene lages med en gang (med id-en fra
/// appen, så bildene kan sendes etterpå). Trygt å sende flere ganger.
#[utoipa::path(post, operation_id = "runder_check", path = "/api/kontroller", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = CheckInput,
    responses((status = 200, body = ObjectCheck), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn check(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<CheckInput>,
) -> AppResult<Json<ObjectCheck>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    if let Some(c) = fetch_check(&mut tx, input.id).await? {
        tx.commit().await?;
        return Ok(Json(c));
    }
    let obj = sqlx::query!(
        "SELECT site_id, name, template_id FROM objects WHERE id = $1",
        input.object_id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    let template_id = obj
        .template_id
        .ok_or_else(|| AppError::BadRequest("Enheten har ingen utstyrstype".into()))?;
    let items = items_from_db(
        sqlx::query_scalar!("SELECT items FROM checklist_templates WHERE id = $1", template_id)
            .fetch_one(&mut *tx)
            .await?,
    )?;

    // Bare punkter med avvik lagres. Ett punkt én gang.
    let mut answers: Vec<Answer> = Vec::new();
    for a in input.answers {
        if a.ok != Some(false) {
            continue;
        }
        let item = items
            .iter()
            .find(|i| i.id == a.item_id)
            .ok_or_else(|| AppError::BadRequest(format!("Ukjent punkt i sjekklisten: {}", a.item_id)))?;
        if item.kind != ChecklistItemKind::Sjekk {
            return Err(AppError::BadRequest(format!("«{}» er ikke et sjekkpunkt", item.text)));
        }
        answers.retain(|x| x.item_id != a.item_id);
        answers.push(Answer {
            item_id: a.item_id,
            ok: Some(false),
            value: None,
            note: clean(a.note),
            deviation_id: Some(a.deviation_id.unwrap_or_else(Uuid::new_v4)),
            fixed: a.fixed.filter(|f| *f),
        });
    }
    let now = Utc::now();
    let at = input.checked_at.filter(|t| *t <= now).unwrap_or(now);

    // Runden: lages av første enhet, og starter ved den tidligste.
    let round_site = sqlx::query_scalar!(
        r#"INSERT INTO control_rounds (id, organization_id, site_id, started_at, created_by)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO UPDATE SET started_at = LEAST(control_rounds.started_at, EXCLUDED.started_at)
           RETURNING site_id"#,
        input.round_id,
        ctx.org_id,
        obj.site_id,
        at,
        ctx.user.id,
    )
    .fetch_one(&mut *tx)
    .await?;
    if round_site != obj.site_id {
        return Err(AppError::BadRequest("Enheten står ikke på stedet for runden".into()));
    }

    // Avvikene. Samme feil på samme enhet som allerede er åpen, blir ikke et nytt avvik: svaret peker på det
    // som finnes.
    for a in answers.iter_mut() {
        let item = items.iter().find(|i| i.id == a.item_id).expect("sjekket over");
        let fixed = a.fixed == Some(true);
        if !fixed
            && let Some(existing) = sqlx::query_scalar!(
                r#"SELECT id FROM deviations
                    WHERE object_id = $1 AND checklist_item_id = $2 AND status = 'apen'
                    ORDER BY reported_at LIMIT 1"#,
                input.object_id,
                item.id
            )
            .fetch_optional(&mut *tx)
            .await?
        {
            a.deviation_id = Some(existing);
            continue;
        }
        let dev_id = a.deviation_id.expect("satt over");
        let title = format!("{}: {}", obj.name, item.text);
        let inserted = sqlx::query_scalar!(
            r#"INSERT INTO deviations (id, organization_id, title, description, checklist_item_id, site_id,
                                       object_id, reported_by, reported_at, status, closed_at, closed_by, closing_note)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
                       CASE WHEN $10 THEN 'lukket' ELSE 'apen' END,
                       CASE WHEN $10 THEN $9::timestamptz END,
                       CASE WHEN $10 THEN $8::uuid END,
                       CASE WHEN $10 THEN 'Fikset på stedet' END)
               ON CONFLICT DO NOTHING
               RETURNING id"#,
            dev_id,
            ctx.org_id,
            title,
            a.note,
            item.id,
            obj.site_id,
            input.object_id,
            ctx.user.id,
            at,
            fixed,
        )
        .fetch_optional(&mut *tx)
        .await?;
        if inserted.is_some() {
            audit::record(
                &mut tx,
                ctx.audit(
                    "deviation.create",
                    "deviation",
                    dev_id,
                    None::<&()>,
                    Some(&serde_json::json!({
                        "title": title, "object_id": input.object_id, "checklist_item_id": item.id,
                        "round_id": input.round_id, "fixed": fixed,
                    })),
                ),
            )
            .await?;
        }
    }

    let ok = answers.iter().all(|a| a.fixed == Some(true));
    sqlx::query!(
        r#"INSERT INTO object_checks (id, organization_id, round_id, object_id, template_id, ok, answers, checked_at, checked_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)"#,
        input.id,
        ctx.org_id,
        input.round_id,
        input.object_id,
        template_id,
        ok,
        serde_json::to_value(&answers).map_err(anyhow::Error::from)?,
        at,
        ctx.user.id,
    )
    .execute(&mut *tx)
    .await?;
    let c = fetch_check(&mut tx, input.id).await?.ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit("object.check", "object", input.object_id, None::<&()>, Some(&c)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(c))
}

/// Runden er ferdig. Trygt å sende flere ganger; første tidspunkt gjelder.
#[utoipa::path(post, operation_id = "runder_finish", path = "/api/runder/{id}/ferdig", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = FinishRoundInput,
    responses((status = 200, body = Round), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn finish(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<FinishRoundInput>,
) -> AppResult<Json<Round>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = round(&mut tx, id).await?;
    if before.finished_at.is_some() {
        tx.commit().await?;
        return Ok(Json(before));
    }
    let now = Utc::now();
    let at = input
        .finished_at
        .filter(|t| *t <= now)
        .unwrap_or(now)
        .max(before.started_at);
    sqlx::query!("UPDATE control_rounds SET finished_at = $2 WHERE id = $1", id, at)
        .execute(&mut *tx)
        .await?;
    let after = round(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("round.finish", "control_round", id, None::<&()>, Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Runden: hvor mange som er kontrollert så langt.
#[utoipa::path(get, operation_id = "runder_get", path = "/api/runder/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = Round), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<Json<Round>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let r = round(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(r))
}

/// Ny enhet funnet i runden: legges sist i etasjen med neste nummer for typen. Trygt å sende flere ganger.
#[utoipa::path(post, operation_id = "bygget_add_unit", path = "/api/steder/{id}/bygget/enheter", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = NewUnitInput,
    responses((status = 200, body = bygget::Unit), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 409, body = ErrorBody)))]
pub async fn add_unit(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(site_id): Path<Uuid>,
    Json(input): Json<NewUnitInput>,
) -> AppResult<Json<bygget::Unit>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let existing = sqlx::query_scalar!("SELECT site_id FROM objects WHERE id = $1", input.id)
        .fetch_optional(&mut *tx)
        .await?;
    match existing {
        Some(s) if s == site_id => {}
        Some(_) => return Err(AppError::Conflict("Id-en er brukt på et annet sted".into())),
        None => {
            let floor_name = sqlx::query_scalar!(
                "SELECT name FROM site_floors WHERE id = $1 AND site_id = $2",
                input.floor_id,
                site_id
            )
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::BadRequest("Etasjen hører ikke til stedet".into()))?;
            let type_name = sqlx::query_scalar!(
                r#"SELECT equipment_type AS "t!" FROM checklist_templates
                    WHERE id = $1 AND equipment_type IS NOT NULL AND archived_at IS NULL"#,
                input.type_id
            )
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::BadRequest("Fant ikke typen".into()))?;
            bygget::create_unit(
                &mut tx,
                &ctx,
                input.id,
                site_id,
                input.floor_id,
                &floor_name,
                input.type_id,
                &type_name,
            )
            .await?;
            // Skiller enheter funnet i runden fra dem tabellen lager, så de vises under «Endringer».
            sqlx::query!(
                "UPDATE object_events SET note = 'Funnet i runden' WHERE object_id = $1 AND kind = 'lagt_til'",
                input.id
            )
            .execute(&mut *tx)
            .await?;
            audit::record(
                &mut tx,
                ctx.audit(
                    "object.create",
                    "object",
                    input.id,
                    None::<&()>,
                    Some(&serde_json::json!({ "site_id": site_id, "floor_id": input.floor_id, "type": type_name })),
                ),
            )
            .await?;
        }
    }
    let unit = bygget::fetch(&mut tx, &ctx, site_id)
        .await?
        .units
        .into_iter()
        .find(|u| u.id == input.id)
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    Ok(Json(unit))
}
