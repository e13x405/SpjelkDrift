//! Punkter på stedet (kum, fartshump, hvor snøen skal) og portkoder: hvem som ser hva, og at koden ikke lekker.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, get_bytes, login, member, org};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

async fn sted(app: &axum::Router, t: &str, o: Uuid) -> String {
    let (s, r) = call(
        app,
        "POST",
        "/api/steder",
        Some(t),
        Some(o),
        Some(json!({ "name": "Skolen", "kind": "parkering", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    r["id"].as_str().unwrap().to_string()
}

#[sqlx::test]
async fn sjaforen_merker_punkter_og_bare_eieren_eller_lederen_endrer(pool: PgPool) {
    let (o, _) = org(&pool, "A", "leder@test.no").await;
    let (b, _) = org(&pool, "B", "annen@test.no").await;
    for x in [o, b] {
        enable(&pool, x, &["sesongdrift"]).await;
    }
    member(&pool, o, "ola@test.no", "Ola", "feltarbeider").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "leser@test.no", "Leser", "leser").await;
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let ola = login(&app, "ola@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let leser = login(&app, "leser@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    let skole = sted(&app, &leder, o).await;
    let url = format!("/api/steder/{skole}/punkter");

    // Sendt to ganger etter brudd i dekningen gir ett punkt.
    let id = Uuid::new_v4();
    let body = json!({ "id": id, "kind": "kum", "lat": 59.9001, "lon": 10.7001, "note": "  " });
    for _ in 0..2 {
        let (s, r) = call(&app, "POST", &url, Some(&ola), Some(o), Some(body.clone())).await;
        assert_eq!(s, StatusCode::OK, "{r}");
        assert_eq!(r["created_by_name"], "Ola");
        assert_eq!(r["note"], Value::Null);
    }
    let (_, steder) = call(&app, "GET", "/api/steder", Some(&kari), Some(o), None).await;
    assert_eq!(steder[0]["points"].as_array().unwrap().len(), 1);
    assert_eq!(steder[0]["points"][0]["kind"], "kum");
    assert_eq!(steder[0]["points"][0]["lat"], 59.9001);

    let ett = format!("{url}/{id}");
    let ny = json!({ "kind": "snoplass", "lat": 59.9002, "lon": 10.7002, "note": "Bak boden" });
    // En kollega og en som bare leser får ikke endre. En annen bedrift finner verken stedet eller punktet.
    for (t, x, venter) in [
        (&kari, o, StatusCode::FORBIDDEN),
        (&leser, o, StatusCode::FORBIDDEN),
        (&annen, b, StatusCode::NOT_FOUND),
    ] {
        assert_eq!(
            call(&app, "PUT", &ett, Some(t), Some(x), Some(ny.clone())).await.0,
            venter
        );
        assert_eq!(call(&app, "DELETE", &ett, Some(t), Some(x), None).await.0, venter);
    }
    let (s, _) = call(&app, "POST", &url, Some(&annen), Some(b), Some(body.clone())).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(&app, "POST", &url, Some(&leser), Some(o), Some(ny.clone())).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    let (s, r) = call(&app, "PUT", &ett, Some(&leder), Some(o), Some(ny)).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!((&r["kind"], &r["note"]), (&json!("snoplass"), &json!("Bak boden")));
    let (s, _) = call(&app, "DELETE", &ett, Some(&ola), Some(o), None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, steder) = call(&app, "GET", "/api/steder", Some(&ola), Some(o), None).await;
    assert_eq!(steder[0]["points"], json!([]));
}

#[sqlx::test]
async fn portkoden_vises_bare_for_dem_som_kjorer_og_lekker_ikke(pool: PgPool) {
    let (o, _) = org(&pool, "A", "leder@test.no").await;
    let (b, _) = org(&pool, "B", "annen@test.no").await;
    for x in [o, b] {
        enable(&pool, x, &["sesongdrift"]).await;
    }
    for rolle in [
        "feltarbeider",
        "leverandor",
        "forvalter",
        "brannvernleder",
        "leser",
        "kunde",
    ] {
        member(&pool, o, &format!("{rolle}@test.no"), rolle, rolle).await;
    }
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    let skole = sted(&app, &leder, o).await;
    let url = format!("/api/steder/{skole}/portkode");
    let kode = "K7391#";
    let alle = "/api/steder/portkoder";

    let (s, r) = call(
        &app,
        "PUT",
        &url,
        Some(&leder),
        Some(o),
        Some(json!({ "code": format!(" {kode} ") })),
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT, "{r}");

    for (rolle, ser) in [
        ("leder", true),
        ("feltarbeider", true),
        ("leverandor", true),
        ("forvalter", false),
        ("brannvernleder", false),
        ("leser", false),
        ("kunde", false),
    ] {
        let t = login(&app, &format!("{rolle}@test.no")).await;
        let (s, r) = call(&app, "GET", alle, Some(&t), Some(o), None).await;
        if ser {
            assert_eq!(r, json!([{ "site_id": skole, "code": kode }]), "{rolle}");
        } else {
            assert_eq!(s, StatusCode::FORBIDDEN, "{rolle}");
        }
        if rolle != "leder" {
            let (s, _) = call(&app, "PUT", &url, Some(&t), Some(o), Some(json!({ "code": "x" }))).await;
            assert_eq!(s, StatusCode::FORBIDDEN, "{rolle}");
        }
    }
    let (_, r) = call(&app, "GET", alle, Some(&annen), Some(b), None).await;
    assert_eq!(r, json!([]));
    let (s, _) = call(&app, "PUT", &url, Some(&annen), Some(b), Some(json!({ "code": "x" }))).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Verken stedslisten, endringsloggen eller eksporten har koden.
    let (_, steder) = call(&app, "GET", "/api/steder", Some(&leder), Some(o), None).await;
    assert!(!steder.to_string().contains(kode));
    let (_, logg) = call(&app, "GET", "/api/org/endringslogg", Some(&leder), Some(o), None).await;
    let logg = logg.to_string();
    assert!(logg.contains("site.access_code") && !logg.contains(kode), "{logg}");
    let (s, _, _, fil) = get_bytes(&app, "/api/org/eksport", &leder, o).await;
    assert_eq!(s, StatusCode::OK);
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(fil)).unwrap();
    for i in 0..zip.len() {
        let tekst = std::io::read_to_string(zip.by_index(i).unwrap()).unwrap();
        assert!(!tekst.contains(kode));
    }

    // Tom kode fjerner den.
    let (s, _) = call(&app, "PUT", &url, Some(&leder), Some(o), Some(json!({ "code": "" }))).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, r) = call(&app, "GET", alle, Some(&leder), Some(o), None).await;
    assert_eq!(r, json!([]));
}
