//! Kommentarer på oppgaver. Alle som ser oppgaven kan lese og skrive (unntatt lesere, som bare leser).
//! En ny kommentar gir push til den som har oppgaven og til ledelsen, unntatt den som skrev.

use axum::{
    Json,
    extract::{Path, State},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use super::{can_work, oppgaver};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    push,
};

#[derive(Serialize, ToSchema)]
pub struct TaskComment {
    pub id: Uuid,
    pub body: String,
    pub author_name: Option<String>,
    /// Om jeg skrev den.
    pub mine: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Deserialize, ToSchema)]
pub struct CommentInput {
    pub body: String,
}

async fn fetch(tx: &mut Tx, task: Uuid, me: Uuid, id: Option<Uuid>) -> AppResult<Vec<TaskComment>> {
    Ok(sqlx::query!(
        r#"SELECT c.id, c.body, u.name AS "author_name?", c.user_id, c.created_at
             FROM task_comments c LEFT JOIN users u ON u.id = c.user_id
            WHERE c.task_id = $1 AND ($2::uuid IS NULL OR c.id = $2)
            ORDER BY c.created_at"#,
        task,
        id,
    )
    .fetch_all(&mut **tx)
    .await?
    .into_iter()
    .map(|r| TaskComment {
        id: r.id,
        body: r.body,
        author_name: r.author_name,
        mine: r.user_id == Some(me),
        created_at: r.created_at,
    })
    .collect())
}

/// Kommentarene på en oppgave, eldste først.
#[utoipa::path(get, operation_id = "oppgaver_comments", path = "/api/oppgaver/{id}/kommentarer", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = [TaskComment]), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Vec<TaskComment>>> {
    let mut tx = ctx.begin(&state.pool).await?;
    oppgaver::fetch_visible(&mut tx, &ctx, id).await?;
    let list = fetch(&mut tx, id, ctx.user.id, None).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Skriv en kommentar på en oppgave.
#[utoipa::path(post, operation_id = "oppgaver_comment_add", path = "/api/oppgaver/{id}/kommentarer", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = CommentInput,
    responses((status = 200, body = TaskComment), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn add(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<CommentInput>,
) -> AppResult<Json<TaskComment>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    let body = input.body.trim().to_string();
    if body.is_empty() {
        return Err(AppError::BadRequest("Skriv en kommentar".into()));
    }
    if body.chars().count() > 2000 {
        return Err(AppError::BadRequest("Kommentaren er for lang".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let task = oppgaver::fetch_visible(&mut tx, &ctx, id).await?;
    let cid = sqlx::query_scalar!(
        "INSERT INTO task_comments (organization_id, task_id, user_id, body) VALUES ($1, $2, $3, $4) RETURNING id",
        ctx.org_id,
        id,
        ctx.user.id,
        body,
    )
    .fetch_one(&mut *tx)
    .await?;
    let comment = fetch(&mut tx, id, ctx.user.id, Some(cid))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit(
            "task.comment",
            "task",
            id,
            None::<&()>,
            Some(&serde_json::json!({ "comment_id": cid })),
        ),
    )
    .await?;
    let mut to = push::managers(&mut tx, ctx.org_id, Some(ctx.user.id)).await?;
    if let Some(a) = task.assigned_to.filter(|a| *a != ctx.user.id && !to.contains(a)) {
        to.push(a);
    }
    let preview: String = body.chars().take(120).collect();
    push::enqueue(
        &mut tx,
        ctx.org_id,
        &push::Push {
            user_ids: to,
            title: format!("{}: {}", ctx.user.name, task.title),
            body: preview,
            path: Some(format!("/oppgave/{id}")),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(Json(comment))
}
