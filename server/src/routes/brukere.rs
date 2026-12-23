//! Brukere i organisasjonen: invitasjoner, roller og fjerning.
//!
//! Driftsleder inviterer en ansatt, en innleid eller en kunde. Invitasjonen er en lenke
//! (`/invitasjon/{token}`) som driftslederen sender selv, på SMS, e-post eller chat. Vi sender
//! ingen e-post. Den som åpner lenken velger navn og passord, eller logger inn med kontoen de har
//! fra før, og blir medlem med rollen i invitasjonen. Bare SHA-256 av lenken lagres.

use std::time::Duration;

use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
};
use axum_extra::extract::CookieJar;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use super::{
    auth::{LoginResponse, UserDto, session_cookie},
    leads::{Treff, client_ip, limit},
};
use crate::{
    app::AppState,
    audit,
    auth::{self, Client, OrgContext, hash_password, hash_token, new_token, verify_password},
    db, epost,
    error::{AppError, AppResult, ErrorBody},
    kinds::phone,
    roles::Role,
};

/// Hvor lenge en invitasjonslenke virker.
const GYLDIG_DAGER: i64 = 14;
const MIN_PASSORD: usize = 8;

static TREFF: Treff = std::sync::LazyLock::new(Default::default);
const PER_IP: (usize, Duration) = (20, Duration::from_secs(10 * 60));
const TOTALT: (usize, Duration) = (500, Duration::from_secs(60 * 60));

#[derive(Serialize, ToSchema)]
pub struct Member {
    pub id: Uuid,
    pub name: String,
    pub email: String,
    pub role: Role,
    /// For rollen kunde: kunden personen hører til.
    pub customer_id: Option<Uuid>,
    pub customer_name: Option<String>,
    pub created_at: DateTime<Utc>,
    /// Nummeret kollegene ser. Ligger på medlemskapet, og føres aldri i endringsloggen.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phone: Option<String>,
    /// Kontoen er sperret av SpjelkDrift.
    pub disabled: bool,
}

