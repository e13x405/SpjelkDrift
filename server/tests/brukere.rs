//! Invitasjoner, roller og kundesiden.

mod common;

use axum::http::StatusCode;
use common::{app, call, login, member, org};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

async fn kunde_med_sted(app: &axum::Router, token: &str, o: Uuid) -> (Value, Value) {
    let (s, kunde) = call(
        app,
        "POST",
        "/api/kunder",
        Some(token),
        Some(o),
        Some(json!({ "name": "Lia borettslag", "kind": "privat" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{kunde}");
    let (s, sted) = call(
        app,
        "POST",
        "/api/steder",
        Some(token),
        Some(o),
        Some(json!({ "name": "Liaveien 4", "kind": "privat", "lat": 59.9, "lon": 10.7, "customer_id": kunde["id"] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{sted}");
    (kunde, sted)
}

#[sqlx::test]
async fn invitasjon_lager_konto_og_medlemskap(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "leder@test.no", "Leder", "driftsleder").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let leder = login(&app, "leder@test.no").await;
    let kari = login(&app, "kari@test.no").await;

    // Feltarbeider kan ikke invitere, driftsleder kan ikke lage administratorer.
    let ny = json!({ "email": "Per@Test.no", "name": "Per", "role": "feltarbeider" });
    let (s, _) = call(
        &app,
        "POST",
        "/api/org/invitasjoner",
        Some(&kari),
        Some(o),
        Some(ny.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(
        &app,
        "POST",
        "/api/org/invitasjoner",
        Some(&leder),
        Some(o),
        Some(json!({ "email": "sjef@test.no", "role": "administrator" })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    // Allerede medlem.
    let (s, _) = call(
        &app,
        "POST",
        "/api/org/invitasjoner",
        Some(&leder),
        Some(o),
        Some(json!({ "email": "kari@test.no", "role": "leser" })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);

    let (s, inv) = call(&app, "POST", "/api/org/invitasjoner", Some(&leder), Some(o), Some(ny)).await;
    assert_eq!(s, StatusCode::OK, "{inv}");
    let token = inv["token"].as_str().unwrap().to_string();
    assert_eq!(inv["invitation"]["email"], "per@test.no");
    let (_, list) = call(&app, "GET", "/api/org/invitasjoner", Some(&leder), Some(o), None).await;
    assert_eq!(list.as_array().unwrap().len(), 1);

    // Offentlig oppslag.
    let (s, info) = call(&app, "GET", &format!("/api/invitasjon/{token}"), None, None, None).await;
    assert_eq!(s, StatusCode::OK, "{info}");
    assert_eq!(info["organization_name"], "Troas");
    assert_eq!(info["user_exists"], false);
    let (s, _) = call(&app, "GET", "/api/invitasjon/feil", None, None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // For kort passord.
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/invitasjon/{token}"),
        None,
        None,
        Some(json!({ "password": "kort" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, svar) = call(
        &app,
        "POST",
        &format!("/api/invitasjon/{token}"),
        None,
        None,
        Some(json!({ "password": "et-langt-passord", "client": "mobil" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{svar}");
    assert_eq!(svar["user"]["name"], "Per");
    let per = svar["token"].as_str().unwrap().to_string();
    let (s, org_svar) = call(&app, "GET", "/api/org", Some(&per), Some(o), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(org_svar["role"], "feltarbeider");

    // Lenken virker bare én gang.
    let (s, _) = call(&app, "GET", &format!("/api/invitasjon/{token}"), None, None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Medlemsliste, rolleendring og fjerning.
    let (_, medlemmer) = call(&app, "GET", "/api/org/medlemmer", Some(&leder), Some(o), None).await;
    let per_id = medlemmer
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["email"] == "per@test.no")
        .unwrap()["id"]
        .clone();
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/org/medlemmer/{admin_id}"),
        Some(&leder),
        Some(o),
        Some(json!({ "role": "leser" })),
    )
    .await;
    assert_eq!(
        s,
        StatusCode::FORBIDDEN,
        "driftsleder kan ikke ta fra administratoren rollen"
    );
    let (s, m) = call(
        &app,
        "PUT",
        &format!("/api/org/medlemmer/{}", per_id.as_str().unwrap()),
        Some(&leder),
        Some(o),
        Some(json!({ "role": "driftsleder" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{m}");
    assert_eq!(m["role"], "driftsleder");
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/org/medlemmer/{admin_id}"),
        Some(&admin),
        Some(o),
        Some(json!({ "role": "leser" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "kan ikke endre egen rolle");
    let (s, _) = call(
        &app,
        "DELETE",
        &format!("/api/org/medlemmer/{}", per_id.as_str().unwrap()),
        Some(&admin),
        Some(o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = call(&app, "GET", "/api/org", Some(&per), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // En konto som finnes fra før: logger inn med passordet sitt.
    let (o2, _) = org(&pool, "Annen", "annen@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    let (_, inv2) = call(
        &app,
        "POST",
        "/api/org/invitasjoner",
        Some(&annen),
        Some(o2),
        Some(json!({ "email": "kari@test.no", "role": "leverandor" })),
    )
    .await;
    let t2 = inv2["token"].as_str().unwrap();
    let (_, info) = call(&app, "GET", &format!("/api/invitasjon/{t2}"), None, None, None).await;
    assert_eq!(info["user_exists"], true);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/invitasjon/{t2}"),
        None,
        None,
        Some(json!({ "password": "feil-passord-her" })),
    )
    .await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/invitasjon/{t2}"),
        None,
        None,
        Some(json!({ "password": "passord123" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (s, _) = call(&app, "GET", "/api/org", Some(&kari), Some(o2), None).await;
    assert_eq!(s, StatusCode::OK);

    // Den andre organisasjonen ser ikke invitasjonene våre.
    let (_, list) = call(&app, "GET", "/api/org/invitasjoner", Some(&annen), Some(o2), None).await;
    assert!(list.as_array().unwrap().is_empty());
    let (_, medlemmer) = call(&app, "GET", "/api/org/medlemmer", Some(&annen), Some(o2), None).await;
    assert!(!medlemmer.to_string().contains("leder@test.no"));
}

#[sqlx::test]
async fn kundesiden(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let (kunde, sted) = kunde_med_sted(&app, &admin, o).await;
    // Et sted som hører til en annen kunde.
    let (_, annet) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Naboen", "kind": "privat", "lat": 59.9, "lon": 10.7 })),
    )
    .await;

    // Kunde-invitasjon krever kunde.
    let (s, _) = call(
        &app,
        "POST",
        "/api/org/invitasjoner",
        Some(&admin),
        Some(o),
        Some(json!({ "email": "styret@lia.no", "role": "kunde" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (_, inv) = call(
        &app,
        "POST",
        "/api/org/invitasjoner",
        Some(&admin),
        Some(o),
        Some(json!({ "email": "styret@lia.no", "role": "kunde", "customer_id": kunde["id"] })),
    )
    .await;
    let (s, svar) = call(
        &app,
        "POST",
        &format!("/api/invitasjon/{}", inv["token"].as_str().unwrap()),
        None,
        None,
        Some(json!({ "name": "Styret", "password": "et-langt-passord" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{svar}");
    let styret = svar["token"].as_str().unwrap().to_string();

    // Et brøytebesøk i går.
    let tur = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO trips (id, organization_id, user_id, started_at, ended_at) VALUES ($1, $2, $3, now() - interval '1 day', now() - interval '23 hours')",
    )
    .bind(tur)
    .bind(o)
    .bind(admin_id)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO site_visits (organization_id, trip_id, site_id, arrived_at, left_at) VALUES ($1, $2, $3, now() - interval '1 day', now() - interval '23 hours 50 minutes')",
    )
    .bind(o)
    .bind(tur)
    .bind(Uuid::parse_str(sted["id"].as_str().unwrap()).unwrap())
    .execute(&pool)
    .await
    .unwrap();

    let (s, side) = call(&app, "GET", "/api/kundeside", Some(&styret), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{side}");
    assert_eq!(side["customer_name"], "Lia borettslag");
    assert_eq!(side["company"]["name"], "Troas");
    assert_eq!(side["sites"].as_array().unwrap().len(), 1, "bare egne steder");
    assert!(side["sites"][0]["last_done_at"].is_string());
    assert_eq!(side["visits"].as_array().unwrap().len(), 1);
    assert!(!side.to_string().contains("Test"), "kunden ser ikke hvem som kjørte");
    assert_eq!(side["sites"][0]["in_progress"], false);

    // En tur pågår på en rode med stedet: «brøyting pågår» til stedet er brøytet på turen.
    let sid = Uuid::parse_str(sted["id"].as_str().unwrap()).unwrap();
    let rute: Uuid =
        sqlx::query_scalar("INSERT INTO routes (organization_id, name) VALUES ($1, 'Rode 1') RETURNING id")
            .bind(o)
            .fetch_one(&pool)
            .await
            .unwrap();
    sqlx::query("INSERT INTO route_sites (organization_id, route_id, site_id, position) VALUES ($1, $2, $3, 0)")
        .bind(o)
        .bind(rute)
        .bind(sid)
        .execute(&pool)
        .await
        .unwrap();
    let pagaar = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO trips (id, organization_id, user_id, route_id, started_at) VALUES ($1, $2, $3, $4, now() - interval '10 minutes')",
    )
    .bind(pagaar)
    .bind(o)
    .bind(admin_id)
    .bind(rute)
    .execute(&pool)
    .await
    .unwrap();
    let (_, side) = call(&app, "GET", "/api/kundeside", Some(&styret), Some(o), None).await;
    assert_eq!(side["sites"][0]["in_progress"], true);
    sqlx::query("INSERT INTO site_visits (organization_id, trip_id, site_id, status, status_at) VALUES ($1, $2, $3, 'ferdig', now())")
        .bind(o)
        .bind(pagaar)
        .bind(sid)
        .execute(&pool)
        .await
        .unwrap();
    let (_, side) = call(&app, "GET", "/api/kundeside", Some(&styret), Some(o), None).await;
    assert_eq!(side["sites"][0]["in_progress"], false);

    // Kunden kommer ikke inn i resten av appen.
    let (s, _) = call(&app, "GET", "/api/steder", Some(&styret), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(&app, "GET", "/api/oppgaver", Some(&styret), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    // Og ansatte har ingen kundeside.
    let (s, _) = call(&app, "GET", "/api/kundeside", Some(&kari), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Forespørsler.
    let (s, _) = call(
        &app,
        "POST",
        "/api/kundeside/foresporsler",
        Some(&styret),
        Some(o),
        Some(json!({ "site_id": annet["id"], "kind": "ekstra_tur" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "ikke andres steder");
    let (s, _) = call(
        &app,
        "POST",
        "/api/kundeside/foresporsler",
        Some(&styret),
        Some(o),
        Some(json!({ "site_id": sted["id"], "kind": "melding" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "melding uten tekst");
    let (s, req) = call(
        &app,
        "POST",
        "/api/kundeside/foresporsler",
        Some(&styret),
        Some(o),
        Some(json!({ "site_id": sted["id"], "kind": "ekstra_tur", "message": "Brøytekanten sperrer porten" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{req}");
    assert_eq!(req["title"], "Ekstra tur: Liaveien 4");

    // Kunden legger ved bilder, høyst fem. Samme id to ganger lagres én gang.
    let jpeg = b"\xFF\xD8\xFF\xE0kundebilde".to_vec();
    let bilde_uri = |bilde: Uuid| {
        format!(
            "/api/kundeside/foresporsler/{}/bilder?id={bilde}",
            req["id"].as_str().unwrap()
        )
    };
    let forste = Uuid::new_v4();
    for _ in 0..2 {
        let (s, b) = common::post_bytes(&app, &bilde_uri(forste), &styret, o, "image/jpeg", jpeg.clone()).await;
        assert_eq!(s, StatusCode::OK, "{b}");
    }
    for _ in 0..4 {
        let (s, _) = common::post_bytes(&app, &bilde_uri(Uuid::new_v4()), &styret, o, "image/jpeg", jpeg.clone()).await;
        assert_eq!(s, StatusCode::OK);
    }
    let (s, _) = common::post_bytes(&app, &bilde_uri(Uuid::new_v4()), &styret, o, "image/jpeg", jpeg.clone()).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "høyst fem bilder");
    let (s, _) = common::post_bytes(&app, &bilde_uri(Uuid::new_v4()), &kari, o, "image/jpeg", jpeg.clone()).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "bare kunden selv");
    let (s, _) = common::post_bytes(
        &app,
        &format!(
            "/api/kundeside/foresporsler/{}/bilder?id={}",
            Uuid::new_v4(),
            Uuid::new_v4()
        ),
        &styret,
        o,
        "image/jpeg",
        jpeg.clone(),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Driftsleder ser oppgaven og svarer.
    let (_, oppgaver) = call(&app, "GET", "/api/oppgaver", Some(&admin), Some(o), None).await;
    let oppgave = oppgaver
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == req["id"])
        .unwrap()
        .clone();
    assert_eq!(oppgave["source"], "kunde");
    assert_eq!(oppgave["customer_name"], "Lia borettslag");
    assert_eq!(oppgave["reporter_name"], "Styret");
    assert_eq!(
        oppgave["image_ids"].as_array().unwrap().len(),
        5,
        "lederen ser kundens bilder"
    );
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/oppgaver/{}/svar", req["id"].as_str().unwrap()),
        Some(&kari),
        Some(o),
        Some(json!({ "reply": "ok" })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/oppgaver/{}/svar", req["id"].as_str().unwrap()),
        Some(&admin),
        Some(o),
        Some(json!({ "reply": "Vi kommer innom i kveld." })),
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, side) = call(&app, "GET", "/api/kundeside", Some(&styret), Some(o), None).await;
    assert_eq!(side["requests"][0]["reply"], "Vi kommer innom i kveld.");
    assert_eq!(side["requests"][0]["status"], "apen");

    // En annen organisasjon ser verken kunden eller forespørselen.
    let (o2, _) = org(&pool, "Annen", "annen@test.no").await;
    let annen = login(&app, "annen@test.no").await;
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/oppgaver/{}/svar", req["id"].as_str().unwrap()),
        Some(&annen),
        Some(o2),
        Some(json!({ "reply": "hei" })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(&app, "GET", "/api/kundeside", Some(&styret), Some(o2), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
}

#[sqlx::test]
async fn kundesiden_viser_fdv(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    common::enable(&pool, o, &["vedlikehold", "brannvern", "bygg"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let (kunde, sted) = kunde_med_sted(&app, &admin, o).await;
    let (_, annet) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Naboen", "kind": "privat", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    let pdf = b"%PDF-1.4\n%%EOF".to_vec();
    let sid = sted["id"].as_str().unwrap();
    let aid = annet["id"].as_str().unwrap();
    let (_, eget) = common::post_bytes(
        &app,
        &format!("/api/steder/{sid}/dokumenter?filnavn=Brannperm.pdf&kategori=Brannvern"),
        &admin,
        o,
        "application/pdf",
        pdf.clone(),
    )
    .await;
    let (_, nabo) = common::post_bytes(
        &app,
        &format!("/api/steder/{aid}/dokumenter?filnavn=Hemmelig.pdf"),
        &admin,
        o,
        "application/pdf",
        pdf.clone(),
    )
    .await;
    call(
        &app,
        "POST",
        "/api/vedlikehold",
        Some(&admin),
        Some(o),
        Some(
            json!({ "site_id": sid, "title": "Bytt takrenner", "planned_year": 2030, "estimated_cost_ore": 4_500_000 }),
        ),
    )
    .await;
    call(
        &app,
        "POST",
        "/api/vedlikehold",
        Some(&admin),
        Some(o),
        Some(json!({ "site_id": aid, "title": "Naboens tak", "planned_year": 2030 })),
    )
    .await;
    let (_, t) = call(
        &app,
        "POST",
        "/api/oppgaver",
        Some(&admin),
        Some(o),
        Some(json!({ "title": "Kontroll av slukkeutstyr", "site_id": sid })),
    )
    .await;
    call(
        &app,
        "POST",
        &format!("/api/oppgaver/{}/ferdig", t["id"].as_str().unwrap()),
        Some(&admin),
        Some(o),
        Some(json!({})),
    )
    .await;

    call(
        &app,
        "PUT",
        &format!("/api/steder/{sid}/brannvern"),
        Some(&admin),
        Some(o),
        Some(json!({ "responsible_name": "Brannsjef Hansen", "risk_class": 4 })),
    )
    .await;

    let (_, inv) = call(
        &app,
        "POST",
        "/api/org/invitasjoner",
        Some(&admin),
        Some(o),
        Some(json!({ "email": "styret@lia.no", "role": "kunde", "customer_id": kunde["id"] })),
    )
    .await;
    let (_, svar) = call(
        &app,
        "POST",
        &format!("/api/invitasjon/{}", inv["token"].as_str().unwrap()),
        None,
        None,
        Some(json!({ "name": "Styret", "password": "et-langt-passord" })),
    )
    .await;
    let styret = svar["token"].as_str().unwrap().to_string();

    let (s, side) = call(&app, "GET", "/api/kundeside", Some(&styret), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{side}");
    assert_eq!(side["documents"].as_array().unwrap().len(), 1);
    assert_eq!(side["documents"][0]["title"], "Brannperm");
    assert!(side["documents"][0]["filename"].as_str().is_some_and(|f| !f.is_empty()));
    assert_eq!(side["maintenance"].as_array().unwrap().len(), 1);
    assert_eq!(side["maintenance"][0]["title"], "Bytt takrenner");
    assert_eq!(side["work"][0]["title"], "Kontroll av slukkeutstyr");
    assert!(
        !side.to_string().contains("Test"),
        "ingen navn på hvem som gjorde jobben"
    );
    assert_eq!(side["fire"].as_array().unwrap().len(), 1, "bare kundens eget sted");
    assert_eq!(side["fire"][0]["responsible_name"], "Brannsjef Hansen");
    let (s, ct, _, data) = common::get_bytes(&app, &format!("/api/kundeside/brannperm/{sid}"), &styret, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(data.starts_with(b"%PDF"));
    let (s, _, _, _) = common::get_bytes(&app, &format!("/api/kundeside/brannperm/{aid}"), &styret, o).await;
    assert_eq!(s, StatusCode::NOT_FOUND, "ikke naboens brannperm");

    // Arbeidsrapport for utført arbeid, uten ansattnavn. Andre oppgaver finnes ikke for kunden.
    let arbeid = side["work"][0]["id"].as_str().unwrap().to_string();
    let (s, ct, _, data) =
        common::get_bytes(&app, &format!("/api/kundeside/arbeid/{arbeid}/rapport"), &styret, o).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct, "application/pdf");
    assert!(data.starts_with(b"%PDF"));
    let (s, _, _, _) = common::get_bytes(
        &app,
        &format!("/api/kundeside/arbeid/{}/rapport", Uuid::new_v4()),
        &styret,
        o,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _, _, _) = common::get_bytes(&app, &format!("/api/kundeside/arbeid/{arbeid}/rapport"), &admin, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "bare for kunden");

    let (s, _, _, data) = common::get_bytes(
        &app,
        &format!("/api/kundeside/dokumenter/{}", eget["id"].as_str().unwrap()),
        &styret,
        o,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(data, pdf);
    let (s, _, _, _) = common::get_bytes(
        &app,
        &format!("/api/kundeside/dokumenter/{}", nabo["id"].as_str().unwrap()),
        &styret,
        o,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "ikke naboens dokumenter");
    // Kunden kommer ikke til dokumentene via de ansattes endepunkt.
    let (s, _, _, _) = common::get_bytes(
        &app,
        &format!("/api/dokumenter/{}", eget["id"].as_str().unwrap()),
        &styret,
        o,
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
}

#[sqlx::test]
async fn passordlenke_fra_leder(pool: PgPool) {
    let app = app(pool.clone());
    let (o, _) = org(&pool, "A", "a@test.no").await;
    let (o2, _) = org(&pool, "B", "b@test.no").await;
    let leder = member(&pool, o, "leder@test.no", "Leder", "driftsleder").await;
    let ola = member(&pool, o, "ola@test.no", "Ola", "feltarbeider").await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    sqlx::query("INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'feltarbeider')")
        .bind(o2)
        .bind(kari)
        .execute(&pool)
        .await
        .unwrap();
    let _ = leder;
    let admin = login(&app, "a@test.no").await;
    let ledertok = login(&app, "leder@test.no").await;
    let ola_gammel = login(&app, "ola@test.no").await;
    let id_admin: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE email = 'a@test.no'")
        .fetch_one(&pool)
        .await
        .unwrap();

    let url = |id: Uuid| format!("/api/org/medlemmer/{id}/passordlenke");
    // Feltarbeider kan ikke, driftsleder kan ikke for administrator, ingen kan for seg selv.
    let (s, _) = call(&app, "POST", &url(kari), Some(&ola_gammel), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(&app, "POST", &url(id_admin), Some(&ledertok), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(&app, "POST", &url(id_admin), Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Kari er også med i B, så A kan ikke overta kontoen hennes.
    let (s, b) = call(&app, "POST", &url(kari), Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{b}");
    // B kan ikke lage lenke til et medlem av A.
    let b_admin = login(&app, "b@test.no").await;
    let (s, _) = call(&app, "POST", &url(ola), Some(&b_admin), Some(o2), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    let (s, forste) = call(&app, "POST", &url(ola), Some(&ledertok), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{forste}");
    let (_, lenke) = call(&app, "POST", &url(ola), Some(&ledertok), Some(o), None).await;
    let gammel = forste["token"].as_str().unwrap();
    let token = lenke["token"].as_str().unwrap();
    let (s, _) = call(&app, "GET", &format!("/api/nytt-passord/{gammel}"), None, None, None).await;
    assert_eq!(s, StatusCode::NOT_FOUND, "en ny lenke gjør den gamle ugyldig");

    let offentlig = format!("/api/nytt-passord/{token}");
    let (s, info) = call(&app, "GET", &offentlig, None, None, None).await;
    assert_eq!(s, StatusCode::OK, "{info}");
    assert_eq!(info["name"], "Ola");
    assert_eq!(info["organization_name"], "A");

    let (s, _) = call(
        &app,
        "POST",
        &offentlig,
        None,
        None,
        Some(json!({ "password": "kort" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, inn) = call(
        &app,
        "POST",
        &offentlig,
        None,
        None,
        Some(json!({ "password": "nytt-passord-ola", "client": "mobil" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{inn}");
    assert!(inn["token"].as_str().is_some());

    let (s, _) = call(&app, "GET", "/api/me", Some(&ola_gammel), None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED, "gamle økter logges ut");
    let (s, _) = call(
        &app,
        "POST",
        &offentlig,
        None,
        None,
        Some(json!({ "password": "enda-et-passord" })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "lenken virker bare én gang");
    let (s, _) = call(
        &app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": "ola@test.no", "password": "nytt-passord-ola" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    let handlinger: Vec<String> = sqlx::query_scalar("SELECT action FROM audit_log WHERE organization_id = $1")
        .bind(o)
        .fetch_all(&pool)
        .await
        .unwrap();
    assert!(handlinger.contains(&"member.password_link".to_string()));
    assert!(handlinger.contains(&"member.password_reset".to_string()));

    // En annen organisasjon ser ikke lenkene.
    let mut tx = spjelkdrift_server::db::scoped_tx(&pool, Uuid::nil(), Some(o2))
        .await
        .unwrap();
    let antall: i64 = sqlx::query_scalar("SELECT count(*) FROM password_resets")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(antall, 0);
}

#[sqlx::test]
async fn kom_i_gang(pool: PgPool) {
    let (o, _) = org(&pool, "Ny bedrift", "admin@test.no").await;
    member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let ole = login(&app, "ole@test.no").await;
    let (s, k) = call(&app, "GET", "/api/org/kom-i-gang", Some(&admin), Some(o), None).await;
    assert_eq!(s, StatusCode::OK, "{k}");
    let ferdig = |k: &Value, key: &str| {
        k["steps"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["key"] == key)
            .map(|s| s["done"].clone())
    };
    assert_eq!(ferdig(&k, "kunder"), Some(json!(false)));
    assert_eq!(ferdig(&k, "ansatte"), Some(json!(true)), "Ole er med");
    // Bedriften er opprettet, så ingen starter på null.
    assert_eq!(ferdig(&k, "opprettet"), Some(json!(true)));
    assert_eq!(k["steps"][0]["key"], "opprettet");
    assert_eq!(k["done"], 2);
    let total = k["total"].as_u64().unwrap();
    kunde_med_sted(&app, &admin, o).await;
    let (_, k) = call(&app, "GET", "/api/org/kom-i-gang", Some(&admin), Some(o), None).await;
    assert_eq!(ferdig(&k, "kunder"), Some(json!(true)));
    assert_eq!(ferdig(&k, "steder"), Some(json!(true)));
    assert_eq!(k["done"], 4);
    // Med brøyting kommer ruter, avtaler og første tur i tillegg.
    common::enable(&pool, o, &["sesongdrift"]).await;
    let (_, k) = call(&app, "GET", "/api/org/kom-i-gang", Some(&admin), Some(o), None).await;
    assert!(k["total"].as_u64().unwrap() > total);
    assert_eq!(ferdig(&k, "ruter"), Some(json!(false)));
    let (s, _) = call(&app, "GET", "/api/org/kom-i-gang", Some(&ole), Some(o), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
}

#[sqlx::test]
async fn brukernavn_med_midlertidig_passord(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "leder@test.no", "Leder", "driftsleder").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let (annen, _) = org(&pool, "Annen", "annen@test.no").await;
    member(&pool, annen, "finnes@test.no", "Finnes", "feltarbeider").await;
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let kari = login(&app, "kari@test.no").await;

    let ny = json!({ "login": "Ola.Nordmann", "name": "Ola", "role": "feltarbeider" });
    let (s, _) = call(
        &app,
        "POST",
        "/api/org/medlemmer",
        Some(&kari),
        Some(o),
        Some(ny.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    for feil in ["ab", "ola nordmann", "øl"] {
        let (s, _) = call(
            &app,
            "POST",
            "/api/org/medlemmer",
            Some(&leder),
            Some(o),
            Some(json!({ "login": feil, "name": "Ola", "role": "feltarbeider" })),
        )
        .await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{feil}");
    }
    // En konto som finnes i en annen bedrift må inviteres, ikke overtas.
    let (s, _) = call(
        &app,
        "POST",
        "/api/org/medlemmer",
        Some(&leder),
        Some(o),
        Some(json!({ "login": "finnes@test.no", "name": "Finnes", "role": "feltarbeider" })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);

    let (s, svar) = call(
        &app,
        "POST",
        "/api/org/medlemmer",
        Some(&leder),
        Some(o),
        Some(ny.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{svar}");
    assert_eq!(svar["member"]["email"], "ola.nordmann");
    let passord = svar["temp_password"].as_str().unwrap().to_string();
    assert!(passord.chars().count() >= 8);
    let (s, _) = call(&app, "POST", "/api/org/medlemmer", Some(&leder), Some(o), Some(ny)).await;
    assert_eq!(s, StatusCode::CONFLICT);

    // Logger inn med brukernavnet og må bytte passord.
    let (s, inn) = call(
        &app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": "ola.nordmann", "password": passord, "client": "mobil" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{inn}");
    let ola = inn["token"].as_str().unwrap().to_string();
    let (_, meg) = call(&app, "GET", "/api/me", Some(&ola), None, None).await;
    assert_eq!(meg["must_change_password"], true);
    let (s, _) = call(
        &app,
        "PUT",
        "/api/me/passord",
        Some(&ola),
        None,
        Some(json!({ "current": passord, "new": "olas-eget" })),
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (_, meg) = call(&app, "GET", "/api/me", Some(&ola), None, None).await;
    assert_eq!(meg["must_change_password"], false);
    let (_, logg) = call(&app, "GET", "/api/org/endringslogg", Some(&leder), Some(o), None).await;
    assert!(logg.to_string().contains("member.create"), "{logg}");
}
