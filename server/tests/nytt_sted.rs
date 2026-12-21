//! Sjåføren lagrer et nytt sted mens hen er ute og kjører.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, org};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test]
async fn nytt_sted_underveis(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    let (b, _) = org(&pool, "B", "annen@test.no").await;
    enable(&pool, b, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let t = login(&app, "admin@test.no").await;
    let annen = login(&app, "annen@test.no").await;

    let (s, skole) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&t),
        Some(o),
        Some(json!({ "name": "Skolen", "kind": "vei", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{skole}");
    let (s, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&t),
        Some(o),
        Some(json!({ "name": "Sør", "site_ids": [skole["id"]] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{rute}");
    let tur = Uuid::new_v4();
    let (s, r) = call(
        &app,
        "POST",
        "/api/sesongdrift/turer",
        Some(&t),
        Some(o),
        Some(json!({ "id": tur, "route_id": rute["id"], "started_at": chrono::Utc::now() })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");

    let sted = Uuid::new_v4();
    let url = format!("/api/sesongdrift/turer/{tur}/steder");
    let body = json!({ "id": sted, "name": " Bakgården ", "lat": 59.91, "lon": 10.71, "add_to_route": true });
    // Sendt to ganger (brudd i dekningen) gir ett sted, én gang i ruta.
    for _ in 0..2 {
        let (s, r) = call(&app, "POST", &url, Some(&t), Some(o), Some(body.clone())).await;
        assert_eq!(s, StatusCode::OK, "{r}");
        assert_eq!(r["name"], "Bakgården");
        assert_eq!(r["status"], "besokt");
    }
    let ruter = "/api/sesongdrift/ruter";
    let (_, r) = call(&app, "GET", ruter, Some(&t), Some(o), None).await;
    assert_eq!(r[0]["site_ids"], json!([skole["id"], sted]));

    // Uten «legg til i ruta» blir det bare med på turen.
    let los = Uuid::new_v4();
    let (s, r) = call(
        &app,
        "POST",
        &url,
        Some(&t),
        Some(o),
        Some(json!({ "id": los, "name": "Løst", "lat": 59.92, "lon": 10.72 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let (_, r) = call(&app, "GET", ruter, Some(&t), Some(o), None).await;
    assert_eq!(r[0]["site_ids"].as_array().unwrap().len(), 2);

    let (s, _) = call(
        &app,
        "POST",
        &url,
        Some(&t),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "name": "  ", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // En annen organisasjon når verken turen eller stedet.
    let (s, _) = call(&app, "POST", &url, Some(&annen), Some(b), Some(body.clone())).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (_, steder): (_, Value) = call(&app, "GET", "/api/steder", Some(&annen), Some(b), None).await;
    assert_eq!(steder, json!([]));
}
