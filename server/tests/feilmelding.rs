//! Feilmelding: QR-lenke per sted, offentlig skjema som blir oppgave, kvittering og plakat.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, get_bytes, login, org};
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test]
async fn melding_fra_qr_blir_oppgave_med_kvittering(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let (b, _) = org(&pool, "B", "b@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let tb = login(&app, "b@test.no").await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Lia borettslag, oppgang B", "kind": "naering", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    let sid = sted["id"].as_str().unwrap();
    let lenke_sti = format!("/api/steder/{sid}/feilmelding");

    // Modulen må være på.
    let (s, _) = call(&app, "POST", &lenke_sti, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    enable(&pool, o, &["feilmelding"]).await;
    enable(&pool, b, &["feilmelding"]).await;

    let (s, lenke) = call(&app, "POST", &lenke_sti, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{lenke}");
    let token = lenke["token"].as_str().unwrap().to_string();
    assert_eq!(token.len(), 16);
    // B kan ikke lage lenke for As sted.
    let (s, _) = call(&app, "POST", &lenke_sti, Some(&tb), Some(b), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Offentlig: stedet vises, meldingen blir en oppgave.
    let (s, sted_offentlig) = call(&app, "GET", &format!("/api/feilmelding/{token}"), None, None, None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(sted_offentlig["site_name"], "Lia borettslag, oppgang B");
    assert_eq!(sted_offentlig["org_name"], "Troas");

    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/feilmelding/{token}"),
        None,
        None,
        Some(json!({ "description": " " })),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);
    let (s, kv) = call(
        &app,
        "POST",
        &format!("/api/feilmelding/{token}"),
        None,
        None,
        Some(
            json!({ "description": "Lyset i 2. etasje er gått\nHar vært mørkt siden mandag",
                     "name": "Per", "contact": "per@example.no" }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{kv}");
    let kvittering = kv["receipt"].as_str().unwrap();

    // Roboten som fyller ut honningkrukka får en kvittering, men ingen oppgave.
    let (s, robot) = call(
        &app,
        "POST",
        &format!("/api/feilmelding/{token}"),
        None,
        None,
        Some(json!({ "description": "Kjøp billig", "nettsted": "http://spam" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    let (_, oppgaver) = call(&app, "GET", "/api/oppgaver", Some(&admin), Some(o), None).await;
    let oppgaver = oppgaver.as_array().unwrap();
    assert_eq!(oppgaver.len(), 1);
    assert_eq!(oppgaver[0]["title"], "Lyset i 2. etasje er gått");
    assert_eq!(oppgaver[0]["source"], "feilmelding");
    assert_eq!(oppgaver[0]["reporter_contact"], "per@example.no");
    assert_eq!(oppgaver[0]["site_id"], sted["id"]);

    let status_sti = format!("/api/feilmelding/kvittering/{kvittering}");
    let (s, status) = call(&app, "GET", &status_sti, None, None, None).await;
    assert_eq!(s, StatusCode::OK, "{status}");
    assert_eq!(status["status"], "apen");
    let robot_sti = format!("/api/feilmelding/kvittering/{}", robot["receipt"].as_str().unwrap());
    let (s, _) = call(&app, "GET", &robot_sti, None, None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Når oppgaven er utført, ser den som meldte det.
    let tid = oppgaver[0]["id"].as_str().unwrap();
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{tid}/ferdig"),
        Some(&admin),
        Some(o),
        Some(json!({})),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (_, status) = call(&app, "GET", &status_sti, None, None, None).await;
    assert_eq!(status["status"], "utfort");
    assert!(status["completed_at"].is_string());

    // Plakaten er en PDF.
    let (s, ct, _, pdf) = get_bytes(
        &app,
        &format!("{lenke_sti}/plakat?base=https://app.spjelkdrift.no"),
        &admin,
        o,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(pdf.starts_with(b"%PDF-"));

    // Ny lenke: den gamle plakaten slutter å virke. Avslått modul: ingen lenker virker.
    let (_, ny) = call(&app, "POST", &lenke_sti, Some(&admin), Some(o), None).await;
    let (s, _) = call(&app, "GET", &format!("/api/feilmelding/{token}"), None, None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let ny = ny["token"].as_str().unwrap();
    sqlx::query("UPDATE organization_modules SET enabled = false WHERE organization_id = $1")
        .bind(o)
        .execute(&pool)
        .await
        .unwrap();
    let (s, _) = call(&app, "GET", &format!("/api/feilmelding/{ny}"), None, None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}
