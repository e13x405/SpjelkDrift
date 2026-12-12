//! Avtaledokumenter: lage avtale-PDF, laste opp egen PDF, laste ned og slette, med kundeskille.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, get_bytes, login, member, org, post_bytes};
use serde_json::json;

#[sqlx::test]
async fn lag_og_last_opp_avtale(pool: sqlx::PgPool) {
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

    let (_, kunde) = call(
        &app,
        "POST",
        "/api/kunder",
        Some(&leder),
        o,
        Some(
            json!({ "name": "Borettslaget Lia", "kind": "bedrift", "customer_number": "10042",
                     "address": "Liaveien 1, 1234 Lia", "email": "styret@lia.no" }),
        ),
    )
    .await;
    for (navn, typ) in [("Parkering nord", "parkering"), ("Innkjørsel", "privat")] {
        call(
            &app,
            "POST",
            "/api/steder",
            Some(&leder),
            o,
            Some(json!({ "name": navn, "kind": typ, "lat": 59.9, "lon": 10.7, "customer_id": kunde["id"] })),
        )
        .await;
    }
    let (_, avtale) = call(
        &app,
        "POST",
        "/api/sesongdrift/avtaler",
        Some(&leder),
        o,
        Some(
            json!({ "customer_id": kunde["id"], "name": "Vinter 2026/27", "valid_from": "2026-11-01",
                     "valid_to": "2027-04-30", "lines": [
            { "kind": "fastpris", "amount_ore": 1_500_000 },
            { "kind": "per_tur", "amount_ore": 45_000, "after_visits": 20, "note": "Ved snøfall over 5 cm" }
        ] }),
        ),
    )
    .await;
    let base = format!("/api/sesongdrift/avtaler/{}", avtale["id"].as_str().unwrap());

    // Lag avtale-PDF
    let (s, generert) = call(&app, "POST", &format!("{base}/lag-avtale"), Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::OK, "{generert}");
    assert_eq!(generert["kind"], "generert");
    assert_eq!(generert["filename"], "Avtale Borettslaget Lia - Vinter 2026_27.pdf");
    let fil = format!("/api/filer/{}", generert["id"].as_str().unwrap());
    let (s, ct, cd, pdf) = get_bytes(&app, &fil, &leder, org_a).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(cd.starts_with("attachment;"), "{cd}");
    assert!(pdf.starts_with(b"%PDF-"));
    assert_eq!(generert["size_bytes"], pdf.len());

    // Last opp egen avtale (her: den genererte), og avvis noe som ikke er PDF.
    let (s, opplastet) = post_bytes(
        &app,
        &format!("{base}/dokumenter?navn=Signert%20avtale.pdf"),
        &leder,
        org_a,
        "application/pdf",
        pdf.clone(),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{opplastet}");
    assert_eq!(opplastet["kind"], "opplastet");
    assert_eq!(opplastet["created_by_name"], "Test");
    let (s, _) = post_bytes(
        &app,
        &format!("{base}/dokumenter?navn=x.pdf"),
        &leder,
        org_a,
        "application/pdf",
        b"ikke en pdf".to_vec(),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _) = post_bytes(
        &app,
        &format!("{base}/dokumenter?navn=x.png"),
        &leder,
        org_a,
        "image/png",
        pdf.clone(),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let (_, liste) = call(&app, "GET", &format!("{base}/dokumenter"), Some(&leder), o, None).await;
    assert_eq!(liste.as_array().unwrap().len(), 2);

    // Feltarbeideren og en annen organisasjon får ikke tilgang.
    let (s, _) = call(&app, "GET", &format!("{base}/dokumenter"), Some(&ole), o, None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _, _, _) = get_bytes(&app, &fil, &ole, org_a).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _, _, _) = get_bytes(&app, &fil, &b, org_b).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(&app, "GET", &format!("{base}/dokumenter"), Some(&b), Some(org_b), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = post_bytes(
        &app,
        &format!("{base}/dokumenter?navn=inn.pdf"),
        &b,
        org_b,
        "application/pdf",
        pdf.clone(),
    )
    .await;
    assert_eq!(
        s,
        StatusCode::NOT_FOUND,
        "kan ikke laste opp på en annen organisasjons avtale"
    );
    let (s, _) = call(&app, "DELETE", &fil, Some(&b), Some(org_b), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Slett
    let (s, _) = call(&app, "DELETE", &fil, Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, liste) = call(&app, "GET", &format!("{base}/dokumenter"), Some(&leder), o, None).await;
    assert_eq!(liste.as_array().unwrap().len(), 1);

    let logg: Vec<String> =
        sqlx::query_scalar("SELECT action FROM audit_log WHERE organization_id = $1 AND entity = 'file' ORDER BY id")
            .bind(org_a)
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(logg, vec!["file.create", "file.create", "file.delete"]);
}
