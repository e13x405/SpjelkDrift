//! Veiroder i ruter: lagring, rekkefølge, validering og kundeskille.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, org};
use serde_json::json;
use spjelkdrift_server::db::scoped_tx;
use sqlx::PgPool;

fn linje(lon: f64) -> serde_json::Value {
    json!({ "type": "LineString", "coordinates": [[lon, 59.9], [lon + 0.001, 59.901]] })
}

#[sqlx::test]
async fn veiroder_lagres_i_rekkefolge_og_er_skilt_mellom_kunder(pool: PgPool) {
    let (org_a, user_a) = org(&pool, "A", "a@test.no").await;
    let (org_b, _) = org(&pool, "B", "b@test.no").await;
    enable(&pool, org_a, &["sesongdrift"]).await;
    enable(&pool, org_b, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let a = login(&app, "a@test.no").await;
    let b = login(&app, "b@test.no").await;

    let (s, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&a),
        Some(org_a),
        Some(json!({
            "name": "Rode Nord",
            "site_ids": [],
            "roads": [
                { "kind": "transport", "geometry": linje(10.0) },
                { "kind": "jobb", "name": "  Furuveien ", "geometry": linje(10.1) },
            ],
        })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{rute}");
    assert_eq!(rute["roads"][0]["kind"], "transport");
    assert_eq!(rute["roads"][0]["name"], json!(null));
    assert_eq!(rute["roads"][1]["name"], "Furuveien");
    assert_eq!(rute["roads"][1]["geometry"]["type"], "LineString");
    let rid = rute["id"].as_str().unwrap().to_string();

    // Uten `roads` beholdes veirodene; en tom liste fjerner dem.
    let (s, uendret) = call(
        &app,
        "PUT",
        &format!("/api/sesongdrift/ruter/{rid}"),
        Some(&a),
        Some(org_a),
        Some(json!({ "name": "Rode Nord 2", "site_ids": [] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{uendret}");
    assert_eq!(uendret["roads"].as_array().unwrap().len(), 2);
    let (_, tom) = call(
        &app,
        "PUT",
        &format!("/api/sesongdrift/ruter/{rid}"),
        Some(&a),
        Some(org_a),
        Some(json!({ "name": "Rode Nord 2", "site_ids": [], "roads": [] })),
    )
    .await;
    assert_eq!(tom["roads"].as_array().unwrap().len(), 0);

    // Ugyldig type og ugyldig geometri avvises.
    for road in [
        json!({ "kind": "sti", "geometry": linje(10.0) }),
        json!({ "kind": "jobb", "geometry": { "type": "Point", "coordinates": [10.0, 59.9] } }),
        json!({ "kind": "jobb", "geometry": { "type": "LineString", "coordinates": [[10.0, 59.9]] } }),
    ] {
        let (s, _) = call(
            &app,
            "PUT",
            &format!("/api/sesongdrift/ruter/{rid}"),
            Some(&a),
            Some(org_a),
            Some(json!({ "name": "X", "site_ids": [], "roads": [road] })),
        )
        .await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
    }

    // B ser ingenting av A sine veiroder, og kan ikke endre ruten.
    call(
        &app,
        "PUT",
        &format!("/api/sesongdrift/ruter/{rid}"),
        Some(&a),
        Some(org_a),
        Some(json!({ "name": "Rode Nord 2", "site_ids": [], "roads": [{ "kind": "jobb", "geometry": linje(10.0) }] })),
    )
    .await;
    let (_, bs) = call(&app, "GET", "/api/sesongdrift/ruter", Some(&b), Some(org_b), None).await;
    assert_eq!(bs.as_array().unwrap().len(), 0);
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/sesongdrift/ruter/{rid}"),
        Some(&b),
        Some(org_b),
        Some(json!({ "name": "Kapret", "site_ids": [], "roads": [] })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    sqlx::query("INSERT INTO routes (id, organization_id, name) VALUES (gen_random_uuid(), $1, 'B-rute')")
        .bind(org_b)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO route_roads (organization_id, route_id, position, kind, shape)
         SELECT organization_id, id, 0, 'jobb', ST_GeomFromText('LINESTRING(10 59, 10.1 59.1)', 4326) FROM routes WHERE organization_id = $1",
    )
    .bind(org_b)
    .execute(&pool)
    .await
    .unwrap();
    let mut tx = scoped_tx(&pool, user_a, Some(org_a)).await.unwrap();
    let andres: i64 = sqlx::query_scalar("SELECT count(*) FROM route_roads WHERE organization_id <> $1")
        .bind(org_a)
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(andres, 0);
}

#[sqlx::test]
async fn veifelt_som_flere_linjer(pool: PgPool) {
    let (org_a, _) = org(&pool, "A", "a@test.no").await;
    enable(&pool, org_a, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let a = login(&app, "a@test.no").await;
    let felt = json!({ "type": "MultiLineString", "coordinates": [
        [[10.0, 59.9], [10.001, 59.901]], [[10.002, 59.9], [10.003, 59.901]] ] });
    let (s, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&a),
        Some(org_a),
        Some(json!({ "name": "Felt", "site_ids": [], "roads": [{ "kind": "jobb", "name": "Granlia", "geometry": felt }] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{rute}");
    assert_eq!(rute["roads"][0]["geometry"]["type"], "MultiLineString");
    assert_eq!(rute["roads"][0]["geometry"]["coordinates"].as_array().unwrap().len(), 2);
    let ugyldig = json!({ "type": "MultiLineString", "coordinates": [[[10.0, 59.9]]] });
    let (s, _) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&a),
        Some(org_a),
        Some(json!({ "name": "Feil", "site_ids": [], "roads": [{ "kind": "jobb", "geometry": ugyldig }] })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}
