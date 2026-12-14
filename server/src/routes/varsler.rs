//! Varsler i appen: det samme som sendes som push, lagret per bruker (se migrasjonen `varsler`).
//! Push kan svikte eller være slått av, så appen viser varslene også her, med antall uleste.

use axum::{Json, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppResult, ErrorBody},
};

const LIMIT: i64 = 50;

#[derive(Serialize, ToSchema)]
pub struct Notification {
    pub id: Uuid,
    pub title: String,
    pub body: String,
    /// Skjermen i mobilappen som åpnes, for eksempel `/oppgave/<id>`.
    pub path: Option<String>,
    pub created_at: DateTime<Utc>,
    pub read: bool,
}

#[derive(Serialize, ToSchema)]
pub struct NotificationList {
    pub unread: i64,
    /// De siste 50, nyeste først.
    pub items: Vec<Notification>,
}

#[derive(Deserialize, ToSchema)]
pub struct MarkReadInput {
    /// Bare disse. Uten: alle.
    pub ids: Option<Vec<Uuid>>,
}

/// Mine varsler i denne organisasjonen.
#[utoipa::path(get, operation_id = "varsler_list", path = "/api/varsler", tag = "innlogging",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = NotificationList), (status = 401, body = ErrorBody)))]
pub async fn list(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<NotificationList>> {
    let mut tx = ctx.begin(&state.pool).await?;
    let unread = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM notifications WHERE user_id = $1 AND read_at IS NULL"#,
        ctx.user.id
    )
    .fetch_one(&mut *tx)
    .await?;
    let items = sqlx::query!(
        "SELECT id, title, body, path, created_at, read_at FROM notifications
          WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2",
        ctx.user.id,
        LIMIT
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|r| Notification {
        id: r.id,
        title: r.title,
        body: r.body,
        path: r.path,
        created_at: r.created_at,
        read: r.read_at.is_some(),
    })
    .collect();
    tx.commit().await?;
    Ok(Json(NotificationList { unread, items }))
}

/// Merk varsler som lest. Endrer ingen kundedata, så det logges ikke i endringsloggen.
#[utoipa::path(post, operation_id = "varsler_mark_read", path = "/api/varsler/lest", tag = "innlogging",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = MarkReadInput,
    responses((status = 204), (status = 401, body = ErrorBody)))]
pub async fn mark_read(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<MarkReadInput>,
) -> AppResult<StatusCode> {
    let mut tx = ctx.begin(&state.pool).await?;
    sqlx::query!(
        "UPDATE notifications SET read_at = now()
          WHERE user_id = $1 AND read_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2))",
        ctx.user.id,
        input.ids.as_deref(),
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
