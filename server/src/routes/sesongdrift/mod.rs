//! Plassholder for sesongdrift-modulen. Viser hvordan en modul sperres når den er av.

use axum::Json;
use serde::Serialize;
use utoipa::ToSchema;

use crate::{
    auth::OrgContext,
    error::{AppResult, ErrorBody},
    modules::Module,
};

#[derive(Serialize, ToSchema)]
pub struct ModuleReady {
    pub module: Module,
    pub ready: bool,
}

#[utoipa::path(get, path = "/api/sesongdrift/status", tag = "sesongdrift",
    params(("x-org-id" = Option<uuid::Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = ModuleReady), (status = 403, body = ErrorBody)))]
pub async fn status(ctx: OrgContext) -> AppResult<Json<ModuleReady>> {
    ctx.require_module(Module::Sesongdrift)?;
    Ok(Json(ModuleReady {
        module: Module::Sesongdrift,
        ready: true,
    }))
}

pub mod a_fakturere;
pub mod aktivitet;
pub mod avtaler;
pub mod dokumenter;
pub mod fakturagrunnlag;
pub mod hjelp;
pub mod kunderapport;
pub mod kundevarsel;
pub mod live;
pub mod roderapport;
pub mod ruter;
pub mod signering;
pub(crate) mod sjekk;
pub mod timeforslag;
pub mod turbilder;
pub mod turer;
pub mod turrapport;
pub mod vilkar;
