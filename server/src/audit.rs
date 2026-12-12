//! Endringslogg. Kall [`record`] i samme transaksjon som endringen.

use serde_json::Value;
use uuid::Uuid;

use crate::db::Tx;

pub struct Entry<'a> {
    pub org_id: Uuid,
    pub user_id: Uuid,
    pub action: &'a str,
    pub entity: &'a str,
    pub entity_id: &'a str,
    pub before: Option<Value>,
    pub after: Option<Value>,
}

pub async fn record(tx: &mut Tx, e: Entry<'_>) -> sqlx::Result<()> {
    sqlx::query!(
        r#"INSERT INTO audit_log (organization_id, user_id, action, entity, entity_id, before, after)
           VALUES ($1, $2, $3, $4, $5, $6, $7)"#,
        e.org_id,
        e.user_id,
        e.action,
        e.entity,
        e.entity_id,
        e.before,
        e.after,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}
