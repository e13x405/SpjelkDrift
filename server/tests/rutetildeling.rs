//! Fast sjåfør og maskin på en rute: lagring, utelatt beholdes, tom fjerner, og kundeskille.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, member, org};
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test]
async fn tildeling_lagres_beholdes_og_fjernes(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    let (o2, _) = org(&pool, "B", "b@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    enable(&pool, o2, &["sesongdrift", "vedlikehold"]).await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let kunde = member(&pool, o, "kunde@test.no", "Kunde", "kunde").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let b = login(&app, "b@test.no").await;

    let (s, maskin) = call(
        &app,
        "POST",
        "/api/maskiner",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Volvo L60" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{maskin}");
    let mid = maskin["id"].as_str().unwrap().to_string();

    let (s, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Rode Nord", "site_ids": [], "assignment": { "user_id": kari, "equipment_id": mid } })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{rute}");
    assert_eq!(rute["assignment"]["user_name"], "Kari");
    assert_eq!(rute["assignment"]["equipment_name"], "Volvo L60");
    let url = format!("/api/sesongdrift/ruter/{}", rute["id"].as_str().unwrap());

    // Uten `assignment` beholdes tildelingen (for eksempel når en annen del av ruten endres).
    let (s, uendret) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Rode Nord 2", "site_ids": [] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{uendret}");
    assert_eq!(uendret["assignment"]["user_name"], "Kari");

    // En kunde kan ikke være sjåfør, og en maskin fra en annen bedrift finnes ikke.
    for ugyldig in [
        json!({ "user_id": kunde }),
        json!({ "equipment_id": uuid::Uuid::new_v4() }),
    ] {
        let (s, svar) = call(
            &app,
            "PUT",
            &url,
            Some(&admin),
            Some(o),
            Some(json!({ "name": "X", "site_ids": [], "assignment": ugyldig })),
        )
        .await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{svar}");
    }
    let (s, annen) = call(
        &app,
        "POST",
        "/api/maskiner",
        Some(&b),
        Some(o2),
        Some(json!({ "name": "Annen" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{annen}");
    let (s, svar) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "name": "X", "site_ids": [], "assignment": { "equipment_id": annen["id"] } })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{svar}");

    // En tom tildeling fjerner begge.
    let (s, tom) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Rode Nord", "site_ids": [], "assignment": {} })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{tom}");
    assert_eq!(tom["assignment"]["user_id"], json!(null));
    assert_eq!(tom["assignment"]["equipment_id"], json!(null));
}
