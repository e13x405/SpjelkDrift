//! Maskiner: register, avlesning fra telefonen, service, status og tilgang.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::{app, call, enable, login, member, org};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test]
async fn maskiner(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let kari_id = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "kunde@test.no", "Kunde", "kunde").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let kunde = login(&app, "kunde@test.no").await;
    let today = Utc::now().date_naive();

    let ny = json!({ "name": "Volvo L60", "category": "Hjullaster", "reg_number": "ab 12345", "meter_unit": "timer",
                     "meter_value": 4410.0, "service_interval": 500, "last_service_meter": 4000.0,
                     "eu_control_due": today + Duration::days(20), "driver_id": kari_id });
    // Bare ledelsen legger til.
    let (s, _) = call(&app, "POST", "/api/maskiner", Some(&kari), Some(o), Some(ny.clone())).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, m) = call(&app, "POST", "/api/maskiner", Some(&admin), Some(o), Some(ny)).await;
    assert_eq!(s, StatusCode::OK, "{m}");
    assert_eq!(m["reg_number"], "AB 12345");
    assert_eq!(m["driver_name"], "Kari");
    assert_eq!(m["service_remaining"], 90.0);
    assert_eq!(m["service_status"], "ok");
    assert_eq!(m["eu_status"], "snart");
    let mid = m["id"].as_str().unwrap().to_string();

    // Kari leser av fra telefonen. Samme avlesning to ganger blir én.
    let les = json!({ "id": Uuid::new_v4(), "value": 4460.0 });
    let url = format!("/api/maskiner/{mid}/avlesning");
    let (s, m) = call(&app, "POST", &url, Some(&kari), Some(o), Some(les.clone())).await;
    assert_eq!(s, StatusCode::OK, "{m}");
    assert_eq!(m["service_status"], "snart", "40 timer igjen av 500");
    let (s, _) = call(&app, "POST", &url, Some(&kari), Some(o), Some(les)).await;
    assert_eq!(s, StatusCode::OK);
    // Telleren går ikke bakover for feltarbeidere.
    let (s, _) = call(
        &app,
        "POST",
        &url,
        Some(&kari),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "value": 100.0 })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // En gammel avlesning som kommer sent, overskriver ikke en nyere.
    let (s, m) = call(
        &app,
        "POST",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "value": 4420.0, "read_at": Utc::now() - Duration::days(3) })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(m["meter_value"], 4460.0);
    let (s, m) = call(
        &app,
        "POST",
        &url,
        Some(&kari),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "value": 4510.0 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(m["service_status"], "forfalt");

    // Service nullstiller nedtellingen.
    let (s, m) = call(
        &app,
        "POST",
        &format!("/api/maskiner/{mid}/service"),
        Some(&kari),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "note": "Olje og filter" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{m}");
    assert_eq!(m["last_service_meter"], 4510.0);
    assert_eq!(m["service_remaining"], 500.0);
    assert_eq!(m["service_status"], "ok");

    let (s, logg) = call(
        &app,
        "GET",
        &format!("/api/maskiner/{mid}/logg"),
        Some(&kari),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let logg = logg.as_array().unwrap();
    assert_eq!(logg.len(), 5, "første stand, tre avlesninger og service");
    assert_eq!(logg[0]["kind"], "service");
    assert_eq!(logg[0]["note"], "Olje og filter");

    // Kunder ser ikke maskiner.
    let (s, _) = call(&app, "GET", "/api/maskiner", Some(&kunde), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // En annen organisasjon ser ingenting.
    let (o2, _) = org(&pool, "Annen", "annen@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    let (_, liste) = call(&app, "GET", "/api/maskiner", Some(&annen), Some(o2), None).await;
    assert!(liste.as_array().unwrap().is_empty());
    let (s, _) = call(
        &app,
        "POST",
        &url,
        Some(&annen),
        Some(o2),
        Some(json!({ "id": Uuid::new_v4(), "value": 9999.0 })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM equipment_log")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 5);

    // Fjernet maskin vises ikke lenger.
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/maskiner/{mid}"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, liste) = call(&app, "GET", "/api/maskiner", Some(&admin), Some(o), None).await;
    assert!(liste.as_array().unwrap().is_empty());
}

#[sqlx::test]
async fn paminnelse_om_service_og_eu_kontroll(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    enable(&pool, o, &["mannskap"]).await;
    let kari_id = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let today = Utc::now().date_naive();
    for m in [
        json!({ "name": "Volvo L60", "meter_unit": "timer", "meter_value": 4480.0, "service_interval": 500,
                "last_service_meter": 4000.0, "driver_id": kari_id }),
        json!({ "name": "Pickup", "eu_control_due": today + Duration::days(10) }),
        json!({ "name": "Traktor", "meter_unit": "timer", "meter_value": 100.0, "service_interval": 500 }),
    ] {
        let (s, _) = call(&app, "POST", "/api/maskiner", Some(&admin), Some(o), Some(m)).await;
        assert_eq!(s, StatusCode::OK);
    }
    let n: i64 = sqlx::query_scalar("SELECT maskin_paminnelser()")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 2, "Volvo (service) og Pickup (EU), ikke traktoren");
    let volvo: serde_json::Value =
        sqlx::query_scalar("SELECT payload FROM jobs WHERE kind = 'push' AND payload->>'body' LIKE 'Volvo%'")
            .fetch_one(&pool)
            .await
            .unwrap();
    let mottakere = volvo["user_ids"].as_array().unwrap();
    assert_eq!(mottakere.len(), 2, "admin og fast fører");
    assert!(mottakere.contains(&json!(kari_id)));
    // Ikke igjen samme uke.
    let n: i64 = sqlx::query_scalar("SELECT maskin_paminnelser()")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
}
