//! Modulsystemet. Kjernen er alltid på; modulene her slås av og på per organisasjon.
//!
//! En ny modul legges til ved å utvide [`Module`] og [`Module::ALL`]. Serveren avviser
//! kall til en modul som er av (se `OrgContext::require_module`), og appene skjuler menyvalget.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Module {
    Timer,
    Vedlikehold,
    Sesongdrift,
    Brannvern,
    Hms,
    Feilmelding,
    Innkjop,
    Rapport,
    Integrasjoner,
    // «Appene» i menyen. Brøyting er `Sesongdrift`; de andre kjøpes hver for seg.
    Bygg,
    Penger,
    Mannskap,
}

impl Module {
    pub const ALL: [Module; 12] = [
        Module::Timer,
        Module::Vedlikehold,
        Module::Sesongdrift,
        Module::Brannvern,
        Module::Hms,
        Module::Feilmelding,
        Module::Innkjop,
        Module::Rapport,
        Module::Integrasjoner,
        Module::Bygg,
        Module::Penger,
        Module::Mannskap,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Module::Timer => "timer",
            Module::Vedlikehold => "vedlikehold",
            Module::Sesongdrift => "sesongdrift",
            Module::Brannvern => "brannvern",
            Module::Hms => "hms",
            Module::Feilmelding => "feilmelding",
            Module::Innkjop => "innkjop",
            Module::Rapport => "rapport",
            Module::Integrasjoner => "integrasjoner",
            Module::Bygg => "bygg",
            Module::Penger => "penger",
            Module::Mannskap => "mannskap",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Module::Timer => "Timer og fravær",
            Module::Vedlikehold => "Periodisk vedlikehold",
            Module::Sesongdrift => "Sesongdrift",
            Module::Brannvern => "Brannvern",
            Module::Hms => "HMS og internkontroll",
            Module::Feilmelding => "Feilmelding",
            Module::Innkjop => "Leverandør og innkjøp",
            Module::Rapport => "Rapport og økonomi",
            Module::Integrasjoner => "Integrasjoner",
            Module::Bygg => "App: Bygg",
            Module::Penger => "App: Penger",
            Module::Mannskap => "App: Mannskap",
        }
    }

    pub fn parse(s: &str) -> Option<Module> {
        Module::ALL.into_iter().find(|m| m.key() == s)
    }
}
