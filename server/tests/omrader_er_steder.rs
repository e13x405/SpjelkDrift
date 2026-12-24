//! Et område er et sted: det lagres med flere former og øyer, og områder tegnet i eldre ruter er gjort om til steder.

mod common;

use axum::http::StatusCode;
use common::*;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

const MIGRASJON: &str = include_str!("../migrations/20261224130000_omrader_er_steder.sql");

fn firkant(lon: f64, lat: f64) -> String {
    let (o, n) = (lon + 0.001, lat + 0.001);
    format!("(({lon} {lat}, {o} {lat}, {o} {n}, {lon} {n}, {lon} {lat}))")
}

async fn sted(pool: &PgPool, org: Uuid, navn: &str, lon: f64, lat: f64) -> Uuid {
    sqlx::query_scalar(
        "INSERT INTO sites (organization_id, name, position)
         VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326)) RETURNING id",
    )
    .bind(org)
    .bind(navn)
    .bind(lon)
    .bind(lat)
    .fetch_one(pool)
    .await
    .unwrap()
}

async fn rute(pool: &PgPool, org: Uuid, navn: &str, steder: &[(Uuid, i32)], omrader: &[(Option<&str>, String, i32)]) {
    let id: Uuid = sqlx::query_scalar("INSERT INTO routes (organization_id, name) VALUES ($1, $2) RETURNING id")
        .bind(org)
        .bind(navn)
        .fetch_one(pool)
        .await
        .unwrap();
    for (i, (sted, steg)) in steder.iter().enumerate() {
        sqlx::query(
            "INSERT INTO route_sites (organization_id, route_id, site_id, position, step) VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(org)
        .bind(id)
        .bind(sted)
        .bind(i as i32 + 1)
        .bind(steg)
        .execute(pool)
        .await
        .unwrap();
    }
    for (i, (navn, wkt, steg)) in omrader.iter().enumerate() {
        sqlx::query(
            "INSERT INTO route_roads (organization_id, route_id, position, kind, name, shape, step)
             VALUES ($1, $2, $3, 'omrade', $4, ST_GeomFromText($5, 4326), $6)",
        )
        .bind(org)
        .bind(id)
        .bind(i as i32)
        .bind(navn)
        .bind(wkt)
        .bind(steg)
        .execute(pool)
        .await
        .unwrap();
    }
}

#[sqlx::test]
async fn omrader_i_gamle_ruter_blir_steder(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    let (annen, _) = org(&pool, "B", "b@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    enable(&pool, annen, &["sesongdrift"]).await;
    // Slik databasen var før migrasjonen.
    sqlx::raw_sql(
        "ALTER TABLE route_roads DROP CONSTRAINT route_roads_kind_check;
         ALTER TABLE route_roads ADD CONSTRAINT route_roads_kind_check CHECK (kind IN ('jobb', 'transport', 'omrade'));",
    )
    .execute(&pool)
    .await
    .unwrap();

    let forst = sted(&pool, o, "Først", 10.5, 59.5).await;
    let butikk = sted(&pool, o, "Butikken", 10.0005, 59.9005).await;
    let sist = sted(&pool, o, "Sist", 10.6, 59.6).await;
    let rundt_butikken = format!("POLYGON{}", firkant(10.0, 59.9));
    let to_former = format!("MULTIPOLYGON({}, {})", firkant(10.1, 59.9), firkant(10.11, 59.9));
    let uten_navn = format!("POLYGON{}", firkant(10.2, 59.9));
    rute(
        &pool,
        o,
        "Nord",
        &[(forst, 0), (butikk, 2), (sist, 4)],
        &[
            (Some("P-plassen"), to_former.clone(), 1),
            (Some("Bak"), rundt_butikken, 3),
            (None, uten_navn, 5),
        ],
    )
    .await;
    // En kopi av ruta har samme område, og en annen bedrift har tilfeldigvis tegnet det likt.
    rute(
        &pool,
        o,
        "Nord (kopi)",
        &[],
        &[(Some("P-plassen"), to_former.clone(), 0)],
    )
    .await;
    rute(&pool, annen, "Sør", &[], &[(Some("Vår plass"), to_former, 0)]).await;

    sqlx::raw_sql(MIGRASJON).execute(&pool).await.unwrap();

    let app = app(pool.clone());
    let t = login(&app, "admin@test.no").await;
    let (_, steder) = call(&app, "GET", "/api/steder", Some(&t), Some(o), None).await;
    let steder = steder.as_array().unwrap();
    assert_eq!(steder.len(), 5, "to nye steder, ingen dobbelt: {steder:?}");
    let finn = |id: &Value| steder.iter().find(|s| &s["id"] == id).unwrap();

    let (_, ruter) = call(&app, "GET", "/api/sesongdrift/ruter", Some(&t), Some(o), None).await;
    let nord = ruter.as_array().unwrap().iter().find(|r| r["name"] == "Nord").unwrap();
    let kopi = ruter
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "Nord (kopi)")
        .unwrap();
    let ids = nord["site_ids"].as_array().unwrap();
    let navn: Vec<_> = ids.iter().map(|id| finn(id)["name"].as_str().unwrap()).collect();
    assert_eq!(navn, ["Først", "P-plassen", "Butikken", "Sist", "Område på Nord"]);
    assert_eq!(nord["roads"], json!([]));
    assert_eq!(kopi["site_ids"], json!([ids[1]]));

    let plass = finn(&ids[1]);
    assert_eq!(plass["kind"], "parkering");
    assert_eq!(plass["geometry"]["type"], "MultiPolygon");
    // Stedet som lå inne på området, har fått formen.
    assert_eq!(finn(&json!(butikk))["geometry"]["type"], "Polygon");

    let b = login(&app, "b@test.no").await;
    let (_, andres) = call(&app, "GET", "/api/steder", Some(&b), Some(annen), None).await;
    assert_eq!(andres.as_array().unwrap().len(), 1);
    assert_eq!(andres[0]["name"], "Vår plass");
}

#[sqlx::test]
async fn sted_kan_ha_flere_former_og_oyer(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let t = login(&app, "admin@test.no").await;

    let en = json!([[10.0, 59.9], [10.01, 59.9], [10.01, 59.91], [10.0, 59.91], [10.0, 59.9]]);
    let oy = json!([[10.002, 59.902], [10.004, 59.902], [10.004, 59.904], [10.002, 59.902]]);
    let to = json!([[10.02, 59.9], [10.03, 59.9], [10.03, 59.91], [10.02, 59.9]]);
    let geometry = json!({ "type": "MultiPolygon", "coordinates": [[en, oy], [to]] });
    let inn = json!({ "name": "P-plassen", "kind": "parkering", "geometry": geometry });
    let (s, r) = call(&app, "POST", "/api/steder", Some(&t), Some(o), Some(inn)).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["geometry"]["type"], "MultiPolygon");
    assert_eq!(r["geometry"]["coordinates"][0].as_array().map(Vec::len), Some(2));
    assert!(r["area_m2"].as_f64().unwrap() > 0.0);

    // Ruta tar ikke lenger imot områder som egne tegninger.
    let vei = json!({ "kind": "omrade", "geometry": { "type": "Polygon", "coordinates": [en] } });
    let inn = json!({ "name": "A", "site_ids": [r["id"]], "roads": [vei] });
    let (s, _) = call(&app, "POST", "/api/sesongdrift/ruter", Some(&t), Some(o), Some(inn)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}
