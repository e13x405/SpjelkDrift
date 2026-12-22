//! Driftsdashbordet: plattform-administrator med tofaktor, leads fra nettsiden og support-tilgang.

mod common;

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use common::{app, call, enable, login, org};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spjelkdrift_server::{
    auth::totp,
    db::{anon_tx, scoped_tx},
    orgs::create_platform_admin,
};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

const EMIL: &str = "support@spjelkdrift.no";

/// Lager plattform-administratoren og logger inn med tofaktor. Gir (bruker-id, token).
async fn platform_login(app: &Router, pool: &PgPool) -> (Uuid, String) {
    let created = create_platform_admin(pool, EMIL, "SpjelkDrift support", "hemmelig-passord")
        .await
        .unwrap();
    let code = totp::code_at_step(&created.totp_secret, totp::step_at(chrono::Utc::now().timestamp())).unwrap();
    let (status, body) = call(
        app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": EMIL, "password": "hemmelig-passord", "totp": code })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    (created.user_id, body["token"].as_str().unwrap().to_string())
}

/// Som `call`, men med support-modus.
async fn call_support(
    app: &Router,
    method: &str,
    uri: &str,
    token: &str,
    org: Uuid,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut req = Request::builder()
        .method(method)
        .uri(uri)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header("x-org-id", org.to_string())
        .header("x-support-modus", "endre");
    let body = match body {
        Some(b) => {
            req = req.header(header::CONTENT_TYPE, "application/json");
            Body::from(b.to_string())
        }
        None => Body::empty(),
    };
    let res = app.clone().oneshot(req.body(body).unwrap()).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap()
        },
    )
}

#[sqlx::test]
async fn plattform_admin_krever_tofaktor(pool: PgPool) {
    let app = app(pool.clone());
    let created = create_platform_admin(&pool, EMIL, "SpjelkDrift support", "hemmelig-passord")
        .await
        .unwrap();
    let login_body = |totp: Option<&str>| Some(json!({ "email": EMIL, "password": "hemmelig-passord", "totp": totp }));

    let (status, body) = call(&app, "POST", "/api/auth/login", None, None, login_body(None)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["code"], "totp_required");

    let (status, body) = call(&app, "POST", "/api/auth/login", None, None, login_body(Some("123456"))).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["code"], "bad_totp");

    let code = totp::code_at_step(&created.totp_secret, totp::step_at(chrono::Utc::now().timestamp())).unwrap();
    let (status, body) = call(&app, "POST", "/api/auth/login", None, None, login_body(Some(&code))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let token = body["token"].as_str().unwrap().to_string();

    let (status, body) = call(&app, "POST", "/api/auth/login", None, None, login_body(Some(&code))).await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::UNAUTHORIZED, Some("bad_totp")),
        "samme kode to ganger"
    );

    let (_, me) = call(&app, "GET", "/api/me", Some(&token), None, None).await;
    assert_eq!(me["platform_admin"], true);
    let (status, _) = call(&app, "GET", "/api/plattform/leads", Some(&token), None, None).await;
    assert_eq!(status, StatusCode::OK);

    // Økten varer en arbeidsdag, ikke et halvt år som på mobilen.
    let hours: f64 = sqlx::query_scalar(
        "SELECT (extract(epoch FROM expires_at - created_at) / 3600)::float8 FROM sessions WHERE user_id = $1",
    )
    .bind(created.user_id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(hours <= 12.01, "{hours}");

    // En vanlig kundeadministrator kommer ikke inn i dashbordet.
    org(&pool, "A", "a@test.no").await;
    let kunde = login(&app, "a@test.no").await;
    let (_, me) = call(&app, "GET", "/api/me", Some(&kunde), None, None).await;
    assert_eq!(me["platform_admin"], false);
    for uri in [
        "/api/plattform/leads",
        "/api/plattform/organisasjoner",
        "/api/plattform/drift",
    ] {
        let (status, _) = call(&app, "GET", uri, Some(&kunde), None, None).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{uri}");
    }
}

