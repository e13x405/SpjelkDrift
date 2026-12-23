use std::sync::Arc;

use axum::{
    Json, Router,
    http::{HeaderValue, header::CACHE_CONTROL},
    middleware::map_response,
    response::Response,
    routing::get,
};
use sqlx::PgPool;
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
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
        .routes(routes!(routes::auth::change_password))
        .routes(routes!(routes::auth::delete_account))
        .routes(routes!(routes::auth::totp_status))
        .routes(routes!(routes::auth::totp_start))
        .routes(routes!(routes::auth::totp_activate))
        .routes(routes!(routes::auth::totp_disable))
        .routes(routes!(routes::passnokkel::methods))
        .routes(routes!(routes::passnokkel::login_start))
        .routes(routes!(routes::passnokkel::login_finish))
        .routes(routes!(routes::passnokkel::list, routes::passnokkel::register_finish))
        .routes(routes!(routes::passnokkel::register_start))
        .routes(routes!(routes::passnokkel::delete))
        .routes(routes!(routes::google::login_start))
        .routes(routes!(routes::google::callback))
        .routes(routes!(routes::google::login_code))
        .routes(routes!(routes::google::status, routes::google::unlink))
        .routes(routes!(routes::google::link_start))
        .routes(routes!(routes::push::register))
        .routes(routes!(routes::push::unregister))
        .routes(routes!(routes::varsler::list))
        .routes(routes!(routes::varsler::mark_read))
        .routes(routes!(routes::org::get_org))
        .routes(routes!(routes::org::set_module))
        .routes(routes!(routes::endringslogg::list))
        .routes(routes!(routes::eksport::export))
        .routes(routes!(routes::org::users))
        .routes(routes!(routes::org::colleagues))
        .routes(routes!(routes::brukere::members, routes::brukere::create_member))
        .routes(routes!(routes::brukere::update_member, routes::brukere::remove_member))
        .routes(routes!(routes::profilbilder::list))
        .routes(routes!(
            routes::profilbilder::get,
            routes::profilbilder::put,
            routes::profilbilder::delete
        ))
        .routes(routes!(routes::brukere::set_phone))
        .routes(routes!(routes::brukere::invitations, routes::brukere::invite))
        .routes(routes!(routes::brukere::revoke))
        .routes(routes!(routes::passord::create))
        .routes(routes!(routes::passord::forgot))
        .routes(routes!(routes::passord::public_get, routes::passord::public_use))
        .routes(routes!(routes::brukere::public_get, routes::brukere::public_accept))
        .routes(routes!(routes::kundeside::get))
        .routes(routes!(routes::kundeside::set_notice))
        .routes(routes!(routes::kundeside::request))
        .routes(routes!(routes::kundeside::work_report))
        .routes(routes!(routes::kundeside::round_report))
        .routes(routes!(routes::kundeside::request_image))
        .routes(routes!(routes::kundeside::reply))
        .routes(routes!(routes::kundeside::document))
        .routes(routes!(routes::kundeside::brannperm))
        .routes(routes!(routes::profil::get, routes::profil::update))
        .routes(routes!(routes::kom_i_gang::status))
        .routes(routes!(
            routes::profil::logo_get,
            routes::profil::logo_put,
            routes::profil::logo_delete
        ))
        .routes(routes!(routes::sesongdrift::status))
        .routes(routes!(routes::kunder::list, routes::kunder::create))
        .routes(routes!(routes::kunder::update))
        .routes(routes!(routes::kunde_import::import))
        .routes(routes!(routes::steder::list, routes::steder::create))
        .routes(routes!(routes::stedsimport::import))
        .routes(routes!(routes::stedsimport::template))
        .routes(routes!(routes::steder::update))
        .routes(routes!(routes::stedsinfo::create))
        .routes(routes!(routes::stedsinfo::update, routes::stedsinfo::delete))
        .routes(routes!(routes::stedsinfo::codes))
        .routes(routes!(routes::stedsinfo::unhide))
        .routes(routes!(routes::stedsinfo::set_code))
        .routes(routes!(routes::kart::snap))
        .routes(routes!(routes::kart::roads_in_area))
        .routes(routes!(
            routes::feilmelding::link_get,
            routes::feilmelding::link_create,
            routes::feilmelding::link_delete
        ))
        .routes(routes!(routes::feilmelding::poster))
        .routes(routes!(
            routes::feilmelding::public_get,
            routes::feilmelding::public_create
        ))
        .routes(routes!(routes::feilmelding::public_status))
        .routes(routes!(
            routes::kjerne::objekter::list,
            routes::kjerne::objekter::create
        ))
        .routes(routes!(routes::kjerne::objekter::update, routes::kjerne::objekter::get))
        .routes(routes!(routes::kjerne::objekter::labels))
        .routes(routes!(routes::kjerne::bygget::get, routes::kjerne::bygget::update))
        .routes(routes!(routes::kjerne::bygget::update_type))
        .routes(routes!(
            routes::kjerne::bygget::list_events,
            routes::kjerne::bygget::add_event
        ))
        .routes(routes!(routes::kjerne::runder::add_unit))
        .routes(routes!(routes::kjerne::tegning::upload))
        .routes(routes!(routes::kjerne::tegning::set, routes::kjerne::tegning::get))
        .routes(routes!(routes::kjerne::tegning::place))
        .routes(routes!(routes::kjerne::tegning::changes))
        .routes(routes!(routes::kjerne::tegning::undo))
        .routes(routes!(routes::kjerne::runder::check))
        .routes(routes!(routes::kjerne::runder::get))
        .routes(routes!(routes::kjerne::runder::finish))
        .routes(routes!(routes::kjerne::kontrollrapport::list))
        .routes(routes!(routes::kjerne::arshjul::year))
        .routes(routes!(routes::kjerne::kontrollrapport::report))
        .routes(routes!(
            routes::kjerne::sjekklister::list,
            routes::kjerne::sjekklister::create
        ))
        .routes(routes!(routes::kjerne::sjekklister::update))
        .routes(routes!(routes::kjerne::import::import))
        .routes(routes!(routes::kjerne::bibliotek::list))
        .routes(routes!(routes::kjerne::bibliotek::use_ready))
        .routes(routes!(routes::kjerne::rapport::site_report))
        .routes(routes!(routes::kjerne::rapport::deviation_report))
        .routes(routes!(routes::kjerne::rapport::task_report))
        .routes(routes!(routes::vedlikehold::list, routes::vedlikehold::create))
        .routes(routes!(routes::vedlikehold::update, routes::vedlikehold::delete))
        .routes(routes!(routes::vedlikehold::make_task))
        .routes(routes!(routes::vedlikehold::pdf))
        .routes(routes!(routes::behov::list, routes::behov::create))
        .routes(routes!(routes::behov::decide))
        .routes(routes!(routes::behov::add_image))
        .routes(routes!(routes::brannvern::profile, routes::brannvern::save_profile))
        .routes(routes!(routes::brannvern::drills, routes::brannvern::create_drill))
        .routes(routes!(routes::brannvern::delete_drill))
        .routes(routes!(routes::brannvern::overview))
        .routes(routes!(routes::brannvern::pdf))
        .routes(routes!(routes::hms::list, routes::hms::create))
        .routes(routes!(routes::hms::update))
        .routes(routes!(routes::hms::close))
        .routes(routes!(routes::hms::add_image))
        .routes(routes!(routes::hms::report))
        .routes(routes!(routes::verdi::get))
        .routes(routes!(routes::verdi::control_reports))
        .routes(routes!(routes::rapport::key_figures))
        .routes(routes!(routes::rapport::key_figures_csv))
        .routes(routes!(routes::rapport::hour_rate_get, routes::rapport::hour_rate_set))
        .routes(routes!(routes::maskiner::list, routes::maskiner::create))
        .routes(routes!(routes::maskiner::update, routes::maskiner::delete))
        .routes(routes!(routes::maskiner::history))
        .routes(routes!(routes::maskiner::reading))
        .routes(routes!(routes::maskiner::service))
        .routes(routes!(
            routes::kjerne::oppgaver::list,
            routes::kjerne::oppgaver::create
        ))
        .routes(routes!(routes::kjerne::oppgaver::get, routes::kjerne::oppgaver::update))
        .routes(routes!(
            routes::kjerne::kommentarer::list,
            routes::kjerne::kommentarer::add
        ))
        .routes(routes!(routes::kjerne::planer::list, routes::kjerne::planer::create))
        .routes(routes!(routes::kjerne::planer::update))
        .routes(routes!(routes::kjerne::oppgaver::start))
        .routes(routes!(routes::kjerne::oppgaver::complete))
        .routes(routes!(routes::kjerne::oppgaver::cancel))
        .routes(routes!(routes::kjerne::bilder::add_to_task))
        .routes(routes!(routes::kjerne::avvik::list, routes::kjerne::avvik::create))
        .routes(routes!(routes::kjerne::avvik::update))
        .routes(routes!(routes::kjerne::avvik::close))
        .routes(routes!(routes::kjerne::bilder::add_to_deviation))
        .routes(routes!(routes::kjerne::bilder::get))
        .routes(routes!(
            routes::kjerne::dokumenter::list,
            routes::kjerne::dokumenter::upload
        ))
        .routes(routes!(routes::kjerne::dokumenter::expiring))
        .routes(routes!(
            routes::kjerne::dokumenter::download,
            routes::kjerne::dokumenter::update,
            routes::kjerne::dokumenter::delete
        ))
        .routes(routes!(
            routes::sesongdrift::ruter::list,
            routes::sesongdrift::ruter::create
        ))
        .routes(routes!(routes::sesongdrift::ruter::update))
        .routes(routes!(
            routes::sesongdrift::ruter::night_set,
            routes::sesongdrift::ruter::night_delete
        ))
        .routes(routes!(
            routes::sesongdrift::avtaler::list,
            routes::sesongdrift::avtaler::create
        ))
        .routes(routes!(routes::sesongdrift::avtaler::update))
        .routes(routes!(
            routes::sesongdrift::turer::start,
            routes::sesongdrift::turer::list
        ))
        .routes(routes!(routes::sesongdrift::turer::active))
        .routes(routes!(routes::sesongdrift::turer::get))
        .routes(routes!(routes::sesongdrift::turer::points))
        .routes(routes!(routes::sesongdrift::turer::end))
        .routes(routes!(routes::sesongdrift::turer::set_stop))
        .routes(routes!(routes::sesongdrift::turer::resolve_stop))
        .routes(routes!(routes::sesongdrift::turer::new_stop))
        .routes(routes!(routes::sesongdrift::hjelp::overview))
        .routes(routes!(routes::sesongdrift::hjelp::ask))
        .routes(routes!(routes::sesongdrift::hjelp::answer))
        .routes(routes!(routes::sesongdrift::aktivitet::set))
        .routes(routes!(routes::sesongdrift::turer::track))
        .routes(routes!(routes::sesongdrift::timeforslag::get))
        .routes(routes!(routes::sesongdrift::timeforslag::save))
        .routes(routes!(routes::sesongdrift::live::live))
        .routes(routes!(routes::sesongdrift::fakturagrunnlag::get))
        .routes(routes!(routes::sesongdrift::a_fakturere::get))
        .routes(routes!(routes::sesongdrift::a_fakturere::snowfalls))
        .routes(routes!(routes::sesongdrift::a_fakturere::set_time))
        .routes(routes!(routes::sesongdrift::a_fakturere::set_price))
        .routes(routes!(
            routes::sesongdrift::dokumenter::list,
            routes::sesongdrift::dokumenter::upload
        ))
        .routes(routes!(routes::sesongdrift::dokumenter::generate))
        .routes(routes!(routes::filer::get, routes::filer::delete))
        .routes(routes!(routes::sesongdrift::signering::get_status))
        .routes(routes!(routes::sesongdrift::signering::sign_supplier))
        .routes(routes!(
            routes::sesongdrift::signering::create_link,
            routes::sesongdrift::signering::revoke_link
        ))
        .routes(routes!(
            routes::sesongdrift::signering::public_get,
            routes::sesongdrift::signering::public_sign
        ))
        .routes(routes!(routes::sesongdrift::signering::public_pdf))
        .routes(routes!(routes::sesongdrift::roderapport::report))
        .routes(routes!(routes::sesongdrift::kunderapport::report))
        .routes(routes!(routes::sesongdrift::kunderapport::customer_report))
        .routes(routes!(routes::sesongdrift::turrapport::report))
        .routes(routes!(routes::sesongdrift::kundevarsel::public_page))
        .routes(routes!(routes::sesongdrift::kundevarsel::public_report))
        .routes(routes!(
            routes::sesongdrift::kundevarsel::settings,
            routes::sesongdrift::kundevarsel::set
        ))
        .routes(routes!(routes::sesongdrift::turbilder::add))
        .routes(routes!(routes::sesongdrift::turbilder::delete))
        .routes(routes!(routes::sesongdrift::turbilder::open))
        .routes(routes!(routes::sesongdrift::turbilder::handle))
        .routes(routes!(
            routes::sesongdrift::roderapport::list_shares,
            routes::sesongdrift::roderapport::create_share
        ))
        .routes(routes!(routes::sesongdrift::roderapport::revoke_share))
        .routes(routes!(routes::sesongdrift::roderapport::public_report))
        .routes(routes!(
            routes::kalender::get,
            routes::kalender::create,
            routes::kalender::delete
        ))
        .routes(routes!(routes::kalender::public_feed))
        .routes(routes!(routes::hurtiglenker::list, routes::hurtiglenker::create))
        .routes(routes!(routes::hurtiglenker::delete))
        .routes(routes!(routes::hurtiglenker::settings))
        .routes(routes!(
            routes::sesongdrift::vilkar::list,
            routes::sesongdrift::vilkar::create
        ))
        .routes(routes!(routes::sesongdrift::vilkar::suggestions))
        .routes(routes!(
            routes::sesongdrift::vilkar::update,
            routes::sesongdrift::vilkar::delete
        ))
        .routes(routes!(routes::sesongdrift::fakturagrunnlag::csv))
        .routes(routes!(routes::sesongdrift::fakturagrunnlag::pdf))
        .routes(routes!(routes::timer::list, routes::timer::create))
        .routes(routes!(routes::fravaer::list, routes::fravaer::create))
        .routes(routes!(routes::fravaer::update, routes::fravaer::delete))
        .routes(routes!(routes::fravaer::approve, routes::fravaer::unapprove))
        .routes(routes!(routes::utkall::list, routes::utkall::create))
        .routes(routes!(routes::utkall::get))
        .routes(routes!(routes::utkall::answer))
        .routes(routes!(routes::utkall::seen))
        .routes(routes!(routes::utkall::cancel))
        .routes(routes!(routes::utkall::set_driver))
        .routes(routes!(routes::timer::update))
        .routes(routes!(routes::timer::approve, routes::timer::unapprove))
        .routes(routes!(routes::lonn::wage_types, routes::lonn::wage_types_set))
        .routes(routes!(routes::lonn::work_time, routes::lonn::work_time_set))
        .routes(routes!(
            routes::support::get_support,
            routes::support::grant_support,
            routes::support::revoke_support
        ))
        .routes(routes!(routes::leads::create_lead))
        .routes(routes!(routes::plattform::list_leads))
        .routes(routes!(routes::plattform::update_lead))
        .routes(routes!(routes::plattform::list_orgs))
        .routes(routes!(routes::plattform::update_org))
        .routes(routes!(routes::plattform::ops))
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
        // Filene i /assets har innholdet i navnet, så nettleseren kan beholde dem. En fil som er borte etter en
        // utrulling, gir 404 og ikke index.html, så web-appen skjønner at den må lastes på nytt. Resten sjekkes hver gang.
        let assets = Router::new()
            .fallback_service(ServeDir::new(dist.join("assets")))
            .layer(map_response(async |r| behold(r, "public, max-age=31536000, immutable")));
        let resten = Router::new()
            .fallback_service(ServeDir::new(dist).fallback(ServeFile::new(index)))
            .layer(map_response(async |r| behold(r, "no-cache")));
        app = app.nest("/assets", assets).fallback_service(resten);
    }

    // Nettsiden (eget domene) får sende «Book demo»-skjemaet. Uten cookies, så innloggede kall
    // fra andre domener er like stengt som før.
    let origins: Vec<HeaderValue> = state
        .cfg
        .leads_origins
        .iter()
        .filter_map(|o| HeaderValue::from_str(o.trim()).ok())
        .collect();
    if !origins.is_empty() {
        app = app.layer(
            CorsLayer::new()
                .allow_origin(AllowOrigin::list(origins))
                .allow_methods([axum::http::Method::POST])
                .allow_headers([axum::http::header::CONTENT_TYPE]),
        );
    }

    app.layer(SetResponseHeaderLayer::overriding(
        axum::http::header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    ))
    .layer(TraceLayer::new_for_http())
}

/// Sier hvor lenge nettleseren kan beholde filen. Feilsvar skal aldri beholdes.
fn behold(mut res: Response, verdi: &'static str) -> Response {
    let ok = res.status().is_success() || res.status() == axum::http::StatusCode::NOT_MODIFIED;
    let verdi = if ok { verdi } else { "no-store" };
    res.headers_mut().insert(CACHE_CONTROL, HeaderValue::from_static(verdi));
    res
}
