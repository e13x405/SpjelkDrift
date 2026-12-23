//! Push-varsler til mobilappen via Expos push-tjeneste (gratis, ingen konto eller nøkkel trengs).
//!
//! Varselet legges i jobbkøen i samme transaksjon som endringen, og sendes av arbeideren. Slik
//! blir det ikke sendt hvis endringen rulles tilbake, og et kall mot Expo holder aldri opp et svar.
//! Telefoner som er avinstallert (`DeviceNotRegistered`) fjernes.
//!
//! Teksten er kort: oppgavens tittel og sted. Ingen personopplysninger ut over det.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

use crate::db::Tx;

pub const JOB_KIND: &str = "push";
const EXPO_URL: &str = "https://exp.host/--/api/v2/push/send";

#[derive(Debug, Serialize, Deserialize)]
pub struct Push {
    pub user_ids: Vec<Uuid>,
    pub title: String,
    pub body: String,
    /// Skjermen i appen som åpnes ved trykk, for eksempel `/oppgave/<id>`.
    pub path: Option<String>,
}

/// Legger varselet i køen. Kalles i samme transaksjon som endringen.
pub async fn enqueue(tx: &mut Tx, org_id: Uuid, push: &Push) -> sqlx::Result<()> {
    insert(tx, org_id, push, false).await
}

/// Som [`enqueue`], for det som haster (utkall): telefonen vekkes med en gang, og varselet kan vises selv om
/// den står på «Ikke forstyrr», når appen har lov til det.
pub async fn enqueue_urgent(tx: &mut Tx, org_id: Uuid, push: &Push) -> sqlx::Result<()> {
    insert(tx, org_id, push, true).await
}

async fn insert(tx: &mut Tx, org_id: Uuid, push: &Push, urgent: bool) -> sqlx::Result<()> {
    if push.user_ids.is_empty() {
        return Ok(());
    }
    let mut payload = serde_json::to_value(push).unwrap_or(Value::Null);
    if urgent {
        payload["urgent"] = json!(true);
    }
    sqlx::query!(
        "INSERT INTO jobs (organization_id, kind, payload) VALUES ($1, $2, $3)",
        org_id,
        JOB_KIND,
        payload
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Administratorer og driftsledere i organisasjonen, unntatt `except` (den som gjorde endringen).
pub async fn managers(tx: &mut Tx, org_id: Uuid, except: Option<Uuid>) -> sqlx::Result<Vec<Uuid>> {
    sqlx::query_scalar!(
        r#"SELECT m.user_id FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = $1 AND m.role IN ('administrator', 'driftsleder')
              AND u.disabled_at IS NULL AND ($2::uuid IS NULL OR m.user_id <> $2)"#,
        org_id,
        except,
    )
    .fetch_all(&mut **tx)
    .await
}

/// «Ny oppgave» til den som får oppgaven, hvis det er en annen enn den som tildelte den.
pub async fn task_assigned(
    tx: &mut Tx,
    org_id: Uuid,
    actor: Uuid,
    assignee: Option<Uuid>,
    task_id: Uuid,
    title: &str,
    site: Option<&str>,
) -> sqlx::Result<()> {
    let Some(user) = assignee.filter(|u| *u != actor) else {
        return Ok(());
    };
    enqueue(
        tx,
        org_id,
        &Push {
            user_ids: vec![user],
            title: "Ny oppgave".into(),
            body: match site {
                Some(s) => format!("{title} – {s}"),
                None => title.to_string(),
            },
            path: Some(format!("/oppgave/{task_id}")),
        },
    )
    .await
}

#[derive(Deserialize)]
struct Ticket {
    status: String,
    #[serde(default)]
    details: Option<TicketDetails>,
}

#[derive(Deserialize)]
struct TicketDetails {
    error: Option<String>,
}

#[derive(Deserialize)]
struct ExpoResponse {
    #[serde(default)]
    data: Vec<Ticket>,
}

/// Sender et varsel fra køen. Kalles av arbeideren.
pub async fn send(pool: &PgPool, payload: &Value) -> anyhow::Result<()> {
    let push: Push = serde_json::from_value(payload.clone())?;
    let urgent = payload["urgent"].as_bool().unwrap_or(false);
    let tokens = sqlx::query_scalar!("SELECT token FROM push_tokens WHERE user_id = ANY($1)", &push.user_ids)
        .fetch_all(pool)
        .await?;
    if tokens.is_empty() {
        return Ok(());
    }
    let client = reqwest::Client::new();
    // Expo tar inntil 100 meldinger per kall.
    for chunk in tokens.chunks(100) {
        let messages: Vec<Value> = chunk
            .iter()
            .map(|to| {
                let mut message = json!({
                    "to": to,
                    "title": push.title,
                    "body": push.body,
                    "sound": "default",
                    "data": { "path": push.path },
                });
                if urgent {
                    message["priority"] = json!("high");
                    message["interruptionLevel"] = json!("time-sensitive");
                }
                message
            })
            .collect();
        let res: ExpoResponse = client
            .post(EXPO_URL)
            .header("Accept", "application/json")
            .json(&messages)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let dead: Vec<String> = chunk
            .iter()
            .zip(res.data.iter())
            .filter(|(_, t)| {
                t.status == "error"
                    && t.details.as_ref().and_then(|d| d.error.as_deref()) == Some("DeviceNotRegistered")
            })
            .map(|(token, _)| token.clone())
            .collect();
        if !dead.is_empty() {
            sqlx::query!("DELETE FROM push_tokens WHERE token = ANY($1)", &dead)
                .execute(pool)
                .await?;
            tracing::info!(removed = dead.len(), "fjernet push-token for avinstallerte apper");
        }
    }
    Ok(())
}
