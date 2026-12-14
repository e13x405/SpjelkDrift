//! Utkall (modulen «sesongdrift»): driftsleder kaller ut sjåfører med push («Ut og brøyt nå»), og
//! hver svarer ja eller nei fra appen. Lederen ser svarene og får push når noen svarer.

use axum::{
    Json,
    extract::{Path, Query, State},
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
    modules::Module,
    push,
};

#[derive(Serialize, Deserialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum CalloutAnswer {
    Venter,
    Ja,
    Nei,
}

impl CalloutAnswer {
    fn parse(s: &str) -> Self {
        match s {
            "ja" => Self::Ja,
            "nei" => Self::Nei,
            _ => Self::Venter,
        }
    }
    fn key(self) -> &'static str {
        match self {
            Self::Venter => "venter",
            Self::Ja => "ja",
            Self::Nei => "nei",
        }
    }
}

#[derive(Serialize, ToSchema)]
pub struct CalloutReply {
    pub user_id: Uuid,
    pub name: String,
    pub answer: CalloutAnswer,
    pub answered_at: Option<DateTime<Utc>>,
}

#[derive(Serialize, ToSchema)]
pub struct Callout {
    pub id: Uuid,
    pub message: String,
    pub created_at: DateTime<Utc>,
    pub created_by_name: Option<String>,
    pub route_id: Option<Uuid>,
    pub route_name: Option<String>,
    pub site_names: Vec<String>,
    /// Ledere ser alle svarene, sjåføren bare sitt eget.
    pub answers: Vec<CalloutReply>,
}

#[derive(Deserialize, ToSchema)]
pub struct NewCallout {
    /// Lages av klienten, så samme utkall sendt to ganger bare gir én push.
    pub id: Uuid,
    pub message: String,
    pub user_ids: Vec<Uuid>,
    #[serde(default)]
    pub site_ids: Vec<Uuid>,
    pub route_id: Option<Uuid>,
}

#[derive(Deserialize, ToSchema)]
pub struct AnswerInput {
    pub answer: CalloutAnswer,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Fra og med dato (norsk tid). Standard: i går.
    pub fra: Option<NaiveDate>,
    /// Til og med dato (norsk tid).
    pub til: Option<NaiveDate>,
}

async fn fetch(
    tx: &mut Tx,
    id: Option<Uuid>,
    only_user: Option<Uuid>,
    fra: Option<NaiveDate>,
    til: Option<NaiveDate>,
) -> AppResult<Vec<Callout>> {
    let rows = sqlx::query!(
        r#"SELECT c.id, c.message, c.created_at, u.name AS "created_by_name?", c.route_id,
                  r.name AS "route_name?",
                  ARRAY(SELECT s.name FROM sites s WHERE s.id = ANY(c.site_ids) ORDER BY s.name) AS "site_names!"
             FROM callouts c
             LEFT JOIN users u ON u.id = c.created_by
             LEFT JOIN routes r ON r.id = c.route_id
            WHERE ($1::uuid IS NULL OR c.id = $1)
              AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM callout_answers a WHERE a.callout_id = c.id AND a.user_id = $2))
              AND ($3::date IS NULL OR (c.created_at AT TIME ZONE 'Europe/Oslo')::date >= $3)
              AND ($4::date IS NULL OR (c.created_at AT TIME ZONE 'Europe/Oslo')::date <= $4)
            ORDER BY c.created_at DESC
            LIMIT 200"#,
        id,
        only_user,
        fra,
        til,
    )
    .fetch_all(&mut **tx)
    .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.id).collect();
    let answers = sqlx::query!(
        r#"SELECT a.callout_id, a.user_id, u.name, a.answer, a.answered_at
             FROM callout_answers a JOIN users u ON u.id = a.user_id
            WHERE a.callout_id = ANY($1) AND ($2::uuid IS NULL OR a.user_id = $2)
            ORDER BY u.name"#,
        &ids,
        only_user,
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| Callout {
            answers: answers
                .iter()
                .filter(|a| a.callout_id == r.id)
                .map(|a| CalloutReply {
                    user_id: a.user_id,
                    name: a.name.clone(),
                    answer: CalloutAnswer::parse(&a.answer),
                    answered_at: a.answered_at,
                })
                .collect(),
            id: r.id,
            message: r.message,
            created_at: r.created_at,
            created_by_name: r.created_by_name,
            route_id: r.route_id,
            route_name: r.route_name,
            site_names: r.site_names,
        })
        .collect())
}

async fn fetch_one(tx: &mut Tx, ctx: &OrgContext, id: Uuid) -> AppResult<Callout> {
    let only = (!ctx.role.can_manage()).then_some(ctx.user.id);
    fetch(tx, Some(id), only, None, None)
        .await?
        .pop()
        .ok_or(AppError::NotFound)
}

