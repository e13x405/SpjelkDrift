//! Aktivitet på brøyteturen: sjåføren velger brøyting, strøing osv. og kan bytte underveis.
//! Besøk, timeforslag og fakturagrunnlag får aktiviteten som gjaldt da bilen var på stedet.

mod common;

use axum::http::StatusCode;
use chrono::{DateTime, Duration, DurationRound, Utc};
use common::{app, call, enable, login, member, org};
use serde_json::{Value, json};
use spjelkdrift_server::db::scoped_tx;
use sqlx::PgPool;
use uuid::Uuid;

fn ts(base: DateTime<Utc>, min: i64) -> String {
    (base + Duration::minutes(min)).to_rfc3339()
}

fn pt(base: DateTime<Utc>, min: i64, lat: f64, lon: f64) -> Value {
    json!({ "t": ts(base, min), "lat": lat, "lon": lon, "accuracy_m": 5.0 })
}

#[sqlx::test]
async fn bytte_til_stroing_underveis(pool: PgPool) {
    let (org_a, _) = org(&pool, "Brøyting AS", "leder@test.no").await;
    let (org_b, user_b) = org(&pool, "Andre AS", "b@test.no").await;
    enable(&pool, org_a, &["sesongdrift", "timer"]).await;
    enable(&pool, org_b, &["sesongdrift"]).await;
    member(&pool, org_a, "ole@test.no", "Ole", "feltarbeider").await;
    member(&pool, org_a, "lise@test.no", "Lise", "feltarbeider").await;
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let sjafor = login(&app, "ole@test.no").await;
    let annen = login(&app, "lise@test.no").await;
    let o = Some(org_a);

    let (_, kunde) = call(
        &app,
        "POST",
        "/api/kunder",
        Some(&leder),
        o,
        Some(json!({ "name": "Borettslaget Lia", "kind": "bedrift" })),
    )
    .await;
    let mut steder = Vec::new();
    for (navn, lon) in [("Lia nord", 10.70), ("Lia sør", 10.71)] {
        let (s, sted) = call(
            &app,
            "POST",
            "/api/steder",
            Some(&leder),
            o,
            Some(json!({ "name": navn, "kind": "parkering", "lat": 59.9, "lon": lon, "customer_id": kunde["id"] })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{sted}");
        steder.push(sted);
    }
    let (_, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&leder),
        o,
        Some(json!({ "name": "Lia", "site_ids": [steder[0]["id"], steder[1]["id"]] })),
    )
    .await;

    // Aktivitet går bare på per tur og per time.
    let (s, body) = call(
        &app,
        "POST",
        "/api/sesongdrift/avtaler",
        Some(&leder),
        o,
        Some(json!({ "customer_id": kunde["id"], "name": "Feil", "lines": [
            { "kind": "fastpris", "amount_ore": 100, "activity": "stroing" }
        ] })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{body}");
    let today = (Utc::now() + Duration::hours(1)).date_naive();
    let (s, avtale) = call(
        &app,
        "POST",
        "/api/sesongdrift/avtaler",
        Some(&leder),
        o,
        Some(
            json!({ "customer_id": kunde["id"], "name": "Vinter", "valid_from": today - Duration::days(30),
            "lines": [
                { "kind": "per_tur", "amount_ore": 50_000, "activity": "broyting" },
                { "kind": "per_tur", "amount_ore": 30_000, "activity": "stroing" }
            ] }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{avtale}");
    assert_eq!(avtale["lines"][1]["activity"], "stroing");

    // Start uten aktivitet: brøyting.
    let base = (Utc::now() - Duration::hours(2))
        .duration_trunc(Duration::minutes(1))
        .unwrap();
    let tur_id = Uuid::new_v4();
    let (s, tur) = call(
        &app,
        "POST",
        "/api/sesongdrift/turer",
        Some(&sjafor),
        o,
        Some(json!({ "id": tur_id, "started_at": ts(base, 0), "route_id": rute["id"] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{tur}");
    assert_eq!(tur["activity"], "broyting");

    let punkter = format!("/api/sesongdrift/turer/{tur_id}/punkter");
    let (s, _) = call(
        &app,
        "POST",
        &punkter,
        Some(&sjafor),
        o,
        Some(json!({ "points": [pt(base, 5, 59.9, 10.70), pt(base, 6, 59.9, 10.70)] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    // Bytt til strøing (sendt fra køen; to ganger gir samme bytte). En annen sjåfør kan ikke bytte.
    let url = format!("/api/sesongdrift/turer/{tur_id}/aktivitet");
    let bytte = json!({ "activity": "stroing", "at": ts(base, 8) });
    let (s, _) = call(&app, "POST", &url, Some(&annen), o, Some(bytte.clone())).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    for _ in 0..2 {
        let (s, tur) = call(&app, "POST", &url, Some(&sjafor), o, Some(bytte.clone())).await;
        assert_eq!(s, StatusCode::OK, "{tur}");
        assert_eq!(tur["activity"], "stroing");
    }

    let (_, res) = call(
        &app,
        "POST",
        &punkter,
        Some(&sjafor),
        o,
        Some(json!({ "points": (15..=20).map(|m| pt(base, m, 59.9, 10.71)).collect::<Vec<_>>() })),
    )
    .await;
    assert_eq!(res["stops"][0]["activities"], json!(["broyting"]));
    assert_eq!(res["stops"][1]["activities"], json!(["stroing"]));

    let (s, live) = call(&app, "GET", "/api/sesongdrift/live", Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::OK, "{live}");
    assert_eq!(live[0]["activity"], "stroing");

    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/sesongdrift/turer/{tur_id}/avslutt"),
        Some(&sjafor),
        o,
        Some(json!({ "ended_at": ts(base, 30) })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    // Timeforslag: nord 0–6 (brøyting). Kjøringen til sør regnes til sør: 6–8 brøyting, så
    // strøing 8–30 etter byttet.
    let (s, forslag) = call(
        &app,
        "GET",
        &format!("/api/sesongdrift/turer/{tur_id}/timeforslag"),
        Some(&sjafor),
        o,
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{forslag}");
    let linjer: Vec<(&str, &str, i64)> = forslag["lines"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| {
            (
                l["site_name"].as_str().unwrap(),
                l["activity"].as_str().unwrap(),
                l["minutes"].as_i64().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        linjer,
        vec![
            ("Lia nord", "broyting", 6),
            ("Lia sør", "broyting", 2),
            ("Lia sør", "stroing", 22)
        ],
        "{forslag}"
    );
    assert_eq!(forslag["total_minutes"], 30);
    assert_eq!(forslag["lines"][0]["price_label"], "Per tur (brøyting)");
    let siste = forslag["lines"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(siste["activity"], "stroing");
    assert_eq!(siste["price_label"], "Per tur (strøing)");

    // Lagre timene som foreslått: aktiviteten følger med.
    let lagre: Vec<Value> = forslag["lines"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| json!({ "site_id": l["site_id"], "start": l["start"], "end": l["end"], "activity": l["activity"] }))
        .collect();
    let (s, timer) = call(
        &app,
        "POST",
        &format!("/api/sesongdrift/turer/{tur_id}/timer"),
        Some(&sjafor),
        o,
        Some(json!({ "lines": lagre })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{timer}");
    assert_eq!(timer.as_array().unwrap().last().unwrap()["activity"], "stroing");

    // Sjåføren markerte ikke stedene. Lederen svarer at de ble kjørt, så de kan faktureres.
    for sted in res["stops"].as_array().unwrap() {
        let url = format!(
            "/api/sesongdrift/turer/{tur_id}/steder/{}/avklar",
            sted["site_id"].as_str().unwrap()
        );
        let (s, svar) = call(&app, "PUT", &url, Some(&leder), o, Some(json!({ "done": true }))).await;
        assert_eq!(s, StatusCode::OK, "{svar}");
    }

    // Fakturagrunnlag: én brøytetur (nord) og én strøtur (sør).
    let (s, grunnlag) = call(
        &app,
        "GET",
        &format!(
            "/api/sesongdrift/fakturagrunnlag?fra={}&til={}",
            today - Duration::days(1),
            today + Duration::days(1)
        ),
        Some(&leder),
        o,
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{grunnlag}");
    let beskrivelser: Vec<(&str, f64)> = grunnlag["lines"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| (l["description"].as_str().unwrap(), l["quantity"].as_f64().unwrap()))
        .collect();
    assert_eq!(
        beskrivelser,
        vec![("Vinter, brøyting per tur", 1.0), ("Vinter, strøing per tur", 1.0)],
        "{grunnlag}"
    );
    assert_eq!(grunnlag["total_ore"], 80_000);

    // Andre organisasjoner ser ikke byttene.
    let mut tx = scoped_tx(&pool, user_b, Some(org_b)).await.unwrap();
    let synlige: i64 = sqlx::query_scalar("SELECT count(*) FROM trip_activities")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(synlige, 0);
    let skriv = sqlx::query(
        "INSERT INTO trip_activities (organization_id, trip_id, started_at, activity) VALUES ($1, $2, now(), 'annet')",
    )
    .bind(org_a)
    .bind(tur_id)
    .execute(&mut *tx)
    .await;
    assert!(skriv.is_err(), "B skal ikke kunne skrive bytter i A");
}
