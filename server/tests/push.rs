//! Push-varsler: registrering av telefon og varsler i jobbkøen.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, member, org};
use serde_json::{Value, json};
use sqlx::PgPool;

async fn push_jobs(pool: &PgPool) -> Vec<Value> {
    sqlx::query_scalar("SELECT payload FROM jobs WHERE kind = 'push' ORDER BY id")
        .fetch_all(pool)
        .await
        .unwrap()
}

#[sqlx::test]
async fn varsel_ved_tildelt_oppgave(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    let kari_id = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let ola_id = member(&pool, o, "ola@test.no", "Ola", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;

    let (s, _) = call(
        &app,
        "PUT",
        "/api/push",
        Some(&kari),
        None,
        Some(json!({ "token": "tull", "platform": "ios" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let token = "ExponentPushToken[abcdefghij123]";
    for _ in 0..2 {
        let (s, _) = call(
            &app,
            "PUT",
            "/api/push",
            Some(&kari),
            None,
            Some(json!({ "token": token, "platform": "ios" })),
        )
        .await;
        assert_eq!(s, StatusCode::NO_CONTENT);
    }
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM push_tokens")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);

    // Tildelt Kari ved oppretting: ett varsel til Kari.
    let (_, t) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Rens sluk", "assigned_to": kari_id })),
    )
    .await;
    // Ufordelt: ingen varsel.
    call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Ufordelt" })),
    )
    .await;
    let jobs = push_jobs(&pool).await;
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0]["user_ids"], json!([kari_id]));
    assert_eq!(jobs[0]["body"], "Rens sluk");
    assert_eq!(jobs[0]["path"], format!("/oppgave/{}", t["id"].as_str().unwrap()));

    // Flyttet til Ola: varsel til Ola. Lagret uten endring av ansvarlig: ingen nye.
    let input = json!({ "title": "Rens sluk", "assigned_to": ola_id });
    let uri = format!("/api/oppgaver/{}", t["id"].as_str().unwrap());
    call(&app, "PUT", &uri, Some(&admin), Some(o), Some(input.clone())).await;
    call(&app, "PUT", &uri, Some(&admin), Some(o), Some(input)).await;
    let jobs = push_jobs(&pool).await;
    assert_eq!(jobs.len(), 2);
    assert_eq!(jobs[1]["user_ids"], json!([ola_id]));

    // Tildelt seg selv: ingen varsel.
    call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Egen", "assigned_to": admin_id })),
    )
    .await;
    assert_eq!(push_jobs(&pool).await.len(), 2);

    // Feilmelding fra QR-kode: varsel til driftsledere.
    enable(&pool, o, &["feilmelding"]).await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Lia", "kind": "naering", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    let (_, lenke) = call(
        &app,
        "POST",
        &format!("/api/steder/{}/feilmelding", sted["id"].as_str().unwrap()),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    {
        let qr = lenke["token"].as_str().expect("lenke");
        let (s, _) = call(
            &app,
            "POST",
            &format!("/api/feilmelding/{qr}"),
            None,
            None,
            Some(json!({ "description": "Lyset i trappen virker ikke" })),
        )
        .await;
        assert_eq!(s, StatusCode::OK);
        let jobs = push_jobs(&pool).await;
        assert_eq!(jobs.len(), 3);
        assert_eq!(jobs[2]["user_ids"], json!([admin_id]));
        assert_eq!(jobs[2]["title"], "Ny feilmelding");
    }

    // Utlogging fjerner telefonen.
    let (s, _) = call(&app, "DELETE", &format!("/api/push/{token}"), Some(&kari), None, None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM push_tokens")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
}

#[sqlx::test]
async fn varsel_ved_alvorlig_avvik_og_ny_ansvarlig(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    let kari_id = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;

    // Vanlig avvik: ingen push.
    let (s, _) = call(
        &app,
        "POST",
        "/api/avvik",
        Some(&kari),
        Some(o),
        Some(json!({ "id": uuid::Uuid::new_v4(), "title": "Løs flis", "severity": "lav" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert!(push_jobs(&pool).await.is_empty());

    // Alvorlig avvik: ledelsen får push, ikke den som meldte.
    let id = uuid::Uuid::new_v4();
    let (s, d) = call(
        &app,
        "POST",
        "/api/avvik",
        Some(&kari),
        Some(o),
        Some(json!({ "id": id, "title": "Rekkverket er løst", "severity": "hoy" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{d}");
    let jobs = push_jobs(&pool).await;
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0]["user_ids"], json!([admin_id]));
    assert_eq!(jobs[0]["title"], "Alvorlig avvik");
    assert_eq!(jobs[0]["path"], "/apne-avvik");

    // Kari blir ansvarlig: hun får push. Lagres det igjen uten endring, kommer ingen ny.
    let body = json!({ "title": "Rekkverket er løst", "severity": "hoy", "responsible_id": kari_id,
                       "due_date": "2026-12-20" });
    for _ in 0..2 {
        let (s, d) = call(
            &app,
            "PUT",
            &format!("/api/avvik/{id}"),
            Some(&admin),
            Some(o),
            Some(body.clone()),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{d}");
    }
    let jobs = push_jobs(&pool).await;
    assert_eq!(jobs.len(), 2);
    assert_eq!(jobs[1]["user_ids"], json!([kari_id]));
    assert_eq!(jobs[1]["body"], "Rekkverket er løst · frist 20.12");
}
