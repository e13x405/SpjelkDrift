//! SpjelkDrift-serveren. `main.rs` er bare kommandolinjen; alt annet ligger her
//! slik at integrasjonstestene i `tests/` kan bruke det.

pub mod app;
pub mod audit;
pub mod auth;
pub mod config;
pub mod db;
pub mod epost;
pub mod error;
pub mod jobs;
pub mod kartutsnitt;
pub mod kinds;
pub mod modules;
pub mod openapi;
pub mod orgs;
pub mod pdf;
pub mod push;
pub mod roles;
pub mod routes;
pub mod varsel;
pub mod vegdata;

pub use app::{AppState, router};
