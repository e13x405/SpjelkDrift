//! Oppretting av organisasjoner. Brukes av kommandolinjen (`spjelkdrift create-org`)
//! og testene. Kjøres som eier-rollen, siden det ikke finnes noen organisasjon å være i ennå.

use sqlx::PgPool;
use uuid::Uuid;

use crate::{auth::hash_password, roles::Role};

pub struct NewOrg<'a> {
    pub name: &'a str,
    pub admin_email: &'a str,
    pub admin_name: &'a str,
    /// Passord for en ny administrator. Ignoreres hvis brukeren finnes fra før.
    pub admin_password: &'a str,
}

pub struct CreatedOrg {
    pub org_id: Uuid,
    pub user_id: Uuid,
    pub user_was_new: bool,
}

pub async fn create_org(owner_pool: &PgPool, new: NewOrg<'_>) -> anyhow::Result<CreatedOrg> {
    let mut tx = owner_pool.begin().await?;
    let org_id = sqlx::query_scalar!("INSERT INTO organizations (name) VALUES ($1) RETURNING id", new.name)
        .fetch_one(&mut *tx)
        .await?;

    let existing = sqlx::query_scalar!("SELECT id FROM users WHERE email = $1::text::citext", new.admin_email)
        .fetch_optional(&mut *tx)
        .await?;
    let (user_id, user_was_new) = match existing {
        Some(id) => (id, false),
        None => {
            let hash = hash_password(new.admin_password)?;
            let id = sqlx::query_scalar!(
                "INSERT INTO users (email, name, password_hash) VALUES ($1::text::citext, $2, $3) RETURNING id",
                new.admin_email,
                new.admin_name,
                hash,
            )
            .fetch_one(&mut *tx)
            .await?;
            (id, true)
        }
    };

    sqlx::query!(
        "INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, $3)",
        org_id,
        user_id,
        Role::Administrator.as_str(),
    )
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(CreatedOrg {
        org_id,
        user_id,
        user_was_new,
    })
}
