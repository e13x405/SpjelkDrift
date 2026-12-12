//! Ende-til-ende-tester mot en ekte PostgreSQL. `sqlx::test` lager en ny database per test
//! og kjører migrasjonene. Krever DATABASE_URL til en bruker som kan lage databaser.

use std::sync::Arc;

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use clap::Parser;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spjelkdrift_server::{
    AppState,
    config::Config,
    db::scoped_tx,
    orgs::{NewOrg, create_org},
    router,
};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

#[derive(Parser)]
struct TestCli {
    #[command(flatten)]
    cfg: Config,
}

fn app(pool: PgPool) -> Router {
    let cfg = TestCli::parse_from(["test", "--cookie-secure", "false"]).cfg;
    router(AppState {
        pool,
        cfg: Arc::new(cfg),
    })
}

async fn call(
    app: &Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    org: Option<Uuid>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut req = Request::builder().method(method).uri(uri);
    if let Some(t) = token {
        req = req.header(header::AUTHORIZATION, format!("Bearer {t}"));
    }
    if let Some(o) = org {
        req = req.header("x-org-id", o.to_string());
    }
    let req = match body {
        Some(b) => req
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(b.to_string())),
        None => req.body(Body::empty()),
    }
    .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let json = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap()
    };
    (status, json)
}

async fn org(pool: &PgPool, name: &str, email: &str) -> (Uuid, Uuid) {
    let c = create_org(
        pool,
        NewOrg {
            name,
            admin_email: email,
            admin_name: "Test",
            admin_password: "passord123",
        },
    )
    .await
    .unwrap();
    (c.org_id, c.user_id)
}

async fn login(app: &Router, email: &str) -> String {
    let (status, body) = call(
        app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": email, "password": "passord123", "client": "mobil" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["token"].as_str().unwrap().to_string()
}

#[sqlx::test]
async fn radnivasikkerhet_skiller_organisasjoner(pool: PgPool) {
    let (org_a, user_a) = org(&pool, "A", "a@test.no").await;
    let (org_b, _) = org(&pool, "B", "b@test.no").await;
    sqlx::query("INSERT INTO organization_modules (organization_id, module, enabled) VALUES ($1, 'timer', true), ($2, 'timer', true)")
        .bind(org_a).bind(org_b).execute(&pool).await.unwrap();

    let mut tx = scoped_tx(&pool, user_a, Some(org_a)).await.unwrap();
    let synlige: Vec<Uuid> = sqlx::query_scalar("SELECT organization_id FROM organization_modules")
        .fetch_all(&mut *tx)
        .await
        .unwrap();
    assert_eq!(synlige, vec![org_a], "A skal bare se sine egne rader, selv uten WHERE");

    let orgs: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM organizations")
        .fetch_all(&mut *tx)
        .await
        .unwrap();
    assert_eq!(orgs, vec![org_a]);

    let skriv_til_b =
        sqlx::query("INSERT INTO organization_modules (organization_id, module, enabled) VALUES ($1, 'hms', true)")
            .bind(org_b)
            .execute(&mut *tx)
            .await;
    assert!(skriv_til_b.is_err(), "A skal ikke kunne skrive i Bs organisasjon");
}

#[sqlx::test]
async fn uten_kontekst_ser_man_ingenting(pool: PgPool) {
    let (_, user_a) = org(&pool, "A", "a@test.no").await;
    let (_, _) = org(&pool, "B", "b@test.no").await;
    let mut tx = scoped_tx(&pool, Uuid::new_v4(), None).await.unwrap();
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM memberships")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(n, 0);
    drop(tx);
    let mut tx = scoped_tx(&pool, user_a, None).await.unwrap();
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM memberships")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(n, 1, "uten valgt organisasjon ser brukeren bare sine egne medlemskap");
}

#[sqlx::test]
async fn innlogging_moduler_og_endringslogg(pool: PgPool) {
    let (org_a, _) = org(&pool, "Brøyting AS", "admin@test.no").await;
    let (org_b, _) = org(&pool, "Annen AS", "annen@test.no").await;
    let app = app(pool.clone());

    let (status, body) = call(
        &app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": "admin@test.no", "password": "feil" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["code"], "bad_credentials");

    let (status, _) = call(&app, "GET", "/api/me", None, None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let token = login(&app, "ADMIN@test.no").await; // e-post skiller ikke på store og små bokstaver
    let (status, me) = call(&app, "GET", "/api/me", Some(&token), None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["organizations"].as_array().unwrap().len(), 1);
    assert_eq!(me["organizations"][0]["role"], "administrator");

    // Ikke medlem av B
    let (status, _) = call(&app, "GET", "/api/org", Some(&token), Some(org_b), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Modulen er av og sperret
    let (status, body) = call(&app, "GET", "/api/sesongdrift/status", Some(&token), Some(org_a), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["code"], "module_disabled");

    let (status, _) = call(
        &app,
        "PUT",
        "/api/org/modules/sesongdrift",
        Some(&token),
        Some(org_a),
        Some(json!({ "enabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, body) = call(&app, "GET", "/api/sesongdrift/status", Some(&token), Some(org_a), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let (_, org) = call(&app, "GET", "/api/org", Some(&token), Some(org_a), None).await;
    let på: Vec<&str> = org["modules"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["enabled"] == true)
        .map(|m| m["module"].as_str().unwrap())
        .collect();
    assert_eq!(på, vec!["sesongdrift"]);

    let logg: (String, Value, Value) =
        sqlx::query_as("SELECT action, before, after FROM audit_log WHERE organization_id = $1")
            .bind(org_a)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(logg.0, "module.set");
    assert_eq!(logg.1, json!({ "enabled": false }));
    assert_eq!(logg.2, json!({ "enabled": true }));

    let (status, _) = call(&app, "POST", "/api/auth/logout", Some(&token), None, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = call(&app, "GET", "/api/me", Some(&token), None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[sqlx::test]
async fn bare_administrator_kan_slaa_paa_moduler(pool: PgPool) {
    let (org_a, _) = org(&pool, "A", "admin@test.no").await;
    let hash = spjelkdrift_server::auth::hash_password("passord123").unwrap();
    let felt: Uuid = sqlx::query_scalar(
        "INSERT INTO users (email, name, password_hash) VALUES ('felt@test.no', 'Felt', $1) RETURNING id",
    )
    .bind(hash)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'feltarbeider')")
        .bind(org_a)
        .bind(felt)
        .execute(&pool)
        .await
        .unwrap();

    let app = app(pool);
    let token = login(&app, "felt@test.no").await;
    let (status, _) = call(
        &app,
        "PUT",
        "/api/org/modules/timer",
        Some(&token),
        Some(org_a),
        Some(json!({ "enabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[sqlx::test]
async fn jobbkoen_kjorer_og_rydder_okter(pool: PgPool) {
    let (_, user) = org(&pool, "A", "a@test.no").await;
    sqlx::query("INSERT INTO sessions (user_id, token_hash, client, expires_at) VALUES ($1, '\\x00', 'web', now() - interval '1 day')")
        .bind(user).execute(&pool).await.unwrap();
    spjelkdrift_server::jobs::enqueue(&pool, None, spjelkdrift_server::jobs::kind::CLEAN_SESSIONS, Value::Null)
        .await
        .unwrap();
    assert!(spjelkdrift_server::jobs::tick(&pool).await.unwrap());
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM sessions")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
    let done: bool = sqlx::query_scalar("SELECT done_at IS NOT NULL FROM jobs")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(done);
}
