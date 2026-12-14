//! Kalenderabonnement: oppgaver med frist som iCal-strøm.

mod common;

use axum::http::StatusCode;
use common::{app, call, get_public_bytes, login, member, org};
use serde_json::json;
use uuid::Uuid;

#[sqlx::test]
async fn kalenderstrom_med_oppgaver(pool: sqlx::PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let ole_id = member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "kunde@test.no", "Kunde", "kunde").await;
    let (annen, _) = org(&pool, "Annen", "annen@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let ole = login(&app, "ole@test.no").await;
    let kunde = login(&app, "kunde@test.no").await;
    let fremmed = login(&app, "annen@test.no").await;

    let frist = (chrono::Utc::now() + chrono::Duration::days(3)).date_naive();
    let ny = |title: &str, til: Option<Uuid>| json!({ "title": title, "due_date": frist, "assigned_to": til, "description": "Sjekk, og noter; alt" });
    for body in [ny("Ufordelt kontroll", None), ny("Oles service", Some(ole_id))] {
        let (s, _) = call(&app, "POST", "/api/oppgaver", Some(&admin), Some(o), Some(body)).await;
        assert_eq!(s, StatusCode::OK);
    }
    let kari_id: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE email = 'kari@test.no'")
        .fetch_one(&pool)
        .await
        .unwrap();
    call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(ny("Karis jobb", Some(kari_id))),
    )
    .await;
    // Uten frist kommer ikke i kalenderen.
    call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Uten frist" })),
    )
    .await;

    let (s, f) = call(&app, "GET", "/api/kalender", Some(&ole), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(f["active"], false);
    let (s, _) = call(&app, "POST", "/api/kalender", Some(&kunde), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "kunden har ingen oppgaver");

    let (s, lenke) = call(&app, "POST", "/api/kalender", Some(&ole), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    let sti = lenke["path"].as_str().unwrap().to_string();
    assert!(sti.ends_with(".ics"));
    let (s, ct, body) = get_public_bytes(&app, &sti).await;
    assert_eq!(s, StatusCode::OK);
    assert!(ct.starts_with("text/calendar"));
    let ics = String::from_utf8(body).unwrap();
    assert!(ics.starts_with("BEGIN:VCALENDAR\r\n"));
    assert!(ics.contains("SUMMARY:Ufordelt kontroll"));
    assert!(ics.contains("SUMMARY:Oles service"));
    assert!(!ics.contains("Karis jobb"), "feltarbeideren ser ikke andres oppgaver");
    assert!(!ics.contains("Uten frist"));
    assert!(ics.contains(&format!("DTSTART;VALUE=DATE:{}", frist.format("%Y%m%d"))));
    assert!(ics.contains(r"DESCRIPTION:Sjekk\, og noter\; alt"));

    let (_, f) = call(&app, "GET", "/api/kalender", Some(&ole), Some(o), None).await;
    assert_eq!(f["active"], true);
    assert!(f["last_opened_at"].is_string());

    // Lederen ser alt.
    let (_, lenke) = call(&app, "POST", "/api/kalender", Some(&admin), Some(o), None).await;
    let (_, _, body) = get_public_bytes(&app, lenke["path"].as_str().unwrap()).await;
    assert!(String::from_utf8(body).unwrap().contains("Karis jobb"));

    // En ny lenke stopper den gamle.
    let (_, ny_lenke) = call(&app, "POST", "/api/kalender", Some(&ole), Some(o), None).await;
    let (s, _, _) = get_public_bytes(&app, &sti).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let ny_sti = ny_lenke["path"].as_str().unwrap().to_string();
    let (s, _, _) = get_public_bytes(&app, &ny_sti).await;
    assert_eq!(s, StatusCode::OK);

    // Ferdige oppgaver forsvinner.
    let oid: Uuid = sqlx::query_scalar("SELECT id FROM tasks WHERE title = 'Oles service'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{oid}/ferdig"),
        Some(&ole),
        Some(o),
        Some(json!({})),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (_, _, body) = get_public_bytes(&app, &ny_sti).await;
    assert!(!String::from_utf8(body).unwrap().contains("Oles service"));

    // En annen organisasjon ser ikke lenkene.
    let (s, f) = call(&app, "GET", "/api/kalender", Some(&fremmed), Some(annen), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(f["active"], false);
    let andres: i64 = sqlx::query_scalar("SELECT count(*) FROM calendar_feeds WHERE organization_id = $1")
        .bind(annen)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(andres, 0);

    // Den som slutter, mister strømmen.
    sqlx::query("DELETE FROM memberships WHERE user_id = $1")
        .bind(ole_id)
        .execute(&pool)
        .await
        .unwrap();
    let (s, _, _) = get_public_bytes(&app, &ny_sti).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Stopp.
    let (s, _) = call(&app, "DELETE", "/api/kalender", Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _, _) = get_public_bytes(&app, lenke["path"].as_str().unwrap()).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(&app, "DELETE", "/api/kalender", Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn kalenderlenker_er_skilt_per_organisasjon(pool: sqlx::PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let (annen, _) = org(&pool, "Annen", "annen@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let fremmed = login(&app, "annen@test.no").await;
    call(&app, "POST", "/api/kalender", Some(&admin), Some(o), None).await;
    // Under RLS ser den andre organisasjonen ingen rader.
    let mut tx = pool.begin().await.unwrap();
    sqlx::query("SET LOCAL ROLE spjelkdrift_app")
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("SELECT set_config('app.org_id', $1, true)")
        .bind(annen.to_string())
        .execute(&mut *tx)
        .await
        .unwrap();
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM calendar_feeds")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(n, 0);
    drop(tx);
    let (_, f) = call(&app, "GET", "/api/kalender", Some(&fremmed), Some(annen), None).await;
    assert_eq!(f["active"], false);
}
