//! Kjernen: objekter, sjekklister, oppgaver, avvik og bilder.

mod common;

use axum::http::StatusCode;
use common::{app, call, get_bytes, login, member, org, post_bytes};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

const JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10, b'J', b'F', b'I', b'F', 0, 1];
/// 2 x 1 piksler.
const PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0xd, 0xa, 0x1a, 0xa, 0x0, 0x0, 0x0, 0xd, 0x49, 0x48, 0x44, 0x52, 0x0, 0x0, 0x0, 0x2, 0x0,
    0x0, 0x0, 0x1, 0x8, 0x2, 0x0, 0x0, 0x0, 0x7b, 0x40, 0xe8, 0xdd, 0x0, 0x0, 0x0, 0xd, 0x49, 0x44, 0x41, 0x54, 0x78,
    0x9c, 0x63, 0xe0, 0x5a, 0x74, 0x1, 0x88, 0x0, 0x8, 0xdf, 0x2, 0xf9, 0x1b, 0xc5, 0x68, 0x9d, 0x0, 0x0, 0x0, 0x0,
    0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
];

async fn sted(app: &axum::Router, token: &str, org: Uuid) -> Value {
    let (s, sted) = call(
        app,
        "POST",
        "/api/steder",
        Some(token),
        Some(org),
        Some(json!({ "name": "Lia borettslag", "kind": "naering", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{sted}");
    sted
}

#[sqlx::test]
async fn oppgave_med_sjekkliste_avvik_og_bilde(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let arbeider = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "ola@test.no", "Ola", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let ola = login(&app, "ola@test.no").await;

    let sted = sted(&app, &admin, o).await;
    let (s, objekt) = call(
        &app,
        "POST",
        "/api/objekter",
        Some(&admin),
        Some(o),
        Some(
            json!({ "site_id": sted["id"], "name": "Pulverapparat 6 kg", "category": "Brannslukker",
                     "location": "Oppgang A, 1. etg" }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{objekt}");
    assert_eq!(objekt["site_name"], "Lia borettslag");

    let (s, mal) = call(
        &app,
        "POST",
        "/api/sjekklister",
        Some(&admin),
        Some(o),
        Some(
            json!({ "name": "Månedlig kontroll slukker", "module": "brannvern", "items": [
            { "id": "p1", "text": "Plombe hel", "kind": "sjekk" },
            { "id": "p2", "text": "Manometer i grønt felt", "kind": "sjekk" },
            { "id": "p3", "text": "Trykk (bar)", "kind": "tall" }
        ] }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{mal}");
    // Like id-er på punktene avvises.
    let (s, _) = call(
        &app,
        "POST",
        "/api/sjekklister",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Feil", "items": [
            { "id": "p1", "text": "A", "kind": "sjekk" }, { "id": "p1", "text": "B", "kind": "sjekk" }] })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let (s, oppgave) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(
            json!({ "title": "Kontroll slukker", "object_id": objekt["id"], "template_id": mal["id"],
                     "assigned_to": arbeider, "due_date": "2026-12-20" }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{oppgave}");
    assert_eq!(oppgave["site_id"], sted["id"], "stedet hentes fra objektet");
    assert_eq!(oppgave["checklist"].as_array().unwrap().len(), 3);
    let id = oppgave["id"].as_str().unwrap();

    // Kari ser oppgaven, Ola ser den ikke (tildelt Kari).
    let (_, kari_liste) = call(&app, "GET", "/api/oppgaver", Some(&kari), Some(o), None).await;
    assert_eq!(kari_liste.as_array().unwrap().len(), 1);
    let (_, ola_liste) = call(&app, "GET", "/api/oppgaver", Some(&ola), Some(o), None).await;
    assert_eq!(ola_liste.as_array().unwrap().len(), 0);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{id}/start"),
        Some(&ola),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    let (s, startet) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{id}/start"),
        Some(&kari),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{startet}");
    assert_eq!(startet["status"], "pagar");

    // Bilde, sendt to ganger med samme id, lagres én gang.
    let bilde_id = Uuid::new_v4();
    for _ in 0..2 {
        let (s, b) = post_bytes(
            &app,
            &format!("/api/oppgaver/{id}/bilder?id={bilde_id}"),
            &kari,
            o,
            "image/jpeg",
            JPEG.to_vec(),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{b}");
    }
    let (s, _) = post_bytes(
        &app,
        &format!("/api/oppgaver/{id}/bilder?id={}", Uuid::new_v4()),
        &kari,
        o,
        "image/jpeg",
        b"%PDF-1.7".to_vec(),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "PDF er ikke et bilde");

    // Mangler svar på et sjekkpunkt.
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{id}/ferdig"),
        Some(&kari),
        Some(o),
        Some(json!({ "answers": [{ "item_id": "p1", "ok": true }] })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let ferdig_body = json!({ "answers": [
        { "item_id": "p1", "ok": true },
        { "item_id": "p2", "ok": false, "note": "Viser rødt" },
        { "item_id": "p3", "value": "0,8" }
    ] });
    for _ in 0..2 {
        let (s, ferdig) = call(
            &app,
            "POST",
            &format!("/api/oppgaver/{id}/ferdig"),
            Some(&kari),
            Some(o),
            Some(ferdig_body.clone()),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{ferdig}");
        assert_eq!(ferdig["status"], "utfort");
        assert_eq!(ferdig["open_deviations"], 1);
        assert_eq!(ferdig["image_ids"].as_array().unwrap().len(), 1);
    }

    // Avviket fra sjekkpunktet ligger i lista, med notatet.
    let (_, avvik) = call(&app, "GET", "/api/avvik", Some(&admin), Some(o), None).await;
    let avvik = avvik.as_array().unwrap();
    assert_eq!(avvik.len(), 1);
    assert_eq!(avvik[0]["title"], "Manometer i grønt felt");
    assert_eq!(avvik[0]["description"], "Viser rødt");
    assert_eq!(avvik[0]["object_name"], "Pulverapparat 6 kg");

    // Kari melder et eget avvik med bilde, to ganger (offline-kø).
    let avvik_id = Uuid::new_v4();
    for _ in 0..2 {
        let (s, a) = call(
            &app,
            "POST",
            "/api/avvik",
            Some(&kari),
            Some(o),
            Some(
                json!({ "id": avvik_id, "title": "Knust lampe i oppgang", "site_id": sted["id"],
                         "severity": "lav", "lat": 59.9, "lon": 10.7 }),
            ),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{a}");
    }
    let (s, _) = post_bytes(
        &app,
        &format!("/api/avvik/{avvik_id}/bilder?id={}", Uuid::new_v4()),
        &kari,
        o,
        "image/png",
        JPEG.to_vec(),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    // Feltarbeider kan ikke lukke uten å være ansvarlig; driftsleder setter Kari som ansvarlig.
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/avvik/{avvik_id}/lukk"),
        Some(&kari),
        Some(o),
        Some(json!({})),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/avvik/{avvik_id}"),
        Some(&admin),
        Some(o),
        Some(
            json!({ "title": "Knust lampe i oppgang", "severity": "middels", "responsible_id": arbeider,
                     "due_date": "2026-12-15" }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    // Appen viser «Lukk» bare når brukeren kan lukke.
    let (_, liste) = call(&app, "GET", "/api/avvik", Some(&kari), Some(o), None).await;
    let mitt = liste
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["id"] == json!(avvik_id))
        .unwrap();
    assert_eq!(mitt["can_close"], true);
    let (s, lukket) = call(
        &app,
        "POST",
        &format!("/api/avvik/{avvik_id}/lukk"),
        Some(&kari),
        Some(o),
        Some(json!({ "note": "Byttet lampe" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{lukket}");
    assert_eq!(lukket["status"], "lukket");
    assert_eq!(lukket["closed_by_name"], "Kari");
    assert_eq!(lukket["can_close"], false, "lukket avvik kan ikke lukkes igjen");

    // Bildet kan hentes.
    let bilde = lukket["image_ids"][0].as_str().unwrap();
    let (s, ct, _, data) = get_bytes(&app, &format!("/api/bilder/{bilde}"), &kari, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "image/jpeg", "typen leses fra innholdet, ikke fra headeren");
    assert_eq!(data, JPEG);
}

#[sqlx::test]
async fn ufordelt_oppgave_tas_av_den_som_starter(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    member(&pool, o, "lev@test.no", "Lev", "leverandor").await;
    member(&pool, o, "kunde@test.no", "Kunde", "kunde").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let tk = login(&app, "kari@test.no").await;
    let tl = login(&app, "lev@test.no").await;
    let tc = login(&app, "kunde@test.no").await;

    let (_, oppgave) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Rens takrenner" })),
    )
    .await;
    let id = oppgave["id"].as_str().unwrap();

    // Driftsleder kan liste ansatte (ikke kunder) til tildeling; feltarbeider kan ikke.
    let (s, brukere) = call(&app, "GET", "/api/org/brukere", Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{brukere}");
    let navn: Vec<&str> = brukere
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["name"].as_str().unwrap())
        .collect();
    assert!(
        navn.contains(&"Kari") && navn.contains(&"Lev") && !navn.contains(&"Kunde"),
        "{navn:?}"
    );
    let (s, _) = call(&app, "GET", "/api/org/brukere", Some(&tk), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Leverandøren ser bare egne oppdrag, kunden ingenting.
    let (_, liste) = call(&app, "GET", "/api/oppgaver", Some(&tl), Some(o), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 0);
    let (s, _) = call(&app, "GET", "/api/oppgaver", Some(&tc), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&tk),
        Some(o),
        Some(json!({ "title": "x" })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN, "feltarbeider lager ikke oppgaver");

    let (s, ferdig) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{id}/ferdig"),
        Some(&tk),
        Some(o),
        Some(json!({ "note": "Ferdig, mye løv" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{ferdig}");
    assert_eq!(ferdig["assigned_to"], json!(kari));
    assert_eq!(ferdig["completed_by_name"], "Kari");

    // Ferdige vises bare når man ber om dem.
    let (_, aapne) = call(&app, "GET", "/api/oppgaver", Some(&admin), Some(o), None).await;
    assert_eq!(aapne.as_array().unwrap().len(), 0);
    let (_, utforte) = call(&app, "GET", "/api/oppgaver?status=utfort", Some(&admin), Some(o), None).await;
    assert_eq!(utforte.as_array().unwrap().len(), 1);
}

#[sqlx::test]
async fn kundeskille_paa_kjernen(pool: PgPool) {
    let (a, _) = org(&pool, "A", "a@test.no").await;
    let (b, _) = org(&pool, "B", "b@test.no").await;
    let app = app(pool.clone());
    let ta = login(&app, "a@test.no").await;
    let tb = login(&app, "b@test.no").await;

    let sted_a = sted(&app, &ta, a).await;
    let (_, objekt) = call(
        &app,
        "POST",
        "/api/objekter",
        Some(&ta),
        Some(a),
        Some(json!({ "site_id": sted_a["id"], "name": "Sluk" })),
    )
    .await;
    let (_, mal) = call(
        &app,
        "POST",
        "/api/sjekklister",
        Some(&ta),
        Some(a),
        Some(json!({ "name": "Mal", "items": [] })),
    )
    .await;
    let (_, oppgave) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&ta),
        Some(a),
        Some(json!({ "title": "Rens sluk", "object_id": objekt["id"] })),
    )
    .await;
    let avvik_id = Uuid::new_v4();
    let (s, _) = call(
        &app,
        "POST",
        "/api/avvik",
        Some(&ta),
        Some(a),
        Some(json!({ "id": avvik_id, "title": "Tett sluk", "object_id": objekt["id"] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    for path in ["/api/objekter", "/api/sjekklister", "/api/oppgaver", "/api/avvik"] {
        let (s, list) = call(&app, "GET", path, Some(&tb), Some(b), None).await;
        assert_eq!(s, StatusCode::OK, "{path}");
        assert_eq!(list.as_array().unwrap().len(), 0, "{path}");
    }
    let oid = oppgave["id"].as_str().unwrap();
    let (s, _) = call(&app, "GET", &format!("/api/oppgaver/{oid}"), Some(&tb), Some(b), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // B kan ikke koble egne oppgaver eller avvik til As sted, objekt eller mal.
    for body in [
        json!({ "title": "x", "site_id": sted_a["id"] }),
        json!({ "title": "x", "object_id": objekt["id"] }),
        json!({ "title": "x", "template_id": mal["id"] }),
    ] {
        let (s, _) = call(&app, "POST", "/api/oppgaver", Some(&tb), Some(b), Some(body)).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
    }
    // Samme avvik-id i B gir konflikt, ikke innsyn.
    let (s, _) = call(
        &app,
        "POST",
        "/api/avvik",
        Some(&tb),
        Some(b),
        Some(json!({ "id": avvik_id, "title": "Kapring" })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);

    // Direkte i databasen som app-rollen: B ser ingen rader.
    let mut tx = spjelkdrift_server::db::scoped_tx(&pool, Uuid::new_v4(), Some(b))
        .await
        .unwrap();
    for table in ["objects", "checklist_templates", "tasks", "deviations"] {
        let n: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM {table}"))
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert_eq!(n, 0, "{table}");
    }
}

#[sqlx::test]
async fn planer_lager_oppgaver_foer_forfall(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let (b, _) = org(&pool, "B", "b@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let tb = login(&app, "b@test.no").await;
    let sted = sted(&app, &admin, o).await;
    let today = chrono::Utc::now()
        .with_timezone(&chrono::FixedOffset::east_opt(3600).unwrap())
        .date_naive();
    let plan = |title: &str, due: chrono::NaiveDate| {
        json!({ "title": title, "site_id": sted["id"], "interval_unit": "maaned", "interval_count": 1,
                "next_due": due, "lead_days": 7 })
    };

    // Forfall om 3 dager: oppgaven lages med en gang, og neste forfall flyttes en måned.
    let due = today + chrono::Days::new(3);
    let (s, p) = call(
        &app,
        "POST",
        "/api/planer",
        Some(&admin),
        Some(o),
        Some(plan("Sjekk sluk", due)),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{p}");
    assert_eq!(
        p["next_due"],
        json!(due.checked_add_months(chrono::Months::new(1)).unwrap())
    );
    // Forfall om 30 dager: ingen oppgave ennå.
    let (_, senere) = call(
        &app,
        "POST",
        "/api/planer",
        Some(&admin),
        Some(o),
        Some(plan("Vindusvask", today + chrono::Days::new(30))),
    )
    .await;
    // Plan som har stått stille i over et år: bare siste forfall blir oppgave, ikke tolv gamle.
    let (s, gammel) = call(
        &app,
        "POST",
        "/api/planer",
        Some(&admin),
        Some(o),
        Some(plan("Filterbytte", today - chrono::Days::new(400))),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{gammel}");

    // Jobbkøen kjører flere ganger uten å lage doble.
    for _ in 0..2 {
        sqlx::query("SELECT lag_planlagte_oppgaver(NULL)")
            .execute(&pool)
            .await
            .unwrap();
    }
    let (_, oppgaver) = call(&app, "GET", "/api/oppgaver", Some(&admin), Some(o), None).await;
    let titler: Vec<&str> = oppgaver
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["title"].as_str().unwrap())
        .collect();
    assert_eq!(titler.iter().filter(|t| **t == "Sjekk sluk").count(), 1, "{titler:?}");
    assert_eq!(titler.iter().filter(|t| **t == "Filterbytte").count(), 1, "{titler:?}");
    assert!(!titler.contains(&"Vindusvask"));
    assert!(oppgaver.as_array().unwrap().iter().all(|t| t["plan_id"].is_string()));
    assert!(chrono::NaiveDate::parse_from_str(gammel["next_due"].as_str().unwrap(), "%Y-%m-%d").unwrap() > today);

    // Endrer man forfallet så det er nær, kommer oppgaven med en gang.
    let pid = senere["id"].as_str().unwrap();
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/planer/{pid}"),
        Some(&admin),
        Some(o),
        Some(plan("Vindusvask", today)),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (_, oppgaver) = call(&app, "GET", "/api/oppgaver", Some(&admin), Some(o), None).await;
    assert_eq!(oppgaver.as_array().unwrap().len(), 3);

    // Kundeskille.
    let (_, planer_b) = call(&app, "GET", "/api/planer", Some(&tb), Some(b), None).await;
    assert_eq!(planer_b.as_array().unwrap().len(), 0);
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/planer/{pid}"),
        Some(&tb),
        Some(b),
        Some(plan("x", today)),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "B ser ikke As plan");
}

#[sqlx::test]
async fn ferdige_maler_og_rapport_per_sted(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;

    // Bare maler for modulene som er på.
    let (_, bibliotek) = call(&app, "GET", "/api/sjekklister/bibliotek", Some(&admin), Some(o), None).await;
    assert_eq!(bibliotek.as_array().unwrap().len(), 0);
    let (s, _) = call(
        &app,
        "POST",
        "/api/sjekklister/bibliotek/brannslukker",
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    common::enable(&pool, o, &["brannvern"]).await;
    let (_, bibliotek) = call(&app, "GET", "/api/sjekklister/bibliotek", Some(&admin), Some(o), None).await;
    assert!(bibliotek.as_array().unwrap().iter().all(|m| m["module"] == "brannvern"));
    let (s, mal) = call(
        &app,
        "POST",
        "/api/sjekklister/bibliotek/brannslukker",
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{mal}");
    assert_eq!(mal["module"], "brannvern");

    let sted = sted(&app, &admin, o).await;
    let (_, objekt) = call(
        &app,
        "POST",
        "/api/objekter",
        Some(&admin),
        Some(o),
        Some(json!({ "site_id": sted["id"], "name": "Slukker 1. etg", "category": "Brannslukker" })),
    )
    .await;
    let (_, oppgave) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Månedlig kontroll", "object_id": objekt["id"], "template_id": mal["id"] })),
    )
    .await;
    let svar: Vec<Value> = oppgave["checklist"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .filter(|(_, p)| p["kind"] == "sjekk")
        .map(|(i, p)| json!({ "item_id": p["id"], "ok": i != 3 }))
        .collect();
    let oid = oppgave["id"].as_str().unwrap();
    let (s, ferdig) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{oid}/ferdig"),
        Some(&kari),
        Some(o),
        Some(json!({ "answers": svar })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{ferdig}");

    // Uten appen Bygg er avvik, kontroller, objekter og dokumenter ikke med i rapporten.
    let sid = sted["id"].as_str().unwrap();
    let (s, _, _, uten) = get_bytes(&app, &format!("/api/steder/{sid}/rapport"), &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    common::enable(&pool, o, &["bygg"]).await;
    let (s, _, _, pdf) = get_bytes(&app, &format!("/api/steder/{sid}/rapport"), &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert!(pdf.starts_with(b"%PDF-"));
    assert!(uten.len() < pdf.len());
    if let Ok(sti) = std::env::var("RAPPORT_PDF") {
        std::fs::write(sti, &pdf).unwrap();
    }
    // Feltarbeideren ser bare sine egne oppgaver, og får derfor ikke hele rapporten.
    let (s, _, _, _) = get_bytes(&app, &format!("/api/steder/{sid}/rapport"), &kari, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Avviksrapport for hele bedriften og for stedet.
    for uri in [
        "/api/avvik/rapport".to_string(),
        format!("/api/avvik/rapport?site_id={sid}"),
    ] {
        let (s, ct, _, pdf) = get_bytes(&app, &uri, &admin, o).await;
        assert_eq!(s, StatusCode::OK);
        assert_eq!(ct, "application/pdf");
        assert!(pdf.starts_with(b"%PDF-"));
        if let Ok(sti) = std::env::var("AVVIK_PDF") {
            std::fs::write(sti, &pdf).unwrap();
        }
    }
    let (s, _, _, _) = get_bytes(&app, "/api/avvik/rapport", &kari, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _, _, _) = get_bytes(
        &app,
        &format!("/api/avvik/rapport?site_id={}", Uuid::new_v4()),
        &admin,
        o,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Arbeidsrapport for oppgaven: ledelsen og den som gjorde jobben, ikke andre feltarbeidere.
    // Et ekte bilde (PNG) og et som ikke kan leses; rapporten lages likevel.
    for (ct, data) in [("image/png", PNG.to_vec()), ("image/jpeg", JPEG.to_vec())] {
        sqlx::query(
            "INSERT INTO files (organization_id, entity, entity_id, kind, filename, content_type, size_bytes, sha256, data)
             VALUES ($1, 'task', $2::uuid, 'bilde', 'bilde', $3, $4, sha256($5), $5)",
        )
        .bind(o)
        .bind(oid)
        .bind(ct)
        .bind(data.len() as i32)
        .bind(data)
        .execute(&pool)
        .await
        .unwrap();
    }
    let (s, ct, _, pdf) = get_bytes(&app, &format!("/api/oppgaver/{oid}/rapport"), &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(pdf.starts_with(b"%PDF-"));
    if let Ok(sti) = std::env::var("OPPGAVE_PDF") {
        std::fs::write(sti, &pdf).unwrap();
    }
    let (s, _, _, _) = get_bytes(&app, &format!("/api/oppgaver/{oid}/rapport"), &kari, o).await;
    assert_eq!(s, StatusCode::OK);
    member(&pool, o, "per@test.no", "Per", "feltarbeider").await;
    let per = login(&app, "per@test.no").await;
    let (s, _, _, _) = get_bytes(&app, &format!("/api/oppgaver/{oid}/rapport"), &per, o).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn import_av_objekter_fra_csv(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    sted(&app, &admin, o).await;

    let feil = "Sted;Objekt;Kategori\nLia borettslag;Slukker A;Brannslukker\nUkjent gård;Sluk;\n"
        .as_bytes()
        .to_vec();
    let (s, svar) = post_bytes(&app, "/api/objekter/import", &admin, o, "text/csv", feil).await;
    assert_eq!(s, StatusCode::OK, "{svar}");
    assert_eq!(svar["dry_run"], true, "feil i filen: ingenting lagres");
    assert_eq!(svar["errors"][0]["line"], 3);

    let ok = "Sted;Objekt;Kategori\nlia borettslag;Slukker A;Brannslukker\nLia borettslag;Sluk kjeller;Sluk\n"
        .as_bytes()
        .to_vec();
    let (_, prov) = post_bytes(
        &app,
        "/api/objekter/import?prov=true",
        &admin,
        o,
        "text/csv",
        ok.clone(),
    )
    .await;
    assert_eq!(prov["created"], 2);
    let (_, liste) = call(&app, "GET", "/api/objekter", Some(&admin), Some(o), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 0, "prøvekjøring lagrer ikke");

    let (_, svar) = post_bytes(&app, "/api/objekter/import", &admin, o, "text/csv", ok).await;
    assert_eq!(svar["dry_run"], false);
    let (_, liste) = call(&app, "GET", "/api/objekter", Some(&admin), Some(o), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 2);
}

#[sqlx::test]
async fn kommentarer_pa_oppgaver(pool: sqlx::PgPool) {
    let (o, _) = common::org(&pool, "Troas", "admin@test.no").await;
    let ole_id = common::member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    common::member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    common::member(&pool, o, "les@test.no", "Les", "leser").await;
    let (annen, _) = common::org(&pool, "Annen", "annen@test.no").await;
    let app = common::app(pool.clone());
    let admin = common::login(&app, "admin@test.no").await;
    let ole = common::login(&app, "ole@test.no").await;
    let kari = common::login(&app, "kari@test.no").await;
    let les = common::login(&app, "les@test.no").await;
    let fremmed = common::login(&app, "annen@test.no").await;

    let (_, t) = common::call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Bytt lås", "assigned_to": ole_id })),
    )
    .await;
    let uri = format!("/api/oppgaver/{}/kommentarer", t["id"].as_str().unwrap());
    let (s, c) = common::call(
        &app,
        "POST",
        &uri,
        Some(&admin),
        Some(o),
        Some(json!({ "body": "  Nøkkelen ligger i postkassen " })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{c}");
    assert_eq!(c["body"], "Nøkkelen ligger i postkassen");
    assert_eq!(c["mine"], true);
    let (s, _) = common::call(
        &app,
        "POST",
        &uri,
        Some(&ole),
        Some(o),
        Some(json!({ "body": "Takk!" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = common::call(&app, "POST", &uri, Some(&ole), Some(o), Some(json!({ "body": "   " }))).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let (s, liste) = common::call(&app, "GET", &uri, Some(&ole), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    let liste = liste.as_array().unwrap();
    assert_eq!(liste.len(), 2);
    assert_eq!(liste[0]["author_name"], "Test");
    assert_eq!(liste[0]["mine"], false);
    assert_eq!(liste[1]["mine"], true);

    // Ole fikk varsel om lederens kommentar, lederen om Oles.
    let (_, v) = common::call(&app, "GET", "/api/varsler", Some(&ole), Some(o), None).await;
    assert!(
        v["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n["body"] == "Nøkkelen ligger i postkassen")
    );
    let (_, v) = common::call(&app, "GET", "/api/varsler", Some(&admin), Some(o), None).await;
    assert!(v["items"].as_array().unwrap().iter().any(|n| n["body"] == "Takk!"));

    // Kari ser ikke Oles oppgave, leseren kan lese men ikke skrive, andre bedrifter ser ingenting.
    let (s, _) = common::call(&app, "GET", &uri, Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = common::call(&app, "GET", &uri, Some(&les), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = common::call(&app, "POST", &uri, Some(&les), Some(o), Some(json!({ "body": "hei" }))).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = common::call(&app, "GET", &uri, Some(&fremmed), Some(annen), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM task_comments WHERE organization_id = $1")
        .bind(annen)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
}

#[sqlx::test]
async fn objekt_med_historikk_og_qr_etiketter(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let (annen, _) = org(&pool, "Andre", "annen@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let fremmed = login(&app, "annen@test.no").await;
    let s = sted(&app, &admin, o).await;
    let (_, obj) = call(
        &app,
        "POST",
        "/api/objekter",
        Some(&admin),
        Some(o),
        Some(json!({ "site_id": s["id"], "name": "Brannslukker 1", "location": "Kjeller" })),
    )
    .await;
    let id = obj["id"].as_str().unwrap();

    // Utført oppgave på objektet vises som sist utført, også for feltarbeideren.
    let (_, t) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Kontroll slukker", "object_id": id, "site_id": s["id"] })),
    )
    .await;
    let tid = t["id"].as_str().unwrap();
    let (st, _) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{tid}/ferdig"),
        Some(&admin),
        Some(o),
        Some(json!({})),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, d) = call(&app, "GET", &format!("/api/objekter/{id}"), Some(&kari), Some(o), None).await;
    assert_eq!(st, StatusCode::OK, "{d}");
    assert_eq!(d["object"]["name"], "Brannslukker 1");
    assert_eq!(d["last_completed_title"], "Kontroll slukker");
    assert!(d["last_completed_at"].is_string());

    // Andre bedrifter ser ikke objektet.
    let (st, _) = call(
        &app,
        "GET",
        &format!("/api/objekter/{id}"),
        Some(&fremmed),
        Some(annen),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    // Etiketter: bare for ledere, PDF.
    let uri = format!(
        "/api/objekter/etiketter?site_id={}&base=https://app.test",
        s["id"].as_str().unwrap()
    );
    let (st, typ, _, pdf) = get_bytes(&app, &uri, &admin, o).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(typ, "application/pdf");
    assert!(pdf.starts_with(b"%PDF"));
    let (st, _, _, _) = get_bytes(&app, &uri, &kari, o).await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, _, _, _) = get_bytes(&app, "/api/objekter/etiketter?base=javascript:x", &admin, o).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[sqlx::test]
async fn oppgave_med_id_fra_appen_er_idempotent(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let (annen, _) = org(&pool, "Andre", "annen@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let fremmed = login(&app, "annen@test.no").await;
    let id = Uuid::new_v4();
    let body = json!({ "id": id, "title": "Skift lyspære i oppgang B" });
    let (s, t) = call(&app, "POST", "/api/oppgaver", Some(&admin), Some(o), Some(body.clone())).await;
    assert_eq!(s, StatusCode::OK, "{t}");
    assert_eq!(t["id"], id.to_string());
    let (s, _) = call(&app, "POST", "/api/oppgaver", Some(&admin), Some(o), Some(body.clone())).await;
    assert_eq!(s, StatusCode::OK);
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM tasks")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);
    // Samme id i en annen bedrift gir ikke tilgang til oppgaven.
    let (s, _) = call(&app, "POST", "/api/oppgaver", Some(&fremmed), Some(annen), Some(body)).await;
    assert_ne!(s, StatusCode::OK);
}

/// Avvik på et punkt får id fra appen (så bildene kan sendes etterpå), og «Fikset på stedet» blir et lukket avvik.
#[sqlx::test]
async fn avvik_paa_punkt_med_bilde_og_fikset_paa_stedet(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let sted = sted(&app, &admin, o).await;
    let (_, mal) = call(
        &app,
        "POST",
        "/api/sjekklister",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Nødlys", "items": [
            { "id": "p1", "text": "Lyser ved test", "kind": "sjekk" },
            { "id": "p2", "text": "Skilt er helt", "kind": "sjekk" },
            { "id": "p3", "text": "Festet godt", "kind": "sjekk" }
        ] })),
    )
    .await;
    let (s, oppgave) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Kontroll nødlys", "site_id": sted["id"], "template_id": mal["id"] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{oppgave}");
    let id = oppgave["id"].as_str().unwrap();

    let fikset = Uuid::new_v4();
    let apent = Uuid::new_v4();
    let body = json!({ "answers": [
        { "item_id": "p1", "ok": false, "note": "Batteri tomt", "deviation_id": fikset, "fixed": true },
        { "item_id": "p2", "ok": false, "note": "Knust", "deviation_id": apent },
        { "item_id": "p3", "ok": true, "fixed": true }
    ] });
    for _ in 0..2 {
        let (s, ferdig) = call(
            &app,
            "POST",
            &format!("/api/oppgaver/{id}/ferdig"),
            Some(&kari),
            Some(o),
            Some(body.clone()),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{ferdig}");
        assert_eq!(ferdig["open_deviations"], 1, "det fiksede avviket er lukket");
    }

    // Bildet av feilen sendes til avviket etter «Ferdig», med id-en appen laget.
    let (s, b) = post_bytes(
        &app,
        &format!("/api/avvik/{apent}/bilder?id={}", Uuid::new_v4()),
        &kari,
        o,
        "image/jpeg",
        JPEG.to_vec(),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{b}");

    let (_, apne) = call(&app, "GET", "/api/avvik", Some(&admin), Some(o), None).await;
    let apne = apne.as_array().unwrap();
    assert_eq!(apne.len(), 1);
    assert_eq!(apne[0]["id"], json!(apent));
    assert_eq!(apne[0]["image_ids"].as_array().unwrap().len(), 1);

    let (_, lukkede) = call(&app, "GET", "/api/avvik?status=lukket", Some(&admin), Some(o), None).await;
    let lukkede = lukkede.as_array().unwrap();
    assert_eq!(lukkede.len(), 1);
    assert_eq!(lukkede[0]["id"], json!(fikset));
    assert_eq!(lukkede[0]["closing_note"], "Fikset på stedet");
    assert_eq!(lukkede[0]["closed_by_name"], "Kari");
}
