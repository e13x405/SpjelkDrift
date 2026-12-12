//! Databasetilgang med kundeskille.
//!
//! All lesing og skriving av kundedata skal gå gjennom [`scoped_tx`]. Den setter
//! `app.user_id` og `app.org_id` for transaksjonen og bytter til rollen
//! `spjelkdrift_app`, slik at radnivåsikkerheten i PostgreSQL håndhever skillet
//! selv om en spørring skulle glemme et filter.

use sqlx::{PgPool, Postgres, Transaction, postgres::PgPoolOptions};
use uuid::Uuid;

pub type Tx = Transaction<'static, Postgres>;

pub async fn connect(url: &str) -> anyhow::Result<PgPool> {
    Ok(PgPoolOptions::new().max_connections(20).connect(url).await?)
}

pub async fn migrate(pool: &PgPool) -> anyhow::Result<()> {
    sqlx::migrate!("./migrations").run(pool).await?;
    Ok(())
}

/// Starter en transaksjon som ser verden som `user_id` i `org_id`.
/// Uten `org_id` ser brukeren bare sine egne medlemskap og organisasjoner.
pub async fn scoped_tx(pool: &PgPool, user_id: Uuid, org_id: Option<Uuid>) -> sqlx::Result<Tx> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL ROLE spjelkdrift_app").execute(&mut *tx).await?;
    sqlx::query("SELECT set_config('app.user_id', $1, true), set_config('app.org_id', $2, true)")
        .bind(user_id.to_string())
        .bind(org_id.map(|o| o.to_string()).unwrap_or_default())
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}

/// Transaksjon for offentlige kall uten innlogging (skjemaet på nettsiden).
/// Verken bruker eller organisasjon er satt, så RLS slipper ikke gjennom noen kundedata.
pub async fn anon_tx(pool: &PgPool) -> sqlx::Result<Tx> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL ROLE spjelkdrift_app").execute(&mut *tx).await?;
    Ok(tx)
}

/// Transaksjon for et offentlig kall som allerede vet hvilken organisasjon det gjelder (f.eks. en
/// signeringslenke som er slått opp med `signeringslenke_org`). Ingen bruker er satt, og RLS
/// slipper bare gjennom radene til denne organisasjonen.
pub async fn public_org_tx(pool: &PgPool, org_id: Uuid) -> sqlx::Result<Tx> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET LOCAL ROLE spjelkdrift_app").execute(&mut *tx).await?;
    sqlx::query("SELECT set_config('app.org_id', $1, true)")
        .bind(org_id.to_string())
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}
