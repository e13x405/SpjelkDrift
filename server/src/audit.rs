//! Endringslogg. Kall [`record`] i samme transaksjon som endringen.

use serde_json::Value;
use uuid::Uuid;

use crate::db::Tx;

pub struct Entry<'a> {
    pub org_id: Uuid,
    pub user_id: Uuid,
    pub action: &'a str,
    pub entity: &'a str,
    pub entity_id: String,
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

/// Endringslogg for plattformen selv (leads), som ikke hører til noen organisasjon.
/// `user_id` er `None` når det er nettsiden som skriver.
pub async fn record_platform(
    tx: &mut Tx,
    user_id: Option<Uuid>,
    action: &str,
    entity: &str,
    entity_id: &str,
    before: Option<Value>,
    after: Option<Value>,
) -> sqlx::Result<()> {
    sqlx::query!(
        r#"INSERT INTO audit_log (organization_id, user_id, action, entity, entity_id, before, after)
           VALUES (NULL, $1, $2, $3, $4, $5, $6)"#,
        user_id,
        action,
        entity,
        entity_id,
        before,
        after,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Endringslogg for noe som skjer i en organisasjon uten innlogget bruker, f.eks. at kunden
/// signerer via lenke. Kalles i en transaksjon fra `db::public_org_tx`.
pub async fn record_public(
    tx: &mut Tx,
    org_id: Uuid,
    action: &str,
    entity: &str,
    entity_id: &str,
    after: Option<Value>,
) -> sqlx::Result<()> {
    sqlx::query!(
        r#"INSERT INTO audit_log (organization_id, user_id, action, entity, entity_id, before, after)
           VALUES ($1, NULL, $2, $3, $4, NULL, $5)"#,
        org_id,
        action,
        entity,
        entity_id,
        after,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}
