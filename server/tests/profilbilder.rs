//! Profilbilder: hvem som ser dem, hvem som kan endre dem, og at de forsvinner med kontoen.

mod common;

use axum::http::StatusCode;
use common::{app, call, get_bytes, login, member, org, send_bytes};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

/// 2 x 1 piksler PNG.
const PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0xd, 0xa, 0x1a, 0xa, 0x0, 0x0, 0x0, 0xd, 0x49, 0x48, 0x44, 0x52, 0x0, 0x0, 0x0, 0x2, 0x0,
    0x0, 0x0, 0x1, 0x8, 0x2, 0x0, 0x0, 0x0, 0x7b, 0x40, 0xe8, 0xdd, 0x0, 0x0, 0x0, 0xd, 0x49, 0x44, 0x41, 0x54, 0x78,
    0x9c, 0x63, 0xe0, 0x5a, 0x74, 0x1, 0x88, 0x0, 0x8, 0xdf, 0x2, 0xf9, 0x1b, 0xc5, 0x68, 0x9d, 0x0, 0x0, 0x0, 0x0,
    0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
];

const LISTE: &str = "/api/org/profilbilder";

fn url(user: Uuid) -> String {
    format!("{LISTE}/{user}")
}

async fn put(a: &axum::Router, token: &str, org: Uuid, user: Uuid) -> StatusCode {
    send_bytes(a, "PUT", &url(user), token, org, "image/png", PNG.to_vec())
        .await
        .0
}

#[sqlx::test]
async fn egne_og_andres_bilder(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    let (other, _) = org(&pool, "Nabo", "nabo@test.no").await;
    let ole_id = member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let per_id = member(&pool, o, "per@test.no", "Per", "feltarbeider").await;
    member(&pool, o, "leder@test.no", "Leder", "driftsleder").await;
    let kunde_id = member(&pool, o, "kunde@test.no", "Kunde", "kunde").await;
    let a = app(pool.clone());
    let admin = login(&a, "admin@test.no").await;
    let ole = login(&a, "ole@test.no").await;
    let leder = login(&a, "leder@test.no").await;
    let kunde = login(&a, "kunde@test.no").await;
    let nabo = login(&a, "nabo@test.no").await;

    // Sitt eget kan alle legge inn. Andres bare lederen, og en driftsleder ikke for administrator.
    assert_eq!(put(&a, &ole, o, ole_id).await, StatusCode::OK);
    assert_eq!(put(&a, &kunde, o, kunde_id).await, StatusCode::OK);
    assert_eq!(put(&a, &ole, o, per_id).await, StatusCode::FORBIDDEN);
    assert_eq!(put(&a, &leder, o, per_id).await, StatusCode::OK);
    assert_eq!(put(&a, &leder, o, admin_id).await, StatusCode::FORBIDDEN);
    assert_eq!(put(&a, &nabo, other, ole_id).await, StatusCode::NOT_FOUND);
    let (s, _) = send_bytes(&a, "PUT", &url(ole_id), &ole, o, "image/png", b"%PDF".to_vec()).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Kolleger ser hverandre, kunden bare seg selv, og en annen bedrift ingen.
    let count = async |token: &str, org: Uuid| {
        let (s, r) = call(&a, "GET", LISTE, Some(token), Some(org), None).await;
        assert_eq!(s, StatusCode::OK, "{r}");
        r.as_array().unwrap().len()
    };
    assert_eq!(count(&ole, o).await, 3);
    assert_eq!(count(&kunde, o).await, 1);
    assert_eq!(count(&nabo, other).await, 0);
    let (s, ct, _, data) = get_bytes(&a, &url(per_id), &ole, o).await;
    assert_eq!((s, ct.as_str()), (StatusCode::OK, "image/jpeg"));
    assert!(data.starts_with(&[0xFF, 0xD8, 0xFF]));
    assert_eq!(get_bytes(&a, &url(ole_id), &kunde, o).await.0, StatusCode::NOT_FOUND);
    assert_eq!(get_bytes(&a, &url(ole_id), &nabo, other).await.0, StatusCode::NOT_FOUND);

    // Nytt bilde gir ny versjon, så klientene ikke viser det gamle.
    let version = async || {
        let (_, r) = call(&a, "GET", LISTE, Some(&ole), Some(o), None).await;
        r.as_array()
            .unwrap()
            .iter()
            .find(|p| p["user_id"] == json!(ole_id))
            .map(|p| p["version"].clone())
    };
    let first = version().await;
    assert_eq!(put(&a, &admin, o, ole_id).await, StatusCode::OK);
    assert_ne!(version().await, first);

    // Er personen med i flere bedrifter, bestemmer personen selv.
    sqlx::query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'feltarbeider')")
        .bind(other)
        .bind(ole_id)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(put(&a, &admin, o, ole_id).await, StatusCode::BAD_REQUEST);
    let (s, _) = call(&a, "DELETE", &url(ole_id), Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(count(&nabo, other).await, 1);
    let (s, _) = call(&a, "DELETE", &url(ole_id), Some(&ole), Some(o), None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert_eq!(version().await, None);
}

/// Radnivåsikkerheten alene stopper en annen bedrift, også uten sjekkene i koden.
#[sqlx::test]
async fn rls_skiller_bedriftene(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let (other, nabo_id) = org(&pool, "Nabo", "nabo@test.no").await;
    let ole_id = member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let a = app(pool.clone());
    let ole = login(&a, "ole@test.no").await;
    assert_eq!(put(&a, &ole, o, ole_id).await, StatusCode::OK);

    let mut tx = spjelkdrift_server::db::scoped_tx(&pool, nabo_id, Some(other))
        .await
        .unwrap();
    let seen: i64 = sqlx::query_scalar("SELECT count(*) FROM user_photos")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(seen, 0);
    let deleted = sqlx::query("DELETE FROM user_photos").execute(&mut *tx).await.unwrap();
    assert_eq!(deleted.rows_affected(), 0);
    let insert = sqlx::query("INSERT INTO user_photos (user_id, data) VALUES ($1, 'x')")
        .bind(ole_id)
        .execute(&mut *tx)
        .await;
    assert!(insert.is_err());
}

#[sqlx::test]
async fn bildet_forsvinner_med_kontoen(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let ole_id = member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let a = app(pool.clone());
    let ole = login(&a, "ole@test.no").await;
    assert_eq!(put(&a, &ole, o, ole_id).await, StatusCode::OK);
    let body = json!({ "password": "passord123" });
    let (s, r) = call(&a, "POST", "/api/me/slett", Some(&ole), None, Some(body)).await;
    assert!(s.is_success(), "{r}");
    let left: i64 = sqlx::query_scalar("SELECT count(*) FROM user_photos")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
}
