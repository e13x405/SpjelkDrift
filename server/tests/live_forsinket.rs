//! Live: hva som gjenstår, og om turen ligger bak vanlig tid for ruta.

mod common;

use axum::http::StatusCode;
use chrono::{DateTime, Duration, Utc};
use common::{app, call, enable, login, member, org};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

async fn tur(
    pool: &PgPool,
    o: Uuid,
    bruker: Uuid,
    rute: Uuid,
    start: DateTime<Utc>,
    slutt: Option<DateTime<Utc>>,
) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO trips (id, organization_id, user_id, route_id, started_at, ended_at) VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(id)
    .bind(o)
    .bind(bruker)
    .bind(rute)
    .bind(start)
    .bind(slutt)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO trip_activities (organization_id, trip_id, started_at, activity) VALUES ($1, $2, $3, 'broyting')",
    )
    .bind(o)
    .bind(id)
    .bind(start)
    .execute(pool)
    .await
    .unwrap();
    id
}

async fn besok(
    pool: &PgPool,
    o: Uuid,
    tur: Uuid,
    sted: Uuid,
    fra: DateTime<Utc>,
    til: DateTime<Utc>,
    status: Option<&str>,
) {
    sqlx::query(
        "INSERT INTO site_visits (organization_id, trip_id, site_id, arrived_at, left_at, status, status_at)
         VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 IS NULL THEN NULL ELSE $5 END)",
    )
    .bind(o)
    .bind(tur)
    .bind(sted)
    .bind(fra)
    .bind(til)
    .bind(status)
    .execute(pool)
    .await
    .unwrap();
}

async fn posisjon(pool: &PgPool, tur: Uuid, at: DateTime<Utc>) {
    sqlx::query("UPDATE trips SET last_position = ST_SetSRID(ST_MakePoint(10.7, 59.9), 4326), last_position_at = $2 WHERE id = $1")
        .bind(tur)
        .bind(at)
        .execute(pool)
        .await
        .unwrap();
}

#[sqlx::test]
async fn live_viser_gjenstar_og_forsinket(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    let (b, _) = org(&pool, "B", "annen@test.no").await;
    for x in [o, b] {
        enable(&pool, x, &["sesongdrift"]).await;
    }
    let per = member(&pool, o, "per@test.no", "Per", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    let mut steder: Vec<Uuid> = Vec::new();
    for navn in ["Skolen", "Coop", "Lia"] {
        let kropp = json!({ "name": navn, "kind": "vei", "lat": 59.9, "lon": 10.7, "plan_minutes": 20 });
        let (s, r) = call(&app, "POST", "/api/steder", Some(&admin), Some(o), Some(kropp)).await;
        assert_eq!(s, StatusCode::OK, "{r}");
        steder.push(r["id"].as_str().unwrap().parse().unwrap());
    }
    let kropp = json!({ "name": "Sør", "site_ids": steder });
    let (_, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&admin),
        Some(o),
        Some(kropp),
    )
    .await;
    let rute: Uuid = rute["id"].as_str().unwrap().parse().unwrap();

    let na = Utc::now();
    // Per har kjørt i 80 minutter: ett sted ferdig, ett hoppet over, ett igjen.
    let min_tur = tur(&pool, o, per, rute, na - Duration::minutes(80), None).await;
    posisjon(&pool, min_tur, na).await;
    let t = |m: i64| na - Duration::minutes(80 - m);
    besok(&pool, o, min_tur, steder[0], t(5), t(40), Some("ferdig")).await;
    besok(&pool, o, min_tur, steder[1], t(45), t(46), Some("hoppet_over")).await;

    let live = || async {
        let (s, l) = call(&app, "GET", "/api/sesongdrift/live", Some(&admin), Some(o), None).await;
        assert_eq!(s, StatusCode::OK, "{l}");
        l[0].clone()
    };

    // To tidligere turer er for lite å regne med. Den ene ble avsluttet først neste dag, det skal ikke telle.
    let mut tidligere = Vec::new();
    for dag in 1..=3 {
        if dag == 3 {
            let l = live().await;
            assert_eq!(l["typical_minutes"], Value::Null, "{l}");
            assert_eq!(l["expected_end"], Value::Null);
            assert_eq!(l["delayed"], false);
        }
        let start = na - Duration::days(dag);
        let id = tur(&pool, o, per, rute, start, Some(start + Duration::hours(20))).await;
        for (i, sted) in steder.iter().enumerate() {
            let fra = start + Duration::minutes(20 * i as i64);
            besok(&pool, o, id, *sted, fra, fra + Duration::minutes(20), Some("ferdig")).await;
        }
        tidligere.push(id);
    }

    let l = live().await;
    assert_eq!(
        (&l["done"], &l["skipped"], &l["total"]),
        (&json!(1), &json!(1), &json!(3)),
        "{l}"
    );
    assert_eq!(l["typical_minutes"], 60);
    // Ett av tre steder gjenstår, altså 20 minutter til: 100 minutter mot vanlige 60.
    assert_eq!(l["delay_minutes"], 40, "{l}");
    assert_eq!(l["delayed"], true);
    assert_eq!(l["stops"][2]["status"], "venter");

    // Bilen står på det siste stedet nå. Halve tiden der er brukt, og stedet er ikke gjort ennå.
    besok(&pool, o, min_tur, steder[2], na - Duration::minutes(10), na, None).await;
    let l = live().await;
    assert_eq!(l["stops"][2]["here"], true, "{l}");
    assert_eq!(l["done"], 1);
    assert_eq!(l["delay_minutes"], 30);

    // Uten kontakt i 20 minutter vet vi ikke hvor langt turen er kommet.
    posisjon(&pool, min_tur, na - Duration::minutes(20)).await;
    let l = live().await;
    assert_eq!(l["delay_minutes"], Value::Null, "{l}");
    assert_eq!(l["delayed"], false);

    let (_, tom) = call(&app, "GET", "/api/sesongdrift/live", Some(&annen), Some(b), None).await;
    assert_eq!(tom, json!([]));
}
