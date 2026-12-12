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
}
