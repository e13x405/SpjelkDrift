//! Fartshumper og kummer på stedene fra vegdatabanken (her en lokal etterligning av NVDB).

mod common;

use axum::{Json, Router, extract::Path, http::StatusCode, routing::get};
use common::{app, call, enable, login, member, org};
use serde_json::{Value, json};
use spjelkdrift_server::vegdata;
use sqlx::PgPool;

fn objekt(id: i64, lat: f64, lon: f64, egenskaper: Value) -> Value {
    json!({ "id": id, "egenskaper": egenskaper, "geometri": { "srid": 4326, "wkt": format!("POINT Z ({lat} {lon} 1.0)") } })
}

async fn nvdb(Path(slag): Path<i32>) -> Json<Value> {
    let objekter = match slag {
        103 => vec![
            objekt(1, 59.9001, 10.7001, json!([{ "navn": "Type", "verdi": "Fartshump" }])),
            objekt(2, 59.9100, 10.7001, json!([])), // en kilometer unna
        ],
        83 => vec![
            objekt(
                3,
                59.9002,
                10.7,
                json!([{ "navn": "Lokk/rist, type", "verdi": "Kuppelrist, høy" }]),
            ),
            objekt(
                4,
                59.9,
                10.7002,
                json!([{ "navn": "Lokk/rist, type", "verdi": "Kuppelrist, flat" }]),
            ),
            objekt(6, 59.92, 10.7, json!([])), // der stedet flyttes
            json!({ "id": 5, "geometri": { "wkt": "LINESTRING (1 2, 3 4)" } }),
        ],
        _ => vec![],
    };
    // NVDB peker til en neste side også når denne er den siste.
    Json(json!({ "objekter": objekter, "metadata": { "neste": { "href": "http://127.0.0.1:1/finnes-ikke" } } }))
}

/// (nvdb_id, bekreftet) for punktene på det første stedet.
async fn punkter(app: &Router, t: &str, o: uuid::Uuid) -> (Vec<(Option<i64>, bool)>, Value) {
    let (_, r) = call(app, "GET", "/api/steder", Some(t), Some(o), None).await;
    let mut p: Vec<_> = r[0]["points"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| (p["nvdb_id"].as_i64(), p["confirmed"].as_bool().unwrap()))
        .collect();
    p.sort();
    (p, r[0].clone())
}

#[sqlx::test]
async fn hentes_av_seg_selv_og_lederen_kan_bekrefte_og_skjule(pool: PgPool) {
    let (o, _) = org(&pool, "A", "leder@test.no").await;
    let (b, _) = org(&pool, "B", "annen@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    member(&pool, o, "ola@test.no", "Ola", "feltarbeider").await;
    let lytter = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", lytter.local_addr().unwrap());
    tokio::spawn(async move {
        axum::serve(lytter, Router::new().route("/{slag}", get(nvdb)))
            .await
            .unwrap()
    });
    let app = app(pool.clone());
    let t = login(&app, "leder@test.no").await;
    let ola = login(&app, "ola@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    let sted = |lat: f64| json!({ "name": "Skolen", "kind": "privat", "lat": lat, "lon": 10.7 });
    let (_, r) = call(&app, "POST", "/api/steder", Some(&t), Some(o), Some(sted(59.9))).await;
    let url = format!("/api/steder/{}", r["id"].as_str().unwrap());
    // Uten Brøyting hentes ingenting.
    call(&app, "POST", "/api/steder", Some(&annen), Some(b), Some(sted(59.9))).await;

    // Er NVDB nede, prøves stedet igjen senere, og ingenting går tapt.
    assert_eq!(vegdata::fill(&pool, "http://127.0.0.1:1").await.unwrap(), 0);
    assert_eq!(vegdata::fill(&pool, &base).await.unwrap(), 0);
    let snart = "UPDATE sites SET nvdb_next_at = now()";
    sqlx::query(snart).execute(&pool).await.unwrap();

    assert_eq!(vegdata::fill(&pool, &base).await.unwrap(), 1);
    assert_eq!(vegdata::fill(&pool, &base).await.unwrap(), 0);
    let (p, r) = punkter(&app, &ola, o).await;
    assert_eq!(p, [(Some(1), false), (Some(3), false), (Some(4), false)]);
    let punkt = |id: i64| {
        r["points"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["nvdb_id"] == id)
            .unwrap()
            .clone()
    };
    // Bare en rist som stikker opp, har forklaring.
    assert_eq!(
        (&punkt(3)["note"], &punkt(4)["note"]),
        (&json!("Kuppelrist, høy"), &Value::Null)
    );
    let ett = |id: i64| format!("{url}/punkter/{}", punkt(id)["id"].as_str().unwrap());

    // Lederen bekrefter 3 og skjuler 1. Sjåføren får ikke. Merkes kum 4 for hånd, er det fra NVDB til overs.
    let (s, _) = call(&app, "DELETE", &ett(1), Some(&ola), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let lagre = json!({ "kind": "kum", "lat": 59.9002, "lon": 10.7, "note": "Kuppelrist, høy" });
    let (s, r) = call(&app, "PUT", &ett(3), Some(&t), Some(o), Some(lagre)).await;
    assert_eq!((s, &r["confirmed"]), (StatusCode::OK, &json!(true)));
    let (s, _) = call(&app, "DELETE", &ett(1), Some(&t), Some(o), None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let for_hand = json!({ "kind": "kum", "lat": 59.90001, "lon": 10.7002 });
    call(
        &app,
        "POST",
        &format!("{url}/punkter"),
        Some(&ola),
        Some(o),
        Some(for_hand),
    )
    .await;
    sqlx::query(snart).execute(&pool).await.unwrap();
    assert_eq!(vegdata::fill(&pool, &base).await.unwrap(), 1);
    let (p, r) = punkter(&app, &t, o).await;
    assert_eq!(p, [(None, true), (Some(3), true)]);
    assert_eq!(r["hidden_points"], 1);

    // De skjulte kan vises igjen, bare av lederen, og bare i egen bedrift.
    let vis = format!("{url}/punkter/vis-skjulte");
    let (s, _) = call(&app, "POST", &vis, Some(&ola), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    enable(&pool, b, &["sesongdrift"]).await;
    let (s, _) = call(&app, "POST", &vis, Some(&annen), Some(b), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(&app, "POST", &vis, Some(&t), Some(o), None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert_eq!(punkter(&app, &t, o).await.0.len(), 3);

    // Flyttes stedet, hentes det på nytt. Det ingen har sett over, ryddes bort.
    call(&app, "PUT", &url, Some(&t), Some(o), Some(sted(59.92))).await;
    assert_eq!(vegdata::fill(&pool, &base).await.unwrap(), 2); // og stedet til B, som nå har Brøyting
    let (p, _) = punkter(&app, &t, o).await;
    assert_eq!(p, [(None, true), (Some(3), true), (Some(6), false)]);
}
