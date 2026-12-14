//! Varsler i appen: alt som sendes som push, lagres også per bruker.

mod common;

use axum::http::StatusCode;
use common::{app, call, login, member, org};
use serde_json::json;
use uuid::Uuid;

#[sqlx::test]
async fn push_lagres_som_varsel_i_appen(pool: sqlx::PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let ole_id = member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let (annen, annen_admin) = org(&pool, "Annen", "annen@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let ole = login(&app, "ole@test.no").await;
    let fremmed = login(&app, "annen@test.no").await;

    let (s, oppgave) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Skift lyspære", "assigned_to": ole_id })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{oppgave}");

    let (s, v) = call(&app, "GET", "/api/varsler", Some(&ole), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(v["unread"], 1);
    assert_eq!(v["items"][0]["title"], "Ny oppgave");
    assert_eq!(v["items"][0]["body"], "Skift lyspære");
    assert_eq!(
        v["items"][0]["path"],
        format!("/oppgave/{}", oppgave["id"].as_str().unwrap())
    );
    assert_eq!(v["items"][0]["read"], false);
    let (_, v) = call(&app, "GET", "/api/varsler", Some(&admin), Some(o), None).await;
    assert_eq!(v["unread"], 0, "lederen fikk ikke varselet");

    // Påminnelser fra SQL-funksjonene går også via jobbkøen. En bruker som ikke er medlem hoppes over.
    sqlx::query("INSERT INTO jobs (organization_id, kind, payload) VALUES ($1, 'push', $2)")
        .bind(o)
        .bind(json!({ "user_ids": [ole_id, annen_admin], "title": "Påminnelse", "body": "Før timer", "path": null }))
        .execute(&pool)
        .await
        .unwrap();
    let (_, v) = call(&app, "GET", "/api/varsler", Some(&ole), Some(o), None).await;
    assert_eq!(v["unread"], 2);
    assert_eq!(v["items"][0]["title"], "Påminnelse");
    let (_, v) = call(&app, "GET", "/api/varsler", Some(&fremmed), Some(annen), None).await;
    assert_eq!(v["unread"], 0, "ikke medlem, ingen varsel");

    // Merk ett som lest, så resten.
    let id = Uuid::new_v4();
    let (_, v) = call(&app, "GET", "/api/varsler", Some(&ole), Some(o), None).await;
    let forste = v["items"][0]["id"].as_str().unwrap().to_string();
    let (s, _) = call(
        &app,
        "POST",
        "/api/varsler/lest",
        Some(&ole),
        Some(o),
        Some(json!({ "ids": [forste, id] })),
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, v) = call(&app, "GET", "/api/varsler", Some(&ole), Some(o), None).await;
    assert_eq!(v["unread"], 1);
    assert_eq!(v["items"][0]["read"], true);
    let (s, _) = call(&app, "POST", "/api/varsler/lest", Some(&ole), Some(o), Some(json!({}))).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, v) = call(&app, "GET", "/api/varsler", Some(&ole), Some(o), None).await;
    assert_eq!(v["unread"], 0);

    // RLS: den andre organisasjonen ser ingen rader.
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE spjelkdrift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SELECT set_config('app.org_id', $1, true)")
        .bind(annen.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM notifications")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(n, 0);
    drop(tx);

    // Rydding.
    sqlx::query("UPDATE notifications SET created_at = now() - interval '100 days'")
        .execute(&pool)
        .await
        .unwrap();
    let ryddet: i64 = sqlx::query_scalar("SELECT rydd_varsler(90)")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(ryddet, 2);
}
