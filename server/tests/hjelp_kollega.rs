//! Hjelp en kollega: spør, få ja, og se hva den andre har gjort.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, member, org};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test]
async fn hjelp_en_kollega(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    member(&pool, o, "per@test.no", "Per", "feltarbeider").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let (b, _) = org(&pool, "B", "annen@test.no").await;
    enable(&pool, b, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let per = login(&app, "per@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let annen = login(&app, "annen@test.no").await;

    let mut steder = Vec::new();
    for navn in ["Skolen", "Coop"] {
        let (s, r) = call(
            &app,
            "POST",
            "/api/steder",
            Some(&admin),
            Some(o),
            Some(json!({ "name": navn, "kind": "vei", "lat": 59.9, "lon": 10.7 })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{r}");
        steder.push(r["id"].clone());
    }
    let (_, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Sør", "site_ids": steder })),
    )
    .await;
    let start = |id: Uuid, helps: Option<Uuid>| json!({ "id": id, "route_id": rute["id"], "helps": helps, "started_at": chrono::Utc::now() });
    let (vert, hjelper) = (Uuid::new_v4(), Uuid::new_v4());
    let (s, r) = call(
        &app,
        "POST",
        "/api/sesongdrift/turer",
        Some(&per),
        Some(o),
        Some(start(vert, None)),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");

    let (_, h) = call(&app, "GET", "/api/sesongdrift/hjelp", Some(&kari), Some(o), None).await;
    assert_eq!(h["colleagues"][0]["remaining"], 2, "{h}");
    let spor = format!("/api/sesongdrift/turer/{vert}/hjelp");
    // En annen organisasjon ser ingenting og når ikke turen.
    let (_, tom): (_, Value) = call(&app, "GET", "/api/sesongdrift/hjelp", Some(&annen), Some(b), None).await;
    assert_eq!(tom["colleagues"], json!([]));
    let (s, _) = call(&app, "POST", &spor, Some(&annen), Some(b), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    let (s, _) = call(&app, "POST", &spor, Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, h) = call(&app, "GET", "/api/sesongdrift/hjelp", Some(&per), Some(o), None).await;
    let svar = format!("/api/sesongdrift/hjelp/{}", h["requests"][0]["id"].as_str().unwrap());
    // Bare den som kjører turen kan svare.
    let (s, _) = call(
        &app,
        "PUT",
        &svar,
        Some(&kari),
        Some(o),
        Some(json!({ "accept": true })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(&app, "PUT", &svar, Some(&per), Some(o), Some(json!({ "accept": true }))).await;
    assert_eq!(s, StatusCode::NO_CONTENT);

    let (s, r) = call(
        &app,
        "POST",
        "/api/sesongdrift/turer",
        Some(&kari),
        Some(o),
        Some(start(hjelper, Some(vert))),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let sted = steder[1].as_str().unwrap();
    let (s, r) = call(
        &app,
        "PUT",
        &format!("/api/sesongdrift/turer/{hjelper}/steder/{sted}"),
        Some(&kari),
        Some(o),
        Some(json!({ "status": "ferdig" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["colleague"], Value::Null);
    let (_, aktiv) = call(&app, "GET", "/api/sesongdrift/turer/aktiv", Some(&per), Some(o), None).await;
    assert_eq!(aktiv["stops"][1]["status"], "ferdig", "{aktiv}");
    assert!(aktiv["stops"][1]["colleague"].is_string());
    assert_eq!(aktiv["stops"][0]["status"], "venter");
    // Live: det kollegaen har kjørt teller for begge.
    let (_, live) = call(&app, "GET", "/api/sesongdrift/live", Some(&admin), Some(o), None).await;
    assert_eq!(live.as_array().unwrap().len(), 2);
    for t in live.as_array().unwrap() {
        assert_eq!((&t["done"], &t["total"]), (&json!(1), &json!(2)), "{live}");
    }
    assert_eq!(live[1]["helps_trip_id"], json!(vert));
}
