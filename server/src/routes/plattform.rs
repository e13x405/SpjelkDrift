//! Driftsdashbordet for SpjelkDrift selv: leads, kundeorganisasjoner og prøveperioder.
//! Bare plattform-administratoren, med tofaktor.

use axum::{
    Json,
    extract::{Path, State},
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::PlatformAdmin,
    db::scoped_tx,
    error::{AppError, AppResult, ErrorBody},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum LeadStatus {
    Ny,
    Kontaktet,
    DemoAvtalt,
    DemoHoldt,
    Prove,
    Kunde,
    Tapt,
}

impl LeadStatus {
    fn as_str(self) -> &'static str {
        match self {
            LeadStatus::Ny => "ny",
            LeadStatus::Kontaktet => "kontaktet",
            LeadStatus::DemoAvtalt => "demo_avtalt",
            LeadStatus::DemoHoldt => "demo_holdt",
            LeadStatus::Prove => "prove",
            LeadStatus::Kunde => "kunde",
            LeadStatus::Tapt => "tapt",
        }
    }

    fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "ny" => LeadStatus::Ny,
            "kontaktet" => LeadStatus::Kontaktet,
            "demo_avtalt" => LeadStatus::DemoAvtalt,
            "demo_holdt" => LeadStatus::DemoHoldt,
            "prove" => LeadStatus::Prove,
            "kunde" => LeadStatus::Kunde,
            "tapt" => LeadStatus::Tapt,
            _ => return None,
        })
    }
}

#[derive(Serialize, ToSchema)]
pub struct LeadDto {
    pub id: Uuid,
    pub opprettet: DateTime<Utc>,
    pub navn: String,
    pub firma: String,
    pub tlf: String,
    pub epost: Option<String>,
    /// «1-5», «6-25», «over-25» eller «kommune».
    pub forere: Option<String>,
    pub melding: Option<String>,
    pub kilde: String,
    pub status: LeadStatus,
    pub notat: Option<String>,
    pub neste_oppfolging: Option<NaiveDate>,
    pub organisasjon_id: Option<Uuid>,
}

struct LeadRow {
    id: Uuid,
    created_at: DateTime<Utc>,
    name: String,
    company: String,
    phone: String,
    email: Option<String>,
    fleet_size: Option<String>,
    message: Option<String>,
    source: String,
    status: String,
    note: Option<String>,
    follow_up_on: Option<NaiveDate>,
    converted_org_id: Option<Uuid>,
}

impl From<LeadRow> for LeadDto {
    fn from(r: LeadRow) -> Self {
        LeadDto {
            id: r.id,
            opprettet: r.created_at,
            navn: r.name,
            firma: r.company,
            tlf: r.phone,
            epost: r.email,
            forere: r.fleet_size,
            melding: r.message,
            kilde: r.source,
            status: LeadStatus::parse(&r.status).unwrap_or(LeadStatus::Ny),
            notat: r.note,
            neste_oppfolging: r.follow_up_on,
            organisasjon_id: r.converted_org_id,
        }
    }
}

/// Alle leads. Nye og de med oppfølging som har forfalt kommer først.
#[utoipa::path(get, path = "/api/plattform/leads", tag = "plattform",
    responses((status = 200, body = [LeadDto]), (status = 403, body = ErrorBody)))]
pub async fn list_leads(State(state): State<AppState>, admin: PlatformAdmin) -> AppResult<Json<Vec<LeadDto>>> {
    let mut tx = admin.begin(&state.pool).await?;
    let rows = sqlx::query_as!(
        LeadRow,
        r#"SELECT id, created_at, name, company, phone, email, fleet_size, message, source,
                  status, note, follow_up_on, converted_org_id
             FROM leads
            ORDER BY (status = 'ny') DESC,
                     (follow_up_on IS NOT NULL AND follow_up_on <= current_date) DESC,
                     created_at DESC
            LIMIT 500"#
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(rows.into_iter().map(LeadDto::from).collect()))
}

#[derive(Deserialize, ToSchema)]
pub struct UpdateLead {
    pub status: LeadStatus,
    pub notat: Option<String>,
    pub neste_oppfolging: Option<NaiveDate>,
    /// Kundeorganisasjonen leaden ble til, når den er opprettet.
    pub organisasjon_id: Option<Uuid>,
}

