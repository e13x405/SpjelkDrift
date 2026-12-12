//! FDV-dokumenter per sted.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::{app, call, get_bytes, login, member, org, post_bytes};
use serde_json::json;
use sqlx::PgPool;

const PDF: &[u8] = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF";

#[sqlx::test]
async fn dokumenter_pa_sted(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "lev@test.no", "Lev", "leverandor").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let lev = login(&app, "lev@test.no").await;

    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Lia", "kind": "naering", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    let sid = sted["id"].as_str().unwrap();
    let (_, objekt) = call(
        &app,
        "POST",
        "/api/objekter",
        Some(&admin),
        Some(o),
        Some(json!({ "site_id": sid, "name": "Varmepumpe" })),
    )
    .await;

    let snart = (Utc::now() + Duration::days(20)).date_naive();
    let uri = format!(
        "/api/steder/{sid}/dokumenter?filnavn=El-kontroll%202026.pdf&kategori=El-kontroll&gyldig_til={snart}&objekt_id={}",
        objekt["id"].as_str().unwrap()
    );
    let (s, _) = post_bytes(&app, &uri, &kari, o, "application/pdf", PDF.to_vec()).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "feltarbeider laster ikke opp");
    let (s, _) = post_bytes(&app, &uri, &admin, o, "application/pdf", b"MZ\x90\0".to_vec()).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "ikke en støttet filtype");
    let (s, doc) = post_bytes(&app, &uri, &admin, o, "application/pdf", PDF.to_vec()).await;
    assert_eq!(s, StatusCode::OK, "{doc}");
    assert_eq!(doc["title"], "El-kontroll 2026");
    assert_eq!(doc["object_name"], "Varmepumpe");
    let did = doc["id"].as_str().unwrap();
    post_bytes(
        &app,
        &format!("/api/steder/{sid}/dokumenter?filnavn=manual.pdf&kategori=Bruksanvisning"),
        &admin,
        o,
        "application/pdf",
        PDF.to_vec(),
    )
    .await;

    // Feltarbeider leser, leverandør ser ingenting.
    let (s, liste) = call(
        &app,
        "GET",
        &format!("/api/steder/{sid}/dokumenter"),
        Some(&kari),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(liste.as_array().unwrap().len(), 2);
    let (s, _) = call(
        &app,
        "GET",
        &format!("/api/steder/{sid}/dokumenter"),
        Some(&lev),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, ct, _, data) = get_bytes(&app, &format!("/api/dokumenter/{did}"), &kari, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert_eq!(data, PDF);

    // Utløper snart: bare el-kontrollen.
    let (s, snart_liste) = call(
        &app,
        "GET",
        "/api/dokumenter/utloper?dager=30",
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{snart_liste}");
    assert_eq!(snart_liste.as_array().unwrap().len(), 1);
    let (_, ingen) = call(
        &app,
        "GET",
        "/api/dokumenter/utloper?dager=10",
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert!(ingen.as_array().unwrap().is_empty());

    // Endre og slette.
    let (s, endret) = call(
        &app,
        "PUT",
        &format!("/api/dokumenter/{did}"),
        Some(&admin),
        Some(o),
        Some(json!({ "title": "El-kontroll Lia", "category": "El-kontroll", "valid_until": null })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{endret}");
    assert!(endret["object_id"].is_null());

    // En annen organisasjon ser ikke dokumentet.
    let (o2, _) = org(&pool, "Annen", "annen@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    let (s, _, _, _) = get_bytes(&app, &format!("/api/dokumenter/{did}"), &annen, o2).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/dokumenter/{did}"),
        Some(&annen),
        Some(o2),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Rapporten for stedet har dokumentene med.
    let (s, ct, _, _) = get_bytes(
        &app,
        &format!("/api/steder/{sid}/rapport?fra=2026-01-01&til=2026-12-31"),
        &admin,
        o,
    )
    .await;
    assert_eq!((s, ct.as_str()), (StatusCode::OK, "application/pdf"));

    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/dokumenter/{did}"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, liste) = call(
        &app,
        "GET",
        &format!("/api/steder/{sid}/dokumenter"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(liste.as_array().unwrap().len(), 1);
}
