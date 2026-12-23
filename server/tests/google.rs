//! Innlogging med Google mot en liksom-Google: koble til, logge inn, tofaktor, og alt som ikke skal slippe inn.

mod common;

use std::sync::{Arc, Mutex};

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
    routing::post,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use clap::Parser;
use common::{app, call, login, member, org};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use spjelkdrift_server::auth::totp::{code_at_step, step_at};
use sqlx::PgPool;
use tower::ServiceExt;

#[derive(clap::Parser)]
struct Cli {
    #[command(flatten)]
    cfg: spjelkdrift_server::config::Config,
}

/// Koden er selve innholdet i id-tokenet, så testen bestemmer hva «Google» svarer.
async fn med_google(pool: &PgPool) -> (Router, Arc<Mutex<String>>) {
    let sist = Arc::new(Mutex::new(String::new()));
    let kopi = sist.clone();
    let google = Router::new().route(
        "/token",
        post(async move |kropp: String| {
            *kopi.lock().unwrap() = kropp.clone();
            let kode = felt(&format!("http://x/?{kropp}"), "code");
            axum::Json(json!({ "id_token": format!("e30.{kode}.x") }))
        }),
    );
    let lytter = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let token_url = format!("http://{}/token", lytter.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(lytter, google).await.unwrap() });
    let cfg = Cli::parse_from([
        "test",
        "--cookie-secure",
        "false",
        "--innlogging-url",
        "https://app.test.no",
        "--google-client-id",
        "vi",
        "--google-client-secret",
        "hemmelig",
        "--google-token-url",
        &token_url,
    ])
    .cfg;
    let app = spjelkdrift_server::router(spjelkdrift_server::AppState {
        pool: pool.clone(),
        cfg: Arc::new(cfg),
    });
    (app, sist)
}

fn felt(url: &str, navn: &str) -> String {
    let url = reqwest::Url::parse(url).unwrap();
    url.query_pairs().find(|(k, _)| k == navn).unwrap().1.into_owned()
}

/// Nettleseren: gir status, adressen vi sendes til, og cookiene som ble satt.
async fn hent(app: &Router, uri: &str, cookie: &str) -> (StatusCode, String, String) {
    let req = Request::get(uri)
        .header(header::COOKIE, cookie)
        .body(Body::empty())
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let til = res
        .headers()
        .get(header::LOCATION)
        .map(|v| v.to_str().unwrap().to_string());
    (res.status(), til.unwrap_or_default(), cookies(&res))
}

fn cookies(res: &axum::response::Response) -> String {
    let satt = res.headers().get_all(header::SET_COOKIE).iter();
    satt.map(|c| c.to_str().unwrap().split(';').next().unwrap())
        .filter(|c| !c.ends_with('='))
        .collect::<Vec<_>>()
        .join("; ")
}

fn svar_uri(google_url: &str, sub: &str, endre: Value) -> String {
    let mut c = json!({
        "iss": "https://accounts.google.com", "aud": "vi", "sub": sub, "email": "privat@gmail.com",
        "exp": chrono::Utc::now().timestamp() + 600, "nonce": felt(google_url, "nonce"),
    });
    c.as_object_mut().unwrap().extend(endre.as_object().unwrap().clone());
    let kode = B64.encode(c.to_string());
    format!(
        "/api/auth/google/tilbake?state={}&code={kode}",
        felt(google_url, "state")
    )
}

async fn koble(app: &Router, token: &str, sub: &str) -> String {
    let req = Request::post("/api/me/google/start")
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from("{}"))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let cookie = cookies(&res);
    let kropp = axum::body::to_bytes(res.into_body(), 10_000).await.unwrap();
    let url = serde_json::from_slice::<Value>(&kropp).unwrap()["url"]
        .as_str()
        .unwrap()
        .to_string();
    hent(app, &svar_uri(&url, sub, json!({})), &cookie).await.1
}

