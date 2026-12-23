//! Passnøkler: legge til, logge inn, fjerne, og alt som ikke skal slippe inn. `Enhet` er en liten liksom-telefon.

mod common;

use axum::{Router, http::StatusCode};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use clap::Parser;
use common::{app, call, login, member, org};
use p256::ecdsa::{Signature, SigningKey, signature::Signer};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

const ADRESSE: &str = "https://app.test.no";

#[derive(clap::Parser)]
struct Cli {
    #[command(flatten)]
    cfg: spjelkdrift_server::config::Config,
}

fn app_med(pool: &PgPool, args: &[&str]) -> Router {
    let args = [&["test", "--cookie-secure", "false"], args].concat();
    spjelkdrift_server::router(spjelkdrift_server::AppState {
        pool: pool.clone(),
        cfg: std::sync::Arc::new(Cli::parse_from(args).cfg),
    })
}

fn app_https(pool: &PgPool) -> Router {
    app_med(pool, &["--innlogging-url", ADRESSE])
}

struct Enhet {
    nokkel: SigningKey,
    cred_id: Vec<u8>,
    bruker: String,
    /// Siden enheten tror den er på.
    adresse: &'static str,
    /// Har kjent igjen personen (Face ID).
    kjent: bool,
}

impl Enhet {
    fn ny(nr: u8) -> Self {
        Enhet {
            nokkel: SigningKey::from_slice(&[nr; 32]).unwrap(),
            cred_id: vec![nr; 20],
            bruker: String::new(),
            adresse: ADRESSE,
            kjent: true,
        }
    }

    fn klientdata(&self, type_: &str, valg: &Value) -> Vec<u8> {
        json!({ "type": type_, "challenge": valg["challenge"], "origin": self.adresse, "crossOrigin": false })
            .to_string()
            .into_bytes()
    }

    fn authdata(&self, ekstra: u8) -> Vec<u8> {
        let domene = self.adresse.strip_prefix("https://").unwrap();
        let mut d = Sha256::digest(domene.as_bytes()).to_vec();
        d.push(0x01 | if self.kjent { 0x04 } else { 0 } | ekstra);
        d.extend([0, 0, 0, 0]);
        d
    }

    fn lag(&mut self, valg: &Value) -> Value {
        self.bruker = valg["user"]["id"].as_str().unwrap().to_string();
        let punkt = self.nokkel.verifying_key().to_sec1_point(false);
        let mut auth = self.authdata(0x40);
        auth.extend([0u8; 16]);
        auth.extend((self.cred_id.len() as u16).to_be_bytes());
        auth.extend(&self.cred_id);
        auth.extend([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]);
        auth.extend(punkt.x().unwrap().iter());
        auth.extend([0x22, 0x58, 0x20]);
        auth.extend(punkt.y().unwrap().iter());
        // CBOR: { fmt: "none", attStmt: {}, authData: … }
        let mut att = vec![0xa3];
        att.extend(b"\x63fmt\x64none\x67attStmt\xa0\x68authData\x58");
        att.push(auth.len() as u8);
        att.extend(auth);
        json!({
            "id": B64.encode(&self.cred_id), "rawId": B64.encode(&self.cred_id), "type": "public-key",
            "extensions": {},
            "response": {
                "attestationObject": B64.encode(att),
                "clientDataJSON": B64.encode(self.klientdata("webauthn.create", valg)),
            },
        })
    }

    fn logg_inn(&self, valg: &Value) -> Value {
        let klient = self.klientdata("webauthn.get", valg);
        let auth = self.authdata(0);
        let mut signeres = auth.clone();
        signeres.extend(Sha256::digest(&klient));
        let signatur: Signature = self.nokkel.sign(&signeres);
        json!({
            "id": B64.encode(&self.cred_id), "rawId": B64.encode(&self.cred_id), "type": "public-key",
            "extensions": {},
            "response": {
                "authenticatorData": B64.encode(auth),
                "clientDataJSON": B64.encode(klient),
                "signature": B64.encode(signatur.to_der().as_bytes()),
                "userHandle": self.bruker,
            },
        })
    }
}

async fn start(app: &Router) -> Value {
    let (s, b) = call(app, "POST", "/api/auth/passnokkel/start", None, None, None).await;
    assert_eq!(s, StatusCode::OK, "{b}");
    b
}

