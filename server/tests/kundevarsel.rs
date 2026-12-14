//! Varsel til kunden når stedet er brøytet.

mod common;

use axum::http::StatusCode;
use chrono::{DateTime, Duration, Utc};
use common::{app, call, login, member, org};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

fn pt(base: DateTime<Utc>, min: i64, lat: f64, lon: f64) -> Value {
    json!({ "t": (base + Duration::minutes(min)).to_rfc3339(), "lat": lat, "lon": lon, "accuracy_m": 5.0 })
}

async fn push_til(pool: &PgPool, user: Uuid) -> Vec<Value> {
    sqlx::query_scalar("SELECT payload FROM jobs WHERE kind = 'push' AND payload->'user_ids' ? $1::text ORDER BY id")
        .bind(user.to_string())
        .fetch_all(pool)
        .await
        .unwrap()
}

#[sqlx::test]
async fn varsel_naar_broytet(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    sqlx::query(
        "INSERT INTO organization_modules (organization_id, module, enabled) VALUES ($1, 'sesongdrift', true)
         ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true",
    )
    .bind(o)
    .execute(&pool)
    .await
    .unwrap();
    member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let ole = login(&app, "ole@test.no").await;

    let mut kunder = vec![];
    for navn in ["Lia borettslag", "Nabo"] {
        let (_, k) = call(
            &app,
            "POST",
            "/api/kunder",
            Some(&admin),
            Some(o),
            Some(json!({ "name": navn, "kind": "bedrift" })),
        )
        .await;
        kunder.push(k["id"].as_str().unwrap().parse::<Uuid>().unwrap());
    }
    assert_eq!(
        call(&app, "GET", "/api/kunder", Some(&admin), Some(o), None).await.1[0]["notify_visits"],
        false
    );
    let mut steder = vec![];
    for (navn, lon, kunde) in [
        ("Lia p-plass", 10.70, kunder[0]),
        ("Lia vei", 10.71, kunder[0]),
        ("Nabotomt", 10.72, kunder[1]),
    ] {
        let (s, sted) = call(
            &app,
            "POST",
            "/api/steder",
            Some(&admin),
            Some(o),
            Some(json!({ "name": navn, "kind": "naering", "lat": 59.9, "lon": lon, "customer_id": kunde })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{sted}");
        steder.push(sted["id"].as_str().unwrap().to_string());
    }
    // Kundens bruker (og en bruker hos naboen, som ikke har slått på varsel).
    let mut brukere = vec![];
    for (epost, kunde) in [("styret@lia.no", kunder[0]), ("nabo@test.no", kunder[1])] {
        let id = member(&pool, o, epost, "Kunde", "kunde").await;
        sqlx::query("UPDATE memberships SET customer_id = $3 WHERE organization_id = $1 AND user_id = $2")
            .bind(o)
            .bind(id)
            .bind(kunde)
            .execute(&pool)
            .await
            .unwrap();
        brukere.push(id);
    }
    let styret = login(&app, "styret@lia.no").await;
    let (_, side) = call(&app, "GET", "/api/kundeside", Some(&styret), Some(o), None).await;
    assert_eq!(side["notify_visits"], false);
    let (s, _) = call(
        &app,
        "PUT",
        "/api/kundeside/varsel",
        Some(&styret),
        Some(o),
        Some(json!({ "notify_visits": true })),
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, side) = call(&app, "GET", "/api/kundeside", Some(&styret), Some(o), None).await;
    assert_eq!(side["notify_visits"], true);
    // Bare kunder kan bruke kundesidens bryter.
    let (s, _) = call(
        &app,
        "PUT",
        "/api/kundeside/varsel",
        Some(&ole),
        Some(o),
        Some(json!({ "notify_visits": true })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Tur innom alle tre steder.
    let base = Utc::now() - Duration::hours(1);
    let tur = Uuid::new_v4();
    let (s, _) = call(
        &app,
        "POST",
        "/api/sesongdrift/turer",
        Some(&ole),
        Some(o),
        Some(json!({ "id": tur, "started_at": base.to_rfc3339() })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let punkter = json!({ "points": [
        pt(base, 1, 59.9, 10.70), pt(base, 2, 59.9, 10.70),
        pt(base, 5, 59.9, 10.71), pt(base, 6, 59.9, 10.71),
        pt(base, 9, 59.9, 10.72), pt(base, 10, 59.9, 10.72),
    ] });
    let (s, r) = call(
        &app,
        "POST",
        &format!("/api/sesongdrift/turer/{tur}/punkter"),
        Some(&ole),
        Some(o),
        Some(punkter),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert!(
        push_til(&pool, brukere[0]).await.is_empty(),
        "ingen varsel før stedet er ferdig"
    );

    // Føreren markerer p-plassen ferdig: varsel med én gang.
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/sesongdrift/turer/{tur}/steder/{}", steder[0]),
        Some(&ole),
        Some(o),
        Some(json!({ "status": "ferdig" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let p = push_til(&pool, brukere[0]).await;
    assert_eq!(p.len(), 1);
    assert_eq!(p[0]["title"], "Brøytet av Troas");
    assert!(
        p[0]["body"]
            .as_str()
            .unwrap()
            .starts_with("Lia p-plass er brøytet (ferdig kl. "),
        "{p:?}"
    );

    // Turen avsluttes: veien varsles, p-plassen ikke på nytt, naboen ikke (varsel av).
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/sesongdrift/turer/{tur}/avslutt"),
        Some(&ole),
        Some(o),
        Some(json!({ "ended_at": (base + Duration::minutes(20)).to_rfc3339() })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let p = push_til(&pool, brukere[0]).await;
    assert_eq!(p.len(), 2, "{p:?}");
    assert!(p[1]["body"].as_str().unwrap().starts_with("Lia vei er brøytet"));
    assert!(push_til(&pool, brukere[1]).await.is_empty());
}
