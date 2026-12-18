//! Verdi på «I dag»: det som er gjort i perioden, og kontrollrapportene på tvers av steder.

mod common;

use axum::http::StatusCode;
use common::{app, call, login, member, org};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

async fn runde(pool: &PgPool, o: Uuid, sted: Uuid, enheter: i32) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO control_rounds (id, organization_id, site_id, started_at, finished_at) VALUES ($1, $2, $3, now() - interval '1 hour', now())")
        .bind(id)
        .bind(o)
        .bind(sted)
        .execute(pool)
        .await
        .unwrap();
    for i in 0..enheter {
        let oid: Uuid =
            sqlx::query_scalar("INSERT INTO objects (organization_id, site_id, name) VALUES ($1, $2, $3) RETURNING id")
                .bind(o)
                .bind(sted)
                .bind(format!("Slokker {i}"))
                .fetch_one(pool)
                .await
                .unwrap();
        sqlx::query("INSERT INTO object_checks (id, organization_id, round_id, object_id, ok, checked_at) VALUES ($1, $2, $3, $4, true, now())")
            .bind(Uuid::new_v4())
            .bind(o)
            .bind(id)
            .bind(oid)
            .execute(pool)
            .await
            .unwrap();
    }
    id
}

#[sqlx::test]
async fn verdi_og_rapporter(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    let (annen, _) = org(&pool, "Annen", "annen@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let annen_admin = login(&app, "annen@test.no").await;

    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Lia borettslag", "kind": "naering", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    let sid: Uuid = sted["id"].as_str().unwrap().parse().unwrap();
    runde(&pool, o, sid, 3).await;
    sqlx::query("INSERT INTO deviations (id, organization_id, title, status, closed_at) VALUES ($1, $2, 'Lekker', 'lukket', now())")
        .bind(Uuid::new_v4())
        .bind(o)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO time_entries (organization_id, user_id, started_at, ended_at, status) VALUES ($1, $2, now() - interval '2 hours', now() - interval '30 minutes', 'godkjent')")
        .bind(o)
        .bind(admin_id)
        .execute(&pool)
        .await
        .unwrap();

    let (s, v) = call(&app, "GET", "/api/verdi", Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    assert_eq!(v["controls_done"], 1);
    assert_eq!(v["units_checked"], 3);
    assert_eq!(v["deviations_closed"], 1);
    assert_eq!(v["hours_approved"], 1.5);
    assert_eq!(v["hours_waiting"], 0.0);

    let (s, r) = call(&app, "GET", "/api/kontrollrapporter", Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r.as_array().unwrap().len(), 1);
    assert_eq!(r[0]["site_name"], "Lia borettslag");
    assert_eq!(r[0]["checked"], 3);

    // En annen organisasjon ser ingenting av dette, og feltarbeidere får ikke tallene.
    let (_, v) = call(&app, "GET", "/api/verdi", Some(&annen_admin), Some(annen), None).await;
    assert_eq!(v["controls_done"], 0);
    assert_eq!(v["hours_approved"], 0.0);
    let (_, r) = call(
        &app,
        "GET",
        "/api/kontrollrapporter",
        Some(&annen_admin),
        Some(annen),
        None,
    )
    .await;
    assert!(r.as_array().unwrap().is_empty());
    let (s, _) = call(&app, "GET", "/api/verdi", Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(&app, "GET", "/api/kontrollrapporter", Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
}
