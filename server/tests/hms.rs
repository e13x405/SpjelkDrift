//! HMS: melde uønskede hendelser, hvem som ser dem, oppfølging, bilder, rapport og tilgang.

mod common;

use axum::http::StatusCode;
use chrono::{Datelike, Utc};
use common::{app, call, enable, get_bytes, login, member, org, post_bytes};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test]
async fn uonskede_hendelser(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let kari_id = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "per@test.no", "Per", "feltarbeider").await;
    member(&pool, o, "leser@test.no", "Leser", "leser").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let per = login(&app, "per@test.no").await;
    let leser = login(&app, "leser@test.no").await;

    let id = Uuid::new_v4();
    let ny = json!({ "id": id, "kind": "nestenulykke", "title": "Glatt rampe ved lageret",
                     "location": "Lageret på Gran", "immediate_action": "Strødde" });

    // Modulen må være på.
    let (s, _) = call(
        &app,
        "POST",
        "/api/hms/hendelser",
        Some(&kari),
        Some(o),
        Some(ny.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    enable(&pool, o, &["hms"]).await;

    let (s, h) = call(
        &app,
        "POST",
        "/api/hms/hendelser",
        Some(&kari),
        Some(o),
        Some(ny.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{h}");
    assert_eq!(h["status"], "apen");
    assert_eq!(h["reported_by_name"], "Kari");
    // Sendt på nytt fra telefonen: samme hendelse, ikke dobbelt.
    let (s, igjen) = call(&app, "POST", "/api/hms/hendelser", Some(&kari), Some(o), Some(ny)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(igjen["id"], h["id"]);
    // Ledelsen får push.
    let push: i64 = sqlx::query_scalar("SELECT count(*) FROM jobs WHERE kind = 'push'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(push, 1);

    // Leser kan ikke melde.
    let (s, _) = call(
        &app,
        "POST",
        "/api/hms/hendelser",
        Some(&leser),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "kind": "annet", "title": "x" })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Bilde.
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    let bilde = Uuid::new_v4();
    let (s, _) = post_bytes(
        &app,
        &format!("/api/hms/hendelser/{id}/bilder?id={bilde}"),
        &kari,
        o,
        "image/png",
        png.clone(),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    // Per ser ikke Karis hendelse, eller bildet.
    let (_, liste) = call(&app, "GET", "/api/hms/hendelser", Some(&per), Some(o), None).await;
    assert!(liste.as_array().unwrap().is_empty());
    let (s, _, _, _) = get_bytes(&app, &format!("/api/bilder/{bilde}"), &per, o).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _, _, data) = get_bytes(&app, &format!("/api/bilder/{bilde}"), &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(data, png);

    // Ledelsen følger opp og gir Per ansvaret. Da ser Per den.
    let (s, h) = call(
        &app,
        "PUT",
        &format!("/api/hms/hendelser/{id}"),
        Some(&admin),
        Some(o),
        Some(
            json!({ "kind": "nestenulykke", "title": "Glatt rampe ved lageret", "occurred_at": h["occurred_at"],
                     "absence": false, "responsible_id": kari_id, "cause": "Ingen strøing i helgen",
                     "measures": "Strøing på vaktlisten" }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{h}");
    assert_eq!(h["responsible_name"], "Kari");
    // Feltarbeider kan ikke endre.
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/hms/hendelser/{id}"),
        Some(&kari),
        Some(o),
        Some(json!({ "kind": "annet", "title": "x", "occurred_at": h["occurred_at"], "absence": false })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    // Per kan ikke lukke, Kari (ansvarlig) kan.
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/hms/hendelser/{id}/lukk"),
        Some(&per),
        Some(o),
        Some(json!({})),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, h) = call(
        &app,
        "POST",
        &format!("/api/hms/hendelser/{id}/lukk"),
        Some(&kari),
        Some(o),
        Some(json!({ "note": "Strøing lagt inn" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{h}");
    assert_eq!(h["status"], "lukket");

    // Rapport for ledelsen.
    let year = Utc::now().year();
    let (s, ct, _, data) = get_bytes(&app, &format!("/api/hms/rapport?ar={year}"), &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(data.starts_with(b"%PDF"));
    let (s, _, _, _) = get_bytes(&app, "/api/hms/rapport", &kari, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Filtrering på dato.
    let (_, liste) = call(
        &app,
        "GET",
        &format!("/api/hms/hendelser?fra={year}-01-01&til={year}-12-31"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(liste.as_array().unwrap().len(), 1);
    let (_, liste) = call(
        &app,
        "GET",
        "/api/hms/hendelser?fra=2001-01-01&til=2001-12-31",
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert!(liste.as_array().unwrap().is_empty());

    // En annen organisasjon ser ingenting.
    let (o2, _) = org(&pool, "Annen", "annen@test.no").await;
    enable(&pool, o2, &["hms"]).await;
    let annen = login(&app, "annen@test.no").await;
    let (_, liste) = call(&app, "GET", "/api/hms/hendelser", Some(&annen), Some(o2), None).await;
    assert!(liste.as_array().unwrap().is_empty());
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/hms/hendelser/{id}/lukk"),
        Some(&annen),
        Some(o2),
        Some(json!({})),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // Samme id fra en annen organisasjon blir ikke en kopi av den første.
    let (s, _) = call(
        &app,
        "POST",
        "/api/hms/hendelser",
        Some(&annen),
        Some(o2),
        Some(json!({ "id": id, "kind": "annet", "title": "Kollisjon" })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);
}
