//! «Kom i gang»: hva en ny bedrift har satt opp, og hva som gjenstår. En liten bedrift skal klare
//! oppsettet selv på en kveld, uten opplæring. Stegene følger modulene som er slått på.

use axum::{Json, extract::State};
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppResult, ErrorBody},
    modules::Module,
};

#[derive(Serialize, ToSchema)]
pub struct SetupStep {
    pub key: String,
    pub title: String,
    /// Kort forklaring av hvorfor steget trengs.
    pub hint: String,
    pub done: bool,
    /// Siden i web-appen der steget gjøres.
    pub path: String,
}

#[derive(Serialize, ToSchema)]
pub struct SetupStatus {
    pub done: usize,
    pub total: usize,
    pub steps: Vec<SetupStep>,
}

fn step(key: &str, title: &str, hint: &str, done: bool, path: &str) -> SetupStep {
    SetupStep {
        key: key.into(),
        title: title.into(),
        hint: hint.into(),
        done,
        path: path.into(),
    }
}

/// Hva bedriften har satt opp. Bare for administrator og driftsleder.
#[utoipa::path(get, operation_id = "org_setup", path = "/api/org/kom-i-gang", tag = "organisasjon",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = SetupStatus), (status = 403, body = ErrorBody)))]
pub async fn status(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<SetupStatus>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let c = sqlx::query!(
        r#"SELECT
             (o.org_number IS NOT NULL AND o.address IS NOT NULL) AS "profile!",
             EXISTS (SELECT 1 FROM files f WHERE f.entity = 'organization' AND f.entity_id = o.id) AS "logo!",
             EXISTS (SELECT 1 FROM customers WHERE archived_at IS NULL) AS "customers!",
             EXISTS (SELECT 1 FROM sites WHERE archived_at IS NULL) AS "sites!",
             ((SELECT count(*) FROM memberships WHERE organization_id = o.id) > 1
               OR EXISTS (SELECT 1 FROM invitations WHERE accepted_at IS NULL AND revoked_at IS NULL)) AS "people!",
             EXISTS (SELECT 1 FROM routes WHERE archived_at IS NULL) AS "routes!",
             EXISTS (SELECT 1 FROM agreements WHERE archived_at IS NULL) AS "agreements!",
             EXISTS (SELECT 1 FROM trips) AS "trips!",
             EXISTS (SELECT 1 FROM task_plans WHERE active) AS "plans!",
             EXISTS (SELECT 1 FROM tasks) AS "tasks!"
           FROM organizations o WHERE o.id = $1"#,
        ctx.org_id
    )
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;

    // Første steg er alltid gjort: bedriften finnes. Ingen skal starte på null, og det er lettere å
    // fullføre en liste man allerede er i gang med.
    let mut steps = vec![
        step(
            "opprettet",
            "Opprett bedriften",
            "Bedriften er klar i SpjelkDrift.",
            true,
            "/innstillinger/bedrift",
        ),
        step(
            "bedriften",
            "Legg inn firmaopplysninger og logo",
            "Vises på avtaler og rapporter som går til kundene.",
            c.profile && c.logo,
            "/innstillinger/bedrift",
        ),
        step(
            "kunder",
            "Legg inn kundene",
            "Skriv dem inn eller importer fra regneark.",
            c.customers,
            "/kunder",
        ),
        step(
            "steder",
            "Legg inn stedene",
            "Veier, plasser og bygg dere jobber på. Kan importeres med adresse.",
            c.sites,
            "/steder",
        ),
        step(
            "ansatte",
            "Inviter de ansatte",
            "De får en lenke og lager passord selv.",
            c.people,
            "/innstillinger/brukere",
        ),
    ];
    if ctx.has_module(Module::Sesongdrift) {
        steps.push(step(
            "ruter",
            "Lag brøyteruter",
            "Rekkefølgen førerne kjører stedene i.",
            c.routes,
            "/ruter",
        ));
        steps.push(step(
            "avtaler",
            "Legg inn prisavtaler",
            "Fastpris, per tur eller per time. Gir fakturagrunnlaget.",
            c.agreements,
            "/kunder",
        ));
        steps.push(step(
            "tur",
            "Kjør første tur",
            "Last ned appen og trykk «Start tur».",
            c.trips,
            "/turlogg",
        ));
    }
    // Årshjul og oppgaver hører til appen Bygg. Uten den (bare Sesong) står de ikke på lista.
    if ctx.has_module(Module::Bygg) {
        if ctx.has_module(Module::Vedlikehold) || ctx.has_module(Module::Brannvern) {
            steps.push(step(
                "arshjul",
                "Sett opp årshjulet",
                "Faste kontroller og vedlikehold som blir oppgaver av seg selv.",
                c.plans,
                "/arshjul",
            ));
        } else {
            steps.push(step(
                "oppgave",
                "Lag første oppgave",
                "En jobb med sjekkliste som en ansatt gjør i appen.",
                c.tasks,
                "/oppgaver",
            ));
        }
    }
    let done = steps.iter().filter(|s| s.done).count();
    Ok(Json(SetupStatus {
        done,
        total: steps.len(),
        steps,
    }))
}
