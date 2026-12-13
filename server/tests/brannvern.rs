//! Brannvern: brannopplysninger per bygg, øvelser, oversikt, brannperm og tilgang.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::{app, call, enable, get_bytes, login, member, org};
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test]
async fn brannvern(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let kari_id = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "brann@test.no", "Bjørn", "brannvernleder").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let bvl = login(&app, "brann@test.no").await;
    let today = Utc::now().date_naive();

    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Lia borettslag", "kind": "naering", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    let sid = sted["id"].as_str().unwrap();
    let profil = format!("/api/steder/{sid}/brannvern");

    // Modulen må være på.
    let (s, _) = call(&app, "GET", &profil, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    enable(&pool, o, &["brannvern"]).await;

    // Tomt før noe er fylt ut.
    let (s, tom) = call(&app, "GET", &profil, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{tom}");
    assert!(tom["updated_at"].is_null());

    // Brannvernleder kan fylle ut. Ansvarlig som bruker gir brukerens navn.
    let (s, p) = call(
        &app,
        "PUT",
        &profil,
        Some(&bvl),
        Some(o),
        Some(
            json!({ "responsible_user_id": kari_id, "responsible_name": "Ignoreres", "risk_class": 4,
                     "usage": "Boligblokk, 24 leiligheter", "persons": 50, "meeting_point": "Ved flaggstanga" }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{p}");
    assert_eq!(p["responsible_name"], "Kari");
    assert_eq!(p["risk_class"], 4);
    // Ugyldig risikoklasse.
    let (s, _) = call(
        &app,
        "PUT",
        &profil,
        Some(&admin),
        Some(o),
        Some(json!({ "risk_class": 7 })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Feltarbeider kan ikke endre eller lese.
    let (s, _) = call(&app, "PUT", &profil, Some(&kari), Some(o), Some(json!({}))).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(&app, "GET", "/api/brannvern/oversikt", Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Øvelse.
    let (s, ovelse) = call(
        &app,
        "POST",
        "/api/brannvern/ovelser",
        Some(&bvl),
        Some(o),
        Some(
            json!({ "site_id": sid, "held_on": today - Duration::days(10), "kind": "evakuering",
                     "participants": 31, "findings": "Alarmen hørtes dårlig i kjelleren" }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{ovelse}");
    assert_eq!(ovelse["created_by_name"], "Bjørn");
    // Ikke fram i tid.
    let (s, _) = call(
        &app,
        "POST",
        "/api/brannvern/ovelser",
        Some(&admin),
        Some(o),
        Some(json!({ "site_id": sid, "held_on": today + Duration::days(5), "kind": "varsling" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Brannkontroll i årshjulet som har forfalt.
    let (s, plan) = call(
        &app,
        "POST",
        "/api/planer",
        Some(&admin),
        Some(o),
        Some(
            json!({ "title": "Månedlig brannkontroll", "site_id": sid, "module": "brannvern",
                     "interval_unit": "maaned", "interval_count": 1, "next_due": today + Duration::days(20),
                     "active": true }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{plan}");
    let (s, t) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(
            json!({ "title": "Sjekk slukkere", "site_id": sid, "module": "brannvern",
                     "due_date": today - Duration::days(2) }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{t}");

    let (s, oversikt) = call(&app, "GET", "/api/brannvern/oversikt", Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{oversikt}");
    let rad = &oversikt.as_array().unwrap()[0];
    assert_eq!(rad["site_name"], "Lia borettslag");
    assert_eq!(rad["responsible_name"], "Kari");
    assert_eq!(rad["drill_overdue"], false);
    assert_eq!(rad["overdue_tasks"], 1);
    assert_eq!(rad["next_control"], json!(today + Duration::days(20)));

    // Brannpermen.
    let (s, ct, _, data) = get_bytes(&app, &format!("/api/steder/{sid}/brannperm"), &bvl, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(data.starts_with(b"%PDF"));

    // En annen organisasjon ser ingenting.
    let (o2, _) = org(&pool, "Annen", "annen@test.no").await;
    enable(&pool, o2, &["brannvern"]).await;
    let annen = login(&app, "annen@test.no").await;
    let (_, liste) = call(&app, "GET", "/api/brannvern/ovelser", Some(&annen), Some(o2), None).await;
    assert!(liste.as_array().unwrap().is_empty());
    let (_, liste) = call(&app, "GET", "/api/brannvern/oversikt", Some(&annen), Some(o2), None).await;
    assert!(liste.as_array().unwrap().is_empty());
    let (s, _) = call(&app, "GET", &profil, Some(&annen), Some(o2), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let oid = ovelse["id"].as_str().unwrap();
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/brannvern/ovelser/{oid}"),
        Some(&annen),
        Some(o2),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM fire_profiles")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);

    // Slett øvelsen.
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/brannvern/ovelser/{oid}"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, oversikt) = call(&app, "GET", "/api/brannvern/oversikt", Some(&admin), Some(o), None).await;
    assert_eq!(oversikt[0]["drill_overdue"], true);
}
