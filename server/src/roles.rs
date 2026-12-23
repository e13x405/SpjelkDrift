//! Faste roller. Kunden kan gi dem egne navn senere, men rettighetene ligger i koden.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Administrator,
    Driftsleder,
    Feltarbeider,
    Forvalter,
    Brannvernleder,
    Leverandor,
    Leser,
    /// Privatkunde (for eksempel en som får brøytet innkjørselen). Ser bare kundesiden.
    Kunde,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Administrator => "administrator",
            Role::Driftsleder => "driftsleder",
            Role::Feltarbeider => "feltarbeider",
            Role::Forvalter => "forvalter",
            Role::Brannvernleder => "brannvernleder",
            Role::Leverandor => "leverandor",
            Role::Leser => "leser",
            Role::Kunde => "kunde",
        }
    }

    pub fn parse(s: &str) -> Option<Role> {
        Some(match s {
            "administrator" => Role::Administrator,
            "driftsleder" => Role::Driftsleder,
            "feltarbeider" => Role::Feltarbeider,
            "forvalter" => Role::Forvalter,
            "brannvernleder" => Role::Brannvernleder,
            "leverandor" => Role::Leverandor,
            "leser" => Role::Leser,
            "kunde" => Role::Kunde,
            _ => return None,
        })
    }

    pub fn can_administer(self) -> bool {
        matches!(self, Role::Administrator)
    }

    /// Kan sette opp kunder, steder, ruter og prisavtaler, se live-kartet og godkjenne timer.
    pub fn can_manage(self) -> bool {
        matches!(self, Role::Administrator | Role::Driftsleder)
    }

    /// Kan kjøre turer (starte og stoppe GPS-sporing for seg selv).
    pub fn can_drive(self) -> bool {
        matches!(
            self,
            Role::Administrator | Role::Driftsleder | Role::Feltarbeider | Role::Leverandor
        )
    }

    /// Ansatte, som ser telefonnumrene til hverandre. Innleide, lesere og kunder kan være utenfor bedriften.
    pub fn sees_colleagues(self) -> bool {
        !matches!(self, Role::Leverandor | Role::Leser | Role::Kunde)
    }

    /// Ansatte og innleide som skal se steder og ruter. Ikke privatkunder.
    pub fn is_staff(self) -> bool {
        !matches!(self, Role::Kunde)
    }
}