async fn logg_inn(app: &Router, sub: &str, endre: Value) -> (String, String) {
    let (s, url, cookie) = hent(app, "/api/auth/google/start?til=/ruter", "").await;
    assert_eq!(s, StatusCode::SEE_OTHER);
    let (_, til, cookies) = hent(app, &svar_uri(&url, sub, endre), &cookie).await;
    (til, cookies)
}

#[sqlx::test]
async fn bare_koblet_konto_slipper_inn(pool: PgPool) {
    let (org_id, user_id) = org(&pool, "Troas", "privat@gmail.com").await;
    member(&pool, org_id, "kari@test.no", "Kari", "feltarbeider").await;
    let (app, sist) = med_google(&pool).await;
    let token = login(&app, "privat@gmail.com").await;

    // Samme e-post som en konto her er ikke nok, og det lages ingen ny konto.
    let (til, cookies) = logg_inn(&app, "g-1", json!({})).await;
    assert_eq!((til.as_str(), cookies.as_str()), ("/logg-inn?google=ukjent", ""));
    let brukere: i64 = sqlx::query_scalar("SELECT count(*) FROM users")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(brukere, 2);

    assert_eq!(
        koble(&app, &token, "g-1").await,
        "/innstillinger/konto?google=koblet#sikkerhet"
    );
    let (_, st) = call(&app, "GET", "/api/me/google", Some(&token), None, None).await;
    assert_eq!(st["email"], "privat@gmail.com");

    let (til, cookies) = logg_inn(&app, "g-1", json!({})).await;
    assert_eq!(til, "/ruter");
    let okt = cookies.strip_prefix("sd_session=").unwrap();
    let (_, me) = call(&app, "GET", "/api/me", Some(okt), None, None).await;
    assert_eq!(me["user"]["id"], user_id.to_string());

    // En annen kan ikke koble til samme Google-konto, og ser ikke koblingen.
    let kari = login(&app, "kari@test.no").await;
    assert_eq!(
        koble(&app, &kari, "g-1").await,
        "/innstillinger/konto?google=opptatt#sikkerhet"
    );
    let (_, st) = call(&app, "GET", "/api/me/google", Some(&kari), None, None).await;
    assert_eq!(st["email"], Value::Null);
    let (s, _) = call(&app, "DELETE", "/api/me/google", Some(&kari), None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // PKCE: hemmeligheten vi sender til slutt, hører til det vi viste først.
    let (_, url, cookie) = hent(&app, "/api/auth/google/start", "").await;
    assert_eq!(
        felt(&url, "redirect_uri"),
        "https://app.test.no/api/auth/google/tilbake"
    );
    hent(&app, &svar_uri(&url, "g-1", json!({})), &cookie).await;
    let verifier = felt(&format!("http://x/?{}", sist.lock().unwrap()), "code_verifier");
    assert_eq!(felt(&url, "code_challenge"), B64.encode(Sha256::digest(verifier)));

    // Sperret konto, og så koblet fra.
    sqlx::query("UPDATE users SET disabled_at = now() WHERE id = $1")
        .bind(user_id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(logg_inn(&app, "g-1", json!({})).await.0, "/logg-inn?google=ukjent");
    sqlx::query("UPDATE users SET disabled_at = NULL WHERE id = $1")
        .bind(user_id)
        .execute(&pool)
        .await
        .unwrap();
    let (s, _) = call(&app, "DELETE", "/api/me/google", Some(&token), None, None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert_eq!(logg_inn(&app, "g-1", json!({})).await.0, "/logg-inn?google=ukjent");
}

#[sqlx::test]
async fn falske_svar_avvises(pool: PgPool) {
    org(&pool, "Troas", "admin@test.no").await;
    let (app, _) = med_google(&pool).await;
    let token = login(&app, "admin@test.no").await;
    koble(&app, &token, "g-1").await;

    for endre in [
        json!({ "aud": "en annen app" }),
        json!({ "iss": "https://lureri.no" }),
        json!({ "exp": 1000 }),
        json!({ "nonce": "gammel" }),
    ] {
        let (til, cookies) = logg_inn(&app, "g-1", endre.clone()).await;
        assert_eq!(
            (til.as_str(), cookies.as_str()),
            ("/logg-inn?google=feil", ""),
            "{endre}"
        );
    }

    // En lenke noen andre har startet, virker ikke i min nettleser. Og et svar virker bare én gang.
    let (_, url, cookie) = hent(&app, "/api/auth/google/start", "").await;
    let uri = svar_uri(&url, "g-1", json!({}));
    assert_eq!(hent(&app, &uri, "").await.1, "/logg-inn?google=feil");
    assert_eq!(hent(&app, &uri, "sd_google=noe-annet").await.1, "/logg-inn?google=feil");
    assert_eq!(hent(&app, &uri, &cookie).await.1, "/");
    assert_eq!(hent(&app, &uri, &cookie).await.1, "/logg-inn?google=feil");

    // Vi sender ingen videre til andre nettsteder.
    for til in ["//lureri.no", "https://lureri.no", "/%5Clureri.no"] {
        let (_, url, cookie) = hent(&app, &format!("/api/auth/google/start?til={til}"), "").await;
        assert_eq!(
            hent(&app, &svar_uri(&url, "g-1", json!({})), &cookie).await.1,
            "/",
            "{til}"
        );
    }
}

#[sqlx::test]
async fn tofaktor_gjelder_ogsaa_med_google(pool: PgPool) {
    let (_, user_id) = org(&pool, "Troas", "admin@test.no").await;
    let (app, _) = med_google(&pool).await;
    let token = login(&app, "admin@test.no").await;
    koble(&app, &token, "g-1").await;
    let secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    sqlx::query("UPDATE users SET totp_secret = $2 WHERE id = $1")
        .bind(user_id)
        .bind(secret)
        .execute(&pool)
        .await
        .unwrap();

    let (til, cookie) = logg_inn(&app, "g-1", json!({})).await;
    assert_eq!(til, "/logg-inn?google=kode&til=%2Fruter");
    assert!(!cookie.contains("sd_session"));

    let send = async |cookie: &str, kode: &str| {
        let req = Request::post("/api/auth/google/kode")
            .header(header::COOKIE, cookie)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({ "totp": kode }).to_string()))
            .unwrap();
        app.clone().oneshot(req).await.unwrap()
    };
    let kode = code_at_step(secret, step_at(chrono::Utc::now().timestamp())).unwrap();
    assert_eq!(send("", &kode).await.status(), StatusCode::BAD_REQUEST);
    assert_eq!(send(&cookie, "000000").await.status(), StatusCode::UNAUTHORIZED);
    let res = send(&cookie, &kode).await;
    assert_eq!(res.status(), StatusCode::OK);
    assert!(cookies(&res).contains("sd_session"));
    assert_eq!(
        send(&cookie, &kode).await.status(),
        StatusCode::BAD_REQUEST,
        "bare én gang"
    );
}

#[sqlx::test]
async fn av_uten_oppsett(pool: PgPool) {
    org(&pool, "Troas", "admin@test.no").await;
    let uten = app(pool.clone());
    let (_, m) = call(&uten, "GET", "/api/auth/metoder", None, None, None).await;
    assert_eq!(m["google"], false);
    assert_eq!(
        hent(&uten, "/api/auth/google/start", "").await.0,
        StatusCode::BAD_REQUEST
    );
    let (med, _) = med_google(&pool).await;
    let (_, m) = call(&med, "GET", "/api/auth/metoder", None, None, None).await;
    assert_eq!(m["google"], true);

    // Gammel økt må bekreftes med passordet før en Google-konto kobles til.
    let token = login(&med, "admin@test.no").await;
    sqlx::query("UPDATE sessions SET created_at = now() - interval '1 hour'")
        .execute(&pool)
        .await
        .unwrap();
    let (s, b) = call(
        &med,
        "POST",
        "/api/me/google/start",
        Some(&token),
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(
        (s, b["code"].as_str()),
        (StatusCode::FORBIDDEN, Some("password_required"))
    );
}
