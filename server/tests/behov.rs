//! Behov i vedlikeholdsplanen: meldes inn av ansatte, avgjøres av ledere, og godkjent blir tiltak i planen.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, get_bytes, login, member, org, post_bytes};
use serde_json::json;
use uuid::Uuid;

#[sqlx::test]
async fn behov_meldes_avgjores_og_blir_tiltak(pool: sqlx::PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    enable(&pool, o, &["vedlikehold"]).await;
    member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    member(&pool, o, "per@test.no", "Per", "feltarbeider").await;
    member(&pool, o, "kunde@test.no", "Kunde", "kunde").await;
    let (annen, _) = org(&pool, "Annen", "annen@test.no").await;
    enable(&pool, annen, &["vedlikehold"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let ole = login(&app, "ole@test.no").await;
    let per = login(&app, "per@test.no").await;
    let kunde = login(&app, "kunde@test.no").await;
    let fremmed = login(&app, "annen@test.no").await;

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
    let id = Uuid::new_v4();
    let behov = json!({ "id": id, "site_id": sid, "title": "Råte i vindu", "urgency": 2 });

    // Ansatte melder inn, kunder kan ikke. Samme id på nytt blir ikke to.
    let (s, _) = call(&app, "POST", "/api/behov", Some(&kunde), Some(o), Some(behov.clone())).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, b) = call(&app, "POST", "/api/behov", Some(&ole), Some(o), Some(behov.clone())).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(b["status"], "ny");
    assert!(b["estimated_cost_ore"].is_null());
    call(&app, "POST", "/api/behov", Some(&ole), Some(o), Some(behov)).await;
    let (_, alle) = call(&app, "GET", "/api/behov", Some(&admin), Some(o), None).await;
    assert_eq!(alle.as_array().unwrap().len(), 1);

    // Bilde: den som meldte det og lederne ser det, andre ansatte ikke.
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    let bilde = Uuid::new_v4();
    let (s, _) = post_bytes(
        &app,
        &format!("/api/behov/{id}/bilder?id={bilde}"),
        &per,
        o,
        "image/png",
        png.clone(),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = post_bytes(
        &app,
        &format!("/api/behov/{id}/bilder?id={bilde}"),
        &ole,
        o,
        "image/png",
        png.clone(),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (_, med) = call(&app, "GET", "/api/behov", Some(&admin), Some(o), None).await;
    assert_eq!(med[0]["image_ids"][0], bilde.to_string());
    let (s, _, _, bytes) = get_bytes(&app, &format!("/api/bilder/{bilde}"), &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(bytes, png);
    let (s, _, _, _) = get_bytes(&app, &format!("/api/bilder/{bilde}"), &per, o).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Ledere ser alle, andre ansatte bare sine egne, og en annen organisasjon ingenting.
    let (_, egne) = call(&app, "GET", "/api/behov", Some(&per), Some(o), None).await;
    assert!(egne.as_array().unwrap().is_empty());
    let (_, ole_ser) = call(&app, "GET", "/api/behov", Some(&ole), Some(o), None).await;
    assert_eq!(ole_ser.as_array().unwrap().len(), 1);
    let (_, fremmed_ser) = call(&app, "GET", "/api/behov", Some(&fremmed), Some(annen), None).await;
    assert!(fremmed_ser.as_array().unwrap().is_empty());

    // Bare ledere avgjør. Godkjent blir et tiltak i planen, med anslaget fra lederen.
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/behov/{id}/avgjor"),
        Some(&ole),
        Some(o),
        Some(json!({ "decision": "godkjent" })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/behov/{id}/avgjor"),
        Some(&admin),
        Some(o),
        Some(json!({ "decision": "kanskje" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, godkjent) = call(
        &app,
        "POST",
        &format!("/api/behov/{id}/avgjor"),
        Some(&admin),
        Some(o),
        Some(json!({ "decision": "godkjent", "planned_year": 2027, "estimated_cost_ore": 1_200_000 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(godkjent["status"], "godkjent");
    let (_, plan) = call(&app, "GET", "/api/vedlikehold", Some(&admin), Some(o), None).await;
    let plan = plan.as_array().unwrap();
    assert_eq!(plan.len(), 1);
    assert_eq!(plan[0]["title"], "Råte i vindu");
    assert_eq!(plan[0]["planned_year"], 2027);
    assert_eq!(plan[0]["estimated_cost_ore"], 1_200_000);
    assert_eq!(plan[0]["id"], godkjent["maintenance_item_id"]);

    // Et godkjent behov kan ikke avgjøres to ganger.
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/behov/{id}/avgjor"),
        Some(&admin),
        Some(o),
        Some(json!({ "decision": "avslatt" })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);

    // Utsatt og avslått gir ikke noe tiltak.
    let andre = Uuid::new_v4();
    call(
        &app,
        "POST",
        "/api/behov",
        Some(&ole),
        Some(o),
        Some(json!({ "id": andre, "site_id": sid, "title": "Ny benk" })),
    )
    .await;
    let (s, u) = call(
        &app,
        "POST",
        &format!("/api/behov/{andre}/avgjor"),
        Some(&admin),
        Some(o),
        Some(json!({ "decision": "utsatt", "note": "Neste budsjett" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(u["status"], "utsatt");
    assert_eq!(u["decision_note"], "Neste budsjett");
    let (_, plan) = call(&app, "GET", "/api/vedlikehold", Some(&admin), Some(o), None).await;
    assert_eq!(plan.as_array().unwrap().len(), 1);
}
