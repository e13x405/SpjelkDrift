//! Support-tilgang, sett fra kunden: administratoren gir SpjelkDrift tidsbegrenset tilgang
//! og ser hva supporten har gjort. Lesing er standard; endring må kunden tillate.

use axum::{Json, extract::State, http::StatusCode};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
};

#[derive(Serialize, ToSchema)]
pub struct SupportGrantDto {
    pub id: Uuid,
    pub tillat_endring: bool,
    pub gitt_av: Option<String>,
    /// Personen i supporten som har tilgangen. Tom for eldre tilganger som gjelder hele supporten.
    pub gitt_til: Option<String>,
    pub opprettet: DateTime<Utc>,
    pub utloper: DateTime<Utc>,
}

#[derive(Serialize, ToSchema)]
pub struct SupportHendelse {
    pub tidspunkt: DateTime<Utc>,
    pub hvem: Option<String>,
    pub handling: String,
    pub hva: String,
}

#[derive(Serialize, ToSchema)]
pub struct SupportPerson {
    pub id: Uuid,
    pub navn: String,
}

#[derive(Serialize, ToSchema)]
pub struct SupportStatus {
    /// Tilgangen som gjelder nå, hvis noen.
    pub aktiv: Option<SupportGrantDto>,
    /// Det supporten har gjort, og når tilgang ble gitt og trukket. Nyeste først.
    pub hendelser: Vec<SupportHendelse>,
    /// Personene i supporten som kan få tilgang.
    pub personer: Vec<SupportPerson>,
}

#[derive(Deserialize, ToSchema)]
pub struct GrantSupportRequest {
    /// Hvor lenge tilgangen varer, 1–168 timer. 24 er vanlig.
    pub timer: i64,
    /// La supporten endre, ikke bare lese. Supporten må i tillegg velge endringsmodus selv.
    #[serde(default)]
    pub tillat_endring: bool,
    /// Personen i supporten som får tilgang (fra `personer`). Uten den får hele supporten tilgang.
    #[serde(default)]
    pub support_person: Option<Uuid>,
}

fn only_customer(ctx: &OrgContext) -> AppResult<()> {
    // Supporten kan aldri gi seg selv tilgang eller forlenge den.
    if ctx.support.is_some() {
        return Err(AppError::Forbidden);
    }
    ctx.require_admin()
}

async fn active(tx: &mut Tx, org_id: Uuid) -> sqlx::Result<Option<SupportGrantDto>> {
    sqlx::query_as!(
        SupportGrantDto,
        r#"SELECT g.id, g.allow_write AS tillat_endring, u.name AS "gitt_av?", s.name AS "gitt_til?",
                  g.created_at AS opprettet, g.expires_at AS utloper
             FROM support_grants g
             LEFT JOIN users u ON u.id = g.granted_by
             LEFT JOIN users s ON s.id = g.support_user_id
            WHERE g.organization_id = $1 AND g.revoked_at IS NULL AND g.expires_at > now()
            ORDER BY g.expires_at DESC LIMIT 1"#,
        org_id,
    )
    .fetch_optional(&mut **tx)
    .await
}

async fn status(tx: &mut Tx, org_id: Uuid) -> sqlx::Result<SupportStatus> {
    let aktiv = active(tx, org_id).await?;
    let hendelser = sqlx::query_as!(
        SupportHendelse,
        r#"SELECT a.at AS tidspunkt, u.name AS "hvem?", a.action AS handling, a.entity_id AS hva
             FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
            WHERE a.organization_id = $1
              AND (a.action LIKE 'support.%' OR u.platform_admin)
            ORDER BY a.at DESC LIMIT 100"#,
        org_id,
    )
    .fetch_all(&mut **tx)
    .await?;
    let personer = sqlx::query_as!(
        SupportPerson,
        r#"SELECT id, name AS navn FROM users
            WHERE platform_admin AND totp_secret IS NOT NULL AND disabled_at IS NULL
            ORDER BY name"#
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(SupportStatus {
        aktiv,
        hendelser,
        personer,
    })
}

/// Support-tilgangen nå, og hva supporten har gjort. Bare administrator.
#[utoipa::path(get, path = "/api/org/support", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = SupportStatus), (status = 403, body = ErrorBody)))]
pub async fn get_support(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<SupportStatus>> {
    only_customer(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let s = status(&mut tx, ctx.org_id).await?;
    tx.commit().await?;
    Ok(Json(s))
}

async fn revoke_active(tx: &mut Tx, ctx: &OrgContext) -> AppResult<Option<Value>> {
    let Some(old) = active(tx, ctx.org_id).await? else {
        return Ok(None);
    };
    sqlx::query!("UPDATE support_grants SET revoked_at = now() WHERE id = $1", old.id)
        .execute(&mut **tx)
        .await?;
    Ok(Some(
        json!({ "tillat_endring": old.tillat_endring, "utloper": old.utloper }),
    ))
}

/// Gi SpjelkDrift support-tilgang i et begrenset tidsrom. Erstatter en tilgang som gjelder nå.
#[utoipa::path(post, path = "/api/org/support", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = GrantSupportRequest,
    responses((status = 200, body = SupportStatus), (status = 403, body = ErrorBody), (status = 422, body = ErrorBody)))]
pub async fn grant_support(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(req): Json<GrantSupportRequest>,
) -> AppResult<Json<SupportStatus>> {
    only_customer(&ctx)?;
    if !(1..=168).contains(&req.timer) {
        return Err(AppError::Invalid("Velg mellom 1 time og 7 dager".into()));
    }
    let expires = Utc::now() + Duration::hours(req.timer);

    let mut tx = ctx.begin(&state.pool).await?;
    let person = match req.support_person {
        None => None,
        Some(id) => Some(
            sqlx::query_scalar!(
                "SELECT name FROM users WHERE id = $1 AND platform_admin AND totp_secret IS NOT NULL AND disabled_at IS NULL",
                id
            )
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(AppError::Invalid("Velg en person i supporten".into()))?,
        ),
    };
    let before = revoke_active(&mut tx, &ctx).await?;
    let id = Uuid::new_v4();
    sqlx::query!(
        r#"INSERT INTO support_grants (id, organization_id, granted_by, allow_write, expires_at, support_user_id)
           VALUES ($1, $2, $3, $4, $5, $6)"#,
        id,
        ctx.org_id,
        ctx.user.id,
        req.tillat_endring,
        expires,
        req.support_person,
    )
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        audit::Entry {
            org_id: ctx.org_id,
            user_id: ctx.user.id,
            action: "support.gi",
            entity: "support_grant",
            entity_id: id.to_string(),
            before,
            after: Some(json!({ "tillat_endring": req.tillat_endring, "utloper": expires, "gitt_til": person })),
        },
    )
    .await?;
    let s = status(&mut tx, ctx.org_id).await?;
    tx.commit().await?;
    Ok(Json(s))
}

/// Trekk support-tilgangen tilbake med en gang.
#[utoipa::path(delete, path = "/api/org/support", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 204), (status = 403, body = ErrorBody)))]
pub async fn revoke_support(State(state): State<AppState>, ctx: OrgContext) -> AppResult<StatusCode> {
    only_customer(&ctx)?;
    let mut tx = ctx.begin(&state.pool).await?;
    if let Some(before) = revoke_active(&mut tx, &ctx).await? {
        audit::record(
            &mut tx,
            audit::Entry {
                org_id: ctx.org_id,
                user_id: ctx.user.id,
                action: "support.trekk",
                entity: "support_grant",
                entity_id: String::new(),
                before: Some(before),
                after: None,
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
