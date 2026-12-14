//! Utkall: leder kaller ut sjåfører med push, de svarer ja eller nei.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, member, org};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test]
async fn utkall_med_svar(pool: PgPool) {
    let (o, _) = org(&pool, "Brøyt AS", "admin@test.no").await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let ole = member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let lise = member(&pool, o, "lise@test.no", "Lise", "leser").await;
    let (annen, _) = org(&pool, "Andre", "annen@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    enable(&pool, annen, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari_t = login(&app, "kari@test.no").await;
    let ole_t = login(&app, "ole@test.no").await;
    let fremmed = login(&app, "annen@test.no").await;
    let _ = ole;

    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Coop-parkeringen", "kind": "naering", "lat": 63.4, "lon": 10.4 })),
    )
    .await;
    let id = Uuid::new_v4();
    let body =
        json!({ "id": id, "message": "15 cm nysnø. Ut og brøyt nå.", "user_ids": [kari], "site_ids": [sted["id"]] });

    // Feltarbeider kan ikke kalle ut, og en leser kan ikke kalles ut.
    let (s, _) = call(&app, "POST", "/api/utkall", Some(&kari_t), Some(o), Some(body.clone())).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let feil = json!({ "id": Uuid::new_v4(), "message": "Ut", "user_ids": [lise] });
    let (s, _) = call(&app, "POST", "/api/utkall", Some(&admin), Some(o), Some(feil)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let (s, u) = call(&app, "POST", "/api/utkall", Some(&admin), Some(o), Some(body.clone())).await;
    assert_eq!(s, StatusCode::OK, "{u}");
    assert_eq!(u["site_names"], json!(["Coop-parkeringen"]));
    assert_eq!(u["answers"][0]["answer"], "venter");
    // Sendt på nytt: ingen ny push.
    let (s, _) = call(&app, "POST", "/api/utkall", Some(&admin), Some(o), Some(body)).await;
    assert_eq!(s, StatusCode::OK);
    let push: i64 =
        sqlx::query_scalar("SELECT count(*) FROM jobs WHERE kind = 'push' AND payload->>'title' = 'Utkall'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(push, 1);

    // Kari ser utkallet, Ole (ikke kalt ut) og en annen bedrift gjør ikke det.
    let (_, liste) = call(&app, "GET", "/api/utkall", Some(&kari_t), Some(o), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 1);
    let (_, liste) = call(&app, "GET", "/api/utkall", Some(&ole_t), Some(o), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 0);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/utkall/{id}/svar"),
        Some(&ole_t),
        Some(o),
        Some(json!({ "answer": "ja" })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/utkall/{id}/svar"),
        Some(&fremmed),
        Some(annen),
        Some(json!({ "answer": "ja" })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    let (s, svar) = call(
        &app,
        "POST",
        &format!("/api/utkall/{id}/svar"),
        Some(&kari_t),
        Some(o),
        Some(json!({ "answer": "ja" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{svar}");
    assert_eq!(svar["answers"][0]["answer"], "ja");
    let til_leder: i64 =
        sqlx::query_scalar("SELECT count(*) FROM jobs WHERE kind = 'push' AND payload->>'title' = 'Svar på utkall'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(til_leder, 1);
    let (_, alle) = call(&app, "GET", "/api/utkall", Some(&admin), Some(o), None).await;
    assert_eq!(alle[0]["answers"][0]["name"], "Kari");
}
