//! Fast sjåfør og maskin på en rute: lagring, utelatt beholdes, tom fjerner, og kundeskille.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, member, org};
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test]
async fn tildeling_lagres_beholdes_og_fjernes(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    let (o2, _) = org(&pool, "B", "b@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    enable(&pool, o2, &["sesongdrift", "vedlikehold"]).await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let kunde = member(&pool, o, "kunde@test.no", "Kunde", "kunde").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let b = login(&app, "b@test.no").await;

    let (s, maskin) = call(
        &app,
        "POST",
        "/api/maskiner",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Volvo L60" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{maskin}");
    let mid = maskin["id"].as_str().unwrap().to_string();

    let (s, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Rode Nord", "site_ids": [], "assignment": { "user_id": kari, "equipment_id": mid } })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{rute}");
    assert_eq!(rute["assignment"]["user_name"], "Kari");
    assert_eq!(rute["assignment"]["equipment_name"], "Volvo L60");
    let url = format!("/api/sesongdrift/ruter/{}", rute["id"].as_str().unwrap());

    // Uten `assignment` beholdes tildelingen (for eksempel når en annen del av ruten endres).
    let (s, uendret) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Rode Nord 2", "site_ids": [] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{uendret}");
    assert_eq!(uendret["assignment"]["user_name"], "Kari");

    // En kunde kan ikke være sjåfør, og en maskin fra en annen bedrift finnes ikke.
    for ugyldig in [
        json!({ "user_id": kunde }),
        json!({ "equipment_id": uuid::Uuid::new_v4() }),
    ] {
        let (s, svar) = call(
            &app,
            "PUT",
            &url,
            Some(&admin),
            Some(o),
            Some(json!({ "name": "X", "site_ids": [], "assignment": ugyldig })),
        )
        .await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{svar}");
    }
    let (s, annen) = call(
        &app,
        "POST",
        "/api/maskiner",
        Some(&b),
        Some(o2),
        Some(json!({ "name": "Annen" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{annen}");
    let (s, svar) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "name": "X", "site_ids": [], "assignment": { "equipment_id": annen["id"] } })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{svar}");

    // En tom tildeling fjerner begge.
    let (s, tom) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Rode Nord", "site_ids": [], "assignment": {} })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{tom}");
    assert_eq!(tom["assignment"]["user_id"], json!(null));
    assert_eq!(tom["assignment"]["equipment_id"], json!(null));
}

#[sqlx::test]
async fn bytte_for_en_natt_gjelder_bare_den_datoen(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let per = member(&pool, o, "per@test.no", "Per", "feltarbeider").await;
    let kunde = member(&pool, o, "kunde@test.no", "Kunde", "kunde").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari_token = login(&app, "kari@test.no").await;

    let (_, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Rode Nord", "site_ids": [], "assignment": { "user_id": kari } })),
    )
    .await;
    let id = rute["id"].as_str().unwrap().to_string();
    let i_morgen = (chrono::Utc::now() + chrono::Duration::days(1))
        .date_naive()
        .to_string();
    let i_gar = (chrono::Utc::now() - chrono::Duration::days(3))
        .date_naive()
        .to_string();
    let natt = |dato: &str| format!("/api/sesongdrift/ruter/{id}/natt/{dato}");

    // Bare ledelsen bytter, og en kunde kan ikke være sjåfør.
    let (s, _) = call(
        &app,
        "PUT",
        &natt(&i_morgen),
        Some(&kari_token),
        Some(o),
        Some(json!({ "user_id": per })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(
        &app,
        "PUT",
        &natt(&i_morgen),
        Some(&admin),
        Some(o),
        Some(json!({ "user_id": kunde })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let (s, r) = call(
        &app,
        "PUT",
        &natt(&i_morgen),
        Some(&admin),
        Some(o),
        Some(json!({ "user_id": per })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["nights"][0]["date"], i_morgen.as_str());
    assert_eq!(r["nights"][0]["assignment"]["user_name"], "Per");
    // Den faste tildelingen er uendret, og uten dato gis ingen «for dato».
    assert_eq!(r["assignment"]["user_name"], "Kari");
    assert_eq!(r["assignment_for_date"], json!(null));
    // En gammel natt ligger i databasen, men vises ikke.
    call(
        &app,
        "PUT",
        &natt(&i_gar),
        Some(&admin),
        Some(o),
        Some(json!({ "user_id": per })),
    )
    .await;

    let hent = |dato: String| {
        let app = app.clone();
        let admin = admin.clone();
        async move {
            let (_, l) = call(
                &app,
                "GET",
                &format!("/api/sesongdrift/ruter?dato={dato}"),
                Some(&admin),
                Some(o),
                None,
            )
            .await;
            l[0].clone()
        }
    };
    let imorgen = hent(i_morgen.clone()).await;
    assert_eq!(imorgen["assignment_for_date"]["user_name"], "Per");
    assert_eq!(imorgen["nights"].as_array().unwrap().len(), 1);
    let annen_dag = hent(
        (chrono::Utc::now() + chrono::Duration::days(2))
            .date_naive()
            .to_string(),
    )
    .await;
    assert_eq!(annen_dag["assignment_for_date"]["user_name"], "Kari");

    // «Ingen» den natten er også et bytte, og å slette bytte gir den faste tilbake.
    call(&app, "PUT", &natt(&i_morgen), Some(&admin), Some(o), Some(json!({}))).await;
    assert_eq!(
        hent(i_morgen.clone()).await["assignment_for_date"]["user_id"],
        json!(null)
    );
    let (s, r) = call(&app, "DELETE", &natt(&i_morgen), Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["nights"].as_array().unwrap().len(), 0);
    assert_eq!(hent(i_morgen).await["assignment_for_date"]["user_name"], "Kari");
}

#[sqlx::test]
async fn bytter_er_skilt_mellom_bedrifter(pool: PgPool) {
    let (a, _) = org(&pool, "A", "a@test.no").await;
    let (b, _) = org(&pool, "B", "b@test.no").await;
    enable(&pool, a, &["sesongdrift"]).await;
    enable(&pool, b, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let ta = login(&app, "a@test.no").await;
    let tb = login(&app, "b@test.no").await;
    let (_, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&ta),
        Some(a),
        Some(json!({ "name": "Nord", "site_ids": [] })),
    )
    .await;
    let id = rute["id"].as_str().unwrap();
    let dato = (chrono::Utc::now() + chrono::Duration::days(1)).date_naive();
    let url = format!("/api/sesongdrift/ruter/{id}/natt/{dato}");
    let (s, _) = call(&app, "PUT", &url, Some(&ta), Some(a), Some(json!({}))).await;
    assert_eq!(s, StatusCode::OK);
    // B ser ikke ruta, kan ikke sette eller slette bytte på den. At tabellen har RLS vokter `rls.rs`.
    let (s, _) = call(&app, "PUT", &url, Some(&tb), Some(b), Some(json!({}))).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(&app, "DELETE", &url, Some(&tb), Some(b), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}
