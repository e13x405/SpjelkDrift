//! Avtaler fra bedriften: logo og firmaopplysninger, egne vilkår med maler, og digital signering
//! av begge parter (bedriften innlogget, kunden via lenke), med kundeskille.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, get_bytes, get_public_bytes, login, member, org, send_bytes};
use serde_json::{Value, json};

const LOGO: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60" viewBox="0 0 200 60">
<rect width="60" height="60" rx="8" fill="#1F4E79"/><text x="70" y="40" font-size="28">Brøyt</text></svg>"##;

async fn kunde_og_avtale(app: &axum::Router, token: &str, o: uuid::Uuid, terms: &str) -> Value {
    let (_, kunde) = call(
        app,
        "POST",
        "/api/kunder",
        Some(token),
        Some(o),
        Some(json!({ "name": "Borettslaget Lia", "kind": "bedrift", "address": "Liaveien 1, 1234 Lia" })),
    )
    .await;
    let (s, avtale) = call(
        app,
        "POST",
        "/api/sesongdrift/avtaler",
        Some(token),
        Some(o),
        Some(
            json!({ "customer_id": kunde["id"], "name": "Vinter 2026/27", "valid_from": "2026-11-01",
                     "terms": terms, "lines": [{ "kind": "fastpris", "amount_ore": 1_500_000 }] }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{avtale}");
    avtale
}

#[sqlx::test]
async fn profil_logo_og_vilkar(pool: sqlx::PgPool) {
    let (org_a, _) = org(&pool, "Brøyting AS", "admin@test.no").await;
    let (org_b, _) = org(&pool, "Annen AS", "b@test.no").await;
    enable(&pool, org_a, &["sesongdrift"]).await;
    enable(&pool, org_b, &["sesongdrift"]).await;
    member(&pool, org_a, "leder@test.no", "Lise Leder", "driftsleder").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let leder = login(&app, "leder@test.no").await;
    let b = login(&app, "b@test.no").await;
    let o = Some(org_a);

    // Firmaopplysninger: bare administrator kan endre.
    let profil = json!({ "name": "Brøyting AS", "org_number": "999 888 777", "address": "Industriveien 2, 1234 Lia",
                         "phone": "99 88 77 66", "email": "post@broyting.no" });
    let (s, _) = call(&app, "PUT", "/api/org/profil", Some(&leder), o, Some(profil.clone())).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, p) = call(&app, "PUT", "/api/org/profil", Some(&admin), o, Some(profil)).await;
    assert_eq!(s, StatusCode::OK, "{p}");
    assert_eq!(p["org_number"], "999 888 777");
    assert_eq!(p["has_logo"], false);

    // Logo
    let (s, _) = send_bytes(
        &app,
        "PUT",
        "/api/org/logo",
        &admin,
        org_a,
        "image/gif",
        b"GIF89a".to_vec(),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = send_bytes(
        &app,
        "PUT",
        "/api/org/logo",
        &admin,
        org_a,
        "image/png",
        b"ikke png".to_vec(),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, p) = send_bytes(
        &app,
        "PUT",
        "/api/org/logo",
        &admin,
        org_a,
        "image/svg+xml",
        LOGO.into(),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{p}");
    assert_eq!(p["has_logo"], true);
    let (s, ct, _, data) = get_bytes(&app, "/api/org/logo", &leder, org_a).await;
    assert_eq!((s, ct.as_str()), (StatusCode::OK, "image/svg+xml"));
    assert_eq!(data, LOGO.as_bytes());
    let (s, _, _, _) = get_bytes(&app, "/api/org/logo", &b, org_b).await;
    assert_eq!(s, StatusCode::NOT_FOUND, "andre organisasjoner ser ikke logoen");

    // Vilkårsmaler
    let (_, forslag) = call(
        &app,
        "GET",
        "/api/sesongdrift/vilkarsmaler/forslag",
        Some(&leder),
        o,
        None,
    )
    .await;
    let body = forslag[0]["body"].as_str().unwrap().to_string();
    assert!(body.contains("Oppsigelse"));
    let (s, mal) = call(
        &app,
        "POST",
        "/api/sesongdrift/vilkarsmaler",
        Some(&leder),
        o,
        Some(json!({ "name": "Standard vinter", "body": body })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{mal}");
    let (s, _) = call(
        &app,
        "POST",
        "/api/sesongdrift/vilkarsmaler",
        Some(&leder),
        o,
        Some(json!({ "name": "Standard vinter", "body": "x" })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);
    let mal_uri = format!("/api/sesongdrift/vilkarsmaler/{}", mal["id"].as_str().unwrap());
    let (s, endret) = call(
        &app,
        "PUT",
        &mal_uri,
        Some(&leder),
        o,
        Some(json!({ "name": "Vinter næring", "body": body })),
    )
    .await;
    assert_eq!((s, endret["name"].as_str()), (StatusCode::OK, Some("Vinter næring")));
    let (_, liste_b) = call(
        &app,
        "GET",
        "/api/sesongdrift/vilkarsmaler",
        Some(&b),
        Some(org_b),
        None,
    )
    .await;
    assert_eq!(
        liste_b.as_array().unwrap().len(),
        0,
        "andre organisasjoner ser ikke malene"
    );
    let (s, _) = call(&app, "DELETE", &mal_uri, Some(&b), Some(org_b), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Avtale med vilkår og logo gir en gyldig PDF.
    let avtale = kunde_og_avtale(&app, &leder, org_a, &body).await;
    assert!(avtale["terms"].as_str().unwrap().contains("Tidspunkt"));
    let base = format!("/api/sesongdrift/avtaler/{}", avtale["id"].as_str().unwrap());
    let (s, doc) = call(&app, "POST", &format!("{base}/lag-avtale"), Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::OK, "{doc}");
    let (_, _, _, pdf) = get_bytes(
        &app,
        &format!("/api/filer/{}", doc["id"].as_str().unwrap()),
        &leder,
        org_a,
    )
    .await;
    assert!(pdf.starts_with(b"%PDF-"));
    if let Ok(path) = std::env::var("SPJELKDRIFT_LAGRE_PDF") {
        std::fs::write(path, &pdf).unwrap();
    }

    // Logoen kan ikke hentes eller slettes som et avtaledokument.
    let logo_id: uuid::Uuid = sqlx::query_scalar("SELECT id FROM files WHERE entity = 'organization'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let (s, _) = call(&app, "DELETE", &format!("/api/filer/{logo_id}"), Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(&app, "DELETE", "/api/org/logo", Some(&admin), o, None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, p) = call(&app, "GET", "/api/org/profil", Some(&leder), o, None).await;
    assert_eq!(p["has_logo"], false);
}

#[sqlx::test]
async fn begge_parter_signerer(pool: sqlx::PgPool) {
    let (org_a, _) = org(&pool, "Brøyting AS", "leder@test.no").await;
    let (org_b, _) = org(&pool, "Annen AS", "b@test.no").await;
    enable(&pool, org_a, &["sesongdrift"]).await;
    enable(&pool, org_b, &["sesongdrift"]).await;
    member(&pool, org_a, "ole@test.no", "Ole", "feltarbeider").await;
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let ole = login(&app, "ole@test.no").await;
    let b = login(&app, "b@test.no").await;
    let o = Some(org_a);

    let avtale = kunde_og_avtale(&app, &leder, org_a, "Brøyting innen kl. 07.00.").await;
    let base = format!("/api/sesongdrift/avtaler/{}", avtale["id"].as_str().unwrap());
    let (_, doc) = call(&app, "POST", &format!("{base}/lag-avtale"), Some(&leder), o, None).await;
    let fil = format!("/api/filer/{}", doc["id"].as_str().unwrap());

    // Bedriften signerer.
    let (s, _) = call(&app, "POST", &format!("{fil}/signer"), Some(&ole), o, Some(json!({}))).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, st) = call(
        &app,
        "POST",
        &format!("{fil}/signer"),
        Some(&leder),
        o,
        Some(json!({ "navn": "Lise Leder" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{st}");
    assert_eq!(st["signatures"][0]["party"], "leverandor");
    assert_eq!(st["signatures"][0]["signer_name"], "Lise Leder");
    assert_eq!(st["complete"], false);
    let (s, _) = call(&app, "POST", &format!("{fil}/signer"), Some(&leder), o, Some(json!({}))).await;
    assert_eq!(s, StatusCode::CONFLICT);

    // Annen organisasjon ser ingenting.
    let (s, _) = call(&app, "GET", &format!("{fil}/signering"), Some(&b), Some(org_b), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(
        &app,
        "POST",
        &format!("{fil}/signeringslenke"),
        Some(&b),
        Some(org_b),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Lenke til kunden. En ny lenke gjør den gamle ugyldig.
    let (_, gammel) = call(&app, "POST", &format!("{fil}/signeringslenke"), Some(&leder), o, None).await;
    let (s, lenke) = call(&app, "POST", &format!("{fil}/signeringslenke"), Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::OK, "{lenke}");
    let gammel = format!("/api/signering/{}", gammel["token"].as_str().unwrap());
    let (s, _) = call(&app, "GET", &gammel, None, None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let kunde_uri = format!("/api/signering/{}", lenke["token"].as_str().unwrap());
    assert_eq!(lenke["path"], format!("/signer/{}", lenke["token"].as_str().unwrap()));

    let (s, v) = call(&app, "GET", &kunde_uri, None, None, None).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    assert_eq!(v["org_name"], "Brøyting AS");
    assert_eq!(v["customer_signed"], false);
    assert!(v["signatures"][0]["ip"].is_null(), "kunden ser ikke IP-adresser");
    let (s, ct, original) = get_public_bytes(&app, &format!("{kunde_uri}/pdf")).await;
    assert_eq!((s, ct.as_str()), (StatusCode::OK, "application/pdf"));
    assert!(original.starts_with(b"%PDF-"));
    let (s, _) = call(&app, "GET", "/api/signering/feil-token", None, None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Kunden signerer.
    let (s, _) = call(
        &app,
        "POST",
        &kunde_uri,
        None,
        None,
        Some(json!({ "navn": "Kari Styre", "godtar": false })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, v) = call(
        &app,
        "POST",
        &kunde_uri,
        None,
        None,
        Some(json!({ "navn": "Kari Styre", "godtar": true })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{v}");
    assert_eq!(v["complete"], true);
    let (s, _) = call(
        &app,
        "POST",
        &kunde_uri,
        None,
        None,
        Some(json!({ "navn": "Kari Styre", "godtar": true })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);

    // Signert PDF: originalen pluss signeringsbevis.
    let (_, st) = call(&app, "GET", &format!("{fil}/signering"), Some(&leder), o, None).await;
    assert_eq!(st["complete"], true);
    assert!(st["link"].is_object());
    let signert_id = st["signed_file_id"].as_str().expect("signert fil").to_string();
    let (s, _, cd, signert) = get_bytes(&app, &format!("/api/filer/{signert_id}"), &leder, org_a).await;
    assert_eq!(s, StatusCode::OK);
    assert!(cd.contains("(signert).pdf"), "{cd}");
    assert!(signert.starts_with(b"%PDF-"));
    assert!(signert.len() > original.len());
    if let Ok(path) = std::env::var("SPJELKDRIFT_LAGRE_SIGNERT") {
        std::fs::write(path, &signert).unwrap();
    }
    let (_, _, kundens) = get_public_bytes(&app, &format!("{kunde_uri}/pdf")).await;
    assert_eq!(kundens, signert, "kunden får den signerte utgaven");
    let (_, docs) = call(&app, "GET", &format!("{base}/dokumenter"), Some(&leder), o, None).await;
    assert_eq!(docs.as_array().unwrap().len(), 2);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/filer/{signert_id}/signer"),
        Some(&leder),
        o,
        Some(json!({})),
    )
    .await;
    assert_eq!(
        s,
        StatusCode::NOT_FOUND,
        "den signerte kopien kan ikke signeres på nytt"
    );

    // Stoppet lenke virker ikke.
    let (s, _) = call(&app, "DELETE", &format!("{fil}/signeringslenke"), Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = call(&app, "GET", &kunde_uri, None, None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Endringsloggen har begge signaturene, også kundens uten innlogget bruker.
    let actions: Vec<(String, Option<uuid::Uuid>)> = sqlx::query_as(
        "SELECT action, user_id FROM audit_log WHERE organization_id = $1 AND action LIKE 'signature.%' ORDER BY id",
    )
    .bind(org_a)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(actions.len(), 2);
    assert!(actions[0].1.is_some());
    assert!(actions[1].1.is_none());
}
