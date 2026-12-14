//! Lønnsarter, normal arbeidsdag og lønnsart på timeføringer.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::{app, call, enable, login, member, org};
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test]
async fn lonnsarter_og_arbeidstid(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "dag@test.no", "Dag", "driftsleder").await;
    let (annen, _) = org(&pool, "Annen", "annen@test.no").await;
    enable(&pool, o, &["timer"]).await;
    enable(&pool, annen, &["timer"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let dag = login(&app, "dag@test.no").await;
    let annen_t = login(&app, "annen@test.no").await;

    // Standard: 7,5 t, ingen lønnsarter.
    let (s, w) = call(&app, "GET", "/api/org/arbeidstid", Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(w["normal_day_minutes"], 450);
    let (_, l) = call(&app, "GET", "/api/org/lonnsarter", Some(&kari), Some(o), None).await;
    assert_eq!(l, json!([]));

    let arter = json!([
        { "code": " 100 ", "name": "Ordinær", "kind": "normal" },
        { "code": "OT50", "name": "Overtid 50 %", "kind": "overtid50" },
        { "code": "BT", "name": "Brøytetillegg", "kind": "tillegg" },
    ]);
    // Bare administrator endrer.
    let put = |t: &str, body| {
        let app = app.clone();
        let t = t.to_string();
        async move { call(&app, "PUT", "/api/org/lonnsarter", Some(&t), Some(o), Some(body)).await }
    };
    assert_eq!(put(&dag, arter.clone()).await.0, StatusCode::FORBIDDEN);
    let (s, l) = put(&admin, arter.clone()).await;
    assert_eq!(s, StatusCode::OK, "{l}");
    assert_eq!(l[0]["code"], "100");
    assert_eq!(l[1]["kind"], "overtid50");
    let dobbel = json!([
        { "code": "A", "name": "En", "kind": "normal" },
        { "code": "A", "name": "To", "kind": "normal" },
    ]);
    assert_eq!(put(&admin, dobbel).await.0, StatusCode::BAD_REQUEST);
    let (s, _) = call(
        &app,
        "PUT",
        "/api/org/arbeidstid",
        Some(&admin),
        Some(o),
        Some(json!({ "normal_day_minutes": 480 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = call(
        &app,
        "PUT",
        "/api/org/arbeidstid",
        Some(&admin),
        Some(o),
        Some(json!({ "normal_day_minutes": 10 })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // En annen bedrift ser ikke lønnsartene.
    let (_, l) = call(&app, "GET", "/api/org/lonnsarter", Some(&annen_t), Some(annen), None).await;
    assert_eq!(l, json!([]));
    let (_, w) = call(&app, "GET", "/api/org/arbeidstid", Some(&annen_t), Some(annen), None).await;
    assert_eq!(w["normal_day_minutes"], 450);

    // Timer med lønnsart; ukjent kode avvises.
    let start = Utc::now() - Duration::hours(3);
    let end = Utc::now() - Duration::hours(1);
    let (s, _) = call(
        &app,
        "POST",
        "/api/timer",
        Some(&kari),
        Some(o),
        Some(json!({ "start": start, "end": end, "wage_type_code": "XX" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, t) = call(
        &app,
        "POST",
        "/api/timer",
        Some(&kari),
        Some(o),
        Some(json!({ "start": start, "end": end, "wage_type_code": "OT50" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{t}");
    assert_eq!(t["wage_type_code"], "OT50");
    let id = t["id"].as_str().unwrap();

    // PUT uten lønnsart beholder den; tom tekst fjerner den.
    let uri = format!("/api/timer/{id}");
    let (s, t) = call(
        &app,
        "PUT",
        &uri,
        Some(&kari),
        Some(o),
        Some(json!({ "start": start, "end": end, "note": "Ekstra" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{t}");
    assert_eq!(t["wage_type_code"], "OT50");
    let (_, t) = call(
        &app,
        "PUT",
        &uri,
        Some(&kari),
        Some(o),
        Some(json!({ "start": start, "end": end, "wage_type_code": "" })),
    )
    .await;
    assert!(t["wage_type_code"].is_null());

    // Lønnsarten tas bort fra lista: gamle føringer beholder koden.
    let (_, t) = call(
        &app,
        "PUT",
        &uri,
        Some(&kari),
        Some(o),
        Some(json!({ "start": start, "end": end, "wage_type_code": "BT" })),
    )
    .await;
    assert_eq!(t["wage_type_code"], "BT");
    let (s, _) = put(&admin, json!([{ "code": "100", "name": "Ordinær", "kind": "normal" }])).await;
    assert_eq!(s, StatusCode::OK);
    let (_, list) = call(&app, "GET", "/api/timer", Some(&kari), Some(o), None).await;
    assert_eq!(list[0]["wage_type_code"], "BT");
}
