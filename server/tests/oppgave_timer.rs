//! Oppgaver gir timer: tiden fra «Start» til «Ferdig» blir en timeføring.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::{app, call, enable, login, member, org};
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test]
async fn ferdig_oppgave_gir_timer(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;

    let ny = |title: &str| json!({ "title": title });
    let (_, a) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(ny("Rens sluk")),
    )
    .await;
    let id = a["id"].as_str().unwrap();
    let start = Utc::now() - Duration::minutes(45);
    // Startet uten dekning for 45 minutter siden.
    let (s, t) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{id}/start"),
        Some(&kari),
        Some(o),
        Some(json!({ "started_at": start })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{t}");
    // Uten timer-modulen: ingen timer.
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{id}/ferdig"),
        Some(&kari),
        Some(o),
        Some(json!({})),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM time_entries")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);

    enable(&pool, o, &["timer"]).await;
    let (_, b) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(ny("Skift lyspære")),
    )
    .await;
    let id = b["id"].as_str().unwrap();
    // Start uten body virker som før (nå).
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{id}/start"),
        Some(&kari),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    sqlx::query("UPDATE tasks SET started_at = now() - interval '30 minutes' WHERE id = $1::uuid")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    for _ in 0..2 {
        // Sendt to ganger fra telefonen: fortsatt bare én timeføring.
        let (s, _) = call(
            &app,
            "POST",
            &format!("/api/oppgaver/{id}/ferdig"),
            Some(&kari),
            Some(o),
            Some(json!({})),
        )
        .await;
        assert_eq!(s, StatusCode::OK);
    }
    let (s, timer) = call(&app, "GET", "/api/timer", Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{timer}");
    let timer = timer.as_array().unwrap();
    assert_eq!(timer.len(), 1);
    assert_eq!(timer[0]["task_title"], "Skift lyspære");
    assert_eq!(timer[0]["status"], "lagret");
    assert!((29..=31).contains(&timer[0]["minutes"].as_i64().unwrap()));

    // Rett til ferdig uten start: ingen timer.
    let (_, c) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(ny("Sjekk lys")),
    )
    .await;
    let id = c["id"].as_str().unwrap();
    call(
        &app,
        "POST",
        &format!("/api/oppgaver/{id}/ferdig"),
        Some(&kari),
        Some(o),
        Some(json!({})),
    )
    .await;
    let (_, timer) = call(&app, "GET", "/api/timer", Some(&admin), Some(o), None).await;
    assert_eq!(timer.as_array().unwrap().len(), 1);
}
