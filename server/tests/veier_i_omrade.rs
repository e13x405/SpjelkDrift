//! Veier i et tegnet område: hentes fra vegnettet (her en lokal etterligning av NVDB) og filtreres mot området.

mod common;

use std::sync::Arc;

use axum::{Json, Router, extract::State, http::StatusCode, routing::get};
use clap::Parser;
use common::{call, enable, login, org};
use serde_json::{Value, json};
use spjelkdrift_server::{AppState, config::Config, router};
use sqlx::PgPool;

#[derive(Parser)]
struct Cli {
    #[command(flatten)]
    cfg: Config,
}

fn segment(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> Value {
    json!({
        "typeVeg": "Enkel bilveg",
        "lengde": 120.4,
        "vegsystemreferanse": { "kortform": "KV1 S1D1 m0-120" },
        // NVDB gir bredde først, så lengde.
        "geometri": { "srid": 4326, "wkt": format!("LINESTRING Z ({lat1} {lon1} 1.0, {lat2} {lon2} 1.0)") },
    })
}

async fn side_en(State(base): State<String>) -> Json<Value> {
    Json(json!({
        "objekter": [
            segment(59.9100, 10.7500, 59.9101, 10.7510), // inni
            segment(59.9300, 10.7500, 59.9301, 10.7510), // utenfor området
            { "geometri": { "wkt": "POINT (1 2)" } },     // ikke en linje
        ],
        "metadata": { "neste": { "href": format!("{base}/vegnett?side=2") } },
    }))
}

async fn side_to() -> Json<Value> {
    Json(json!({ "objekter": [segment(59.9105, 10.7520, 59.9106, 10.7530)], "metadata": {} }))
}

async fn mock() -> String {
    let lytter = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", lytter.local_addr().unwrap());
    let app = Router::new()
        .route(
            "/vegnett",
            get(|State(b): State<String>, q: axum::extract::Query<std::collections::HashMap<String, String>>| async move {
                if q.contains_key("side") { side_to().await } else { side_en(State(b)).await }
            }),
        )
        .with_state(base.clone());
    tokio::spawn(async move { axum::serve(lytter, app).await.unwrap() });
    format!("{base}/vegnett")
}

#[sqlx::test]
async fn veier_i_omraadet_filtreres_og_flere_sider_hentes(pool: PgPool) {
    let (org_a, _) = org(&pool, "A", "a@test.no").await;
    enable(&pool, org_a, &["sesongdrift"]).await;
    let url = mock().await;
    let cfg = Cli::parse_from(["test", "--cookie-secure", "false", "--nvdb-url", &url]).cfg;
    let app = router(AppState {
        pool,
        cfg: Arc::new(cfg),
    });
    let t = login(&app, "a@test.no").await;

    let omrade = json!([[10.74, 59.905], [10.76, 59.905], [10.76, 59.915], [10.74, 59.915]]);
    let (s, svar) = call(
        &app,
        "POST",
        "/api/kart/veier-i-omrade",
        Some(&t),
        Some(org_a),
        Some(json!({ "polygon": omrade })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{svar}");
    let veier = svar["roads"].as_array().unwrap();
    assert_eq!(veier.len(), 2, "{svar}");
    assert_eq!(veier[0]["kind"], "Enkel bilveg");
    assert_eq!(veier[0]["reference"], "KV1 S1D1 m0-120");
    // [lon, lat]: lengde først.
    assert_eq!(veier[0]["geometry"]["coordinates"][0], json!([10.75, 59.91]));
    assert_eq!(svar["truncated"], false);

    // For stort område og for få hjørner avvises.
    let stort = json!([[10.0, 59.0], [11.0, 59.0], [11.0, 60.0]]);
    let (s, _) = call(
        &app,
        "POST",
        "/api/kart/veier-i-omrade",
        Some(&t),
        Some(org_a),
        Some(json!({ "polygon": stort })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = call(
        &app,
        "POST",
        "/api/kart/veier-i-omrade",
        Some(&t),
        Some(org_a),
        Some(json!({ "polygon": [[10.0, 59.0], [10.1, 59.0]] })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}
