//! Bygget: etasjer og antall per type, enhetene som lages av seg selv, og endringer på enhetene.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, get_bytes, login, member, org, post_bytes};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

fn antall(b: &Value, etasje: &str, type_id: &Value) -> i64 {
    let f = b["floors"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["name"] == etasje)
        .unwrap();
    f["counts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["type_id"] == *type_id)
        .unwrap()["count"]
        .as_i64()
        .unwrap()
}

#[sqlx::test]
async fn antall_per_etasje_lager_enheter_med_historikk(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    enable(&pool, o, &["brannvern"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Storgata Næringsgård", "kind": "naering", "lat": 60.8, "lon": 10.7 })),
    )
    .await;
    let url = format!("/api/steder/{}/bygget", sted["id"].as_str().unwrap());

    // Tomt bygg foreslår de ferdige typene for brannvern.
    let (s, tom) = call(&app, "GET", &url, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{tom}");
    assert_eq!(tom["total"], 0);
    let forslag: Vec<&str> = tom["suggestions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["key"].as_str().unwrap())
        .collect();
    assert!(
        forslag.contains(&"slange") && forslag.contains(&"slukker"),
        "{forslag:?}"
    );

    // Feltarbeider kan se, men ikke endre.
    let (s, _) = call(&app, "GET", &url, Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = call(&app, "PUT", &url, Some(&kari), Some(o), Some(json!({ "floors": [] }))).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Første lagring tar i bruk de ferdige typene, kvartalsvis.
    let (s, b) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "floors": [
            { "name": "2. etg.", "counts": [{ "library_key": "slange", "count": 3 }, { "library_key": "slukker", "count": 1 }] },
            { "name": "1. etg.", "counts": [{ "library_key": "slange", "count": 2 }] }
        ] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(b["total"], 6);
    let typer = b["types"].as_array().unwrap();
    assert_eq!(typer.len(), 2);
    let slange = typer.iter().find(|t| t["equipment_type"] == "Slange").unwrap();
    assert_eq!(slange["interval_months"], 3);
    let slange_id = slange["id"].clone();
    assert_eq!(antall(&b, "2. etg.", &slange_id), 3);
    assert_eq!(b["floors"][0]["name"], "2. etg.", "rekkefølgen brukeren skrev");
    let navn: Vec<&str> = b["units"]
        .as_array()
        .unwrap()
        .iter()
        .map(|u| u["name"].as_str().unwrap())
        .collect();
    assert!(navn.contains(&"Slange 5") && navn.contains(&"Slukker 1"), "{navn:?}");
    assert!(
        !b["suggestions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["key"] == "slange")
    );

    // Ned fra 3 til 2 slanger i 2. etg.: den sist lagt til tas ut, nye får neste nummer.
    let etasje2 = b["floors"][0]["id"].clone();
    let (s, b) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "floors": [
            { "id": etasje2, "name": "2. etasje", "counts": [{ "type_id": slange_id, "count": 2 }] },
            { "name": "1. etg.", "counts": [{ "type_id": slange_id, "count": 3 }] }
        ] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(antall(&b, "2. etasje", &slange_id), 2);
    assert_eq!(antall(&b, "1. etg.", &slange_id), 3);
    let navn: Vec<&str> = b["units"]
        .as_array()
        .unwrap()
        .iter()
        .map(|u| u["name"].as_str().unwrap())
        .collect();
    assert!(navn.contains(&"Slange 6"), "{navn:?}");

    // En etasje med utstyr kan ikke tas bort før antallet er 0.
    let (s, _) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "floors": [{ "name": "1. etg.", "counts": [] }] })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);

    // Intervallet kan endres per type.
    let (s, t) = call(
        &app,
        "PUT",
        &format!("/api/utstyrstyper/{}", slange_id.as_str().unwrap()),
        Some(&admin),
        Some(o),
        Some(json!({ "interval_months": 6 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{t}");
    assert_eq!(t["interval_months"], 6);

    // Endringer fra runden: flyttet, fjernet (og angret), finnes ikke blir avvik. Trygt å sende to ganger.
    let enhet = b["units"][0]["id"].as_str().unwrap().to_string();
    let hendelser = format!("/api/objekter/{enhet}/hendelser");
    let etasje1 = b["floors"][1]["id"].clone();
    let flytt =
        json!({ "id": Uuid::new_v4(), "kind": "flyttet", "floor_id": etasje1, "pos_x_m": 12.5, "pos_y_m": 3.0 });
    for _ in 0..2 {
        let (s, e) = call(&app, "POST", &hendelser, Some(&kari), Some(o), Some(flytt.clone())).await;
        assert_eq!(s, StatusCode::OK, "{e}");
    }
    let (_, b) = call(&app, "GET", &url, Some(&admin), Some(o), None).await;
    let u = b["units"]
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["id"] == enhet)
        .unwrap();
    assert_eq!(u["floor_id"], etasje1);
    assert_eq!(u["pos_x_m"], 12.5);

    let (s, _) = call(
        &app,
        "POST",
        &hendelser,
        Some(&kari),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "kind": "fjernet" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (_, b) = call(&app, "GET", &url, Some(&admin), Some(o), None).await;
    assert!(
        !b["units"].as_array().unwrap().iter().any(|u| u["id"] == enhet),
        "fjernet er ute av runden"
    );
    let (s, _) = call(
        &app,
        "POST",
        &hendelser,
        Some(&admin),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "kind": "gjenopprettet" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    let (s, e) = call(
        &app,
        "POST",
        &hendelser,
        Some(&kari),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "kind": "finnes_ikke", "note": "Tomt skap" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{e}");
    assert!(e["deviation_id"].is_string());
    let (_, avvik) = call(&app, "GET", "/api/avvik", Some(&admin), Some(o), None).await;
    assert_eq!(avvik.as_array().unwrap().len(), 1);

    let (s, liste) = call(&app, "GET", &hendelser, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    let typer: Vec<&str> = liste
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["kind"].as_str().unwrap())
        .collect();
    assert_eq!(
        typer,
        ["finnes_ikke", "gjenopprettet", "fjernet", "flyttet", "lagt_til"]
    );
    assert_eq!(liste[0]["created_by_name"], "Kari");
}

#[sqlx::test]
async fn bygget_er_skjult_for_andre_bedrifter(pool: PgPool) {
    let (o1, _) = org(&pool, "Troas", "a@test.no").await;
    let (o2, _) = org(&pool, "Annen", "b@test.no").await;
    enable(&pool, o1, &["brannvern"]).await;
    let app = app(pool.clone());
    let a = login(&app, "a@test.no").await;
    let b = login(&app, "b@test.no").await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&a),
        Some(o1),
        Some(json!({ "name": "Bygg", "kind": "naering", "lat": 60.8, "lon": 10.7 })),
    )
    .await;
    let url = format!("/api/steder/{}/bygget", sted["id"].as_str().unwrap());
    let (s, byg) = call(
        &app,
        "PUT",
        &url,
        Some(&a),
        Some(o1),
        Some(json!({ "floors": [{ "name": "1. etg.", "counts": [{ "library_key": "nodlys", "count": 2 }] }] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{byg}");
    let enhet = byg["units"][0]["id"].as_str().unwrap();

    let (s, _) = call(&app, "GET", &url, Some(&b), Some(o2), None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "stedet finnes ikke for den andre bedriften");
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/objekter/{enhet}/hendelser"),
        Some(&b),
        Some(o2),
        Some(json!({ "id": Uuid::new_v4(), "kind": "fjernet" })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let etasjer: i64 = sqlx::query_scalar("SELECT count(*) FROM site_floors")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(etasjer, 1);
}

#[sqlx::test]
async fn runden_med_ok_avvik_fikset_og_ny_enhet(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    enable(&pool, o, &["brannvern", "bygg"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Storgata", "kind": "naering", "lat": 60.8, "lon": 10.7 })),
    )
    .await;
    let sted_id = sted["id"].as_str().unwrap().to_string();
    let url = format!("/api/steder/{sted_id}/bygget");
    let (_, b) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "floors": [{ "name": "1. etg.", "counts": [{ "library_key": "slange", "count": 3 }] }] })),
    )
    .await;
    let enheter: Vec<String> = b["units"]
        .as_array()
        .unwrap()
        .iter()
        .map(|u| u["id"].as_str().unwrap().to_string())
        .collect();
    assert!(b["units"][0]["last_checked_at"].is_null());
    let runde = Uuid::new_v4();

    // Ett OK-trykk: ingen punkter.
    let ok = json!({ "id": Uuid::new_v4(), "round_id": runde, "object_id": enheter[0] });
    let (s, c) = call(&app, "POST", "/api/kontroller", Some(&kari), Some(o), Some(ok.clone())).await;
    assert_eq!(s, StatusCode::OK, "{c}");
    assert_eq!(c["ok"], true);
    // Samme trykk sendt på nytt fra køen lagres én gang.
    let (s, _) = call(&app, "POST", "/api/kontroller", Some(&kari), Some(o), Some(ok)).await;
    assert_eq!(s, StatusCode::OK);

    // Avvik på et punkt, og et punkt fikset på stedet.
    let avvik = Uuid::new_v4();
    let (s, c) = call(
        &app,
        "POST",
        "/api/kontroller",
        Some(&kari),
        Some(o),
        Some(
            json!({ "id": Uuid::new_v4(), "round_id": runde, "object_id": enheter[1], "answers": [
            { "item_id": "p2", "ok": false, "note": "Lekker", "deviation_id": avvik },
            { "item_id": "p4", "ok": false, "fixed": true }
        ] }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{c}");
    assert_eq!(c["ok"], false);
    let (status, tittel): (String, String) = sqlx::query_as("SELECT status, title FROM deviations WHERE id = $1")
        .bind(avvik)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(status, "apen");
    assert!(tittel.starts_with("Slange 2:"), "{tittel}");
    let lukket: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM deviations WHERE status = 'lukket' AND closing_note = 'Fikset på stedet'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(lukket, 1);

    // Samme feil i neste runde blir ikke et nytt avvik.
    let (_, c2) = call(
        &app,
        "POST",
        "/api/kontroller",
        Some(&kari),
        Some(o),
        Some(
            json!({ "id": Uuid::new_v4(), "round_id": Uuid::new_v4(), "object_id": enheter[1], "answers": [
            { "item_id": "p2", "ok": false, "deviation_id": Uuid::new_v4() }
        ] }),
        ),
    )
    .await;
    assert_eq!(c2["answers"][0]["deviation_id"], json!(avvik));
    let apne: i64 = sqlx::query_scalar("SELECT count(*) FROM deviations WHERE status = 'apen'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(apne, 1);

    // Ukjent punkt avvises.
    let (s, _) = call(
        &app,
        "POST",
        "/api/kontroller",
        Some(&kari),
        Some(o),
        Some(
            json!({ "id": Uuid::new_v4(), "round_id": runde, "object_id": enheter[2],
                     "answers": [{ "item_id": "p99", "ok": false }] }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Ny enhet funnet i runden.
    let floor_id = b["floors"][0]["id"].clone();
    let type_id = b["types"][0]["id"].clone();
    let ny = json!({ "id": Uuid::new_v4(), "floor_id": floor_id, "type_id": type_id });
    let (s, u) = call(
        &app,
        "POST",
        &format!("{url}/enheter"),
        Some(&kari),
        Some(o),
        Some(ny.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{u}");
    assert_eq!(u["name"], "Slange 4");
    let (s, u2) = call(&app, "POST", &format!("{url}/enheter"), Some(&kari), Some(o), Some(ny)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(u2["id"], u["id"]);

    // Runden er ferdig: tall for rapporten.
    let (s, r) = call(
        &app,
        "POST",
        &format!("/api/runder/{runde}/ferdig"),
        Some(&kari),
        Some(o),
        Some(json!({})),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["checked"], 2);
    assert_eq!(r["ok"], 1);
    assert_eq!(r["fixed"], 1);
    assert_eq!(r["deviations"], 1);
    assert!(!r["finished_at"].is_null());

    // Bygget viser status per enhet.
    let (_, b) = call(&app, "GET", &url, Some(&kari), Some(o), None).await;
    let u = |id: &str| {
        b["units"]
            .as_array()
            .unwrap()
            .iter()
            .find(|u| u["id"] == id)
            .unwrap()
            .clone()
    };
    assert_eq!(u(&enheter[0])["last_ok"], true);
    assert!(!u(&enheter[0])["next_due"].is_null());
    assert_eq!(u(&enheter[1])["last_ok"], false);
    assert_eq!(u(&enheter[1])["open_deviations"], 1);
    assert_eq!(b["total"], 4);

    // Kontrollrapporten: lista på stedet og PDF-en.
    let (s, liste) = call(
        &app,
        "GET",
        &format!("/api/steder/{sted_id}/runder"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{liste}");
    let runde_s = runde.to_string();
    let rad = liste
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == runde_s.as_str())
        .unwrap();
    assert_eq!(rad["checked"], 2);
    assert_eq!(rad["deviations"], 1);
    let rapport = format!("/api/runder/{runde}/rapport");
    let (s, ct, cd, pdf) = get_bytes(&app, &rapport, &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(cd.contains("Kontrollrapport"), "{cd}");
    assert!(pdf.starts_with(b"%PDF-"));
    let (s, _, _, lang) = get_bytes(&app, &format!("{rapport}?detaljer=true"), &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert!(lang.len() > pdf.len(), "den detaljerte rapporten har alle enhetene");

    // Eieren får rapporten på kundesiden, men bare for sine steder.
    let kunde: Uuid =
        sqlx::query_scalar("INSERT INTO customers (organization_id, name) VALUES ($1, 'Storgata AS') RETURNING id")
            .bind(o)
            .fetch_one(&pool)
            .await
            .unwrap();
    let eier = member(&pool, o, "eier@test.no", "Eier", "kunde").await;
    sqlx::query("UPDATE memberships SET customer_id = $1 WHERE user_id = $2")
        .bind(kunde)
        .bind(eier)
        .execute(&pool)
        .await
        .unwrap();
    let eier = login(&app, "eier@test.no").await;
    let kunderapport = format!("/api/kundeside/runder/{runde}/rapport");
    let (s, _, _, _) = get_bytes(&app, &kunderapport, &eier, o).await;
    assert_eq!(s, StatusCode::NOT_FOUND, "stedet er ikke kundens ennå");
    sqlx::query("UPDATE sites SET customer_id = $1 WHERE id = $2::uuid")
        .bind(kunde)
        .bind(&sted_id)
        .execute(&pool)
        .await
        .unwrap();
    let (_, side) = call(&app, "GET", "/api/kundeside", Some(&eier), Some(o), None).await;
    assert_eq!(side["rounds"][0]["id"], runde_s.as_str(), "{side}");
    // Uten appen Bygg (bare Brøyting) har kundesiden verken kontroller eller brannvern.
    let bygg = |pa: bool| {
        sqlx::query("UPDATE organization_modules SET enabled = $2 WHERE organization_id = $1 AND module = 'bygg'")
            .bind(o)
            .bind(pa)
            .execute(&pool)
    };
    bygg(false).await.unwrap();
    let (_, uten) = call(&app, "GET", "/api/kundeside", Some(&eier), Some(o), None).await;
    for felt in ["rounds", "work", "maintenance", "fire"] {
        assert_eq!(uten[felt], json!([]), "{felt}: {uten}");
    }
    bygg(true).await.unwrap();
    let (s, ct, _, _) = get_bytes(&app, &kunderapport, &eier, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    let (s, _, _, _) = get_bytes(&app, &rapport, &eier, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "kunden bruker kundesiden");

    // Årshjulet viser runden som utført, neste kontroll som planlagt, og en fast oppgave på samme sted.
    let i_dag = chrono::Utc::now()
        .with_timezone(&chrono::FixedOffset::east_opt(3600).unwrap())
        .date_naive();
    let (s, p) = call(
        &app,
        "POST",
        "/api/planer",
        Some(&admin),
        Some(o),
        Some(
            json!({ "title": "Sjekk nødlys", "site_id": sted_id, "interval_unit": "uke", "interval_count": 1,
                     "next_due": i_dag + chrono::Days::new(20), "lead_days": 7, "module": "brannvern" }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{p}");
    let ar = chrono::Datelike::year(&i_dag)
        + i32::from(chrono::Datelike::month(&i_dag) == 12 && chrono::Datelike::day(&i_dag) > 10);
    let (s, aar) = call(
        &app,
        "GET",
        &format!("/api/arshjul?ar={ar}"),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{aar}");
    let rad = aar["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["site_id"] == sted_id.as_str())
        .unwrap();
    let poster = rad["entries"].as_array().unwrap();
    assert!(
        poster
            .iter()
            .any(|e| e["kind"] == "plan" && e["title"] == "Sjekk nødlys" && e["status"] == "planlagt"),
        "{rad}"
    );
    assert!(
        poster
            .iter()
            .any(|e| e["kind"] == "kontroll" && e["status"] == "planlagt" && e["module"] == "brannvern"),
        "{rad}"
    );
    if ar == chrono::Datelike::year(&i_dag) {
        assert!(
            poster
                .iter()
                .any(|e| e["round_id"] == runde_s.as_str() && e["status"] == "utfort"),
            "{rad}"
        );
    }
    let (s, _) = call(&app, "GET", "/api/arshjul", Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "feltarbeideren har ikke årshjulet");

    // En annen bedrift ser ikke runden.
    let (o2, _) = org(&pool, "Andre", "andre@test.no").await;
    let andre = login(&app, "andre@test.no").await;
    let (s, _) = call(
        &app,
        "GET",
        &format!("/api/runder/{runde}"),
        Some(&andre),
        Some(o2),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn tegning_plassering_og_angre(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    enable(&pool, o, &["brannvern"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Storgata", "kind": "naering", "lat": 60.8, "lon": 10.7 })),
    )
    .await;
    let url = format!("/api/steder/{}/bygget", sted["id"].as_str().unwrap());
    let (_, b) = call(
        &app,
        "PUT",
        &url,
        Some(&admin),
        Some(o),
        Some(json!({ "floors": [
            { "name": "1. etg.", "counts": [{ "library_key": "slange", "count": 2 }] },
            { "name": "2. etg.", "counts": [] }
        ] })),
    )
    .await;
    let etg1 = b["floors"][0]["id"].as_str().unwrap().to_string();
    let etg2 = b["floors"][1]["id"].as_str().unwrap().to_string();
    let s1 = b["units"][0]["id"].as_str().unwrap().to_string();
    let s2 = b["units"][1]["id"].as_str().unwrap().to_string();

    // Tegning: last opp, så ta i bruk. Feltarbeider kan ikke.
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    let fil = Uuid::new_v4();
    let opp = format!("/api/etasjer/{etg1}/tegning/fil?id={fil}");
    let (s, _) = post_bytes(&app, &opp, &kari, o, "image/png", png.clone()).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = post_bytes(&app, &opp, &admin, o, "image/png", png.clone()).await;
    assert_eq!(s, StatusCode::OK);
    let (s, t) = call(
        &app,
        "PUT",
        &format!("/api/etasjer/{etg1}/tegning"),
        Some(&admin),
        Some(o),
        Some(json!({ "file_id": fil, "width_px": 1000, "height_px": 700 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{t}");
    assert_eq!(t["m_per_px"], 0.02);
    let (s, _, _, bytes) = get_bytes(&app, &format!("/api/etasjer/{etg1}/tegning"), &kari, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(bytes, png);

    // Plasser i omvendt rekkefølge: klikkrekkefølgen blir rekkefølgen i runden.
    let (s, b) = call(
        &app,
        "PUT",
        &format!("{url}/plasseringer"),
        Some(&admin),
        Some(o),
        Some(json!({ "set_order": true, "units": [
            { "id": s2, "pos_x_m": 2.0, "pos_y_m": 3.0 },
            { "id": s1, "pos_x_m": 10.0, "pos_y_m": 3.0 }
        ] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(b["units"][0]["id"], json!(s2));
    assert_eq!(b["floors"][0]["drawing"]["width_px"], 1000);

    // Ny tegning i dobbel oppløsning plassert med to ankerpunkter: enhetene står der de stod.
    let fil2 = Uuid::new_v4();
    post_bytes(
        &app,
        &format!("/api/etasjer/{etg1}/tegning/fil?id={fil2}"),
        &admin,
        o,
        "image/png",
        png,
    )
    .await;
    let (s, t) = call(
        &app,
        "PUT",
        &format!("/api/etasjer/{etg1}/tegning"),
        Some(&admin),
        Some(o),
        Some(
            json!({ "file_id": fil2, "width_px": 2000, "height_px": 1400, "anchors": [
            { "px": 200.0, "py": 300.0, "x_m": 2.0, "y_m": 3.0 },
            { "px": 1000.0, "py": 300.0, "x_m": 10.0, "y_m": 3.0 }
        ] }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{t}");
    assert!((t["m_per_px"].as_f64().unwrap() - 0.01).abs() < 1e-9, "{t}");

    // Flyttet til 2. etg. i runden, og angret på web.
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/objekter/{s1}/hendelser"),
        Some(&kari),
        Some(o),
        Some(json!({ "id": Uuid::new_v4(), "kind": "flyttet", "floor_id": etg2 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (_, endringer) = call(&app, "GET", &format!("{url}/endringer"), Some(&admin), Some(o), None).await;
    let flytt = &endringer[0];
    assert_eq!(flytt["kind"], "flyttet");
    assert_eq!(flytt["floor_name"], "2. etg.");
    assert_eq!(flytt["prev_floor_name"], "1. etg.");
    let angre = format!("/api/objekthendelser/{}/angre", flytt["id"].as_str().unwrap());
    let (s, _) = call(&app, "POST", &angre, Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(&app, "POST", &angre, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = call(&app, "POST", &angre, Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::CONFLICT);
    let (_, b) = call(&app, "GET", &url, Some(&admin), Some(o), None).await;
    let enhet = b["units"]
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["id"] == json!(s1))
        .unwrap();
    assert_eq!(enhet["floor_id"], json!(etg1));
    assert_eq!(enhet["pos_x_m"], 10.0);

    // En annen bedrift får ikke tegningen.
    let (o2, _) = org(&pool, "Andre", "andre@test.no").await;
    let andre = login(&app, "andre@test.no").await;
    let (s, _, _, _) = get_bytes(&app, &format!("/api/etasjer/{etg1}/tegning"), &andre, o2).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}
