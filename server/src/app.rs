use std::sync::Arc;

use axum::{Json, Router, http::HeaderValue, routing::get};
use sqlx::PgPool;
use tower_http::{
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
    trace::TraceLayer,
};
use utoipa::OpenApi;
use utoipa_axum::{router::OpenApiRouter, routes};

use crate::{config::Config, openapi::ApiDoc, routes};

#[derive(Clone)]
pub struct AppState {
    /// Kjører som spjelkdrift_app. Kundedata leses bare via `OrgContext::begin` / `db::scoped_tx`.
    pub pool: PgPool,
    pub cfg: Arc<Config>,
}

pub fn api_router() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(ApiDoc::openapi())
        .routes(routes!(routes::health::health))
        .routes(routes!(routes::auth::login))
        .routes(routes!(routes::auth::logout))
        .routes(routes!(routes::auth::me))
        .routes(routes!(routes::org::get_org))
        .routes(routes!(routes::org::set_module))
        .routes(routes!(routes::sesongdrift::status))
        .routes(routes!(routes::kunder::list, routes::kunder::create))
        .routes(routes!(routes::kunder::update))
        .routes(routes!(routes::steder::list, routes::steder::create))
        .routes(routes!(routes::steder::update))
        .routes(routes!(routes::kart::snap))
        .routes(routes!(
            routes::sesongdrift::ruter::list,
            routes::sesongdrift::ruter::create
        ))
        .routes(routes!(routes::sesongdrift::ruter::update))
        .routes(routes!(
            routes::sesongdrift::avtaler::list,
            routes::sesongdrift::avtaler::create
        ))
        .routes(routes!(routes::sesongdrift::avtaler::update))
        .routes(routes!(routes::sesongdrift::turer::start))
        .routes(routes!(routes::sesongdrift::turer::active))
        .routes(routes!(routes::sesongdrift::turer::get))
        .routes(routes!(routes::sesongdrift::turer::points))
        .routes(routes!(routes::sesongdrift::turer::end))
        .routes(routes!(routes::sesongdrift::turer::set_stop))
        .routes(routes!(routes::sesongdrift::turer::track))
        .routes(routes!(routes::sesongdrift::timeforslag::get))
        .routes(routes!(routes::sesongdrift::timeforslag::save))
        .routes(routes!(routes::sesongdrift::live::live))
        .routes(routes!(routes::sesongdrift::fakturagrunnlag::get))
        .routes(routes!(routes::sesongdrift::fakturagrunnlag::csv))
        .routes(routes!(routes::timer::list))
        .routes(routes!(routes::timer::update))
        .routes(routes!(routes::timer::approve))
}

pub fn router(state: AppState) -> Router {
    let (api, spec) = api_router().split_for_parts();
    let spec = Arc::new(spec);

    let mut app = api
        .route("/api/openapi.json", get(move || async move { Json((*spec).clone()) }))
        .with_state(state.clone());

    if let Some(dist) = &state.cfg.web_dist {
        // Web-appen: statiske filer, og index.html for alle andre stier (klientruting).
        let index = dist.join("index.html");
        app = app.fallback_service(ServeDir::new(dist).fallback(ServeFile::new(index)));
    }

    app.layer(SetResponseHeaderLayer::overriding(
        axum::http::header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    ))
    .layer(TraceLayer::new_for_http())
}
