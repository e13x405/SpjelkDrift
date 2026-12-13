//! Endringsloggen: hvem gjorde hva og når. All skriving føres i `audit_log` i samme transaksjon som
//! endringen. Her kan ledelsen lese den, for hele bedriften eller for én ting (et avvik, en oppgave).
//!
//! Administrator og driftsleder ser loggen. Hele før- og etter-bildet vises bare for administrator; driftsleder
//! ser hvilke felt som ble endret. Supportens handlinger står også her.

use std::collections::BTreeSet;

use axum::{
    Json,
    extract::{Query, State},
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppResult, ErrorBody},
};

const MAX: i64 = 200;

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct AuditQuery {
    /// For eksempel «deviation», «task», «site».
    pub entity: Option<String>,
    pub entity_id: Option<String>,
    pub user_id: Option<Uuid>,
    /// Bare rader med lavere id enn denne (neste side).
    pub before: Option<i64>,
    /// Antall rader, høyst 200. Standard 50.
    pub limit: Option<i64>,
}

#[derive(Serialize, ToSchema)]
pub struct AuditEntry {
    pub id: i64,
    pub at: DateTime<Utc>,
    pub user_id: Option<Uuid>,
    /// Tom når endringen ble gjort uten innlogging (offentlig skjema, lenke) eller av systemet.
    pub user_name: Option<String>,
    pub action: String,
    pub entity: String,
    pub entity_id: String,
    /// Feltene som er ulike i før- og etter-bildet.
    pub changed_fields: Vec<String>,
    /// Bare for administrator.
    pub before: Option<Value>,
    /// Bare for administrator.
    pub after: Option<Value>,
}

#[derive(Serialize, ToSchema)]
pub struct AuditPage {
    pub entries: Vec<AuditEntry>,
    /// Send som `before` for å hente neste side. Tom når det ikke er flere.
    pub next_before: Option<i64>,
}

fn changed(before: Option<&Value>, after: Option<&Value>) -> Vec<String> {
    let (Some(Value::Object(b)), Some(Value::Object(a))) = (before, after) else {
        return vec![];
    };
    let keys: BTreeSet<&String> = b.keys().chain(a.keys()).collect();
    keys.into_iter()
        .filter(|k| b.get(*k) != a.get(*k))
        .map(|k| k.to_string())
        .collect()
}

/// Endringsloggen, nyeste først.
#[utoipa::path(get, operation_id = "org_audit", path = "/api/org/endringslogg", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), AuditQuery),
    responses((status = 200, body = AuditPage), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<AuditQuery>,
) -> AppResult<Json<AuditPage>> {
    ctx.require_manager()?;
    let full = ctx.role.can_administer();
    let limit = q.limit.unwrap_or(50).clamp(1, MAX);
    let mut tx = ctx.begin(&state.pool).await?;
    let rows = sqlx::query!(
        r#"SELECT a.id, a.at, a.user_id, u.name AS "user_name?", a.action, a.entity, a.entity_id, a.before, a.after
             FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
            WHERE a.organization_id = $1
              AND ($2::text IS NULL OR a.entity = $2)
              AND ($3::text IS NULL OR a.entity_id = $3)
              AND ($4::uuid IS NULL OR a.user_id = $4)
              AND ($5::bigint IS NULL OR a.id < $5)
            ORDER BY a.id DESC
            LIMIT $6"#,
        ctx.org_id,
        q.entity,
        q.entity_id,
        q.user_id,
        q.before,
        limit + 1,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let more = rows.len() as i64 > limit;
    let entries: Vec<AuditEntry> = rows
        .into_iter()
        .take(limit as usize)
        .map(|r| AuditEntry {
            changed_fields: changed(r.before.as_ref(), r.after.as_ref()),
            id: r.id,
            at: r.at,
            user_id: r.user_id,
            user_name: r.user_name,
            action: r.action,
            entity: r.entity,
            entity_id: r.entity_id,
            before: if full { r.before } else { None },
            after: if full { r.after } else { None },
        })
        .collect();
    let next_before = if more { entries.last().map(|e| e.id) } else { None };
    Ok(Json(AuditPage { entries, next_before }))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn endrede_felt() {
        let b = json!({ "title": "A", "status": "apen", "x": 1 });
        let a = json!({ "title": "A", "status": "lukket", "y": 2 });
        assert_eq!(super::changed(Some(&b), Some(&a)), ["status", "x", "y"]);
        assert!(super::changed(None, Some(&a)).is_empty());
    }
}
