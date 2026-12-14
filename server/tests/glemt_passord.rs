//! «Glemt passord?»: lenke på e-post, samme svar uansett om kontoen finnes.
//! Egen testfil fordi e-postoppsettet er globalt for testprosessen.

mod common;

use axum::http::StatusCode;
use common::{app, call, member, org};
use serde_json::{Value, json};
use sqlx::PgPool;

async fn epost_i_ko(pool: &PgPool) -> Vec<Value> {
    sqlx::query_scalar("SELECT payload FROM jobs WHERE kind = 'epost' ORDER BY id")
        .fetch_all(pool)
        .await
        .unwrap()
}

#[sqlx::test]
async fn glemt_passord_paa_epost(pool: PgPool) {
    spjelkdrift_server::epost::init(spjelkdrift_server::epost::EpostConfig {
        // Sendes aldri i testen; jobbkøen kjøres ikke.
        smtp_url: Some("smtp://127.0.0.1:9".into()),
        from: Some("SpjelkDrift <ikke-svar@spjelkdrift.no>".into()),
        app_url: Some("https://app.test".into()),
    });
    let app = app(pool.clone());
    let (o, _) = org(&pool, "A", "a@test.no").await;
    let (o2, _) = org(&pool, "B", "b@test.no").await;
    // Kari er med i to bedrifter. Hun beviser selv at e-posten er hennes, så det går fint.
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    sqlx::query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'feltarbeider')")
        .bind(o2)
        .bind(kari)
        .execute(&pool)
        .await
        .unwrap();

    let glemt = |email: &str| json!({ "email": email });
    let (s, ukjent) = call(
        &app,
        "POST",
        "/api/auth/glemt-passord",
        None,
        None,
        Some(glemt("finnes@ikke.no")),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (s, kjent) = call(
        &app,
        "POST",
        "/api/auth/glemt-passord",
        None,
        None,
        Some(glemt("KARI@test.no")),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ukjent, kjent, "samme svar uansett");
    assert_eq!(kjent["email_enabled"], true);

    let ko = epost_i_ko(&pool).await;
    assert_eq!(ko.len(), 1);
    assert_eq!(ko[0]["to"], "kari@test.no");
    let body = ko[0]["body"].as_str().unwrap();
    let start = body.find("https://app.test/nytt-passord/").unwrap() + "https://app.test/nytt-passord/".len();
    let token: String = body[start..]
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();

    let lenke = format!("/api/nytt-passord/{token}");
    let (s, info) = call(&app, "GET", &lenke, None, None, None).await;
    assert_eq!(s, StatusCode::OK, "{info}");
    assert_eq!(info["name"], "Kari");
    let (s, inn) = call(
        &app,
        "POST",
        &lenke,
        None,
        None,
        Some(json!({ "password": "et-nytt-langt-passord" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{inn}");
    let (s, _) = call(
        &app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": "kari@test.no", "password": "et-nytt-langt-passord" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    // Lenken virker bare én gang.
    let (s, _) = call(&app, "GET", &lenke, None, None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Høyst tre e-poster i timen per konto.
    for _ in 0..4 {
        call(
            &app,
            "POST",
            "/api/auth/glemt-passord",
            None,
            None,
            Some(glemt("kari@test.no")),
        )
        .await;
    }
    assert_eq!(epost_i_ko(&pool).await.len(), 3);
}