async fn fullfor(app: &Router, id: &Value, svar: Value) -> (StatusCode, Value) {
    let body = json!({ "id": id, "credential": svar, "client": "web" });
    call(app, "POST", "/api/auth/passnokkel", None, None, Some(body)).await
}

async fn inn(app: &Router, enhet: &Enhet) -> (StatusCode, Value) {
    let v = start(app).await;
    fullfor(app, &v["id"], enhet.logg_inn(&v["options"])).await
}

async fn legg_til(app: &Router, token: &str, enhet: &mut Enhet) -> (StatusCode, Value) {
    let (s, v) = call(
        app,
        "POST",
        "/api/me/passnokler/start",
        Some(token),
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let body = json!({ "id": v["id"], "credential": enhet.lag(&v["options"]), "name": "iPhone" });
    call(app, "POST", "/api/me/passnokler", Some(token), None, Some(body)).await
}

#[sqlx::test]
async fn legg_til_logg_inn_og_fjern(pool: PgPool) {
    let (_, user_id) = org(&pool, "Troas", "admin@test.no").await;
    let app = app_https(&pool);
    let token = login(&app, "admin@test.no").await;
    let mut enhet = Enhet::ny(1);

    // Ukjent nøkkel slipper ikke inn.
    enhet.bruker = B64.encode(user_id.as_bytes());
    let (s, b) = inn(&app, &enhet).await;
    assert_eq!(
        (s, b["code"].as_str()),
        (StatusCode::UNAUTHORIZED, Some("unknown_passkey"))
    );

    let (s, nokkel) = legg_til(&app, &token, &mut enhet).await;
    assert_eq!(s, StatusCode::OK, "{nokkel}");
    let (s, _) = legg_til(&app, &token, &mut enhet).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "samme nøkkel to ganger");

    // Tofaktor er på, men passnøkkelen er to faktorer i seg selv.
    sqlx::query("UPDATE users SET totp_secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' WHERE id = $1")
        .bind(user_id)
        .execute(&pool)
        .await
        .unwrap();
    let (s, b) = inn(&app, &enhet).await;
    assert_eq!(s, StatusCode::OK, "{b}");
    let ny_okt = b["token"].as_str().unwrap().to_string();
    let (_, me) = call(&app, "GET", "/api/me", Some(&ny_okt), None, None).await;
    assert_eq!(me["user"]["email"], "admin@test.no");

    // Samme svar kan ikke brukes en gang til.
    let v = start(&app).await;
    let svar = enhet.logg_inn(&v["options"]);
    assert_eq!(fullfor(&app, &v["id"], svar.clone()).await.0, StatusCode::OK);
    assert_eq!(fullfor(&app, &v["id"], svar.clone()).await.0, StatusCode::BAD_REQUEST);
    let v2 = start(&app).await;
    assert_eq!(fullfor(&app, &v2["id"], svar).await.0, StatusCode::UNAUTHORIZED);

    let (_, liste) = call(&app, "GET", "/api/me/passnokler", Some(&token), None, None).await;
    assert_eq!(liste[0]["name"], "iPhone");
    assert!(liste[0]["last_used_at"].is_string());

    let uri = format!("/api/me/passnokler/{}", nokkel["id"].as_str().unwrap());
    let (s, _) = call(&app, "DELETE", &uri, Some(&token), None, None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert_eq!(inn(&app, &enhet).await.0, StatusCode::UNAUTHORIZED);

    let logg: Vec<String> =
        sqlx::query_scalar("SELECT action FROM audit_log WHERE action LIKE 'user.passkey%' ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(logg, ["user.passkey_add", "user.passkey_remove"]);
}

#[sqlx::test]
async fn falske_svar_slipper_ikke_inn(pool: PgPool) {
    let (org_id, _) = org(&pool, "Troas", "admin@test.no").await;
    let kari = member(&pool, org_id, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app_https(&pool);
    let token = login(&app, "admin@test.no").await;
    let mut enhet = Enhet::ny(1);
    assert_eq!(legg_til(&app, &token, &mut enhet).await.0, StatusCode::OK);

    // Et annet nettsted som ligner, kan ikke bruke nøkkelen.
    enhet.adresse = "https://app.test.no.lureri.no";
    assert_eq!(inn(&app, &enhet).await.0, StatusCode::UNAUTHORIZED);
    enhet.adresse = ADRESSE;

    // Uten Face ID, finger eller PIN holder det ikke å ha telefonen.
    enhet.kjent = false;
    assert_eq!(inn(&app, &enhet).await.0, StatusCode::UNAUTHORIZED);
    enhet.kjent = true;

    // Min nøkkel med navnet til Kari.
    let min = std::mem::replace(&mut enhet.bruker, B64.encode(kari.as_bytes()));
    assert_eq!(inn(&app, &enhet).await.0, StatusCode::UNAUTHORIZED);
    enhet.bruker = min;

    // Riktig id, men signert med en annen nøkkel.
    let mut tyv = Enhet::ny(2);
    tyv.cred_id = enhet.cred_id.clone();
    tyv.bruker = enhet.bruker.clone();
    assert_eq!(inn(&app, &tyv).await.0, StatusCode::UNAUTHORIZED);

    assert_eq!(inn(&app, &enhet).await.0, StatusCode::OK);
    // Sperret konto.
    sqlx::query("UPDATE users SET disabled_at = now() WHERE email = 'admin@test.no'")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(inn(&app, &enhet).await.0, StatusCode::UNAUTHORIZED);
}

#[sqlx::test]
async fn andre_ser_ikke_nokkelen_og_gammel_okt_krever_passord(pool: PgPool) {
    let (org_id, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, org_id, "kari@test.no", "Kari", "administrator").await;
    let app = app_https(&pool);
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let mut enhet = Enhet::ny(1);
    let (_, nokkel) = legg_til(&app, &admin, &mut enhet).await;

    // Verken i samme bedrift eller som administrator.
    let (_, liste) = call(&app, "GET", "/api/me/passnokler", Some(&kari), None, None).await;
    assert_eq!(liste, json!([]));
    let uri = format!("/api/me/passnokler/{}", nokkel["id"].as_str().unwrap());
    let (s, _) = call(&app, "DELETE", &uri, Some(&kari), None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Kari kan ikke fullføre det admin startet.
    let start = |body: Value| call(&app, "POST", "/api/me/passnokler/start", Some(&admin), None, Some(body));
    let (_, v) = start(json!({})).await;
    let body = json!({ "id": v["id"], "credential": Enhet::ny(3).lag(&v["options"]), "name": "x" });
    let (s, _) = call(&app, "POST", "/api/me/passnokler", Some(&kari), None, Some(body)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    sqlx::query("UPDATE sessions SET created_at = now() - interval '1 hour'")
        .execute(&pool)
        .await
        .unwrap();
    let (s, b) = start(json!({})).await;
    assert_eq!(
        (s, b["code"].as_str()),
        (StatusCode::FORBIDDEN, Some("password_required"))
    );
    assert_eq!(start(json!({ "password": "feil" })).await.0, StatusCode::BAD_REQUEST);
    assert_eq!(start(json!({ "password": "passord123" })).await.0, StatusCode::OK);

    // Slettes kontoen, blir nøkkelen også borte.
    let slett = json!({ "password": "passord123" });
    let (s, b) = call(&app, "POST", "/api/me/slett", Some(&admin), None, Some(slett)).await;
    assert_eq!(s, StatusCode::NO_CONTENT, "{b}");
    let antall: i64 = sqlx::query_scalar("SELECT count(*) FROM passkeys")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(antall, 0);
}

#[sqlx::test]
async fn av_uten_https(pool: PgPool) {
    let metoder =
        async |app: &Router| call(app, "GET", "/api/auth/metoder", None, None, None).await.1["passkey_url"].clone();
    assert_eq!(metoder(&app_https(&pool)).await, ADRESSE);
    assert_eq!(metoder(&app(pool.clone())).await, Value::Null);
    for (url, svar) in [
        ("http://spjelkstation:5173", Value::Null),
        ("https://192.168.1.10", Value::Null),
        ("http://localhost:5173", json!("http://localhost:5173")),
    ] {
        assert_eq!(metoder(&app_med(&pool, &["--app-url", url])).await, svar, "{url}");
    }
    let uten = app(pool.clone());
    let (s, _) = call(&uten, "POST", "/api/auth/passnokkel/start", None, None, None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let id = Uuid::new_v4();
    let body = json!({ "id": id, "credential": {} });
    let (s, _) = call(
        &app_https(&pool),
        "POST",
        "/api/auth/passnokkel",
        None,
        None,
        Some(body),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}