#[sqlx::test]
async fn leads_fra_nettsiden(pool: PgPool) {
    let app = app(pool.clone());
    let skjema = json!({
        "navn": "Kari Brøyt", "firma": "Brøyt AS", "tlf": "912 34 567",
        "epost": "kari@broyt.no", "forere": "6–25", "msg": "Excel og lapper", "kilde": "nettside"
    });

    let (status, body) = call(&app, "POST", "/api/leads", None, None, Some(skjema.clone())).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = body["id"].as_str().unwrap().to_string();

    let (status, body) = call(
        &app,
        "POST",
        "/api/leads",
        None,
        None,
        Some(json!({ "navn": "", "firma": "X", "tlf": "12345678" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["code"], "invalid");

    let mut robot = skjema.clone();
    robot["nettsted"] = json!("http://spam.example");
    let (status, _) = call(&app, "POST", "/api/leads", None, None, Some(robot)).await;
    assert_eq!(status, StatusCode::CREATED, "roboten skal tro det gikk bra");

    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM leads")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1, "honningkrukka lagres ikke");
    let varsel: Value = sqlx::query_scalar("SELECT payload FROM jobs WHERE kind = 'varsle'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(varsel["tekst"].as_str().unwrap().contains("Brøyt AS"));
    assert!(
        !varsel.to_string().contains("912"),
        "ingen telefonnummer i push-varselet"
    );

    // Hverken nettsiden eller en kunde kan lese leads.
    let mut tx = anon_tx(&pool).await.unwrap();
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM leads")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(n, 0);
    drop(tx);
    let (org_a, user_a) = org(&pool, "A", "a@test.no").await;
    let mut tx = scoped_tx(&pool, user_a, Some(org_a)).await.unwrap();
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM leads")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(n, 0);
    drop(tx);

    // Emil følger opp.
    let (_, token) = platform_login(&app, &pool).await;
    let (_, leads) = call(&app, "GET", "/api/plattform/leads", Some(&token), None, None).await;
    assert_eq!(leads[0]["firma"], "Brøyt AS");
    assert_eq!(leads[0]["forere"], "6-25");
    assert_eq!(leads[0]["status"], "ny");

    let (status, lead) = call(
        &app,
        "PUT",
        &format!("/api/plattform/leads/{id}"),
        Some(&token),
        None,
        Some(json!({ "status": "demo_avtalt", "notat": "Demo tirsdag kl 10", "neste_oppfolging": "2026-12-15" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{lead}");
    assert_eq!(lead["status"], "demo_avtalt");
    assert_eq!(lead["neste_oppfolging"], "2026-12-15");

    let logg: Vec<String> =
        sqlx::query_scalar("SELECT action FROM audit_log WHERE organization_id IS NULL ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(logg, vec!["lead.create", "lead.update"]);
}

#[sqlx::test]
async fn support_tilgang_er_tidsbegrenset_og_logges_hos_kunden(pool: PgPool) {
    let (org_a, _) = org(&pool, "Brøyt AS", "admin@test.no").await;
    let (org_b, _) = org(&pool, "Annen AS", "b@test.no").await;
    let app = app(pool.clone());
    let kunde = login(&app, "admin@test.no").await;
    let (emil, support) = platform_login(&app, &pool).await;

    // Uten tilgang kommer supporten ikke inn.
    let (status, _) = call(&app, "GET", "/api/org", Some(&support), Some(org_a), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Kunden gir lesetilgang i 24 timer.
    let (status, body) = call(
        &app,
        "POST",
        "/api/org/support",
        Some(&kunde),
        Some(org_a),
        Some(json!({ "timer": 24 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["aktiv"]["tillat_endring"], false);

    let (status, body) = call(&app, "GET", "/api/org", Some(&support), Some(org_a), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["name"], "Brøyt AS");
    // Portkodene til kundens steder får supporten aldri, selv med tilgang.
    enable(&pool, org_a, &["sesongdrift"]).await;
    let (status, _) = call(&app, "GET", "/api/steder/portkoder", Some(&support), Some(org_a), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _) = call(&app, "GET", "/api/org", Some(&support), Some(org_b), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN, "bare organisasjonen som ga tilgang");

    // Lesing er standard, og kunden har ikke tillatt endring.
    let modul = Some(json!({ "enabled": true }));
    let (status, body) = call(
        &app,
        "PUT",
        "/api/org/modules/timer",
        Some(&support),
        Some(org_a),
        modul.clone(),
    )
    .await;
    assert_eq!(
        (status, body["code"].as_str()),
        (StatusCode::FORBIDDEN, Some("support_read_only"))
    );
    let (status, _) = call_support(&app, "PUT", "/api/org/modules/timer", &support, org_a, modul.clone()).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Supporten kan ikke gi seg selv mer tilgang.
    let (status, _) = call_support(
        &app,
        "POST",
        "/api/org/support",
        &support,
        org_a,
        Some(json!({ "timer": 168, "tillat_endring": true })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Kunden tillater endring, og supporten velger endringsmodus bevisst.
    let (status, _) = call(
        &app,
        "POST",
        "/api/org/support",
        Some(&kunde),
        Some(org_a),
        Some(json!({ "timer": 4, "tillat_endring": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = call_support(&app, "PUT", "/api/org/modules/timer", &support, org_a, modul).await;
    assert_eq!(status, StatusCode::OK, "{body}");

    // Alt står i kundens logg, med supporten som den som gjorde det.
    let logg: Vec<(String, Option<Uuid>)> =
        sqlx::query_as("SELECT action, user_id FROM audit_log WHERE organization_id = $1 ORDER BY id")
            .bind(org_a)
            .fetch_all(&pool)
            .await
            .unwrap();
    let handlinger: Vec<&str> = logg.iter().map(|(a, _)| a.as_str()).collect();
    assert!(handlinger.contains(&"support.gi"));
    assert!(handlinger.contains(&"support.les"));
    assert!(handlinger.contains(&"support.endre"));
    assert!(logg.contains(&("module.set".to_string(), Some(emil))));

    let (_, status_body) = call(&app, "GET", "/api/org/support", Some(&kunde), Some(org_a), None).await;
    assert!(
        status_body["hendelser"]
            .as_array()
            .unwrap()
            .iter()
            .any(|h| h["handling"] == "support.endre")
    );

    // Emil ser tilgangen i oversikten.
    let (_, orgs) = call(&app, "GET", "/api/plattform/organisasjoner", Some(&support), None, None).await;
    let a = orgs
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] == org_a.to_string())
        .unwrap();
    assert_eq!(a["support_kan_endre"], true);
    assert_eq!(orgs.as_array().unwrap().len(), 2);

    // Kunden trekker tilgangen, og supporten er ute med en gang.
    let (status, _) = call(&app, "DELETE", "/api/org/support", Some(&kunde), Some(org_a), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = call(&app, "GET", "/api/org", Some(&support), Some(org_a), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[sqlx::test]
async fn support_tilganger_er_skilt_mellom_organisasjoner(pool: PgPool) {
    let (org_a, user_a) = org(&pool, "A", "a@test.no").await;
    let (org_b, user_b) = org(&pool, "B", "b@test.no").await;
    sqlx::query("INSERT INTO support_grants (organization_id, granted_by, expires_at) VALUES ($1, $2, now() + interval '1 day')")
        .bind(org_a)
        .bind(user_a)
        .execute(&pool)
        .await
        .unwrap();

    let mut tx = scoped_tx(&pool, user_b, Some(org_b)).await.unwrap();
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM support_grants")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(n, 0, "B skal ikke se As support-tilganger");
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM organizations")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(n, 1, "B ser ikke andre organisasjoner selv om plattformen kan");
    drop(tx);

    // Tilgangen kan ikke vare mer enn en uke.
    let for_lang =
        sqlx::query("INSERT INTO support_grants (organization_id, expires_at) VALUES ($1, now() + interval '8 days')")
            .bind(org_a)
            .execute(&pool)
            .await;
    assert!(for_lang.is_err());
}

#[derive(clap::Parser)]
struct LokalCli {
    #[command(flatten)]
    cfg: spjelkdrift_server::config::Config,
}

#[sqlx::test]
async fn demo_uten_tofaktor_bare_lokalt(pool: PgPool) {
    use clap::Parser;
    create_platform_admin(&pool, "demo", "Demo", "demo").await.unwrap();
    let body = Some(json!({ "email": "demo", "password": "demo" }));

    // Vanlig oppsett: tofaktor kreves.
    let (status, res) = call(&app(pool.clone()), "POST", "/api/auth/login", None, None, body.clone()).await;
    assert_eq!(
        (status, res["code"].as_str()),
        (StatusCode::UNAUTHORIZED, Some("totp_required"))
    );

    // Lokalt med LOKAL_UTEN_TOFAKTOR: inn uten kode, og dashbordet virker.
    let cfg = LokalCli::parse_from(["test", "--cookie-secure", "false", "--lokal-uten-tofaktor", "true"]).cfg;
    let lokal = spjelkdrift_server::router(spjelkdrift_server::AppState {
        pool: pool.clone(),
        cfg: std::sync::Arc::new(cfg),
    });
    let (status, res) = call(&lokal, "POST", "/api/auth/login", None, None, body).await;
    assert_eq!(status, StatusCode::OK, "{res}");
    let token = res["token"].as_str().unwrap();
    let (status, _) = call(&lokal, "GET", "/api/plattform/leads", Some(token), None, None).await;
    assert_eq!(status, StatusCode::OK);
}

#[sqlx::test]
async fn driftsstatus_viser_jobbkoen(pool: PgPool) {
    let app = app(pool.clone());
    let (_, token) = platform_login(&app, &pool).await;
    sqlx::query(
        "INSERT INTO jobs (kind, payload, attempts, max_attempts, last_error) VALUES
            ('push', '{}', 5, 5, 'Expo svarte 500'), ('epost', '{}', 0, 5, NULL)",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO jobs (kind, done_at) VALUES ('push', now() - interval '1 hour')")
        .execute(&pool)
        .await
        .unwrap();
    let (s, drift) = call(&app, "GET", "/api/plattform/drift", Some(&token), None, None).await;
    assert_eq!(s, StatusCode::OK, "{drift}");
    assert_eq!(drift["jobs_waiting"], 1, "{drift}");
    assert!(drift["oldest_ready_at"].is_string());
    assert_eq!(drift["failed"][0]["dead"], true);
    assert_eq!(drift["failed"][0]["last_error"], "Expo svarte 500");
    assert_eq!(drift["done_24h"][0]["kind"], "push");
    assert!(drift["database_bytes"].as_i64().unwrap() > 0);
}

#[sqlx::test]
async fn support_tilgang_til_en_bestemt_person(pool: PgPool) {
    let (org_a, _) = org(&pool, "Brøyt AS", "admin@test.no").await;
    let app = app(pool.clone());
    let kunde = login(&app, "admin@test.no").await;
    let (emil, support) = platform_login(&app, &pool).await;
    let annen = create_platform_admin(&pool, "kollega@spjelkdrift.no", "Kollega", "hemmelig-passord")
        .await
        .unwrap();
    let code = totp::code_at_step(&annen.totp_secret, totp::step_at(chrono::Utc::now().timestamp())).unwrap();
    let (_, body) = call(
        &app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": "kollega@spjelkdrift.no", "password": "hemmelig-passord", "totp": code })),
    )
    .await;
    let kollega = body["token"].as_str().unwrap().to_string();

    // Kunden ser hvem i supporten som kan få tilgang.
    let (_, status) = call(&app, "GET", "/api/org/support", Some(&kunde), Some(org_a), None).await;
    let navn: Vec<&str> = status["personer"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["navn"].as_str().unwrap())
        .collect();
    assert_eq!(navn, vec!["Kollega", "SpjelkDrift support"]);

    // En som ikke er i supporten kan ikke velges.
    let (s, _) = call(
        &app,
        "POST",
        "/api/org/support",
        Some(&kunde),
        Some(org_a),
        Some(json!({ "timer": 4, "support_person": Uuid::new_v4() })),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);

    let (s, body) = call(
        &app,
        "POST",
        "/api/org/support",
        Some(&kunde),
        Some(org_a),
        Some(json!({ "timer": 4, "support_person": emil })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(body["aktiv"]["gitt_til"], "SpjelkDrift support");

    let (s, _) = call(&app, "GET", "/api/org", Some(&support), Some(org_a), None).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = call(&app, "GET", "/api/org", Some(&kollega), Some(org_a), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "bare personen kunden valgte");
    let (_, orgs) = call(&app, "GET", "/api/plattform/organisasjoner", Some(&kollega), None, None).await;
    let a = orgs
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["id"] == org_a.to_string())
        .unwrap();
    assert!(a["support_til"].is_null());
}
