//! Fakturagrunnlag fra turer og godkjente timer, som JSON og CSV.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, DurationRound, Utc};
use common::{app, call, enable, get_text, login, member, org};
use serde_json::json;
use uuid::Uuid;

#[sqlx::test]
async fn fakturagrunnlag_fra_tur_og_timer(pool: sqlx::PgPool) {
    let (org_a, _) = org(&pool, "Brøyting AS", "leder@test.no").await;
    let (org_b, _) = org(&pool, "Annen AS", "b@test.no").await;
    enable(&pool, org_a, &["sesongdrift", "timer"]).await;
    enable(&pool, org_b, &["sesongdrift"]).await;
    member(&pool, org_a, "ole@test.no", "Ole", "feltarbeider").await;
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let ole = login(&app, "ole@test.no").await;
    let b = login(&app, "b@test.no").await;
    let o = Some(org_a);

    let (s, kunde) = call(
        &app,
        "POST",
        "/api/kunder",
        Some(&leder),
        o,
        Some(json!({ "name": "Coop Lia", "kind": "bedrift", "customer_number": "10042" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{kunde}");
    let (s, _) = call(
        &app,
        "POST",
        "/api/kunder",
        Some(&leder),
        o,
        Some(json!({ "name": "Dobbel", "kind": "bedrift", "customer_number": "10042" })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT, "kundenummeret er unikt");

    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&leder),
        o,
        Some(
            json!({ "name": "Coop Lia, parkering", "kind": "parkering", "lat": 59.9, "lon": 10.7,
                     "customer_id": kunde["id"] }),
        ),
    )
    .await;
    // En periode fra i går til i morgen (UTC), så testen tåler at norsk dato er en annen enn UTC-datoen.
    let i_gaar = Utc::now().date_naive() - Duration::days(1);
    let i_morgen = Utc::now().date_naive() + Duration::days(1);
    call(
        &app,
        "POST",
        "/api/sesongdrift/avtaler",
        Some(&leder),
        o,
        Some(
            json!({ "customer_id": kunde["id"], "name": "Vinter", "valid_from": i_gaar.to_string(), "lines": [
            { "kind": "fastpris", "amount_ore": 1_000_000 },
            { "kind": "per_tur", "amount_ore": 50_000 },
            { "kind": "per_time", "amount_ore": 120_000 }
        ] }),
        ),
    )
    .await;

    // Én tur innom stedet, med timer som godkjennes.
    let start = (Utc::now() - Duration::minutes(40))
        .duration_trunc(Duration::minutes(1))
        .unwrap();
    let tur = Uuid::new_v4();
    call(
        &app,
        "POST",
        "/api/sesongdrift/turer",
        Some(&ole),
        o,
        Some(json!({ "id": tur, "started_at": start.to_rfc3339() })),
    )
    .await;
    let t = |m: i64| (start + Duration::minutes(m)).to_rfc3339();
    call(
        &app,
        "POST",
        &format!("/api/sesongdrift/turer/{tur}/punkter"),
        Some(&ole),
        o,
        Some(json!({ "points": (5..=20).map(|m| json!({ "t": t(m), "lat": 59.9, "lon": 10.7 })).collect::<Vec<_>>() })),
    )
    .await;
    call(
        &app,
        "POST",
        &format!("/api/sesongdrift/turer/{tur}/avslutt"),
        Some(&ole),
        o,
        Some(json!({ "ended_at": t(30) })),
    )
    .await;
    // Sjåføren markerte ikke stedet. Bilen sto der, så det sies fra om, og telles først når lederen har svart.
    let periode = format!("fra={i_gaar}&til={i_morgen}");
    let url = format!("/api/sesongdrift/fakturagrunnlag?{periode}");
    let (_, grunnlag) = call(&app, "GET", &url, Some(&leder), o, None).await;
    assert_eq!(grunnlag["total_ore"], 1_000_000, "{grunnlag}");
    assert!(
        grunnlag["warnings"][0].as_str().unwrap().contains("bør sjekkes"),
        "{grunnlag}"
    );
    let sted_id = sted["id"].as_str().unwrap();
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/sesongdrift/turer/{tur}/steder/{sted_id}/avklar"),
        Some(&leder),
        o,
        Some(json!({ "done": true })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (s, timer) = call(
        &app,
        "POST",
        &format!("/api/sesongdrift/turer/{tur}/timer"),
        Some(&ole),
        o,
        Some(json!({ "lines": [{ "site_id": sted["id"], "start": t(0), "end": t(30) }] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{timer}");

    // Før godkjenning: fastpris og turen, men ikke timene.
    let (s, grunnlag) = call(&app, "GET", &url, Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::OK, "{grunnlag}");
    assert_eq!(grunnlag["lines"].as_array().unwrap().len(), 2, "{grunnlag}");
    assert!(
        grunnlag["warnings"][0].as_str().unwrap().contains("ikke godkjent"),
        "{grunnlag}"
    );

    let id = timer[0]["id"].as_str().unwrap();
    call(
        &app,
        "POST",
        &format!("/api/timer/{id}/godkjenn"),
        Some(&leder),
        o,
        None,
    )
    .await;
    let (_, grunnlag) = call(&app, "GET", &url, Some(&leder), o, None).await;
    let linjer = grunnlag["lines"].as_array().unwrap();
    assert_eq!(linjer.len(), 3, "{grunnlag}");
    assert_eq!(linjer[0]["kind"], "fastpris");
    assert_eq!(linjer[0]["customer_number"], "10042");
    assert_eq!(linjer[1]["kind"], "per_tur");
    assert_eq!(linjer[1]["quantity"], 1.0);
    assert_eq!(linjer[2]["kind"], "per_time");
    assert_eq!(linjer[2]["quantity"], 0.5);
    assert_eq!(linjer[2]["amount_ore"], 60_000);
    assert_eq!(grunnlag["total_ore"], 1_000_000 + 50_000 + 60_000);
    assert_eq!(grunnlag["warnings"], json!([]));

    let (s, typ, csv) = get_text(
        &app,
        &format!("/api/sesongdrift/fakturagrunnlag.csv?{periode}"),
        &leder,
        org_a,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{csv}");
    assert!(typ.starts_with("text/csv"));
    assert_eq!(csv.lines().count(), 4);
    assert!(
        csv.contains("10042;Coop Lia;Vinter;;per_time;Vinter, per time;0,5;timer;1200,00;600,00;"),
        "{csv}"
    );

    // Samme grunnlag som PDF til regnskapsføreren.
    let (s, typ, _, pdf) = common::get_bytes(
        &app,
        &format!("/api/sesongdrift/fakturagrunnlag.pdf?{periode}"),
        &leder,
        org_a,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert!(typ.starts_with("application/pdf"));
    assert!(pdf.starts_with(b"%PDF"));
    let (s, _, _, _) = common::get_bytes(
        &app,
        &format!("/api/sesongdrift/fakturagrunnlag.pdf?{periode}"),
        &ole,
        org_a,
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Bare driftsleder, og ingenting lekker til en annen organisasjon.
    let (s, _) = call(&app, "GET", &url, Some(&ole), o, None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, annen) = call(&app, "GET", &url, Some(&b), Some(org_b), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(annen["lines"], json!([]));
    let (s, _) = call(
        &app,
        "GET",
        "/api/sesongdrift/fakturagrunnlag?fra=2026-12-31&til=2026-12-01",
        Some(&leder),
        o,
        None,
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}