/// Oppdater status, notat og neste oppfølging. Alle feltene settes, så send hele leaden.
#[utoipa::path(put, path = "/api/plattform/leads/{id}", tag = "plattform",
    params(("id" = Uuid, Path)),
    request_body = UpdateLead,
    responses((status = 200, body = LeadDto), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn update_lead(
    State(state): State<AppState>,
    admin: PlatformAdmin,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateLead>,
) -> AppResult<Json<LeadDto>> {
    let note = req.notat.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    if note.as_ref().is_some_and(|n| n.chars().count() > 10_000) {
        return Err(AppError::Invalid("Notatet er for langt".into()));
    }

    let mut tx = admin.begin(&state.pool).await?;
    let before = sqlx::query!(
        "SELECT status, note, follow_up_on, converted_org_id FROM leads WHERE id = $1 FOR UPDATE",
        id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;

    let row = sqlx::query_as!(
        LeadRow,
        r#"UPDATE leads SET status = $2, note = $3, follow_up_on = $4, converted_org_id = $5, updated_at = now()
            WHERE id = $1
        RETURNING id, created_at, name, company, phone, email, fleet_size, message, source,
                  status, note, follow_up_on, converted_org_id"#,
        id,
        req.status.as_str(),
        note,
        req.neste_oppfolging,
        req.organisasjon_id,
    )
    .fetch_one(&mut *tx)
    .await?;
    audit::record_platform(
        &mut tx,
        Some(admin.user.id),
        "lead.update",
        "lead",
        &id.to_string(),
        Some(json!({ "status": before.status, "note": before.note,
                     "follow_up_on": before.follow_up_on, "org": before.converted_org_id })),
        Some(json!({ "status": row.status, "note": row.note,
                     "follow_up_on": row.follow_up_on, "org": row.converted_org_id })),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(row.into()))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum OrgStatus {
    Prove,
    Kunde,
    Avsluttet,
}

impl OrgStatus {
    fn as_str(self) -> &'static str {
        match self {
            OrgStatus::Prove => "prove",
            OrgStatus::Kunde => "kunde",
            OrgStatus::Avsluttet => "avsluttet",
        }
    }

    fn parse(s: &str) -> Self {
        match s {
            "prove" => OrgStatus::Prove,
            "avsluttet" => OrgStatus::Avsluttet,
            _ => OrgStatus::Kunde,
        }
    }
}

#[derive(Serialize, ToSchema)]
pub struct OrgOverview {
    pub id: Uuid,
    pub navn: String,
    pub opprettet: DateTime<Utc>,
    pub status: OrgStatus,
    pub prove_slutter: Option<DateTime<Utc>>,
    pub brukere: i64,
    /// Sist noen i organisasjonen brukte appen.
    pub sist_aktiv: Option<DateTime<Utc>>,
    /// Support-tilgang som gjelder nå.
    pub support_til: Option<DateTime<Utc>>,
    pub support_kan_endre: bool,
}

/// Alle kundeorganisasjoner med status, prøveperiode, aktivitet og support-tilgang.
#[utoipa::path(get, path = "/api/plattform/organisasjoner", tag = "plattform",
    responses((status = 200, body = [OrgOverview]), (status = 403, body = ErrorBody)))]
pub async fn list_orgs(State(state): State<AppState>, admin: PlatformAdmin) -> AppResult<Json<Vec<OrgOverview>>> {
    let mut tx = admin.begin(&state.pool).await?;
    let rows = sqlx::query!(
        r#"SELECT o.id, o.name, o.created_at, o.status, o.trial_ends_at,
                  (SELECT count(*) FROM memberships m WHERE m.organization_id = o.id) AS "brukere!",
                  (SELECT max(s.last_seen_at) FROM sessions s
                     JOIN memberships m ON m.user_id = s.user_id
                    WHERE m.organization_id = o.id) AS sist_aktiv,
                  g.expires_at AS "support_til?", g.allow_write AS "support_kan_endre?"
             FROM organizations o
             LEFT JOIN LATERAL (
                  SELECT expires_at, allow_write FROM support_grants
                   WHERE organization_id = o.id AND revoked_at IS NULL AND expires_at > now()
                     AND (support_user_id IS NULL OR support_user_id = $1)
                   ORDER BY expires_at DESC LIMIT 1) g ON true
            ORDER BY (g.expires_at IS NOT NULL) DESC, o.status = 'prove' DESC, o.name"#,
        admin.user.id,
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(
        rows.into_iter()
            .map(|r| OrgOverview {
                id: r.id,
                navn: r.name,
                opprettet: r.created_at,
                status: OrgStatus::parse(&r.status),
                prove_slutter: r.trial_ends_at,
                brukere: r.brukere,
                sist_aktiv: r.sist_aktiv,
                support_til: r.support_til,
                support_kan_endre: r.support_kan_endre.unwrap_or(false),
            })
            .collect(),
    ))
}

