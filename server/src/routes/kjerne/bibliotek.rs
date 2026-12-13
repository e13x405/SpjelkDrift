//! Ferdige sjekklister kunden kan ta i bruk med ett trykk og tilpasse etterpå. Punktene er et utgangspunkt
//! for egenkontroll, ikke en fasit: kunden er selv ansvarlig for at kontrollen passer bygget og regelverket.

use axum::{
    Json,
    extract::{Path, State},
};
use serde::Serialize;
use utoipa::ToSchema;

use super::sjekklister::{self, ChecklistItem, ChecklistTemplate};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
    kinds::ChecklistItemKind::{self, Sjekk, Tall, Tekst},
    modules::Module,
};

struct Ready {
    key: &'static str,
    name: &'static str,
    module: Module,
    /// Foreslått intervall, til visning når man lager en plan.
    interval: &'static str,
    items: &'static [(&'static str, ChecklistItemKind)],
}

const LIBRARY: &[Ready] = &[
    Ready {
        key: "brannslukker",
        name: "Brannslukker – månedlig egenkontroll",
        module: Module::Brannvern,
        interval: "Hver måned",
        items: &[
            ("Står på fast plass, er synlig og lett å komme til", Sjekk),
            ("Skilt som viser hvor slukkeren står", Sjekk),
            ("Plombe og splint er hele", Sjekk),
            ("Manometeret står i grønt felt", Sjekk),
            ("Ingen synlige skader, rust eller lekkasje", Sjekk),
            ("Slange og munnstykke er hele", Sjekk),
            ("Dato for siste service (står på etiketten)", Tekst),
        ],
    },
    Ready {
        key: "royksvarsler",
        name: "Røykvarslere – kontroll",
        module: Module::Brannvern,
        interval: "Hver tredje måned",
        items: &[
            ("Testknappen gir lyd i alle varslere", Sjekk),
            ("Varslerne sitter på plass og er ikke tildekket", Sjekk),
            ("Batteri byttet ved behov", Sjekk),
            ("Antall varslere kontrollert", Tall),
        ],
    },
    Ready {
        key: "nodlys",
        name: "Nødlys og ledesystem – kontroll",
        module: Module::Brannvern,
        interval: "Hver måned",
        items: &[
            ("Alle nødlys og ledelys lyser", Sjekk),
            ("Lysene virker ved test av nødstrøm", Sjekk),
            ("Ingen skilt er tildekket eller skadet", Sjekk),
        ],
    },
    Ready {
        key: "romningsveier",
        name: "Rømningsveier – kontroll",
        module: Module::Brannvern,
        interval: "Hver måned",
        items: &[
            ("Rømningsveier er frie for lagring og hindringer", Sjekk),
            ("Dører i rømningsvei kan åpnes lett uten nøkkel", Sjekk),
            ("Branndører lukker og smekker i lås av seg selv", Sjekk),
            ("Branndører holdes ikke åpne med kiler eller lignende", Sjekk),
            ("Rømningsplan henger synlig og er oppdatert", Sjekk),
        ],
    },
    Ready {
        key: "brannalarm",
        name: "Brannalarmanlegg – egenkontroll",
        module: Module::Brannvern,
        interval: "Hver måned",
        items: &[
            ("Sentralen viser normal drift, ingen feil eller utkoblinger", Sjekk),
            ("Prøvealarm utført, sirener høres", Sjekk),
            ("Detektorer er ikke tildekket", Sjekk),
            ("Kontrolljournalen er ført", Sjekk),
        ],
    },
    Ready {
        key: "takrenner",
        name: "Takrenner og nedløp",
        module: Module::Vedlikehold,
        interval: "Hver høst",
        items: &[
            ("Takrenner er rensket for løv og rusk", Sjekk),
            ("Nedløp og sandfang renner fritt", Sjekk),
            ("Ingen lekkasjer eller løse fester", Sjekk),
        ],
    },
    Ready {
        key: "sluk",
        name: "Sluk og overvann",
        module: Module::Vedlikehold,
        interval: "Hvert halvår",
        items: &[
            ("Sluk og risten er rengjort", Sjekk),
            ("Vannet renner fritt", Sjekk),
            ("Ingen lukt eller tilbakeslag", Sjekk),
        ],
    },
    Ready {
        key: "ventilasjon",
        name: "Ventilasjon – filterbytte",
        module: Module::Vedlikehold,
        interval: "Hvert halvår",
        items: &[
            ("Filter byttet", Sjekk),
            ("Aggregatet går uten unormal lyd", Sjekk),
            ("Filtertype og størrelse", Tekst),
        ],
    },
    Ready {
        key: "lekeplass",
        name: "Lekeplass – rutinekontroll",
        module: Module::Vedlikehold,
        interval: "Hver uke i sesongen",
        items: &[
            ("Ingen skarpe kanter, utstikkende deler eller løse skruer", Sjekk),
            ("Støtdempende underlag er på plass og uten hull", Sjekk),
            ("Ingen søppel, glass eller sprøyter", Sjekk),
            ("Huskeoppheng og kjettinger er hele", Sjekk),
        ],
    },
    Ready {
        key: "vaktmesterrunde",
        name: "Vaktmesterrunde",
        module: Module::Vedlikehold,
        interval: "Hver uke",
        items: &[
            ("Inngangsparti, trapper og ganger er rene og ryddige", Sjekk),
            ("Lys i fellesareal og ute virker", Sjekk),
            ("Dører, låser og dørpumper virker", Sjekk),
            ("Søppelrom og avfallsdunker er i orden", Sjekk),
            ("Ingen tegn til lekkasje, fukt eller skadedyr", Sjekk),
            ("Oppslag og skilt er oppdatert", Sjekk),
        ],
    },
    Ready {
        key: "tak_fasade",
        name: "Tak og fasade – årlig ettersyn",
        module: Module::Vedlikehold,
        interval: "Hvert år",
        items: &[
            ("Taktekking uten skader, løse plater eller sprekker", Sjekk),
            ("Beslag, pipe og gjennomføringer er tette", Sjekk),
            ("Snøfangere og takstiger sitter fast", Sjekk),
            ("Fasade uten råte, sprekker eller avskalling", Sjekk),
            ("Vinduer og karmer er tette", Sjekk),
        ],
    },
    Ready {
        key: "varmeanlegg",
        name: "Varmeanlegg – før fyringssesongen",
        module: Module::Vedlikehold,
        interval: "Hvert år om høsten",
        items: &[
            ("Anlegget starter og holder riktig temperatur", Sjekk),
            ("Trykk i anlegget", Tall),
            ("Ingen lekkasjer på rør, ventiler eller radiatorer", Sjekk),
            ("Radiatorer er luftet", Sjekk),
            ("Termostater og styring virker", Sjekk),
        ],
    },
    Ready {
        key: "gressklipp",
        name: "Gressklipp og utearealer",
        module: Module::Sesongdrift,
        interval: "Hver jobb",
        items: &[
            ("Gresset er klippet", Sjekk),
            ("Kanter er trimmet", Sjekk),
            ("Gressklipp er fjernet fra gangveier og plass", Sjekk),
            ("Søppel er plukket", Sjekk),
            ("Skader eller ting kunden bør vite om", Tekst),
        ],
    },
    Ready {
        key: "sja",
        name: "Sikker jobbanalyse (SJA)",
        module: Module::Hms,
        interval: "Før arbeid med særlig risiko",
        items: &[
            ("Hva skal gjøres, og hvem deltar", Tekst),
            (
                "Hva kan gå galt (fall, klem, trafikk, strøm, kabler i grunnen, ras, vær)",
                Tekst,
            ),
            ("Tiltak for hver fare, og hvem som har ansvaret", Tekst),
            ("Nødvendig verneutstyr er på plass og i orden", Sjekk),
            ("Arbeidsvarsling og sperring er satt opp etter planen", Sjekk),
            ("Ledningskart er sjekket og påvisning er gjort", Sjekk),
            ("Alle deltakere har gått gjennom analysen og er enige", Sjekk),
            ("Arbeidet kan starte trygt", Sjekk),
        ],
    },
    Ready {
        key: "vernerunde",
        name: "Vernerunde",
        module: Module::Hms,
        interval: "Hvert halvår",
        items: &[
            ("Orden og ryddighet, ingen snublefeller", Sjekk),
            ("Rømningsveier og nødutganger er frie", Sjekk),
            (
                "Førstehjelpsutstyr og øyeskylling er komplett og ikke gått ut på dato",
                Sjekk,
            ),
            ("Brannslukkere er på plass og kontrollert", Sjekk),
            ("Verneutstyr er tilgjengelig og brukes", Sjekk),
            (
                "Stoffkartoteket er oppdatert, og kjemikalier er merket og lagret riktig",
                Sjekk,
            ),
            ("Maskiner og verktøy har vern og er kontrollert", Sjekk),
            ("Belysning, støy og inneklima er greit", Sjekk),
            ("Ansatte har fått opplæring i det de bruker", Sjekk),
            ("Andre funn og forslag", Tekst),
        ],
    },
    Ready {
        key: "maskin_daglig",
        name: "Maskin og kjøretøy – daglig kontroll",
        module: Module::Hms,
        interval: "Hver dag maskinen brukes",
        items: &[
            ("Ingen lekkasjer av olje, diesel eller hydraulikk", Sjekk),
            ("Lys, blinklys og varsellys virker", Sjekk),
            ("Dekk eller belter og hjulmuttere er i orden", Sjekk),
            ("Speil, ruter og kamera er rene og hele", Sjekk),
            ("Bremser og styring virker", Sjekk),
            ("Redskap og hurtigkobling er låst", Sjekk),
            ("Brannslukker og førstehjelpsskrin i førerhuset", Sjekk),
            ("Timeteller eller kilometerstand", Tall),
        ],
    },
    Ready {
        key: "broyteutstyr",
        name: "Brøyteutstyr – klargjøring før sesong",
        module: Module::Sesongdrift,
        interval: "Hvert år før sesongen",
        items: &[
            ("Skjær, slitestål og gummilist er hele og har nok igjen", Sjekk),
            ("Hydraulikk, slanger og koblinger uten lekkasje", Sjekk),
            ("Strøkasse og spreder virker, og er tømt for gammel sand", Sjekk),
            ("Varsellys, arbeidslys og skilt virker", Sjekk),
            ("Vinterdekk og kjetting er i orden", Sjekk),
            ("Brøytestikker er satt ut på stedene", Sjekk),
            ("Appen er installert og innlogget på telefonen i bilen", Sjekk),
        ],
    },
];

