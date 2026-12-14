//! Fravær: den ansatte fører selv, lederen godkjenner, andre ser det ikke.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, member, org};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test]
async fn fravaer_med_godkjenning(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let ole = member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let (annen, _) = org(&pool, "Andre", "annen@test.no").await;
    enable(&pool, o, &["timer"]).await;
    enable(&pool, annen, &["timer"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let ole_t = login(&app, "ole@test.no").await;
    let fremmed = login(&app, "annen@test.no").await;

    let id = Uuid::new_v4();
    // Mandag 4. til fredag 8. januar 2027: fem hverdager.
    let body = json!({ "id": id, "kind": "ferie", "from": "2027-01-04", "to": "2027-01-10" });
    let (s, f) = call(&app, "POST", "/api/fravaer", Some(&kari), Some(o), Some(body.clone())).await;
    assert_eq!(s, StatusCode::OK, "{f}");
    assert_eq!(f["weekdays"], 5);
    assert_eq!(f["status"], "lagret");
    let (s, _) = call(&app, "POST", "/api/fravaer", Some(&kari), Some(o), Some(body)).await;
    assert_eq!(s, StatusCode::OK);
    let push: i64 =
        sqlx::query_scalar("SELECT count(*) FROM jobs WHERE kind = 'push' AND payload->>'title' = 'Ferie: Kari'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(push, 1, "ledelsen varsles én gang");

    // Feltarbeider kan ikke føre for andre, og ser ikke andres fravær.
    let (s, _) = call(
        &app,
        "POST",
        "/api/fravaer",
        Some(&kari),
        Some(o),
        Some(json!({ "user_id": ole, "kind": "sykdom", "from": "2027-01-04", "to": "2027-01-04" })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (_, liste) = call(&app, "GET", "/api/fravaer", Some(&ole_t), Some(o), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 0);
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/fravaer/{id}"),
        Some(&ole_t),
        Some(o),
        Some(json!({ "kind": "ferie", "from": "2027-01-04", "to": "2027-01-04" })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (_, liste) = call(&app, "GET", "/api/fravaer", Some(&fremmed), Some(annen), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 0);

    // Til før fra avvises. Lederen kan føre for Ole.
    let (s, _) = call(
        &app,
        "POST",
        "/api/fravaer",
        Some(&kari),
        Some(o),
        Some(json!({ "kind": "ferie", "from": "2027-01-05", "to": "2027-01-04" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, f) = call(&app, "POST", "/api/fravaer", Some(&admin), Some(o), Some(json!({ "user_id": ole, "kind": "egenmelding", "from": "2027-01-04", "to": "2027-01-04", "hours_per_day": 3.5 }))).await;
    assert_eq!(s, StatusCode::OK, "{f}");
    assert_eq!(f["hours_per_day"], 3.5);
    assert_eq!(f["user_name"], "Ole");

    // Godkjent fravær kan ikke rettes eller slettes av den ansatte.
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/fravaer/{id}/godkjenn"),
        Some(&kari),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, g) = call(
        &app,
        "POST",
        &format!("/api/fravaer/{id}/godkjenn"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(g["status"], "godkjent");
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/fravaer/{id}"),
        Some(&kari),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);
    let (_, alle) = call(
        &app,
        "GET",
        "/api/fravaer?fra=2027-01-01&til=2027-01-31",
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(alle.as_array().unwrap().len(), 2);
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/fravaer/{id}/godkjenn"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/fravaer/{id}"),
        Some(&kari),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
}
