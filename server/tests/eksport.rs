//! Eksport av alle bedriftens data som ZIP med CSV.

mod common;

use std::io::Read;

use axum::http::StatusCode;
use common::{app, call, get_bytes, login, member, org};
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test]
async fn eksport_av_alt(pool: PgPool) {
    let (o, _) = org(&pool, "Troas AS", "admin@test.no").await;
    member(&pool, o, "leder@test.no", "Lise", "driftsleder").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let leder = login(&app, "leder@test.no").await;
    let (s, _) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Lia; borettslag", "kind": "naering", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    // En annen bedrift sine steder skal ikke med.
    let (o2, _) = org(&pool, "Annen AS", "annen@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    call(
        &app,
        "POST",
        "/api/steder",
        Some(&annen),
        Some(o2),
        Some(json!({ "name": "Hemmelig sted", "kind": "vei", "lat": 60.0, "lon": 10.0 })),
    )
    .await;

    // Bare administrator.
    let (s, _, _, _) = get_bytes(&app, "/api/org/eksport", &leder, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    let (s, ct, cd, data) = get_bytes(&app, "/api/org/eksport", &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/zip");
    assert!(cd.contains("spjelkdrift-troas-as-"), "{cd}");
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(data)).unwrap();
    let names: Vec<String> = zip.file_names().map(String::from).collect();
    for n in [
        "LES-MEG.txt",
        "kunder.csv",
        "steder.csv",
        "oppgaver.csv",
        "avvik.csv",
        "timer.csv",
        "maskiner.csv",
    ] {
        assert!(names.iter().any(|x| x == n), "{n} mangler: {names:?}");
    }
    let mut steder = String::new();
    zip.by_name("steder.csv").unwrap().read_to_string(&mut steder).unwrap();
    assert!(steder.starts_with('\u{feff}'));
    assert!(steder.contains("\"Lia; borettslag\""), "{steder}");
    assert!(!steder.contains("Hemmelig"));
    assert_eq!(steder.lines().count(), 2, "overskrift og ett sted");

    let n: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE action = 'org.export' AND organization_id = $1")
            .bind(o)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(n, 1);
}
