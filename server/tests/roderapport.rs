//! Brøyterapport per rode og delte lenker til kommunen.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::{app, call, get_bytes, get_public_bytes, login, member, org};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

async fn sesongdrift(pool: &PgPool, org: Uuid, on: bool) {
    sqlx::query(
        "INSERT INTO organization_modules (organization_id, module, enabled) VALUES ($1, 'sesongdrift', $2)
         ON CONFLICT (organization_id, module) DO UPDATE SET enabled = excluded.enabled",
    )
    .bind(org)
    .bind(on)
    .execute(pool)
    .await
    .unwrap();
}

#[sqlx::test]
async fn roderapport_og_delt_lenke(pool: PgPool) {
    let (o, _) = org(&pool, "Brøyting AS", "admin@test.no").await;
    sesongdrift(&pool, o, true).await;
    let kari_id = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;

    let mut steder = vec![];
    for (navn, lat) in [("Skolen", 63.40), ("Rådhuset", 63.41)] {
        let (s, sted) = call(
            &app,
            "POST",
            "/api/steder",
            Some(&admin),
            Some(o),
            Some(json!({ "name": navn, "kind": "vei", "lat": lat, "lon": 10.4 })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{sted}");
        steder.push(sted["id"].as_str().unwrap().parse::<Uuid>().unwrap());
    }
    let (s, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Rode 7", "site_ids": steder })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{rute}");
    let rid: Uuid = rute["id"].as_str().unwrap().parse().unwrap();

    // To turer i går: den første brøytet begge steder, den andre hoppet over rådhuset.
    for (i, hoppet) in [(0, false), (1, true)] {
        let tid = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO trips (id, organization_id, user_id, route_id, started_at, ended_at)
             VALUES ($1, $2, $3, $4, now() - interval '1 day' + make_interval(hours => $5),
                     now() - interval '1 day' + make_interval(hours => $5, mins => 75))",
        )
        .bind(tid)
        .bind(o)
        .bind(kari_id)
        .bind(rid)
        .bind(i * 3)
        .execute(&pool)
        .await
        .unwrap();
        for (n, sid) in steder.iter().enumerate() {
            let status = if hoppet && n == 1 { "hoppet_over" } else { "ferdig" };
            sqlx::query(
                "INSERT INTO site_visits (organization_id, trip_id, site_id, status, status_at)
                 VALUES ($1, $2, $3, $4, now() - interval '1 day')",
            )
            .bind(o)
            .bind(tid)
            .bind(sid)
            .bind(status)
            .execute(&pool)
            .await
            .unwrap();
        }
    }

    // Rapporten som PDF for driftslederen.
    let (s, ct, _, pdf) = get_bytes(&app, &format!("/api/sesongdrift/ruter/{rid}/rapport"), &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(pdf.starts_with(b"%PDF"));
    // Feltarbeideren lager ikke rapporter.
    let (s, _, _, _) = get_bytes(&app, &format!("/api/sesongdrift/ruter/{rid}/rapport"), &kari, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    // Ugyldig periode.
    let (s, _, _, _) = get_bytes(
        &app,
        &format!("/api/sesongdrift/ruter/{rid}/rapport?fra=2026-12-10&til=2026-12-01"),
        &admin,
        o,
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Del med kommunen, løpende fra sesongstart.
    let fra = Utc::now().date_naive() - Duration::days(30);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/sesongdrift/ruter/{rid}/delinger"),
        Some(&admin),
        Some(o),
        Some(json!({ "recipient": "  ", "from_date": fra })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, delt) = call(
        &app,
        "POST",
        &format!("/api/sesongdrift/ruter/{rid}/delinger"),
        Some(&admin),
        Some(o),
        Some(json!({ "recipient": "Trondheim kommune", "from_date": fra })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{delt}");
    let sti = delt["path"].as_str().unwrap().to_string();
    assert!(sti.starts_with("/api/delt/rode/"));
    let did = delt["share"]["id"].as_str().unwrap().to_string();

    let (s, ct, pdf) = get_public_bytes(&app, &sti).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(pdf.starts_with(b"%PDF"));
    let (s, ukjent, _) = get_public_bytes(&app, "/api/delt/rode/finnesikke").await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{ukjent}");

    // Listen viser når kommunen sist åpnet den.
    let (_, liste) = call(
        &app,
        "GET",
        &format!("/api/sesongdrift/ruter/{rid}/delinger"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(liste.as_array().unwrap().len(), 1);
    assert!(liste[0]["last_opened_at"].is_string());
    assert_eq!(liste[0]["recipient"], "Trondheim kommune");

    // En annen bedrift ser verken rapporten eller lenkene.
    let (o2, _) = org(&pool, "Annen AS", "annen@test.no").await;
    sesongdrift(&pool, o2, true).await;
    let annen = login(&app, "annen@test.no").await;
    let (s, _, _, _) = get_bytes(&app, &format!("/api/sesongdrift/ruter/{rid}/rapport"), &annen, o2).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(
        &app,
        "GET",
        &format!("/api/sesongdrift/ruter/{rid}/delinger"),
        Some(&annen),
        Some(o2),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/sesongdrift/delinger/{did}"),
        Some(&annen),
        Some(o2),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM route_share_links WHERE organization_id = $1")
        .bind(o)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);

    // Slås modulen av, virker ikke lenken.
    sesongdrift(&pool, o, false).await;
    let (s, _, _) = get_public_bytes(&app, &sti).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    sesongdrift(&pool, o, true).await;

    // Stoppet lenke virker ikke lenger.
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/sesongdrift/delinger/{did}"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _, _) = get_public_bytes(&app, &sti).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (_, liste) = call(
        &app,
        "GET",
        &format!("/api/sesongdrift/ruter/{rid}/delinger"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(liste.as_array().unwrap().len(), 0);
}
