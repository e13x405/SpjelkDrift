//! Hvem man kan ringe: numrene til kollegene, og kontaktpersonen hos kunden og på stedet. Hvem som ser hva.

mod common;

use axum::http::StatusCode;
use common::{app, call, login, member, org};
use serde_json::{Value, json};
use sqlx::PgPool;

#[sqlx::test]
async fn kolleger_ser_numrene_men_ikke_innleide_kunder_eller_andre_bedrifter(pool: PgPool) {
    let (o, leder_id) = org(&pool, "A", "leder@test.no").await;
    let (b, _) = org(&pool, "B", "annen@test.no").await;
    let ola_id = member(&pool, o, "ola@test.no", "Ola", "feltarbeider").await;
    let kari_id = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let inn_id = member(&pool, o, "inn@test.no", "Innleid", "leverandor").await;
    member(&pool, o, "leser@test.no", "Leser", "leser").await;
    let kunde_id = member(&pool, o, "kunde@test.no", "Kunde", "kunde").await;
    // Kari jobber i begge bedriftene, og har nummer bare i den ene.
    sqlx::query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'feltarbeider')")
        .bind(b)
        .bind(kari_id)
        .execute(&pool)
        .await
        .unwrap();
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let ola = login(&app, "ola@test.no").await;
    let inn = login(&app, "inn@test.no").await;
    let leser = login(&app, "leser@test.no").await;
    let kunde = login(&app, "kunde@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    let url = |id| format!("/api/org/medlemmer/{id}/telefon");
    let nr = |s: &str| Some(json!({ "phone": s }));

    // Du endrer ditt eget, lederen endrer alles, og ingen andre gjør det.
    for (t, x, id, tlf, venter) in [
        (&ola, o, ola_id, "+47 912 34 567", StatusCode::NO_CONTENT),
        (&inn, o, inn_id, "400 00 000", StatusCode::NO_CONTENT),
        (&leder, o, kari_id, "90000000", StatusCode::NO_CONTENT),
        (&leder, o, leder_id, "41111111", StatusCode::NO_CONTENT),
        (&ola, o, kari_id, "1234567", StatusCode::FORBIDDEN),
        (&kunde, o, kunde_id, "1234567", StatusCode::FORBIDDEN),
        (&leder, o, kunde_id, "1234567", StatusCode::NOT_FOUND),
        (&annen, b, ola_id, "1234567", StatusCode::NOT_FOUND),
        (&ola, o, ola_id, "ring meg", StatusCode::BAD_REQUEST),
        (&ola, o, ola_id, "12", StatusCode::BAD_REQUEST),
    ] {
        let (s, r) = call(&app, "PUT", &url(id), Some(t), Some(x), nr(tlf)).await;
        assert_eq!(s, venter, "{tlf}: {r}");
    }

    let kolleger = |t: String, x| {
        let app = app.clone();
        async move { call(&app, "GET", "/api/org/kolleger", Some(&t), Some(x), None).await }
    };
    let (s, r) = kolleger(ola.clone(), o).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let navn: Vec<_> = r
        .as_array()
        .unwrap()
        .iter()
        .map(|k| k["name"].as_str().unwrap())
        .collect();
    // Lederen først, så alfabetisk. Kunden er ikke med.
    assert_eq!(navn, ["Test", "Innleid", "Kari", "Leser", "Ola"]);
    assert_eq!(r[0]["phone"], "41111111");

    // Innleide og lesere får bare seg selv, og kunder ingenting.
    let (_, r) = kolleger(inn, o).await;
    assert_eq!(r.as_array().unwrap().len(), 1);
    assert_eq!(r[0]["phone"], "400 00 000");
    let (_, r) = kolleger(leser, o).await;
    assert_eq!(r.as_array().unwrap().len(), 1);
    assert_eq!(kolleger(kunde, o).await.0, StatusCode::FORBIDDEN);

    // Den andre bedriften ser Kari, men ikke nummeret hun har her.
    let (_, r) = kolleger(annen, b).await;
    assert_eq!(r.as_array().unwrap().len(), 2);
    assert!(r.as_array().unwrap().iter().all(|k| k["phone"].is_null()), "{r}");

    // Nummeret havner aldri i endringsloggen, heller ikke når rollen endres eller personen fjernes.
    let en = format!("/api/org/medlemmer/{kari_id}");
    let (s, r) = call(
        &app,
        "PUT",
        &en,
        Some(&leder),
        Some(o),
        Some(json!({ "role": "driftsleder" })),
    )
    .await;
    assert_eq!((s, &r["phone"]), (StatusCode::OK, &json!("90000000")));
    assert_eq!(
        call(&app, "DELETE", &en, Some(&leder), Some(o), None).await.0,
        StatusCode::NO_CONTENT
    );
    let ny = json!({ "login": "nils", "name": "Nils", "role": "feltarbeider", "phone": "95555555" });
    let (s, r) = call(&app, "POST", "/api/org/medlemmer", Some(&leder), Some(o), Some(ny)).await;
    assert_eq!((s, &r["member"]["phone"]), (StatusCode::OK, &json!("95555555")));
    let logg: String = sqlx::query_scalar(
        "SELECT string_agg(action || COALESCE(before::text, '') || COALESCE(after::text, ''), ' ') FROM audit_log",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(logg.contains("member.phone") && logg.contains("member.remove"));
    for tlf in ["912 34 567", "90000000", "95555555"] {
        assert!(!logg.contains(tlf), "{tlf} står i loggen");
    }

    // Tomt felt fjerner nummeret.
    let (s, _) = call(&app, "PUT", &url(ola_id), Some(&ola), Some(o), nr(" ")).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, r) = kolleger(ola, o).await;
    let ola_rad = r.as_array().unwrap().iter().find(|k| k["name"] == "Ola").unwrap();
    assert_eq!(ola_rad["phone"], Value::Null);
}

