//! Felles hjelpere for integrasjonstestene.
#![allow(dead_code)]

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

pub fn app(pool: PgPool) -> Router {
    app_med_web(pool, None)
}

/// Serveren med en ferdig bygget web-app i mappen `dist`.
pub fn app_med_web(pool: PgPool, dist: Option<std::path::PathBuf>) -> Router {
    // Testene skal ikke hente kartfliser fra nettet.
    let mut cfg = TestCli::parse_from(["test", "--cookie-secure", "false", "--kart-flis-url", ""]).cfg;
    cfg.web_dist = dist;
    router(AppState {
        pool,
        cfg: Arc::new(cfg),
    })
}

pub async fn call(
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

pub async fn org(pool: &PgPool, name: &str, email: &str) -> (Uuid, Uuid) {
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

pub async fn login(app: &Router, email: &str) -> String {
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

/// Lager en bruker med rolle i organisasjonen. Passordet er «passord123».
pub async fn member(pool: &PgPool, org: Uuid, email: &str, name: &str, role: &str) -> Uuid {
    let hash = spjelkdrift_server::auth::hash_password("passord123").unwrap();
    let id: Uuid =
        sqlx::query_scalar("INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id")
            .bind(email)
            .bind(name)
            .bind(hash)
            .fetch_one(pool)
            .await
            .unwrap();
    sqlx::query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, $3)")
        .bind(org)
        .bind(id)
        .bind(role)
        .execute(pool)
        .await
        .unwrap();
    id
}

pub async fn enable(pool: &PgPool, org: Uuid, modules: &[&str]) {
    for m in modules {
        sqlx::query("INSERT INTO organization_modules (organization_id, module, enabled) VALUES ($1, $2, true)")
            .bind(org)
            .bind(m)
            .execute(pool)
            .await
            .unwrap();
    }
}

/// Som `call`, men gir svaret som tekst med content-type. Til CSV og andre filer.
pub async fn get_text(app: &Router, uri: &str, token: &str, org: Uuid) -> (StatusCode, String, String) {
    let req = Request::builder()
        .uri(uri)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header("x-org-id", org.to_string())
        .body(Body::empty())
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let content_type = res
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (status, content_type, String::from_utf8(bytes.to_vec()).unwrap())
}

/// Sender rå bytes (f.eks. en PDF) og gir svaret som JSON.
pub async fn post_bytes(
    app: &Router,
    uri: &str,
    token: &str,
    org: Uuid,
    content_type: &str,
    body: Vec<u8>,
) -> (StatusCode, Value) {
    send_bytes(app, "POST", uri, token, org, content_type, body).await
}

/// Som [`post_bytes`], med valgfri metode (f.eks. PUT).
pub async fn send_bytes(
    app: &Router,
    method: &str,
    uri: &str,
    token: &str,
    org: Uuid,
    content_type: &str,
    body: Vec<u8>,
) -> (StatusCode, Value) {
    let req = Request::builder()
        .method(method)
        .uri(uri)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header("x-org-id", org.to_string())
        .header(header::CONTENT_TYPE, content_type)
        .body(Body::from(body))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

/// Henter rå bytes, med content-type og content-disposition.
pub async fn get_bytes(app: &Router, uri: &str, token: &str, org: Uuid) -> (StatusCode, String, String, Vec<u8>) {
    let req = Request::builder()
        .uri(uri)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header("x-org-id", org.to_string())
        .body(Body::empty())
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let h = |n| {
        res.headers()
            .get(n)
            .and_then(|v: &header::HeaderValue| v.to_str().ok())
            .unwrap_or_default()
            .to_string()
    };
    let (ct, cd) = (h(header::CONTENT_TYPE), h(header::CONTENT_DISPOSITION));
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (status, ct, cd, bytes.to_vec())
}

/// Henter rå bytes uten innlogging (offentlige lenker).
pub async fn get_public_bytes(app: &Router, uri: &str) -> (StatusCode, String, Vec<u8>) {
    let req = Request::builder().uri(uri).body(Body::empty()).unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let ct = res
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (status, ct, bytes.to_vec())
}
