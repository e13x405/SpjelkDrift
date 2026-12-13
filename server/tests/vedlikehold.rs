//! Vedlikeholdsplan: tiltak, oppgave fra tiltak, PDF og tilgang.

mod common;

use axum::http::StatusCode;
use chrono::{Datelike, Utc};
use common::{app, call, enable, get_bytes, login, member, org};
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test]
async fn vedlikeholdsplan(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let kari_id = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "styret@test.no", "Styret", "leser").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let leser = login(&app, "styret@test.no").await;
    let year = Utc::now().year();

    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Lia borettslag", "kind": "naering", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    let sid = sted["id"].as_str().unwrap();
    let nytt = json!({ "site_id": sid, "title": "Male fasade", "planned_year": year + 1,
                       "estimated_cost_ore": 25_000_000, "priority": 2 });

    // Modulen må være på.
    let (s, _) = call(
        &app,
        "POST",
        "/api/vedlikehold",
        Some(&admin),
        Some(o),
        Some(nytt.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    enable(&pool, o, &["vedlikehold"]).await;

    let (s, fasade) = call(&app, "POST", "/api/vedlikehold", Some(&admin), Some(o), Some(nytt)).await;
    assert_eq!(s, StatusCode::OK, "{fasade}");
    assert_eq!(fasade["status"], "planlagt");
    let (s, tak) = call(
        &app,
        "POST",
        "/api/vedlikehold",
        Some(&admin),
        Some(o),
        Some(json!({ "site_id": sid, "title": "Rens takrenner", "planned_year": year, "priority": 1 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{tak}");
    let (s, _) = call(
        &app,
        "POST",
        "/api/vedlikehold",
        Some(&admin),
        Some(o),
        Some(json!({ "site_id": sid, "title": "Feil", "planned_year": year, "priority": 7 })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Leser (styret) ser planen, feltarbeider ikke.
    let (s, liste) = call(&app, "GET", "/api/vedlikehold", Some(&leser), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(liste.as_array().unwrap().len(), 2);
    assert_eq!(liste[0]["title"], "Rens takrenner", "sortert på år");
    let (s, _) = call(&app, "GET", "/api/vedlikehold", Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/vedlikehold/{}", tak["id"].as_str().unwrap()),
        Some(&leser),
        Some(o),
        Some(json!({ "site_id": sid, "title": "x", "planned_year": year })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Tiltak blir oppgave, og oppgaven utført gjør tiltaket utført.
    let uri = format!("/api/vedlikehold/{}/oppgave", tak["id"].as_str().unwrap());
    let (s, m) = call(
        &app,
        "POST",
        &uri,
        Some(&admin),
        Some(o),
        Some(json!({ "assigned_to": kari_id })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{m}");
    let task_id = m["task_id"].as_str().unwrap().to_string();
    let (s, _) = call(&app, "POST", &uri, Some(&admin), Some(o), Some(json!({}))).await;
    assert_eq!(s, StatusCode::CONFLICT);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{task_id}/ferdig"),
        Some(&kari),
        Some(o),
        Some(json!({})),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (_, liste) = call(&app, "GET", "/api/vedlikehold", Some(&admin), Some(o), None).await;
    assert_eq!(liste[0]["status"], "utfort");
    assert!(liste[0]["done_on"].is_string());

    // PDF.
    let (s, ct, _, data) = get_bytes(&app, &format!("/api/steder/{sid}/vedlikeholdsplan"), &leser, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(data.starts_with(b"%PDF"));

    // En annen organisasjon ser ingenting.
    let (o2, _) = org(&pool, "Annen", "annen@test.no").await;
    enable(&pool, o2, &["vedlikehold"]).await;
    let annen = login(&app, "annen@test.no").await;
    let (_, liste) = call(&app, "GET", "/api/vedlikehold", Some(&annen), Some(o2), None).await;
    assert!(liste.as_array().unwrap().is_empty());
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/vedlikehold/{}", fasade["id"].as_str().unwrap()),
        Some(&annen),
        Some(o2),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/vedlikehold/{}", fasade["id"].as_str().unwrap()),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
}
