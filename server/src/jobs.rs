//! Bakgrunnsjobber i PostgreSQL. Ingen Redis eller egen køtjeneste å drifte.
//!
//! Legg en jobb i køen med [`enqueue`] og håndter den i [`run_job`]. Flere servere
//! kan kjøre arbeideren samtidig; `FOR UPDATE SKIP LOCKED` sørger for at hver jobb
//! tas av én.

use std::time::Duration;

use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

use crate::routes::sesongdrift::kundevarsel;

pub mod kind {
    /// Sletter utløpte økter.
    pub const CLEAN_SESSIONS: &str = "rydd_okter";
    /// Sletter rå GPS-punkter eldre enn [`super::GPS_RETENTION_DAYS`].
    pub const DELETE_OLD_GPS: &str = "slett_gammel_gps";
    /// Lager oppgaver fra planer (årshjul) som nærmer seg forfall.
    pub const PLANNED_TASKS: &str = "lag_planlagte_oppgaver";
    /// Push når det er over ett år siden siste brannøvelse i et bygg.
    pub const FIRE_REMINDERS: &str = "brannvern_paminnelser";
    /// Push når service eller EU-kontroll nærmer seg.
    pub const EQUIPMENT_REMINDERS: &str = "maskin_paminnelser";
    /// Morgenpush om dagens og forfalte oppgaver, og avvik over fristen.
    pub const TASK_REMINDERS: &str = "oppgave_paminnelser";
    /// Push til ledelsen de første dagene i måneden om timer som ikke er godkjent.
    pub const HOURS_REMINDERS: &str = "timer_paminnelser";
    pub const WEEK_SUMMARY: &str = "ukeoppsummering";
    pub const EXPIRY_REMINDERS: &str = "utlop_paminnelser";
}

/// Hvor lenge rå GPS fra turer beholdes. Sammendrag (besøk og timer) beholdes lenger.
pub const GPS_RETENTION_DAYS: i32 = 90;

/// Hvor varsler sendes. Settes når arbeideren starter.
static VARSEL: std::sync::OnceLock<crate::varsel::VarselConfig> = std::sync::OnceLock::new();

pub async fn enqueue(pool: &PgPool, org_id: Option<Uuid>, kind: &str, payload: Value) -> sqlx::Result<i64> {
    sqlx::query_scalar!(
        "INSERT INTO jobs (organization_id, kind, payload) VALUES ($1, $2, $3) RETURNING id",
        org_id,
        kind,
        payload,
    )
    .fetch_one(pool)
    .await
}

struct Claimed {
    id: i64,
    kind: String,
    payload: Value,
    attempts: i32,
}

async fn claim(pool: &PgPool) -> sqlx::Result<Option<Claimed>> {
    sqlx::query_as!(
        Claimed,
        r#"UPDATE jobs SET locked_at = now(), attempts = attempts + 1
            WHERE id = (
                SELECT id FROM jobs
                 WHERE done_at IS NULL
                   AND run_at <= now()
                   AND attempts < max_attempts
                   AND (locked_at IS NULL OR locked_at < now() - interval '10 minutes')
                 ORDER BY run_at
                 LIMIT 1
                 FOR UPDATE SKIP LOCKED)
        RETURNING id, kind, payload, attempts"#
    )
    .fetch_optional(pool)
    .await
}

