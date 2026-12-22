//! Tid per sted: satt for hånd eller typisk fra ferdige besøk, og summen på ruta.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, org};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test]
async fn typisk_tid_er_median_av_ferdige_besok_og_ruta_summerer(pool: PgPool) {
    let (o, user) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let t = login(&app, "admin@test.no").await;

    let ny = |navn: &str, plan: serde_json::Value| {
        let app = app.clone();
        let t = t.clone();
        let navn = navn.to_string();
        async move {
            let (s, r) = call(
                &app,
                "POST",
                "/api/steder",
                Some(&t),
                Some(o),
                Some(json!({ "name": navn, "kind": "parkering", "lat": 59.9, "lon": 10.7, "plan_minutes": plan })),
            )
            .await;
            assert_eq!(s, StatusCode::OK, "{r}");
            r
        }
    };
    let a = ny("Stor parkering", json!(null)).await;
    let b = ny("Gårdsplass", json!(45)).await;
    let c = ny("Ny vei", json!(null)).await;
    let a_id: Uuid = a["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(b["plan_minutes"], 45);

    // Tre ferdige besøk (10, 20 og 30 min), ett for kort (10 s) og ett hoppet over.
    for (i, (min, status)) in [
        (10, "ferdig"),
        (20, "ferdig"),
        (30, "ferdig"),
        (0, "ferdig"),
        (15, "hoppet_over"),
    ]
    .into_iter()
    .enumerate()
    {
        let trip = Uuid::new_v4();
        let start = chrono::Utc::now() - chrono::Duration::days(10 - i as i64);
        sqlx::query("INSERT INTO trips (id, organization_id, user_id, started_at) VALUES ($1, $2, $3, $4)")
            .bind(trip)
            .bind(o)
            .bind(user)
            .bind(start)
            .execute(&pool)
            .await
            .unwrap();
        let slutt = if min == 0 {
            start + chrono::Duration::seconds(10)
        } else {
            start + chrono::Duration::minutes(min)
        };
        sqlx::query(
            "INSERT INTO site_visits (organization_id, trip_id, site_id, arrived_at, left_at, status, status_at) VALUES ($1, $2, $3, $4, $5, $6, $5)",
        )
        .bind(o)
        .bind(trip)
        .bind(a_id)
        .bind(start)
        .bind(slutt)
        .bind(status)
        .execute(&pool)
        .await
        .unwrap();
    }

    let (_, steder) = call(&app, "GET", "/api/steder", Some(&t), Some(o), None).await;
    let finn = |navn: &str| {
        steder
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["name"] == navn)
            .unwrap()
            .clone()
    };
    assert_eq!(finn("Stor parkering")["typical_minutes"], 20);
    assert_eq!(finn("Stor parkering")["visits_counted"], 3);
    assert_eq!(finn("Gårdsplass")["typical_minutes"], json!(null));
    // Sist brøytet er det nyeste besøket som ikke ble hoppet over: den fjerde turen, for sju dager siden.
    let sist: chrono::DateTime<chrono::Utc> = finn("Stor parkering")["last_done_at"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    assert_eq!((chrono::Utc::now() - sist).num_hours() / 24, 6);
    assert_eq!(finn("Gårdsplass")["last_done_at"], json!(null));
    assert_eq!(finn("Ny vei")["visits_counted"], 0);

    // Ruta summerer stedets egen tid, ellers typisk tid. Stedet uten tid teller ikke med.
    let (s, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&t),
        Some(o),
        Some(json!({ "name": "Rode", "site_ids": [a["id"], b["id"], c["id"]] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{rute}");
    assert_eq!(rute["estimate"]["minutes"], 65);
    assert_eq!(rute["estimate"]["sites_with_time"], 2);
    assert_eq!(rute["estimate"]["sites_total"], 3);

    // Ugyldig tid avvises, og tom tid fjerner den.
    let url = format!("/api/steder/{}", b["id"].as_str().unwrap());
    let kropp = |m: serde_json::Value| json!({ "name": "Gårdsplass", "kind": "parkering", "lat": 59.9, "lon": 10.7, "plan_minutes": m });
    let (s, _) = call(&app, "PUT", &url, Some(&t), Some(o), Some(kropp(json!(0)))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, r) = call(&app, "PUT", &url, Some(&t), Some(o), Some(kropp(json!(null)))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["plan_minutes"], json!(null));
}
