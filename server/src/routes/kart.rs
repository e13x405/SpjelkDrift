//! Kart: la en tegnet vei følge veinettet (OSRM, selvdriftet). Uten OSRM svarer vi 503,
//! og web-appen tegner rette streker mellom klikkene.

use std::time::Duration;

use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use utoipa::ToSchema;

use crate::{
    app::AppState,
    auth::OrgContext,
    error::{AppError, AppResult, ErrorBody},
};

#[derive(Deserialize, ToSchema)]
pub struct SnapInput {
    /// Klikkene på kartet som [lon, lat], i rekkefølge. 2–100 punkter.
    pub points: Vec<[f64; 2]>,
}

#[derive(Serialize, ToSchema)]
pub struct SnapResult {
    /// GeoJSON LineString langs veien.
    #[schema(value_type = std::collections::HashMap<String, serde_json::Value>)]
    pub geometry: Value,
    pub distance_m: f64,
}

/// La en linje følge veien.
#[utoipa::path(post, operation_id = "kart_snap", path = "/api/kart/snap", tag = "kart",
    params(("x-org-id" = Option<uuid::Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = SnapInput,
    responses((status = 200, body = SnapResult), (status = 400, body = ErrorBody), (status = 503, body = ErrorBody)))]
pub async fn snap(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<SnapInput>,
) -> AppResult<Json<SnapResult>> {
    ctx.require_manager()?;
    if !(2..=100).contains(&input.points.len()) {
        return Err(AppError::BadRequest("Trenger mellom 2 og 100 punkter".into()));
    }
    if input
        .points
        .iter()
        .any(|[lon, lat]| !(-180.0..=180.0).contains(lon) || !(-90.0..=90.0).contains(lat))
    {
        return Err(AppError::BadRequest("Ugyldig posisjon".into()));
    }
    let base = state.cfg.osrm_url.as_deref().ok_or(AppError::SnapUnavailable)?;
    let coords: Vec<String> = input
        .points
        .iter()
        .map(|[lon, lat]| format!("{lon:.6},{lat:.6}"))
        .collect();
    let url = format!(
        "{}/route/v1/driving/{}?overview=full&geometries=geojson",
        base.trim_end_matches('/'),
        coords.join(";")
    );
    let res: Value = async {
        reqwest::Client::new()
            .get(&url)
            .timeout(Duration::from_secs(5))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await
    }
    .await
    .map_err(|e| {
        tracing::warn!(error = %e, "OSRM svarte ikke");
        AppError::SnapUnavailable
    })?;
    let route = &res["routes"][0];
    match (route.get("geometry"), route["distance"].as_f64()) {
        (Some(geometry), Some(distance_m)) => Ok(Json(SnapResult {
            geometry: geometry.clone(),
            distance_m: distance_m.round(),
        })),
        _ => Err(AppError::SnapUnavailable),
    }
}
