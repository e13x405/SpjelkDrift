//! Lesbar ID per objekt: foreslås automatisk, kan rettes, er unik på stedet og står på etiketten.

mod common;

use axum::http::StatusCode;
use common::{app, call, get_bytes, login, org};
use serde_json::json;

#[sqlx::test]
async fn id_foreslas_rettes_og_er_unik(pool: sqlx::PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Rådhuset", "kind": "naering", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    let sid = sted["id"].as_str().unwrap();

    // Uten ID foreslås typekode og løpenummer.
    let ny = |navn: &str, extra: serde_json::Value| {
        let mut b = json!({ "site_id": sid, "name": navn, "category": "Brannslange" });
        b.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        b
    };
    let (s, a) = call(
        &app,
        "POST",
        "/api/objekter",
        Some(&admin),
        Some(o),
        Some(ny("Slange 1", json!({}))),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{a}");
    assert_eq!(a["asset_code"], "BS01");
    let (_, b) = call(
        &app,
        "POST",
        "/api/objekter",
        Some(&admin),
        Some(o),
        Some(ny("Slange 2", json!({}))),
    )
    .await;
    assert_eq!(b["asset_code"], "BS02");

    // Egen ID, med store bokstaver. Den må være ledig.
    let (s, c) = call(
        &app,
        "POST",
        "/api/objekter",
        Some(&admin),
        Some(o),
        Some(ny("Slange 3", json!({ "asset_code": "bs 201" }))),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(c["asset_code"], "BS201");
    let (s, _) = call(
        &app,
        "POST",
        "/api/objekter",
        Some(&admin),
        Some(o),
        Some(ny("Slange 4", json!({ "asset_code": "BS201" }))),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Endring uten ID beholder den, tom tekst fjerner den.
    let id = c["id"].as_str().unwrap();
    let (_, beholdt) = call(
        &app,
        "PUT",
        &format!("/api/objekter/{id}"),
        Some(&admin),
        Some(o),
        Some(json!({ "site_id": sid, "name": "Slange 3b", "category": "Brannslange" })),
    )
    .await;
    assert_eq!(beholdt["asset_code"], "BS201");
    let (_, fjernet) = call(
        &app,
        "PUT",
        &format!("/api/objekter/{id}"),
        Some(&admin),
        Some(o),
        Some(json!({ "site_id": sid, "name": "Slange 3b", "category": "Brannslange", "asset_code": "" })),
    )
    .await;
    assert!(fjernet["asset_code"].is_null());

    // Etiketten gir objekter uten ID en foreslått ID.
    let (s, _, _, pdf) = get_bytes(
        &app,
        &format!("/api/objekter/etiketter?site_id={sid}&base=https://app.test.no"),
        &admin,
        o,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert!(pdf.starts_with(b"%PDF"));
    let (_, igjen) = call(&app, "GET", &format!("/api/objekter/{id}"), Some(&admin), Some(o), None).await;
    assert_eq!(igjen["object"]["asset_code"], "BS03");
}
