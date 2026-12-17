//! Bygget: etasjer og antall per type, enhetene som lages av seg selv, og endringer på enhetene.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, member, org};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

fn antall(b: &Value, etasje: &str, type_id: &Value) -> i64 {
    let f = b["floors"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["name"] == etasje)
        .unwrap();
    f["counts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["type_id"] == *type_id)
        .unwrap()["count"]
        .as_i64()
        .unwrap()
}

#[sqlx::test]
async fn antall_per_etasje_lager_enheter_med_historikk(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    enable(&pool, o, &["brannvern"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Storgata Næringsgård", "kind": "naering", "lat": 60.8, "lon": 10.7 })),
    )
    .await;
    let url = format!("/api/steder/{}/bygget", sted["id"].as_str().unwrap());

    // Tomt bygg foreslår de ferdige typene for brannvern.
    let (s, tom) = call(&app, "GET", &url, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{tom}");
    assert_eq!(tom["total"], 0);
    let forslag: Vec<&str> = tom["suggestions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["key"].as_str().unwrap())
        .collect();
    assert!(
        forslag.contains(&"slange") && forslag.contains(&"slukker"),
        "{forslag:?}"
    );

    // Feltarbeider kan se, men ikke endre.
    let (s, _) = call(&app, "GET", &url, Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = call(&app, "PUT", &url, Some(&kari), Some(o), Some(json!({ "floors": [] }))).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Første lagring tar i bruk de ferdige typene, kvartalsvis.
    let (s, b) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "floors": [
            { "name": "2. etg.", "counts": [{ "library_key": "slange", "count": 3 }, { "library_key": "slukker", "count": 1 }] },
            { "name": "1. etg.", "counts": [{ "library_key": "slange", "count": 2 }] }
        ] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(b["total"], 6);
    let typer = b["types"].as_array().unwrap();
    assert_eq!(typer.len(), 2);
    let slange = typer.iter().find(|t| t["equipment_type"] == "Slange").unwrap();
    assert_eq!(slange["interval_months"], 3);
    let slange_id = slange["id"].clone();
    assert_eq!(antall(&b, "2. etg.", &slange_id), 3);
    assert_eq!(b["floors"][0]["name"], "2. etg.", "rekkefølgen brukeren skrev");
    let navn: Vec<&str> = b["units"]
        .as_array()
        .unwrap()
        .iter()
        .map(|u| u["name"].as_str().unwrap())
        .collect();
    assert!(navn.contains(&"Slange 5") && navn.contains(&"Slukker 1"), "{navn:?}");
    assert!(
        !b["suggestions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["key"] == "slange")
    );

    // Ned fra 3 til 2 slanger i 2. etg.: den sist lagt til tas ut, nye får neste nummer.
    let etasje2 = b["floors"][0]["id"].clone();
    let (s, b) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "floors": [
            { "id": etasje2, "name": "2. etasje", "counts": [{ "type_id": slange_id, "count": 2 }] },
            { "name": "1. etg.", "counts": [{ "type_id": slange_id, "count": 3 }] }
        ] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(antall(&b, "2. etasje", &slange_id), 2);
    assert_eq!(antall(&b, "1. etg.", &slange_id), 3);
    let navn: Vec<&str> = b["units"]
        .as_array()
        .unwrap()
        .iter()
        .map(|u| u["name"].as_str().unwrap())
        .collect();
    assert!(navn.contains(&"Slange 6"), "{navn:?}");

    // En etasje med utstyr kan ikke tas bort før antallet er 0.
    let (s, _) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "floors": [{ "name": "1. etg.", "counts": [] }] })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);

    // Intervallet kan endres per type.
    let (s, t) = call(
        &app,
        "PUT",
        &format!("/api/utstyrstyper/{}", slange_id.as_str().unwrap()),
        Some(&admin),
        Some(o),
        Some(json!({ "interval_months": 6 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{t}");
    assert_eq!(t["interval_months"], 6);

    // Endringer fra runden: flyttet, fjernet (og angret), finnes ikke blir avvik. Trygt å sende to ganger.
    let enhet = b["units"][0]["id"].as_str().unwrap().to_string();
    let hendelser = format!("/api/objekter/{enhet}/hendelser");
    let etasje1 = b["floors"][1]["id"].clone();
    let flytt =
        json!({ "id": Uuid::new_v4(), "kind": "flyttet", "floor_id": etasje1, "pos_x_m": 12.5, "pos_y_m": 3.0 });
    for _ in 0..2 {
        let (s, e) = call(&app, "POST", &hendelser, Some(&kari), Some(o), Some(flytt.clone())).await;
        assert_eq!(s, StatusCode::OK, "{e}");
    }
    let (_, b) = call(&app, "GET", &url, Some(&admin), Some(o), None).await;
    let u = b["units"]
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["id"] == enhet)
        .unwrap();
    assert_eq!(u["floor_id"], etasje1);
    assert_eq!(u["pos_x_m"], 12.5);

    let (s, _) = call(
        &app,
        "POST",
        &hendelser,
        Some(&kari),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "kind": "fjernet" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (_, b) = call(&app, "GET", &url, Some(&admin), Some(o), None).await;
    assert!(
        !b["units"].as_array().unwrap().iter().any(|u| u["id"] == enhet),
        "fjernet er ute av runden"
    );
    let (s, _) = call(
        &app,
        "POST",
        &hendelser,
        Some(&admin),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "kind": "gjenopprettet" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    let (s, e) = call(
        &app,
        "POST",
        &hendelser,
        Some(&kari),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "kind": "finnes_ikke", "note": "Tomt skap" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{e}");
    assert!(e["deviation_id"].is_string());
    let (_, avvik) = call(&app, "GET", "/api/avvik", Some(&admin), Some(o), None).await;
    assert_eq!(avvik.as_array().unwrap().len(), 1);

    let (s, liste) = call(&app, "GET", &hendelser, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    let typer: Vec<&str> = liste
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["kind"].as_str().unwrap())
        .collect();
    assert_eq!(
        typer,
        ["finnes_ikke", "gjenopprettet", "fjernet", "flyttet", "lagt_til"]
    );
    assert_eq!(liste[0]["created_by_name"], "Kari");
}

#[sqlx::test]
async fn bygget_er_skjult_for_andre_bedrifter(pool: PgPool) {
    let (o1, _) = org(&pool, "Troas", "a@test.no").await;
    let (o2, _) = org(&pool, "Annen", "b@test.no").await;
    enable(&pool, o1, &["brannvern"]).await;
    let app = app(pool.clone());
    let a = login(&app, "a@test.no").await;
    let b = login(&app, "b@test.no").await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&a),
        Some(o1),
        Some(json!({ "name": "Bygg", "kind": "naering", "lat": 60.8, "lon": 10.7 })),
    )
    .await;
    let url = format!("/api/steder/{}/bygget", sted["id"].as_str().unwrap());
    let (s, byg) = call(
        &app,
        "PUT",
        &url,
        Some(&a),
        Some(o1),
        Some(json!({ "floors": [{ "name": "1. etg.", "counts": [{ "library_key": "nodlys", "count": 2 }] }] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{byg}");
    let enhet = byg["units"][0]["id"].as_str().unwrap();

    let (s, _) = call(&app, "GET", &url, Some(&b), Some(o2), None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "stedet finnes ikke for den andre bedriften");
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/objekter/{enhet}/hendelser"),
        Some(&b),
        Some(o2),
        Some(json!({ "id": Uuid::new_v4(), "kind": "fjernet" })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let etasjer: i64 = sqlx::query_scalar("SELECT count(*) FROM site_floors")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(etasjer, 1);
}