#[sqlx::test]
async fn stedet_bruker_sin_egen_kontakt_og_ellers_kundens(pool: PgPool) {
    let (o, _) = org(&pool, "A", "leder@test.no").await;
    let (b, _) = org(&pool, "B", "annen@test.no").await;
    member(&pool, o, "inn@test.no", "Innleid", "leverandor").await;
    member(&pool, o, "leser@test.no", "Leser", "leser").await;
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let inn = login(&app, "inn@test.no").await;
    let leser = login(&app, "leser@test.no").await;
    let annen = login(&app, "annen@test.no").await;

    let mut kunde = json!({ "name": "Borettslaget", "kind": "bedrift", "phone": "61000000" });
    let (s, k) = call(&app, "POST", "/api/kunder", Some(&leder), Some(o), Some(kunde.clone())).await;
    assert_eq!(s, StatusCode::OK, "{k}");
    let kunde_url = format!("/api/kunder/{}", k["id"].as_str().unwrap());
    let mut sted = json!({ "name": "Garasjen", "kind": "parkering", "lat": 59.9, "lon": 10.7, "customer_id": k["id"] });
    let (s, r) = call(&app, "POST", "/api/steder", Some(&leder), Some(o), Some(sted.clone())).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    let sted_url = format!("/api/steder/{}", r["id"].as_str().unwrap());
    // Uten kontaktperson er det kunden man ringer.
    assert_eq!(
        r["contact"],
        json!({ "name": "Borettslaget", "phone": "61000000", "from_customer": true })
    );

    kunde["contact_name"] = json!("Kari Hansen");
    let (s, r) = call(&app, "PUT", &kunde_url, Some(&leder), Some(o), Some(kunde)).await;
    assert_eq!((s, &r["contact_name"]), (StatusCode::OK, &json!("Kari Hansen")));
    // Den som kjører, også innleid, ser hvem hen kan ringe. En leser gjør ikke det.
    let (_, r) = call(&app, "GET", "/api/steder", Some(&inn), Some(o), None).await;
    assert_eq!(r[0]["contact"]["name"], "Kari Hansen");
    let (_, r) = call(&app, "GET", "/api/steder", Some(&leser), Some(o), None).await;
    assert_eq!(r[0]["contact"], Value::Null);

    sted["contact_name"] = json!("Vaktmester Per");
    let (s, _) = call(&app, "PUT", &sted_url, Some(&leder), Some(o), Some(sted.clone())).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    sted["contact_phone"] = json!("92222222");
    let (s, r) = call(&app, "PUT", &sted_url, Some(&leder), Some(o), Some(sted)).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(
        r["contact"],
        json!({ "name": "Vaktmester Per", "phone": "92222222", "from_customer": false })
    );
    let (_, r) = call(&app, "GET", "/api/steder", Some(&leser), Some(o), None).await;
    assert_eq!((&r[0]["contact"], &r[0]["contact_phone"]), (&Value::Null, &Value::Null));
    let (_, r) = call(&app, "GET", "/api/steder", Some(&annen), Some(b), None).await;
    assert_eq!(r, json!([]));
}
