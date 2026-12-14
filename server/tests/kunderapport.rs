//! Brøyterapport per kunde: for ledelsen og for kunden selv.

mod common;

use axum::http::StatusCode;
use common::{app, call, get_bytes, login, member, org};
use serde_json::json;
use uuid::Uuid;

#[sqlx::test]
async fn broyterapport_per_kunde(pool: sqlx::PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let ole = login(&app, "ole@test.no").await;

    let (_, kunde) = call(
        &app,
        "POST",
        "/api/kunder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Lia borettslag", "kind": "bedrift" })),
    )
    .await;
    let kid: Uuid = kunde["id"].as_str().unwrap().parse().unwrap();
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Lia p-plass", "kind": "parkering", "lat": 59.9, "lon": 10.7, "customer_id": kid })),
    )
    .await;
    let sid: Uuid = sted["id"].as_str().unwrap().parse().unwrap();
    // En tur i går som var innom stedet.
    let tur = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO trips (id, organization_id, user_id, started_at, ended_at)
         VALUES ($1, $2, $3, now() - interval '1 day', now() - interval '1 day' + interval '1 hour')",
    )
    .bind(tur)
    .bind(o)
    .bind(admin_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO site_visits (organization_id, trip_id, site_id, arrived_at, left_at)
         VALUES ($1, $2, $3, now() - interval '1 day' + interval '10 minutes', now() - interval '1 day' + interval '20 minutes')",
    )
    .bind(o)
    .bind(tur)
    .bind(sid)
    .execute(&pool)
    .await
    .unwrap();

    let uri = format!("/api/kunder/{kid}/broyterapport");
    let (s, _, _, _) = get_bytes(&app, &uri, &admin, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "sesongdrift er av");
    sqlx::query(
        "INSERT INTO organization_modules (organization_id, module, enabled) VALUES ($1, 'sesongdrift', true)
         ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true",
    )
    .bind(o)
    .execute(&pool)
    .await
    .unwrap();
    let (s, ct, _, pdf) = get_bytes(&app, &uri, &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(pdf.starts_with(b"%PDF-"));
    if let Ok(sti) = std::env::var("KUNDE_PDF") {
        std::fs::write(sti, &pdf).unwrap();
    }
    let (s, _, _, _) = get_bytes(&app, &uri, &ole, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _, _, _) = get_bytes(
        &app,
        &format!("/api/kunder/{}/broyterapport", Uuid::new_v4()),
        &admin,
        o,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Kunden henter sin egen fra kundesiden, men ikke via bedriftens adresse.
    let styret = member(&pool, o, "styret@lia.no", "Styret", "kunde").await;
    sqlx::query("UPDATE memberships SET customer_id = $3 WHERE organization_id = $1 AND user_id = $2")
        .bind(o)
        .bind(styret)
        .bind(kid)
        .execute(&pool)
        .await
        .unwrap();
    let styret = login(&app, "styret@lia.no").await;
    let (s, _, _, pdf) = get_bytes(&app, "/api/kundeside/broyterapport", &styret, o).await;
    assert_eq!(s, StatusCode::OK);
    assert!(pdf.starts_with(b"%PDF-"));
    let (s, _, _, _) = get_bytes(&app, &uri, &styret, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _, _, _) = get_bytes(&app, "/api/kundeside/broyterapport", &ole, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
}
