//! Kjernen som alle modulene bygger på: objekter på steder, sjekklistemaler, oppgaver og avvik med bilder.
//!
//! Kjernen er alltid på. Modulene (sommerdrift, vedlikehold, brannvern, HMS) er maler og planer som
//! lager oppgaver her, så de trenger ikke egne tabeller for selve arbeidet.

pub mod arshjul;
pub mod avvik;
pub mod bibliotek;
pub mod bilder;
pub mod bygget;
pub mod dokumenter;
pub mod import;
pub mod kommentarer;
pub mod kontrollrapport;
pub mod objekter;
pub mod oppgaver;
pub mod planer;
pub mod rapport;
pub mod runder;
pub mod sjekklister;
pub mod tegning;

use uuid::Uuid;

use crate::{
    db::Tx,
    error::{AppError, AppResult},
    roles::Role,
};

/// Sjekker at stedet og objektet finnes i organisasjonen (RLS skjuler andres), og at objektet står
/// på stedet. Gir tilbake stedet, hentet fra objektet hvis bare objektet er oppgitt.
pub(crate) async fn check_place(
    tx: &mut Tx,
    site_id: Option<Uuid>,
    object_id: Option<Uuid>,
) -> AppResult<Option<Uuid>> {
    if let Some(object_id) = object_id {
        let object_site = sqlx::query_scalar!("SELECT site_id FROM objects WHERE id = $1", object_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| AppError::BadRequest("Fant ikke objektet".into()))?;
        if site_id.is_some_and(|s| s != object_site) {
            return Err(AppError::BadRequest("Objektet står ikke på dette stedet".into()));
        }
        return Ok(Some(object_site));
    }
    if let Some(site_id) = site_id {
        let found = sqlx::query_scalar!(
            r#"SELECT EXISTS (SELECT 1 FROM sites WHERE id = $1) AS "found!""#,
            site_id
        )
        .fetch_one(&mut **tx)
        .await?;
        if !found {
            return Err(AppError::BadRequest("Fant ikke stedet".into()));
        }
    }
    Ok(site_id)
}

/// Sjekker at brukeren er med i organisasjonen og ikke er privatkunde.
pub(crate) async fn check_staff_user(tx: &mut Tx, user_id: Option<Uuid>) -> AppResult<()> {
    let Some(user_id) = user_id else { return Ok(()) };
    let role = sqlx::query_scalar!(
        "SELECT role FROM memberships WHERE organization_id = app_org_id() AND user_id = $1",
        user_id
    )
    .fetch_optional(&mut **tx)
    .await?;
    match role.as_deref().and_then(Role::parse) {
        Some(r) if r.is_staff() => Ok(()),
        _ => Err(AppError::BadRequest("Personen er ikke ansatt i organisasjonen".into())),
    }
}

/// Hvem som ser hvilke oppgaver og avvik.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Scope {
    /// Alt i organisasjonen.
    All,
    /// Egne og ufordelte (feltarbeider).
    MineAndUnassigned,
    /// Bare egne (ekstern leverandør).
    Mine,
}

pub(crate) fn scope(role: Role) -> AppResult<Scope> {
    Ok(match role {
        Role::Administrator | Role::Driftsleder | Role::Forvalter | Role::Brannvernleder | Role::Leser => Scope::All,
        Role::Feltarbeider => Scope::MineAndUnassigned,
        Role::Leverandor => Scope::Mine,
        Role::Kunde => return Err(AppError::Forbidden),
    })
}

/// Kan utføre oppgaver og melde avvik (alle ansatte unntatt lesere).
pub(crate) fn can_work(role: Role) -> bool {
    role.is_staff() && role != Role::Leser
}