/// Utkall i perioden. Ledere ser alle, andre bare de de er kalt ut i.
#[utoipa::path(get, operation_id = "utkall_list", path = "/api/utkall", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Callout]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Callout>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_staff()?;
    let fra = Some(
        q.fra
            .unwrap_or_else(|| crate::routes::sesongdrift::signering::oslo_today() - chrono::Days::new(1)),
    );
    let only = (!ctx.role.can_manage()).then_some(ctx.user.id);
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, only, fra, q.til).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Send et utkall. Hver mottaker får push og svarer ja eller nei.
#[utoipa::path(post, operation_id = "utkall_create", path = "/api/utkall", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = NewCallout,
    responses((status = 200, body = Callout), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<NewCallout>,
) -> AppResult<Json<Callout>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let message = input.message.trim().to_string();
    if message.is_empty() || message.chars().count() > 500 {
        return Err(AppError::BadRequest("Skriv en melding på høyst 500 tegn".into()));
    }
    let mut users = input.user_ids.clone();
    users.sort();
    users.dedup();
    if users.is_empty() || users.len() > 200 {
        return Err(AppError::BadRequest("Velg hvem som skal kalles ut".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    // Bare ansatte i bedriften som kan kjøre tur.
    let ok = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM memberships
            WHERE organization_id = $1 AND user_id = ANY($2)
              AND role IN ('administrator', 'driftsleder', 'feltarbeider', 'leverandor')"#,
        ctx.org_id,
        &users,
    )
    .fetch_one(&mut *tx)
    .await?;
    if ok != users.len() as i64 {
        return Err(AppError::BadRequest("Noen av mottakerne kan ikke kalles ut".into()));
    }
    if !input.site_ids.is_empty() {
        let n = sqlx::query_scalar!(
            r#"SELECT count(*) AS "n!" FROM sites WHERE id = ANY($1)"#,
            &input.site_ids
        )
        .fetch_one(&mut *tx)
        .await?;
        if n != input.site_ids.len() as i64 {
            return Err(AppError::BadRequest("Fant ikke alle stedene".into()));
        }
    }
    let route_name = match input.route_id {
        Some(r) => Some(
            sqlx::query_scalar!("SELECT name FROM routes WHERE id = $1", r)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or_else(|| AppError::BadRequest("Fant ikke roden".into()))?,
        ),
        None => None,
    };
    let ny = sqlx::query_scalar!(
        r#"INSERT INTO callouts (id, organization_id, message, route_id, site_ids, created_by)
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING RETURNING id"#,
        input.id,
        ctx.org_id,
        message,
        input.route_id,
        &input.site_ids,
        ctx.user.id,
    )
    .fetch_optional(&mut *tx)
    .await?;
    if ny.is_some() {
        sqlx::query!(
            "INSERT INTO callout_answers (callout_id, organization_id, user_id) SELECT $1, $2, unnest($3::uuid[])",
            input.id,
            ctx.org_id,
            &users,
        )
        .execute(&mut *tx)
        .await?;
        let title = match &route_name {
            Some(r) => format!("Utkall: {r}"),
            None => "Utkall".to_string(),
        };
        push::enqueue(
            &mut tx,
            ctx.org_id,
            &push::Push {
                user_ids: users.clone(),
                title,
                body: message.clone(),
                path: Some(format!("/utkall/{}", input.id)),
            },
        )
        .await?;
    }
    let created = fetch_one(&mut tx, &ctx, input.id).await?;
    if ny.is_some() {
        audit::record(
            &mut tx,
            ctx.audit("callout.create", "callout", input.id, None::<&()>, Some(&created)),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(created))
}

/// Svar på et utkall: ja (drar nå) eller nei. Kan endres. Den som sendte utkallet får push.
#[utoipa::path(post, operation_id = "utkall_answer", path = "/api/utkall/{id}/svar", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = AnswerInput,
    responses((status = 200, body = Callout), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn answer(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<AnswerInput>,
) -> AppResult<Json<Callout>> {
    ctx.require_module(Module::Sesongdrift)?;
    if input.answer == CalloutAnswer::Venter {
        return Err(AppError::BadRequest("Svar ja eller nei".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = sqlx::query_scalar!(
        "SELECT answer FROM callout_answers WHERE callout_id = $1 AND user_id = $2",
        id,
        ctx.user.id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    if before != input.answer.key() {
        sqlx::query!(
            "UPDATE callout_answers SET answer = $3, answered_at = now() WHERE callout_id = $1 AND user_id = $2",
            id,
            ctx.user.id,
            input.answer.key(),
        )
        .execute(&mut *tx)
        .await?;
        let sender = sqlx::query_scalar!(r#"SELECT created_by AS "created_by?" FROM callouts WHERE id = $1"#, id)
            .fetch_one(&mut *tx)
            .await?;
        if let Some(sender) = sender.filter(|s| *s != ctx.user.id) {
            push::enqueue(
                &mut tx,
                ctx.org_id,
                &push::Push {
                    user_ids: vec![sender],
                    title: "Svar på utkall".into(),
                    body: format!(
                        "{}: {}",
                        ctx.user.name,
                        if input.answer == CalloutAnswer::Ja {
                            "Ja, drar nå"
                        } else {
                            "Kan ikke"
                        }
                    ),
                    path: Some(format!("/utkall/{id}")),
                },
            )
            .await?;
        }
        audit::record(
            &mut tx,
            ctx.audit(
                "callout.answer",
                "callout",
                id,
                Some(&serde_json::json!({ "answer": before })),
                Some(&serde_json::json!({ "answer": input.answer.key() })),
            ),
        )
        .await?;
    }
    let after = fetch_one(&mut tx, &ctx, id).await?;
    tx.commit().await?;
    Ok(Json(after))
}