#[derive(Serialize, ToSchema)]
pub struct ReadyTemplate {
    pub key: &'static str,
    pub name: &'static str,
    pub module: Module,
    /// Foreslått intervall, for eksempel «Hver måned».
    pub interval: &'static str,
    pub items: Vec<ChecklistItem>,
}

fn items(r: &Ready) -> Vec<ChecklistItem> {
    r.items
        .iter()
        .enumerate()
        .map(|(i, (text, kind))| ChecklistItem {
            id: format!("p{}", i + 1),
            text: (*text).to_string(),
            kind: *kind,
        })
        .collect()
}

/// Ferdige sjekklister for modulene som er på.
#[utoipa::path(get, operation_id = "sjekklister_library", path = "/api/sjekklister/bibliotek", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [ReadyTemplate]), (status = 403, body = ErrorBody)))]
pub async fn list(ctx: OrgContext) -> AppResult<Json<Vec<ReadyTemplate>>> {
    ctx.require_manager()?;
    Ok(Json(
        LIBRARY
            .iter()
            .filter(|r| ctx.has_module(r.module))
            .map(|r| ReadyTemplate {
                key: r.key,
                name: r.name,
                module: r.module,
                interval: r.interval,
                items: items(r),
            })
            .collect(),
    ))
}

/// Ta i bruk en ferdig sjekkliste. Den blir en vanlig mal i organisasjonen som kan endres fritt.
#[utoipa::path(post, operation_id = "sjekklister_library_use", path = "/api/sjekklister/bibliotek/{key}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("key" = String, Path)),
    responses((status = 200, body = ChecklistTemplate), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn use_ready(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(key): Path<String>,
) -> AppResult<Json<ChecklistTemplate>> {
    ctx.require_manager()?;
    let r = LIBRARY.iter().find(|r| r.key == key).ok_or(AppError::NotFound)?;
    ctx.require_module(r.module)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let id = sqlx::query_scalar!(
        "INSERT INTO checklist_templates (organization_id, name, module, items) VALUES ($1, $2, $3, $4) RETURNING id",
        ctx.org_id,
        r.name,
        r.module.key(),
        serde_json::to_value(items(r)).map_err(anyhow::Error::from)?,
    )
    .fetch_one(&mut *tx)
    .await?;
    let created = sjekklister::fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "checklist_template.create",
            "checklist_template",
            id,
            None::<&()>,
            Some(&created),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

#[cfg(test)]
mod tests {
    #[test]
    fn nokler_er_unike_og_alle_maler_har_punkter() {
        let mut keys: Vec<_> = super::LIBRARY.iter().map(|r| r.key).collect();
        // Nøkkelen står i adressen.
        assert!(
            keys.iter()
                .all(|k| k.chars().all(|c| c.is_ascii_lowercase() || c == '_'))
        );
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), super::LIBRARY.len());
        assert!(super::LIBRARY.iter().all(|r| !r.items.is_empty()));
    }
}