#[derive(Deserialize, ToSchema)]
pub struct UpdateOrgStatus {
    pub status: OrgStatus,
    pub prove_slutter: Option<DateTime<Utc>>,
}

/// Sett kundestatus og når prøveperioden slutter. Logges i kundens endringslogg.
#[utoipa::path(put, path = "/api/plattform/organisasjoner/{id}", tag = "plattform",
    params(("id" = Uuid, Path)),
    request_body = UpdateOrgStatus,
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn update_org(
    State(state): State<AppState>,
    admin: PlatformAdmin,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateOrgStatus>,
) -> AppResult<axum::http::StatusCode> {
    // I organisasjonens egen kontekst, så endringen havner i kundens endringslogg.
    let mut tx = scoped_tx(&state.pool, admin.user.id, Some(id)).await?;
    let before = sqlx::query!(
        "SELECT status, trial_ends_at FROM organizations WHERE id = $1 FOR UPDATE",
        id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    sqlx::query!(
        "UPDATE organizations SET status = $2, trial_ends_at = $3 WHERE id = $1",
        id,
        req.status.as_str(),
        req.prove_slutter,
    )
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        audit::Entry {
            org_id: id,
            user_id: admin.user.id,
            action: "plattform.status",
            entity: "organization",
            entity_id: id.to_string(),
            before: Some(json!({ "status": before.status, "prove_slutter": before.trial_ends_at })),
            after: Some(json!({ "status": req.status.as_str(), "prove_slutter": req.prove_slutter })),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

#[derive(Serialize, ToSchema)]
pub struct FailedJob {
    pub id: i64,
    pub kind: String,
    pub organization_id: Option<Uuid>,
    pub attempts: i32,
    /// Sant når jobben har brukt opp forsøkene og ikke prøves igjen.
    pub dead: bool,
    pub last_error: Option<String>,
    pub run_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
}

#[derive(Serialize, ToSchema)]
pub struct JobKindCount {
    pub kind: String,
    pub done: i64,
}

#[derive(Serialize, ToSchema)]
pub struct OpsStatus {
    /// Jobber som venter (klare eller planlagt senere).
    pub jobs_waiting: i64,
    /// Den eldste klare jobben som ikke er kjørt. Mer enn noen minutter gammel betyr at arbeideren henger.
    pub oldest_ready_at: Option<DateTime<Utc>>,
    /// Jobber som har feilet minst én gang og ikke er ferdige, nyeste først (høyst 20).
    pub failed: Vec<FailedJob>,
    /// Ferdige jobber siste døgn per type.
    pub done_24h: Vec<JobKindCount>,
    pub database_bytes: i64,
}

/// Driftsstatus for plattform-administratoren: jobbkøen (push, e-post, påminnelser) og databasens størrelse.
#[utoipa::path(get, path = "/api/plattform/drift", tag = "plattform",
    responses((status = 200, body = OpsStatus), (status = 403, body = ErrorBody)))]
pub async fn ops(State(state): State<AppState>, admin: PlatformAdmin) -> AppResult<Json<OpsStatus>> {
    let mut tx = admin.begin(&state.pool).await?;
    let waiting = sqlx::query!(
        r#"SELECT count(*) AS "n!",
                  min(run_at) FILTER (WHERE run_at <= now() AND attempts < max_attempts) AS oldest
             FROM jobs WHERE done_at IS NULL AND attempts < max_attempts"#
    )
    .fetch_one(&mut *tx)
    .await?;
    let failed = sqlx::query_as!(
        FailedJob,
        r#"SELECT id, kind, organization_id, attempts, attempts >= max_attempts AS "dead!", last_error, run_at,
                  created_at
             FROM jobs WHERE done_at IS NULL AND last_error IS NOT NULL
            ORDER BY id DESC LIMIT 20"#
    )
    .fetch_all(&mut *tx)
    .await?;
    let done_24h = sqlx::query_as!(
        JobKindCount,
        r#"SELECT kind, count(*) AS "done!" FROM jobs WHERE done_at > now() - interval '24 hours'
            GROUP BY kind ORDER BY 2 DESC"#
    )
    .fetch_all(&mut *tx)
    .await?;
    let database_bytes = sqlx::query_scalar!(r#"SELECT pg_database_size(current_database()) AS "n!""#)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(OpsStatus {
        jobs_waiting: waiting.n,
        oldest_ready_at: waiting.oldest,
        failed,
        done_24h,
        database_bytes,
    }))
}
