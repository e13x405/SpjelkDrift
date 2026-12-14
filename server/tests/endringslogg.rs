//! Endringsloggen: hvem ser hva, felt som er endret, sider og skille mellom bedrifter.

mod common;

use axum::http::StatusCode;
use common::{app, call, login, member, org};
use serde_json::json;

#[sqlx::test]
async fn endringslogg(pool: sqlx::PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "leder@test.no", "Lars", "driftsleder").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let (o2, _) = org(&pool, "Andre", "annen@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let leder = login(&app, "leder@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let annen = login(&app, "annen@test.no").await;

    let sted = json!({ "name": "Lia borettslag", "kind": "naering", "lat": 59.9, "lon": 10.7 });
    let (s, body) = call(&app, "POST", "/api/steder", Some(&admin), Some(o), Some(sted)).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    let sid = body["id"].as_str().unwrap().to_string();
    let endret = json!({ "name": "Lia borettslag nord", "kind": "naering", "lat": 59.9, "lon": 10.7 });
    let (s, body) = call(
        &app,
        "PUT",
        &format!("/api/steder/{sid}"),
        Some(&admin),
        Some(o),
        Some(endret),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{body}");

    let uri = format!("/api/org/endringslogg?entity=site&entity_id={sid}");
    let (s, body) = call(&app, "GET", &uri, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    let e = body["entries"].as_array().unwrap();
    assert_eq!(e.len(), 2, "{body}");
    assert!(e[0]["id"].as_i64() > e[1]["id"].as_i64());
    assert!(
        e[0]["changed_fields"].as_array().unwrap().iter().any(|f| f == "name"),
        "{body}"
    );
    assert!(e[0]["after"].is_object());
    assert!(e[0]["user_name"].is_string());

    // Driftsleder ser feltene, men ikke innholdet.
    let (s, body) = call(&app, "GET", &uri, Some(&leder), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    let e = &body["entries"][0];
    assert!(e["after"].is_null() && e["before"].is_null());
    assert!(e["changed_fields"].as_array().unwrap().iter().any(|f| f == "name"));

    // Sider.
    let (_, side) = call(&app, "GET", &format!("{uri}&limit=1"), Some(&admin), Some(o), None).await;
    assert_eq!(side["entries"].as_array().unwrap().len(), 1);
    let neste = side["next_before"].as_i64().unwrap();
    let (_, side2) = call(
        &app,
        "GET",
        &format!("{uri}&limit=1&before={neste}"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(side2["entries"].as_array().unwrap().len(), 1);
    assert!(side2["next_before"].is_null());

    // Feltarbeider får ikke lese loggen.
    let (s, _) = call(&app, "GET", "/api/org/endringslogg", Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // En annen bedrift ser ikke våre rader.
    let (s, body) = call(&app, "GET", &uri, Some(&annen), Some(o2), None).await;
    assert_eq!(s, StatusCode::OK);
    assert!(body["entries"].as_array().unwrap().is_empty(), "{body}");
}
