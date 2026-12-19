//! Tofaktor på Min konto: slå på med kode fra autentiseringsappen, kreve koden ved innlogging, slå av igjen.

mod common;

use axum::http::StatusCode;
use common::{app, call, login, org};
use serde_json::json;
use spjelkdrift_server::auth::totp::{code_at_step, step_at};
use sqlx::PgPool;

fn kode(secret: &str, forskyv: i64) -> String {
    code_at_step(secret, step_at(chrono::Utc::now().timestamp()) + forskyv).unwrap()
}

#[sqlx::test]
async fn tofaktor_paa_krever_kode_og_av_krever_passord_og_kode(pool: PgPool) {
    let (_, _) = org(&pool, "Troas", "admin@test.no").await;
    let app = app(pool.clone());
    let token = login(&app, "admin@test.no").await;

    let (s, st) = call(&app, "GET", "/api/me/tofaktor", Some(&token), None, None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(st["active"], false);

    let (s, oppsett) = call(&app, "POST", "/api/me/tofaktor/start", Some(&token), None, None).await;
    assert_eq!(s, StatusCode::OK, "{oppsett}");
    let secret = oppsett["secret"].as_str().unwrap().to_string();
    assert!(oppsett["qr_svg"].as_str().unwrap().starts_with("<svg"));
    assert!(oppsett["otpauth_uri"].as_str().unwrap().contains(&secret));

    // Feil kode slår ikke på noe.
    let (s, _) = call(
        &app,
        "POST",
        "/api/me/tofaktor/aktiver",
        Some(&token),
        None,
        Some(json!({ "secret": secret, "code": "000000" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (_, st) = call(&app, "GET", "/api/me/tofaktor", Some(&token), None, None).await;
    assert_eq!(st["active"], false);

    let (s, b) = call(
        &app,
        "POST",
        "/api/me/tofaktor/aktiver",
        Some(&token),
        None,
        Some(json!({ "secret": secret, "code": kode(&secret, 0) })),
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT, "{b}");
    let (_, st) = call(&app, "GET", "/api/me/tofaktor", Some(&token), None, None).await;
    assert_eq!(st["active"], true);

    // Ny innlogging krever kode.
    let innlogging = |totp: Option<String>| json!({ "email": "admin@test.no", "password": "passord123", "client": "mobil", "totp": totp });
    let (s, b) = call(&app, "POST", "/api/auth/login", None, None, Some(innlogging(None))).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    assert_eq!(b["code"], "totp_required");
    let (s, b) = call(
        &app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(innlogging(Some(kode(&secret, 1)))),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{b}");

    // Å slå av krever riktig passord og en ny kode (den som er brukt, er sperret).
    let (s, _) = call(
        &app,
        "POST",
        "/api/me/tofaktor/slett",
        Some(&token),
        None,
        Some(json!({ "password": "feil", "code": kode(&secret, 1) })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, b) = call(
        &app,
        "POST",
        "/api/me/tofaktor/slett",
        Some(&token),
        None,
        Some(json!({ "password": "passord123", "code": kode(&secret, 1) })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "samme kode to ganger: {b}");
    // Med en ny kode går det: samme kode som er brukt, er sperret, så sett tilbake siste brukte periode.
    sqlx::query("UPDATE users SET totp_last_step = totp_last_step - 5 WHERE email = 'admin@test.no'")
        .execute(&pool)
        .await
        .unwrap();
    let (s, b) = call(
        &app,
        "POST",
        "/api/me/tofaktor/slett",
        Some(&token),
        None,
        Some(json!({ "password": "passord123", "code": kode(&secret, 0) })),
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT, "{b}");
    let (_, st) = call(&app, "GET", "/api/me/tofaktor", Some(&token), None, None).await;
    assert_eq!(st["active"], false);
}
