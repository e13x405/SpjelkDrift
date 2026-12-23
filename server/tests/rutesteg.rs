//! Én felles rekkefølge for steder og veiroder i en rute.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, org};
use serde_json::{Value, json};
use sqlx::PgPool;

fn linje(lon: f64) -> Value {
    json!({ "type": "LineString", "coordinates": [[lon, 59.9], [lon + 0.001, 59.901]] })
}

fn steg(liste: &[(&str, i32)]) -> Value {
    Value::Array(liste.iter().map(|(k, i)| json!({ "kind": k, "index": i })).collect())
}

#[sqlx::test]
async fn steder_og_veier_har_en_felles_rekkefolge(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let t = login(&app, "admin@test.no").await;

    let mut ids = Vec::new();
    for navn in ["Skolen", "Coop"] {
        let (s, r) = call(
            &app,
            "POST",
            "/api/steder",
            Some(&t),
            Some(o),
            Some(json!({ "name": navn, "kind": "vei", "lat": 59.9, "lon": 10.7 })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{r}");
        ids.push(r["id"].clone());
    }
    let veier = json!([
        { "kind": "jobb", "name": "Furuveien", "geometry": linje(10.0) },
        { "kind": "transport", "geometry": linje(10.1) },
    ]);

    // Uten rekkefølge kommer stedene først.
    let (s, r) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&t),
        Some(o),
        Some(json!({ "name": "A", "site_ids": ids, "roads": veier })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["steps"], steg(&[("sted", 0), ("sted", 1), ("vei", 0), ("vei", 1)]));

    // Med rekkefølge blandes de.
    let blandet = steg(&[("sted", 0), ("vei", 0), ("sted", 1), ("vei", 1)]);
    let (s, r) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&t),
        Some(o),
        Some(json!({ "name": "B", "site_ids": ids, "roads": veier, "steps": blandet })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["steps"], blandet);
    assert_eq!(r["site_ids"], json!(ids));
    let url = format!("/api/sesongdrift/ruter/{}", r["id"].as_str().unwrap());

    // Uten veier i forespørselen beholdes de, og en ny rekkefølge gjelder dem.
    let omvendt = steg(&[("vei", 1), ("vei", 0), ("sted", 1), ("sted", 0)]);
    let (s, r) = call(
        &app,
        "PUT",
        &url,
        Some(&t),
        Some(o),
        Some(json!({ "name": "B", "site_ids": ids, "steps": omvendt })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    // Stedene kommer tilbake i kjørerekkefølge, så Coop er nå `sted 0`.
    assert_eq!(r["site_ids"], json!([ids[1], ids[0]]));
    assert_eq!(r["steps"], steg(&[("vei", 1), ("vei", 0), ("sted", 0), ("sted", 1)]));
    assert_eq!(r["roads"].as_array().unwrap().len(), 2);
    assert_eq!(r["roads"][0]["name"], "Furuveien");

    // Hvert sted og hver vei må med nøyaktig én gang.
    for ugyldig in [
        steg(&[("sted", 0), ("vei", 0), ("vei", 1)]),
        steg(&[("sted", 0), ("sted", 0), ("vei", 0), ("vei", 1)]),
        steg(&[("sted", 0), ("sted", 1), ("vei", 0), ("vei", 2)]),
        steg(&[("sted", 0), ("sted", 1), ("vei", 0), ("vei", -1)]),
    ] {
        let (s, svar) = call(
            &app,
            "PUT",
            &url,
            Some(&t),
            Some(o),
            Some(json!({ "name": "B", "site_ids": ids, "steps": ugyldig })),
        )
        .await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{svar}");
    }
}

#[sqlx::test]
async fn omrade_lagres_som_flate_og_apen_ring_avvises(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let t = login(&app, "admin@test.no").await;

    let ring =
        json!({ "type": "Polygon", "coordinates": [[[10.0, 59.9], [10.001, 59.9], [10.001, 59.901], [10.0, 59.9]]] });
    let (s, r) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&t),
        Some(o),
        Some(json!({ "name": "A", "site_ids": [], "roads": [{ "kind": "omrade", "name": "P-plassen", "geometry": ring }] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["roads"][0]["kind"], "omrade");
    assert_eq!(r["roads"][0]["geometry"]["type"], "Polygon");

    let aapen =
        json!({ "type": "Polygon", "coordinates": [[[10.0, 59.9], [10.001, 59.9], [10.001, 59.901], [10.002, 59.9]]] });
    let (s, _) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&t),
        Some(o),
        Some(json!({ "name": "B", "site_ids": [], "roads": [{ "kind": "omrade", "geometry": aapen }] })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

#[sqlx::test]
async fn omrade_kan_ha_oyer(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let t = login(&app, "admin@test.no").await;

    let ytre = json!([[10.0, 59.9], [10.01, 59.9], [10.01, 59.91], [10.0, 59.91], [10.0, 59.9]]);
    let oy = json!([[10.002, 59.902], [10.004, 59.902], [10.004, 59.904], [10.002, 59.902]]);
    let med_oy = json!({ "type": "Polygon", "coordinates": [ytre, oy] });
    let (s, r) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&t),
        Some(o),
        Some(json!({ "name": "A", "site_ids": [], "roads": [{ "kind": "omrade", "geometry": med_oy }] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(
        r["roads"][0]["geometry"]["coordinates"].as_array().map(Vec::len),
        Some(2)
    );

    // En øy som ikke er lukket avvises.
    let aapen_oy = json!([[10.002, 59.902], [10.004, 59.902], [10.004, 59.904], [10.003, 59.903]]);
    let (s, _) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&t),
        Some(o),
        Some(json!({ "name": "B", "site_ids": [], "roads": [{ "kind": "omrade", "geometry": { "type": "Polygon", "coordinates": [ytre, aapen_oy] } }] })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

#[sqlx::test]
async fn omrade_kan_ha_flere_frittstaende_former(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let t = login(&app, "admin@test.no").await;

    let en = json!([[10.0, 59.9], [10.01, 59.9], [10.01, 59.91], [10.0, 59.91], [10.0, 59.9]]);
    let oy = json!([[10.002, 59.902], [10.004, 59.902], [10.004, 59.904], [10.002, 59.902]]);
    let to = json!([[10.02, 59.9], [10.03, 59.9], [10.03, 59.91], [10.02, 59.9]]);
    let aapen = json!([[10.02, 59.9], [10.03, 59.9], [10.03, 59.91], [10.021, 59.9]]);
    for (coordinates, status) in [
        (json!([[en, oy], [to]]), StatusCode::OK),
        (json!([[en, oy], [aapen]]), StatusCode::BAD_REQUEST),
        (json!([[en], []]), StatusCode::BAD_REQUEST),
        (json!([]), StatusCode::BAD_REQUEST),
    ] {
        let geometry = json!({ "type": "MultiPolygon", "coordinates": coordinates });
        let (s, r) = call(
            &app,
            "POST",
            "/api/sesongdrift/ruter",
            Some(&t),
            Some(o),
            Some(json!({ "name": "A", "site_ids": [], "roads": [{ "kind": "omrade", "geometry": geometry }] })),
        )
        .await;
        assert_eq!(s, status, "{r}");
        if s == StatusCode::OK {
            let lagret = &r["roads"][0]["geometry"];
            assert_eq!(lagret["type"], "MultiPolygon");
            assert_eq!(lagret["coordinates"].as_array().map(Vec::len), Some(2));
            assert_eq!(lagret["coordinates"][0].as_array().map(Vec::len), Some(2));
        }
    }
}

#[sqlx::test]
async fn stedene_lagres_i_kjorerekkefolge(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let t = login(&app, "admin@test.no").await;

    let mut ids = Vec::new();
    for navn in ["Skolen", "Coop"] {
        let (s, r) = call(
            &app,
            "POST",
            "/api/steder",
            Some(&t),
            Some(o),
            Some(json!({ "name": navn, "kind": "vei", "lat": 59.9, "lon": 10.7 })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{r}");
        ids.push(r["id"].clone());
    }

    // Stedene er dratt om: steg sier Coop først, selv om `site_ids` har Skolen først.
    let (s, r) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&t),
        Some(o),
        Some(json!({ "name": "A", "site_ids": ids, "steps": steg(&[("sted", 1), ("sted", 0)]) })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["site_ids"], json!([ids[1], ids[0]]));
    assert_eq!(r["steps"], steg(&[("sted", 0), ("sted", 1)]));
}