async fn run_job(pool: &PgPool, job: &Claimed) -> anyhow::Result<()> {
    match job.kind.as_str() {
        kind::CLEAN_SESSIONS => {
            let deleted = sqlx::query!("DELETE FROM sessions WHERE expires_at < now()")
                .execute(pool)
                .await?
                .rows_affected();
            tracing::info!(deleted, "ryddet utløpte økter");
            // Ferdige jobber trengs ikke etter en måned. Jobber som har brukt opp forsøkene blir stående
            // så plattform-administratoren ser dem.
            let jobs = sqlx::query!("DELETE FROM jobs WHERE done_at < now() - interval '30 days'")
                .execute(pool)
                .await?
                .rows_affected();
            tracing::info!(jobs, "ryddet gamle jobber");
            let varsler = sqlx::query_scalar!(r#"SELECT rydd_varsler(90) AS "n!""#)
                .fetch_one(pool)
                .await?;
            tracing::info!(varsler, "ryddet gamle varsler");
            Ok(())
        }
        kind::DELETE_OLD_GPS => {
            // Kjører som eier via en SECURITY DEFINER-funksjon, siden jobben gjelder alle organisasjoner.
            let deleted = sqlx::query_scalar!(r#"SELECT slett_gammel_gps($1) AS "n!""#, GPS_RETENTION_DAYS)
                .fetch_one(pool)
                .await?;
            tracing::info!(deleted, "slettet gammel GPS");
            Ok(())
        }
        kind::PLANNED_TASKS => {
            // SECURITY DEFINER: gjelder alle organisasjoner, som slett_gammel_gps.
            let made = sqlx::query_scalar!(r#"SELECT lag_planlagte_oppgaver(NULL) AS "n!""#)
                .fetch_one(pool)
                .await?;
            tracing::info!(made, "laget planlagte oppgaver");
            Ok(())
        }
        kind::FIRE_REMINDERS => {
            // SECURITY DEFINER: gjelder alle organisasjoner. Legger push-jobber i køen.
            let sent = sqlx::query_scalar!(r#"SELECT brannvern_paminnelser() AS "n!""#)
                .fetch_one(pool)
                .await?;
            tracing::info!(sent, "påminnelser om brannøvelse");
            Ok(())
        }
        kind::HOURS_REMINDERS => {
            // SECURITY DEFINER: gjelder alle organisasjoner. Sender fra kl. 8 de første dagene i måneden.
            let sent = sqlx::query_scalar!(r#"SELECT timer_paminnelser(8) AS "n!""#)
                .fetch_one(pool)
                .await?;
            tracing::info!(sent, "påminnelser om timegodkjenning");
            Ok(())
        }
        kind::EXPIRY_REMINDERS => {
            // SECURITY DEFINER: gjelder alle organisasjoner. Fra kl. 8, én gang per avtale/dokument og dato.
            let sent = sqlx::query_scalar!(r#"SELECT utlop_paminnelser(8) AS "n!""#)
                .fetch_one(pool)
                .await?;
            tracing::info!(sent, "påminnelser om utløp");
            Ok(())
        }
        kind::WEEK_SUMMARY => {
            // SECURITY DEFINER: gjelder alle organisasjoner. Sender mandag fra kl. 7, én gang per uke.
            let sent = sqlx::query_scalar!(r#"SELECT ukeoppsummering(7) AS "n!""#)
                .fetch_one(pool)
                .await?;
            tracing::info!(sent, "ukeoppsummeringer");
            Ok(())
        }
        kind::TASK_REMINDERS => {
            // SECURITY DEFINER: gjelder alle organisasjoner. Sender bare fra kl. 7 norsk tid, én gang per dag.
            let sent = sqlx::query_scalar!(r#"SELECT oppgave_paminnelser(7) AS "n!""#)
                .fetch_one(pool)
                .await?;
            tracing::info!(sent, "morgenpåminnelser om oppgaver");
            Ok(())
        }
        kind::EQUIPMENT_REMINDERS => {
            // SECURITY DEFINER: gjelder alle organisasjoner. Legger push-jobber i køen.
            let sent = sqlx::query_scalar!(r#"SELECT maskin_paminnelser() AS "n!""#)
                .fetch_one(pool)
                .await?;
            tracing::info!(sent, "påminnelser om maskiner");
            Ok(())
        }
        crate::varsel::JOB_KIND => crate::varsel::send(VARSEL.get().unwrap_or(&Default::default()), &job.payload).await,
        kundevarsel::JOB_KIND => kundevarsel::run(pool, &job.payload).await,
        crate::routes::utkall::JOB_KIND => crate::routes::utkall::run_reminders(pool, &job.payload).await,
        crate::epost::JOB_KIND => crate::epost::send(&job.payload).await,
        crate::push::JOB_KIND => crate::push::send(pool, &job.payload).await,
        other => anyhow::bail!("ukjent jobbtype: {other}"),
    }
}

/// Kjører én jobb hvis det finnes en klar. Returnerer true hvis noe ble kjørt.
pub async fn tick(pool: &PgPool) -> sqlx::Result<bool> {
    let Some(job) = claim(pool).await? else {
        return Ok(false);
    };
    match run_job(pool, &job).await {
        Ok(()) => {
            sqlx::query!(
                // E-post kan inneholde invitasjonslenker. Ikke la dem ligge igjen i køen.
                "UPDATE jobs SET done_at = now(), locked_at = NULL,
                        payload = CASE WHEN kind = 'epost' THEN '{}'::jsonb ELSE payload END
                  WHERE id = $1",
                job.id
            )
            .execute(pool)
            .await?;
        }
        Err(err) => {
            tracing::warn!(job = job.id, kind = %job.kind, error = %err, "jobb feilet");
            let backoff = 30 * 2_i32.pow(job.attempts.clamp(0, 10) as u32);
            sqlx::query!(
                "UPDATE jobs SET locked_at = NULL, last_error = $2, run_at = now() + make_interval(secs => $3) WHERE id = $1",
                job.id,
                err.to_string(),
                backoff as f64,
            )
            .execute(pool)
            .await?;
        }
    }
    Ok(true)
}

/// Arbeideren: henter jobber, og legger inn opprydding (økter og gammel GPS) og planlagte oppgaver én gang i timen.
pub async fn run_worker(pool: PgPool, varsel: crate::varsel::VarselConfig) {
    let _ = VARSEL.set(varsel);
    let mut last_cleanup = tokio::time::Instant::now() - Duration::from_secs(3600);
    loop {
        if last_cleanup.elapsed() >= Duration::from_secs(3600) {
            for k in [
                kind::CLEAN_SESSIONS,
                kind::DELETE_OLD_GPS,
                kind::PLANNED_TASKS,
                kind::FIRE_REMINDERS,
                kind::EQUIPMENT_REMINDERS,
                kind::TASK_REMINDERS,
                kind::HOURS_REMINDERS,
                kind::WEEK_SUMMARY,
                kind::EXPIRY_REMINDERS,
            ] {
                if let Err(err) = enqueue(&pool, None, k, Value::Null).await {
                    tracing::warn!(error = %err, "kunne ikke legge inn opprydding");
                }
            }
            last_cleanup = tokio::time::Instant::now();
        }
        match tick(&pool).await {
            Ok(true) => continue,
            Ok(false) => {}
            Err(err) => tracing::warn!(error = %err, "jobbkø utilgjengelig"),
        }
        tokio::time::sleep(Duration::from_secs(5)).await;
    }
}
