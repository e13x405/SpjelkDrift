//! Frivillig grunn når sjåføren hopper over et sted.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, org, send_bytes};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test]
async fn grunn_er_frivillig_og_folger_statusen(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    let a = app(pool.clone());
    let t = login(&a, "admin@test.no").await;
    let send = async |method: &str, url: &str, body: Value| call(&a, method, url, Some(&t), Some(o), Some(body)).await;
    let (s, sted) = send(
        "POST",
        "/api/steder",
        json!({ "name": "Skolen", "kind": "vei", "lat": 59.9, "lon": 10.7 }),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{sted}");
    let tur = Uuid::new_v4();
    let (s, r) = send(
        "POST",
        "/api/sesongdrift/turer",
        json!({ "id": tur, "started_at": chrono::Utc::now() }),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");

    let url = format!("/api/sesongdrift/turer/{tur}/steder/{}", sted["id"].as_str().unwrap());
    for (body, status, reason) in [
        (json!({ "status": "hoppet_over" }), "hoppet_over", Value::Null),
        (
            json!({ "status": "hoppet_over", "reason": "bil_i_veien" }),
            "hoppet_over",
            json!("bil_i_veien"),
        ),
        // Grunnen forsvinner når stedet likevel blir ferdig, også om appen skulle sende den med.
        (
            json!({ "status": "ferdig", "reason": "bil_i_veien" }),
            "ferdig",
            Value::Null,
        ),
        (json!({ "status": null }), "venter", Value::Null),
    ] {
        let (s, r) = send("PUT", &url, body).await;
        assert_eq!(s, StatusCode::OK, "{r}");
        assert_eq!((&r["status"], &r["skip_reason"]), (&json!(status), &reason));
    }
    let tull = json!({ "status": "hoppet_over", "reason": "tull" })
        .to_string()
        .into_bytes();
    let (s, _) = send_bytes(&a, "PUT", &url, &t, o, "application/json", tull).await;
    assert!(s.is_client_error());
}
