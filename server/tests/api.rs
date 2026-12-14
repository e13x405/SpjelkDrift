//! Ende-til-ende-tester mot en ekte PostgreSQL. `sqlx::test` lager en ny database per test
//! og kjører migrasjonene. Krever DATABASE_URL til en bruker som kan lage databaser.

mod common;

use axum::http::StatusCode;
use common::{app, call, login, org};
use serde_json::{Value, json};
use spjelkdrift_server::db::scoped_tx;
use sqlx::PgPool;
use uuid::Uuid;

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

#[sqlx::test]
async fn bytte_passord_logger_ut_andre_okter(pool: PgPool) {
    let app = app(pool.clone());
    let _ = org(&pool, "A", "a@test.no").await;
    let denne = login(&app, "a@test.no").await;
    let annen = login(&app, "a@test.no").await;

    let (s, _) = call(
        &app,
        "PUT",
        "/api/me/passord",
        Some(&denne),
        None,
        Some(json!({ "current": "feil-passord", "new": "nytt-passord-123" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "feil nåværende passord skal avvises");
    let (s, _) = call(
        &app,
        "PUT",
        "/api/me/passord",
        Some(&denne),
        None,
        Some(json!({ "current": "passord123", "new": "kort" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "for kort passord skal avvises");

    let (s, b) = call(
        &app,
        "PUT",
        "/api/me/passord",
        Some(&denne),
        None,
        Some(json!({ "current": "passord123", "new": "nytt-passord-123" })),
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT, "{b}");

    let (s, _) = call(&app, "GET", "/api/me", Some(&denne), None, None).await;
    assert_eq!(s, StatusCode::OK, "økta som byttet passord beholdes");
    let (s, _) = call(&app, "GET", "/api/me", Some(&annen), None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED, "andre økter logges ut");

    let (s, _) = call(
        &app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": "a@test.no", "password": "passord123" })),
    )
    .await;
    assert_eq!(s, StatusCode::UNAUTHORIZED, "det gamle passordet virker ikke lenger");
    let (s, _) = call(
        &app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": "a@test.no", "password": "nytt-passord-123" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
}

#[sqlx::test]
async fn innlogging_sperres_etter_mange_feil(pool: PgPool) {
    org(&pool, "Gjett", "gjett@test.no").await;
    let app = app(pool);
    let forsok = |passord: &'static str, epost: &'static str| {
        let app = app.clone();
        async move {
            call(
                &app,
                "POST",
                "/api/auth/login",
                None,
                None,
                Some(json!({ "email": epost, "password": passord })),
            )
            .await
            .0
        }
    };
    for _ in 0..10 {
        assert_eq!(forsok("feil-passord", "Gjett@test.no").await, StatusCode::UNAUTHORIZED);
    }
    // Sperret i et kvarter, også med riktig passord.
    assert_eq!(
        forsok("passord123", "gjett@test.no").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    // Andre kontoer merker ingenting.
    assert_eq!(
        forsok("feil-passord", "ukjent-gjett@test.no").await,
        StatusCode::UNAUTHORIZED
    );
}

#[sqlx::test]
async fn slett_egen_konto(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Slett", "sjef@test.no").await;
    let ole_id = common::member(&pool, o, "ole-slett@test.no", "Ole", "feltarbeider").await;
    let app = app(pool.clone());
    let sjef = login(&app, "sjef@test.no").await;
    let ole = login(&app, "ole-slett@test.no").await;
    // Noe Ole har registrert, som skal bli stående.
    let (s, oppgave) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&sjef),
        Some(o),
        Some(json!({ "title": "Sjekk sluk", "assigned_to": ole_id })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    let (s, _) = call(
        &app,
        "POST",
        "/api/me/slett",
        Some(&ole),
        None,
        Some(json!({ "password": "feil" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Eneste administrator kan ikke slette seg.
    let (s, b) = call(
        &app,
        "POST",
        "/api/me/slett",
        Some(&sjef),
        None,
        Some(json!({ "password": "passord123" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert!(
        b["message"].as_str().unwrap_or_default().contains("administrator"),
        "{b}"
    );

    let (s, _) = call(
        &app,
        "POST",
        "/api/me/slett",
        Some(&ole),
        None,
        Some(json!({ "password": "passord123" })),
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = call(&app, "GET", "/api/me", Some(&ole), None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED, "økten er borte");
    let (s, _) = call(
        &app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": "ole-slett@test.no", "password": "passord123" })),
    )
    .await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (navn, epost): (String, String) = sqlx::query_as("SELECT name, email::text FROM users WHERE id = $1")
        .bind(ole_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(navn, "Slettet bruker");
    assert!(!epost.contains("ole"));
    let medlem: i64 = sqlx::query_scalar("SELECT count(*) FROM memberships WHERE user_id = $1")
        .bind(ole_id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(medlem, 0);
    // Oppgaven står, og hendelsen er i bedriftens endringslogg.
    let (s, _) = call(
        &app,
        "GET",
        &format!("/api/oppgaver/{}", oppgave["id"].as_str().unwrap()),
        Some(&sjef),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let logget: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM audit_log WHERE organization_id = $1 AND action = 'user.delete_self' AND user_id = $2",
    )
    .bind(o)
    .bind(ole_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(logget, 1);
    let _ = admin_id;
}
