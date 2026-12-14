//! Rapport: nøkkeltall per periode, måned, sted og objekt, og tilgang.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, Utc};
use common::{app, call, get_text, login, member, org};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

async fn modul(pool: &PgPool, org: Uuid, module: &str, on: bool) {
    sqlx::query(
        "INSERT INTO organization_modules (organization_id, module, enabled) VALUES ($1, $2, $3)
         ON CONFLICT (organization_id, module) DO UPDATE SET enabled = excluded.enabled",
    )
    .bind(org)
    .bind(module)
    .bind(on)
    .execute(pool)
    .await
    .unwrap();
}

#[sqlx::test]
async fn nokkeltall(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "les@test.no", "Lise", "leser").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let leser = login(&app, "les@test.no").await;
    let fra = Utc::now().date_naive() - Duration::days(30);
    let uri = format!("/api/rapport/nokkeltall?fra={fra}");

    // Modulen er av.
    let (s, _) = call(&app, "GET", &uri, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    modul(&pool, o, "rapport", true).await;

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
    let oid: Uuid = sqlx::query_scalar(
        "INSERT INTO objects (organization_id, site_id, name) VALUES ($1, $2, 'Ventilasjonsaggregat') RETURNING id",
    )
    .bind(o)
    .bind(sid)
    .fetch_one(&pool)
    .await
    .unwrap();
    // To utførte oppgaver på objektet i går, med timer (90 min godkjent + 30 min ikke godkjent).
    for (min, status) in [(90, "godkjent"), (30, "lagret")] {
        let tid: Uuid = sqlx::query_scalar(
            "INSERT INTO tasks (organization_id, title, site_id, object_id, status, completed_at)
             VALUES ($1, 'Bytt filter', $2, $3, 'utfort', now() - interval '1 day') RETURNING id",
        )
        .bind(o)
        .bind(sid)
        .bind(oid)
        .fetch_one(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO time_entries (organization_id, user_id, task_id, started_at, ended_at, status)
             VALUES ($1, $2, $3, now() - interval '1 day', now() - interval '1 day' + make_interval(mins => $4), $5)",
        )
        .bind(o)
        .bind(admin_id)
        .bind(tid)
        .bind(min)
        .bind(status)
        .execute(&pool)
        .await
        .unwrap();
    }
    // Ett åpent avvik på objektet, og en forfalt oppgave.
    sqlx::query(
        "INSERT INTO deviations (id, organization_id, title, site_id, object_id) VALUES ($1, $2, 'Lekker', $3, $4)",
    )
    .bind(Uuid::new_v4())
    .bind(o)
    .bind(sid)
    .bind(oid)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO tasks (organization_id, title, site_id, due_date) VALUES ($1, 'Rens sluk', $2, current_date - 3)",
    )
    .bind(o)
    .bind(sid)
    .execute(&pool)
    .await
    .unwrap();

    let (s, k) = call(&app, "GET", &uri, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{k}");
    assert_eq!(k["totals"]["hours"], 2.0);
    assert_eq!(k["totals"]["approved_hours"], 1.5);
    assert_eq!(k["totals"]["tasks_done"], 2);
    assert_eq!(k["totals"]["deviations_reported"], 1);
    assert_eq!(k["deviations_open"], 1);
    assert_eq!(k["tasks_overdue"], 1);
    assert!(!k["months"].as_array().unwrap().is_empty());
    assert_eq!(k["sites"][0]["site_name"], "Lia borettslag");
    assert_eq!(k["sites"][0]["hours"], 2.0);
    assert_eq!(k["sites"][0]["deviations_open"], 1);
    assert_eq!(k["objects"][0]["object_name"], "Ventilasjonsaggregat");
    assert_eq!(k["objects"][0]["tasks_done"], 2);

    // CSV for Excel.
    let (s, ct, csv) = get_text(&app, &format!("/api/rapport/nokkeltall.csv?fra={fra}"), &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert!(ct.starts_with("text/csv"));
    assert!(csv.starts_with('\u{feff}'));
    assert!(
        csv.contains("Objekt;Lia borettslag;;Ventilasjonsaggregat;2;1,5;;0;2;1;1;"),
        "{csv}"
    );
    assert!(
        k["objects"][0]["labor_cost_kr"].is_null(),
        "uten timepris ingen kostnad"
    );

    // Med intern timepris (650 kr) får sted og objekt arbeidskostnad.
    let (s, _) = call(
        &app,
        "PUT",
        "/api/org/timepris",
        Some(&kari),
        Some(o),
        Some(json!({ "rate_ore": 65000 })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(
        &app,
        "PUT",
        "/api/org/timepris",
        Some(&admin),
        Some(o),
        Some(json!({ "rate_ore": -1 })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, r) = call(
        &app,
        "PUT",
        "/api/org/timepris",
        Some(&admin),
        Some(o),
        Some(json!({ "rate_ore": 65000 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let (_, r) = call(&app, "GET", "/api/org/timepris", Some(&admin), Some(o), None).await;
    assert_eq!(r["rate_ore"], 65000);
    let (_, k) = call(&app, "GET", &uri, Some(&admin), Some(o), None).await;
    assert_eq!(k["objects"][0]["labor_cost_kr"], 1300.0);
    assert_eq!(k["totals"]["labor_cost_kr"], 1300.0);
    let (_, _, csv) = get_text(&app, &format!("/api/rapport/nokkeltall.csv?fra={fra}"), &admin, o).await;
    assert!(csv.contains("Ventilasjonsaggregat;2;1,5;1300;0;2;1;1;"), "{csv}");

    // Leseren ser tallene, feltarbeideren ikke.
    let (s, _) = call(&app, "GET", &uri, Some(&leser), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = call(&app, "GET", &uri, Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    // Ugyldig periode.
    let (s, _) = call(
        &app,
        "GET",
        "/api/rapport/nokkeltall?fra=2026-12-10&til=2026-12-01",
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // En annen bedrift ser ingenting av dette.
    let (o2, _) = org(&pool, "Annen AS", "annen@test.no").await;
    modul(&pool, o2, "rapport", true).await;
    let annen = login(&app, "annen@test.no").await;
    let (s, k) = call(&app, "GET", &uri, Some(&annen), Some(o2), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(k["totals"]["hours"], 0.0);
    assert_eq!(k["deviations_open"], 0);
    assert!(k["sites"].as_array().unwrap().is_empty());
}