#[derive(Serialize, ToSchema)]
pub struct Invitation {
    pub id: Uuid,
    pub email: String,
    pub name: Option<String>,
    pub role: Role,
    pub customer_id: Option<Uuid>,
    pub customer_name: Option<String>,
    pub expires_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
    pub created_by_name: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct InvitationInput {
    pub email: String,
    /// Forslag til navn. Personen kan endre det selv.
    pub name: Option<String>,
    pub role: Role,
    /// Påkrevd for rollen kunde.
    pub customer_id: Option<Uuid>,
    /// Send lenken på e-post også (når serveren har e-post satt opp, se `email_enabled` i `/api/org`).
    #[serde(default)]
    pub send_email: bool,
}

#[derive(Serialize, ToSchema)]
pub struct CreatedInvitation {
    pub invitation: Invitation,
    /// Tokenet i lenken `/invitasjon/{token}`. Vises bare nå.
    pub token: String,
    /// Lenken ble lagt i køen for e-post.
    pub email_sent: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct MemberInput {
    pub role: Role,
    /// Påkrevd for rollen kunde.
    pub customer_id: Option<Uuid>,
}

fn role_of(s: &str) -> AppResult<Role> {
    Role::parse(s).ok_or_else(|| AppError::Other(anyhow::anyhow!("ukjent rolle i databasen: {s}")))
}

fn clean(s: Option<String>) -> Option<String> {
    s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// Bare administrator kan gi eller ta fra noen administratorrollen.
fn check_role_change(ctx: &OrgContext, from: Option<Role>, to: Role) -> AppResult<()> {
    ctx.require_manager()?;
    let touches_admin = to == Role::Administrator || from == Some(Role::Administrator);
    if touches_admin && !ctx.role.can_administer() {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

async fn check_customer(tx: &mut db::Tx, role: Role, customer_id: Option<Uuid>) -> AppResult<Option<Uuid>> {
    match (role, customer_id) {
        (Role::Kunde, None) => Err(AppError::BadRequest("Velg hvilken kunde personen hører til".into())),
        (Role::Kunde, Some(c)) => {
            let found = sqlx::query_scalar!("SELECT id FROM customers WHERE id = $1 AND archived_at IS NULL", c)
                .fetch_optional(&mut **tx)
                .await?;
            found.map(Some).ok_or(AppError::BadRequest("Fant ikke kunden".into()))
        }
        _ => Ok(None),
    }
}

async fn fetch_members(tx: &mut db::Tx, org_id: Uuid, only: Option<Uuid>) -> AppResult<Vec<Member>> {
    let rows = sqlx::query!(
        r#"SELECT u.id, u.name, u.email::text AS "email!", m.role, m.customer_id, c.name AS "customer_name?",
                  m.created_at, u.disabled_at IS NOT NULL AS "disabled!", m.phone
             FROM memberships m
             JOIN users u ON u.id = m.user_id
             LEFT JOIN customers c ON c.id = m.customer_id
            WHERE m.organization_id = $1 AND ($2::uuid IS NULL OR u.id = $2)
            ORDER BY m.role = 'kunde', u.name"#,
        org_id,
        only,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(Member {
                id: r.id,
                name: r.name,
                email: r.email,
                role: role_of(&r.role)?,
                customer_id: r.customer_id,
                customer_name: r.customer_name,
                created_at: r.created_at,
                phone: r.phone,
                disabled: r.disabled,
            })
        })
        .collect()
}

/// Medlemmet slik det føres i endringsloggen. Nummeret er med bare så lenge personen er med i bedriften,
/// og loggen slettes ikke.
fn without_phone(m: &Member) -> Member {
    Member {
        id: m.id,
        name: m.name.clone(),
        email: m.email.clone(),
        role: m.role,
        customer_id: m.customer_id,
        customer_name: m.customer_name.clone(),
        created_at: m.created_at,
        phone: None,
        disabled: m.disabled,
    }
}

async fn fetch_invitations(tx: &mut db::Tx, only: Option<Uuid>) -> AppResult<Vec<Invitation>> {
    let rows = sqlx::query!(
        r#"SELECT i.id, i.email::text AS "email!", i.name, i.role, i.customer_id, c.name AS "customer_name?",
                  i.expires_at, i.created_at, u.name AS "created_by_name?"
             FROM invitations i
             LEFT JOIN customers c ON c.id = i.customer_id
             LEFT JOIN users u ON u.id = i.created_by
            WHERE i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
              AND ($1::uuid IS NULL OR i.id = $1)
            ORDER BY i.created_at DESC"#,
        only,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(Invitation {
                id: r.id,
                email: r.email,
                name: r.name,
                role: role_of(&r.role)?,
                customer_id: r.customer_id,
                customer_name: r.customer_name,
                expires_at: r.expires_at,
                created_at: r.created_at,
                created_by_name: r.created_by_name,
            })
        })
        .collect()
}

/// Alle medlemmer, også kunder, med e-post. Til «Innstillinger > Brukere».
#[utoipa::path(get, operation_id = "brukere_members", path = "/api/org/medlemmer", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [Member]), (status = 403, body = ErrorBody)))]
pub async fn members(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<Member>>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let mut list = fetch_members(&mut tx, ctx.org_id, None).await?;
    tx.commit().await?;
    if ctx.support.is_some() {
        list.iter_mut().for_each(|m| m.phone = None);
    }
    Ok(Json(list))
}

/// Endre rollen til et medlem. Bare administrator kan gi eller ta fra administratorrollen.
/// Du kan ikke endre din egen rolle.
#[utoipa::path(put, operation_id = "brukere_update_member", path = "/api/org/medlemmer/{id}", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = MemberInput,
    responses((status = 200, body = Member), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn update_member(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<MemberInput>,
) -> AppResult<Json<Member>> {
    ctx.require_manager()?;
    if id == ctx.user.id {
        return Err(AppError::BadRequest("Du kan ikke endre din egen rolle".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_members(&mut tx, ctx.org_id, Some(id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    check_role_change(&ctx, Some(before.role), input.role)?;
    let customer_id = check_customer(&mut tx, input.role, input.customer_id).await?;
    sqlx::query!(
        "UPDATE memberships SET role = $3, customer_id = $4 WHERE organization_id = $1 AND user_id = $2",
        ctx.org_id,
        id,
        input.role.as_str(),
        customer_id,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_members(&mut tx, ctx.org_id, Some(id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit(
            "member.update",
            "user",
            id,
            Some(&without_phone(&before)),
            Some(&without_phone(&after)),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Fjern et medlem fra organisasjonen. Kontoen finnes videre, men kommer ikke inn her lenger.
#[utoipa::path(delete, operation_id = "brukere_remove_member", path = "/api/org/medlemmer/{id}", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn remove_member(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    ctx.require_manager()?;
    if id == ctx.user.id {
        return Err(AppError::BadRequest("Du kan ikke fjerne deg selv".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_members(&mut tx, ctx.org_id, Some(id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    if before.role == Role::Administrator && !ctx.role.can_administer() {
        return Err(AppError::Forbidden);
    }
    sqlx::query!(
        "DELETE FROM memberships WHERE organization_id = $1 AND user_id = $2",
        ctx.org_id,
        id
    )
    .execute(&mut *tx)
    .await?;
    audit::record(
        &mut tx,
        ctx.audit("member.remove", "user", id, Some(&without_phone(&before)), None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, ToSchema)]
pub struct PhoneInput {
    /// Tomt fjerner nummeret.
    pub phone: Option<String>,
}

/// Sett eller fjern telefonnummeret kollegene ser. Du kan endre ditt eget, og lederen kan endre alles.
/// Endringsloggen sier bare at det ble endret.
#[utoipa::path(put, operation_id = "brukere_set_phone", path = "/api/org/medlemmer/{id}/telefon", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = PhoneInput,
    responses((status = 204), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn set_phone(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<PhoneInput>,
) -> AppResult<StatusCode> {
    ctx.require_staff()?;
    if ctx.support.is_some() {
        return Err(AppError::Forbidden);
    }
    if id != ctx.user.id {
        ctx.require_manager()?;
    }
    let phone = phone(input.phone)?;
    let mut tx = ctx.begin(&state.pool).await?;
    // Kunder har nummeret sitt på kunden.
    let changed = sqlx::query_scalar!(
        r#"UPDATE memberships m SET phone = $3
             FROM memberships f
            WHERE f.organization_id = m.organization_id AND f.user_id = m.user_id
              AND m.organization_id = $1 AND m.user_id = $2 AND m.role <> 'kunde'
        RETURNING f.phone IS DISTINCT FROM m.phone AS "changed!""#,
        ctx.org_id,
        id,
        phone,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    if changed {
        audit::record(&mut tx, ctx.audit("member.phone", "user", id, None::<&()>, None::<&()>)).await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, ToSchema)]
pub struct NewMemberInput {
    /// E-post eller brukernavn (3–40 tegn: a–z, 0–9, punktum, bindestrek, understrek). Brukes til å logge inn.
    pub login: String,
    pub name: String,
    pub role: Role,
    /// Påkrevd for rollen kunde.
    pub customer_id: Option<Uuid>,
    /// Nummeret kollegene ser. Brukes ikke for rollen kunde.
    pub phone: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct CreatedMember {
    pub member: Member,
    /// Det midlertidige passordet. Vises bare nå. Personen må bytte det første gang de logger inn.
    pub temp_password: String,
}

/// Brukernavn uten e-post: små bokstaver, tall og `.-_`, 3–40 tegn.
fn valid_username(s: &str) -> bool {
    (3..=40).contains(&s.chars().count())
        && s.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '-' | '_'))
}

/// Midlertidig passord som er lett å lese opp: to grupper på fire tegn uten forvekslbare tegn (0/o, 1/l/i).
fn temp_password() -> String {
    use rand::Rng;
    const TEGN: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
    let mut rng = rand::rngs::OsRng;
    let mut gruppe = || {
        (0..4)
            .map(|_| TEGN[rng.gen_range(0..TEGN.len())] as char)
            .collect::<String>()
    };
    format!("{}-{}", gruppe(), gruppe())
}

/// Lag en konto med brukernavn (eller e-post) og midlertidig passord, uten invitasjonslenke. Personen
/// logger inn med en gang og må velge nytt passord første gang. Finnes kontoen fra før, må den inviteres.
#[utoipa::path(post, operation_id = "brukere_create_member", path = "/api/org/medlemmer", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = NewMemberInput,
    responses((status = 200, body = CreatedMember), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn create_member(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<NewMemberInput>,
) -> AppResult<Json<CreatedMember>> {
    check_role_change(&ctx, None, input.role)?;
    let login = input.login.trim().to_lowercase();
    if login.contains('@') {
        if login.len() > 254 || login.starts_with('@') || login.ends_with('@') {
            return Err(AppError::BadRequest("Skriv en gyldig e-postadresse".into()));
        }
    } else if !valid_username(&login) {
        return Err(AppError::BadRequest(
            "Brukernavnet må ha 3–40 tegn: små bokstaver, tall, punktum eller bindestrek".into(),
        ));
    }
    let name = clean(Some(input.name)).ok_or(AppError::BadRequest("Skriv navnet til personen".into()))?;
    if name.chars().count() > 120 {
        return Err(AppError::BadRequest("Navnet er for langt".into()));
    }
    let phone = phone(input.phone)?.filter(|_| input.role != Role::Kunde);
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = check_customer(&mut tx, input.role, input.customer_id).await?;
    let finnes = sqlx::query_scalar!("SELECT id FROM users WHERE email = $1::text::citext", login)
        .fetch_optional(&mut *tx)
        .await?;
    if finnes.is_some() {
        return Err(AppError::Conflict(
            "Det finnes allerede en konto med dette navnet. Velg et annet, eller send en invitasjon i stedet.".into(),
        ));
    }
    let passord = temp_password();
    let hash = hash_password(&passord)?;
    let user_id = sqlx::query_scalar!(
        "INSERT INTO users (email, name, password_hash, must_change_password) VALUES ($1::text::citext, $2, $3, true) RETURNING id",
        login,
        name,
        hash,
    )
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query!(
        "INSERT INTO memberships (organization_id, user_id, role, customer_id, phone) VALUES ($1, $2, $3, $4, $5)",
        ctx.org_id,
        user_id,
        input.role.as_str(),
        customer_id,
        phone,
    )
    .execute(&mut *tx)
    .await?;
    sqlx::query!(
        r#"UPDATE invitations SET revoked_at = now()
            WHERE email = $1::text::citext AND accepted_at IS NULL AND revoked_at IS NULL"#,
        login,
    )
    .execute(&mut *tx)
    .await?;
    let member = fetch_members(&mut tx, ctx.org_id, Some(user_id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit(
            "member.create",
            "user",
            user_id,
            None::<&()>,
            Some(&without_phone(&member)),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(CreatedMember {
        member,
        temp_password: passord,
    }))
}

/// Invitasjoner som ikke er tatt i bruk ennå.
#[utoipa::path(get, operation_id = "brukere_invitations", path = "/api/org/invitasjoner", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [Invitation]), (status = 403, body = ErrorBody)))]
pub async fn invitations(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<Invitation>>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch_invitations(&mut tx, None).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Inviter noen. Svaret har lenken, som driftslederen sender selv. Lenken virker i 14 dager.
/// En eldre invitasjon til samme e-post trekkes tilbake.
#[utoipa::path(post, operation_id = "brukere_invite", path = "/api/org/invitasjoner", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = InvitationInput,
    responses((status = 200, body = CreatedInvitation), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn invite(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<InvitationInput>,
) -> AppResult<Json<CreatedInvitation>> {
    check_role_change(&ctx, None, input.role)?;
    let email = input.email.trim().to_lowercase();
    if email.len() > 254 || !email.contains('@') || email.starts_with('@') || email.ends_with('@') {
        return Err(AppError::BadRequest("Skriv en gyldig e-postadresse".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let customer_id = check_customer(&mut tx, input.role, input.customer_id).await?;
    let member = sqlx::query_scalar!(
        r#"SELECT u.id FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = $1 AND u.email = $2::text::citext"#,
        ctx.org_id,
        email,
    )
    .fetch_optional(&mut *tx)
    .await?;
    if member.is_some() {
        return Err(AppError::Conflict("Personen er allerede med i organisasjonen".into()));
    }
    sqlx::query!(
        r#"UPDATE invitations SET revoked_at = now()
            WHERE email = $1::text::citext AND accepted_at IS NULL AND revoked_at IS NULL"#,
        email,
    )
    .execute(&mut *tx)
    .await?;
    let token = new_token();
    let id = sqlx::query_scalar!(
        r#"INSERT INTO invitations (organization_id, email, name, role, customer_id, token_sha256, expires_at, created_by)
           VALUES ($1, $2::text::citext, $3, $4, $5, $6, now() + make_interval(days => $7), $8)
           RETURNING id"#,
        ctx.org_id,
        email,
        clean(input.name),
        input.role.as_str(),
        customer_id,
        hash_token(&token),
        GYLDIG_DAGER as i32,
        ctx.user.id,
    )
    .fetch_one(&mut *tx)
    .await?;
    let invitation = fetch_invitations(&mut tx, Some(id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit("invitation.create", "invitation", id, None::<&()>, Some(&invitation)),
    )
    .await?;
    let mut email_sent = false;
    if input.send_email
        && let Some(link) = epost::link(&format!("/invitasjon/{token}"))
    {
        let org_name = sqlx::query_scalar!("SELECT name FROM organizations WHERE id = $1", ctx.org_id)
            .fetch_one(&mut *tx)
            .await?;
        let hei = invitation
            .name
            .as_deref()
            .map_or("Hei!".to_string(), |n| format!("Hei, {n}!"));
        let body = format!(
            "{hei}\n\n{inviter} har invitert deg til {org_name} i SpjelkDrift.\n\n\
             Åpne lenken for å lage konto eller logge inn:\n{link}\n\n\
             Lenken virker i {GYLDIG_DAGER} dager og bare én gang. Har du ikke ventet denne e-posten, kan du se bort fra den.\n",
            inviter = ctx.user.name,
        );
        email_sent = epost::enqueue(
            &mut tx,
            Some(ctx.org_id),
            &epost::Epost {
                to: invitation.email.clone(),
                subject: format!("Invitasjon til {org_name}"),
                body,
                from_name: Some(org_name.clone()),
            },
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(CreatedInvitation {
        invitation,
        token,
        email_sent,
    }))
}

/// Trekk tilbake en invitasjon. Lenken slutter å virke.
#[utoipa::path(delete, operation_id = "brukere_revoke", path = "/api/org/invitasjoner/{id}", tag = "brukere",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn revoke(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_invitations(&mut tx, Some(id))
        .await?
        .pop()
        .ok_or(AppError::NotFound)?;
    check_role_change(&ctx, None, before.role)?;
    sqlx::query!("UPDATE invitations SET revoked_at = now() WHERE id = $1", id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        ctx.audit("invitation.revoke", "invitation", id, Some(&before), None::<&()>),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, ToSchema)]
pub struct PublicInvitation {
    pub organization_name: String,
    pub email: String,
    pub name: Option<String>,
    pub role: Role,
    pub customer_name: Option<String>,
    /// Det finnes en konto med denne e-posten. Da logger personen inn med passordet sitt i stedet for å lage et nytt.
    pub user_exists: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct AcceptInput {
    /// Påkrevd når kontoen er ny.
    pub name: Option<String>,
    /// Nytt passord (minst 8 tegn), eller passordet til kontoen som finnes.
    pub password: String,
    #[serde(default)]
    pub client: Client,
}

struct Found {
    id: Uuid,
    org_id: Uuid,
    organization_name: String,
    email: String,
    name: Option<String>,
    role: Role,
    customer_id: Option<Uuid>,
    customer_name: Option<String>,
    user: Option<(Uuid, Option<String>)>,
}

async fn find(tx: &mut db::Tx, org_id: Uuid, hash: &[u8]) -> AppResult<Found> {
    let r = sqlx::query!(
        r#"SELECT i.id, i.email::text AS "email!", i.name, i.role, i.customer_id, c.name AS "customer_name?",
                  o.name AS organization_name, u.id AS "user_id?", u.password_hash
             FROM invitations i
             JOIN organizations o ON o.id = i.organization_id
             LEFT JOIN customers c ON c.id = i.customer_id
             LEFT JOIN users u ON u.email = i.email AND u.disabled_at IS NULL
            WHERE i.token_sha256 = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()"#,
        hash,
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(AppError::NotFound)?;
    Ok(Found {
        id: r.id,
        org_id,
        organization_name: r.organization_name,
        email: r.email,
        name: r.name,
        role: role_of(&r.role)?,
        customer_id: r.customer_id,
        customer_name: r.customer_name,
        user: r.user_id.map(|id| (id, r.password_hash)),
    })
}

async fn open(state: &AppState, token: &str) -> AppResult<(db::Tx, Found)> {
    if token.len() > 64 {
        return Err(AppError::NotFound);
    }
    let hash = hash_token(token);
    let mut tx = db::anon_tx(&state.pool).await?;
    let org_id = sqlx::query_scalar!(r#"SELECT invitasjon_org($1) AS "org_id?""#, hash)
        .fetch_one(&mut *tx)
        .await?
        .ok_or(AppError::NotFound)?;
    tx.commit().await?;
    let mut tx = db::public_org_tx(&state.pool, org_id).await?;
    let found = find(&mut tx, org_id, &hash).await?;
    Ok((tx, found))
}

/// Hva invitasjonen gjelder. Offentlig, tokenet er nøkkelen.
#[utoipa::path(get, operation_id = "invitasjon_public_get", path = "/api/invitasjon/{token}", tag = "brukere",
    security(()), params(("token" = String, Path)),
    responses((status = 200, body = PublicInvitation), (status = 404, body = ErrorBody)))]
pub async fn public_get(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
) -> AppResult<Json<PublicInvitation>> {
    if limit(&TREFF, client_ip(&headers), PER_IP, TOTALT) {
        return Err(AppError::TooManyRequests);
    }
    let (tx, f) = open(&state, &token).await?;
    tx.commit().await?;
    Ok(Json(PublicInvitation {
        organization_name: f.organization_name,
        email: f.email,
        name: f.name,
        role: f.role,
        customer_name: f.customer_name,
        user_exists: f.user.is_some(),
    }))
}

/// Ta imot invitasjonen. Lager kontoen (eller sjekker passordet til kontoen som finnes),
/// gjør personen til medlem og logger inn.
#[utoipa::path(post, operation_id = "invitasjon_public_accept", path = "/api/invitasjon/{token}", tag = "brukere",
    security(()), params(("token" = String, Path)),
    request_body = AcceptInput,
    responses((status = 200, body = LoginResponse), (status = 400, body = ErrorBody), (status = 401, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn public_accept(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<AcceptInput>,
) -> AppResult<(CookieJar, Json<LoginResponse>)> {
    if limit(&TREFF, client_ip(&headers), PER_IP, TOTALT) {
        return Err(AppError::TooManyRequests);
    }
    let (mut tx, f) = open(&state, &token).await?;
    let (user_id, name) = match f.user {
        Some((id, hash)) => {
            let ok = hash.as_deref().is_some_and(|h| verify_password(&input.password, h));
            if !ok {
                return Err(AppError::BadCredentials);
            }
            let name = sqlx::query_scalar!("SELECT name FROM users WHERE id = $1", id)
                .fetch_one(&mut *tx)
                .await?;
            (id, name)
        }
        None => {
            let name = clean(input.name)
                .or(f.name.clone())
                .ok_or(AppError::BadRequest("Skriv navnet ditt".into()))?;
            if name.chars().count() > 120 {
                return Err(AppError::BadRequest("Navnet er for langt".into()));
            }
            if input.password.chars().count() < MIN_PASSORD {
                return Err(AppError::BadRequest(format!(
                    "Passordet må ha minst {MIN_PASSORD} tegn"
                )));
            }
            let hash = hash_password(&input.password)?;
            let id = sqlx::query_scalar!(
                "INSERT INTO users (email, name, password_hash) VALUES ($1::text::citext, $2, $3) RETURNING id",
                f.email,
                name,
                hash,
            )
            .fetch_one(&mut *tx)
            .await?;
            (id, name)
        }
    };
    let inserted = sqlx::query!(
        r#"INSERT INTO memberships (organization_id, user_id, role, customer_id) VALUES ($1, $2, $3, $4)
           ON CONFLICT (organization_id, user_id) DO NOTHING"#,
        f.org_id,
        user_id,
        f.role.as_str(),
        f.customer_id,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    sqlx::query!("UPDATE invitations SET accepted_at = now() WHERE id = $1", f.id)
        .execute(&mut *tx)
        .await?;
    audit::record_public(
        &mut tx,
        f.org_id,
        "invitation.accept",
        "invitation",
        &f.id.to_string(),
        Some(
            json!({ "user_id": user_id, "role": f.role, "customer_id": f.customer_id, "new_membership": inserted > 0 }),
        ),
    )
    .await?;
    tx.commit().await?;

    let lifetime = input.client.lifetime();
    let session = auth::create_session(&state.pool, user_id, input.client, lifetime).await?;
    let cookie = session_cookie(&state, &session, lifetime);
    Ok((
        jar.add(cookie),
        Json(LoginResponse {
            token: session,
            user: UserDto {
                id: user_id,
                email: f.email,
                name,
            },
        }),
    ))
}
