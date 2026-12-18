//! Hurtiglenker på «I dag»: felles og egne lenker, av/på for bedriften og for den enkelte.

mod common;

use axum::http::StatusCode;
use common::{app, call, login, member, org};
use serde_json::json;

#[sqlx::test]
async fn hurtiglenker_felles_egne_og_av_pa(pool: sqlx::PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    member(&pool, o, "kunde@test.no", "Kunde", "kunde").await;
    let (annen, _) = org(&pool, "Annen", "annen@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let ole = login(&app, "ole@test.no").await;
    let kunde = login(&app, "kunde@test.no").await;
    let fremmed = login(&app, "annen@test.no").await;

    // Felles lenke: bare ledere. Egen lenke: alle ansatte. Kunder har ingen.
    let felles = json!({ "label": "SD-anlegg", "url": "https://sd.example.no", "shared": true });
    let (s, _) = call(
        &app,
        "POST",
        "/api/hurtiglenker",
        Some(&ole),
        Some(o),
        Some(felles.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(
        &app,
        "POST",
        "/api/hurtiglenker",
        Some(&kunde),
        Some(o),
        Some(json!({ "label": "x", "url": "https://x.no" })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, fl) = call(&app, "POST", "/api/hurtiglenker", Some(&admin), Some(o), Some(felles)).await;
    assert_eq!(s, StatusCode::OK);
    let (s, egen) = call(
        &app,
        "POST",
        "/api/hurtiglenker",
        Some(&ole),
        Some(o),
        Some(json!({ "label": "Min", "url": "http://min.no" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    // Adressen må være http(s).
    let (s, _) = call(
        &app,
        "POST",
        "/api/hurtiglenker",
        Some(&ole),
        Some(o),
        Some(json!({ "label": "Ond", "url": "javascript:alert(1)" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Ole ser felles og egne, admin ser bare felles (Oles egne er private).
    let (_, l) = call(&app, "GET", "/api/hurtiglenker", Some(&ole), Some(o), None).await;
    assert_eq!(l["links"].as_array().unwrap().len(), 2);
    assert_eq!(l["links"][0]["label"], "SD-anlegg");
    assert_eq!(l["can_manage"], false);
    let (_, l) = call(&app, "GET", "/api/hurtiglenker", Some(&admin), Some(o), None).await;
    assert_eq!(l["links"].as_array().unwrap().len(), 1);

    // En annen organisasjon ser ingenting og kan ikke slette.
    let (_, l) = call(&app, "GET", "/api/hurtiglenker", Some(&fremmed), Some(annen), None).await;
    assert_eq!(l["links"].as_array().unwrap().len(), 0);
    let uri = format!("/api/hurtiglenker/{}", fl["id"].as_str().unwrap());
    let (s, _) = call(&app, "DELETE", &uri, Some(&fremmed), Some(annen), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Ole kan ikke slette felles lenke, men egen. Admin kan ikke slette Oles private.
    let (s, _) = call(&app, "DELETE", &uri, Some(&ole), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let egen_uri = format!("/api/hurtiglenker/{}", egen["id"].as_str().unwrap());
    let (s, _) = call(&app, "DELETE", &egen_uri, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(&app, "DELETE", &egen_uri, Some(&ole), Some(o), None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);

    // Av for meg påvirker bare meg. Av for bedriften: bare ledere.
    let (s, l) = call(
        &app,
        "PUT",
        "/api/hurtiglenker/innstillinger",
        Some(&ole),
        Some(o),
        Some(json!({ "me_enabled": false })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(l["me_enabled"], false);
    let (_, l) = call(&app, "GET", "/api/hurtiglenker", Some(&admin), Some(o), None).await;
    assert_eq!(l["me_enabled"], true);
    let (s, _) = call(
        &app,
        "PUT",
        "/api/hurtiglenker/innstillinger",
        Some(&ole),
        Some(o),
        Some(json!({ "org_enabled": false })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, l) = call(
        &app,
        "PUT",
        "/api/hurtiglenker/innstillinger",
        Some(&admin),
        Some(o),
        Some(json!({ "org_enabled": false })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(l["org_enabled"], false);
    let (_, l) = call(&app, "GET", "/api/hurtiglenker", Some(&ole), Some(o), None).await;
    assert_eq!(l["org_enabled"], false);
    let (_, l) = call(&app, "GET", "/api/hurtiglenker", Some(&fremmed), Some(annen), None).await;
    assert_eq!(l["org_enabled"], true, "bedriften ved siden av er upåvirket");
}
