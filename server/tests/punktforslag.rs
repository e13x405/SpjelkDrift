//! Forslag til fartshumper og kummer fra vegdatabanken (her en lokal etterligning av NVDB).

mod common;

use std::sync::Arc;

use axum::{Json, Router, extract::Path, http::StatusCode, routing::get};
use clap::Parser;
use common::{call, enable, login, member, org};
use serde_json::{Value, json};
use spjelkdrift_server::{AppState, config::Config, router};
use sqlx::PgPool;

#[derive(Parser)]
struct Cli {
    #[command(flatten)]
    cfg: Config,
}

fn objekt(id: i64, lat: f64, lon: f64, egenskaper: Value) -> Value {
    json!({ "id": id, "egenskaper": egenskaper, "geometri": { "srid": 4326, "wkt": format!("POINT Z ({lat} {lon} 1.0)") } })
}

async fn nvdb(Path(slag): Path<i32>) -> Json<Value> {
    let objekter = match slag {
        103 => vec![
            objekt(1, 59.9001, 10.7001, json!([{ "navn": "Type", "verdi": "Fartshump" }])),
            objekt(2, 59.9100, 10.7001, json!([])), // en kilometer unna
        ],
        83 => vec![
            objekt(
                3,
                59.9002,
                10.7,
                json!([{ "navn": "Lokk/rist, type", "verdi": "Kuppelrist, høy" }]),
            ),
            objekt(4, 59.9, 10.7002, json!([])),
            json!({ "id": 5, "geometri": { "wkt": "LINESTRING (1 2, 3 4)" } }),
        ],
        _ => vec![],
    };
    // NVDB peker til en neste side også når denne er den siste.
    Json(json!({ "objekter": objekter, "metadata": { "neste": { "href": "http://127.0.0.1:1/finnes-ikke" } } }))
}

#[sqlx::test]
async fn forslag_naer_stedet_uten_det_som_er_merket(pool: PgPool) {
    let (o, _) = org(&pool, "A", "leder@test.no").await;
    let (b, _) = org(&pool, "B", "annen@test.no").await;
    for x in [o, b] {
        enable(&pool, x, &["sesongdrift"]).await;
    }
    member(&pool, o, "ola@test.no", "Ola", "feltarbeider").await;
    let lytter = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", lytter.local_addr().unwrap());
    tokio::spawn(async move {
        axum::serve(lytter, Router::new().route("/{slag}", get(nvdb)))
            .await
            .unwrap()
    });
    let lag_app = |url: &str| {
        let cfg = Cli::parse_from(["test", "--cookie-secure", "false", "--nvdb-objekt-url", url]).cfg;
        router(AppState {
            pool: pool.clone(),
            cfg: Arc::new(cfg),
        })
    };
    let app = lag_app(&base);
    let t = login(&app, "leder@test.no").await;
    let ola = login(&app, "ola@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&t),
        Some(o),
        Some(json!({ "name": "Skolen", "kind": "privat", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    let sted = format!("/api/steder/{}", sted["id"].as_str().unwrap());
    let url = format!("{sted}/punktforslag");
    let punkter = format!("{sted}/punkter");

    let (s, r) = call(&app, "GET", &url, Some(&t), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["truncated"], false);
    assert_eq!(
        r["points"],
        json!([
            { "nvdb_id": 1, "kind": "fartshump", "lat": 59.9001, "lon": 10.7001, "detail": null },
            { "nvdb_id": 3, "kind": "kum", "lat": 59.9002, "lon": 10.7, "detail": "Kuppelrist, høy" },
            { "nvdb_id": 4, "kind": "kum", "lat": 59.9, "lon": 10.7002, "detail": null },
        ])
    );

    // Godtatt to ganger gir ett punkt. Kum 4 er alt merket for hånd, en meter unna.
    let godta = json!({ "kind": "kum", "lat": 59.9002, "lon": 10.7, "nvdb_id": 3 });
    let (_, forste) = call(&app, "POST", &punkter, Some(&t), Some(o), Some(godta.clone())).await;
    let (s, igjen) = call(&app, "POST", &punkter, Some(&t), Some(o), Some(godta)).await;
    assert_eq!(s, StatusCode::OK, "{igjen}");
    assert_eq!((&forste["id"], &forste["nvdb_id"]), (&igjen["id"], &json!(3)));
    let for_hand = json!({ "kind": "kum", "lat": 59.90001, "lon": 10.7002 });
    call(&app, "POST", &punkter, Some(&ola), Some(o), Some(for_hand)).await;
    let (_, r) = call(&app, "GET", &url, Some(&t), Some(o), None).await;
    let ider: Vec<_> = r["points"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["nvdb_id"].clone())
        .collect();
    assert_eq!(ider, [json!(1)]);

    let (s, _) = call(&app, "GET", &url, Some(&ola), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(&app, "GET", &url, Some(&annen), Some(b), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Er NVDB nede, får lederen vite det.
    let nede = lag_app("http://127.0.0.1:1");
    let (s, r) = call(&nede, "GET", &url, Some(&t), Some(o), None).await;
    assert_eq!(s, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(r["code"], "map_data_unavailable");
}
