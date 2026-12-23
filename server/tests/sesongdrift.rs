//! Brøyting med GPS: kunder, steder, ruter, avtaler, turer, timeforslag, timer og sletting av GPS.

mod common;

use axum::http::StatusCode;
use chrono::{DateTime, Duration, DurationRound, Utc};
use common::{app, call, enable, login, member, org};
use serde_json::{Value, json};
use spjelkdrift_server::db::scoped_tx;
use sqlx::PgPool;
use uuid::Uuid;

fn ts(base: DateTime<Utc>, min: i64) -> String {
    (base + Duration::minutes(min)).to_rfc3339()
}

fn pt(base: DateTime<Utc>, min: i64, lat: f64, lon: f64) -> Value {
    json!({ "t": ts(base, min), "lat": lat, "lon": lon, "accuracy_m": 5.0 })
}

#[sqlx::test]
async fn kundeskille_paa_nye_tabeller(pool: PgPool) {
    let (org_a, user_a) = org(&pool, "A", "a@test.no").await;
    let (org_b, _) = org(&pool, "B", "b@test.no").await;
    enable(&pool, org_a, &["sesongdrift"]).await;
    enable(&pool, org_b, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let ta = login(&app, "a@test.no").await;
    let tb = login(&app, "b@test.no").await;

    let (s, kunde) = call(
        &app,
        "POST",
        "/api/kunder",
        Some(&ta),
        Some(org_a),
        Some(json!({ "name": "Coop Lia", "kind": "bedrift" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{kunde}");
    let (s, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&ta),
        Some(org_a),
        Some(
            json!({ "name": "Coop Lia, parkering", "kind": "parkering", "lat": 59.9, "lon": 10.7,
                     "customer_id": kunde["id"] }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{sted}");
    assert_eq!(sted["customer_name"], "Coop Lia");

    // B ser ingenting av As data, og kan ikke koble seg til As kunde.
    for path in [
        "/api/kunder",
        "/api/steder",
        "/api/sesongdrift/ruter",
        "/api/sesongdrift/avtaler",
    ] {
        let (s, body) = call(&app, "GET", path, Some(&tb), Some(org_b), None).await;
        assert_eq!(s, StatusCode::OK, "{path}: {body}");
        assert_eq!(body, json!([]), "{path}");
    }
    let (s, body) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&tb),
        Some(org_b),
        Some(json!({ "name": "Snik", "kind": "privat", "lat": 59.9, "lon": 10.7, "customer_id": kunde["id"] })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{body}");
    assert_eq!(body["code"], "invalid_reference");
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/steder/{}", sted["id"].as_str().unwrap()),
        Some(&tb),
        Some(org_b),
        Some(json!({ "name": "Kapret", "kind": "privat", "lat": 59.9, "lon": 10.7 })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Direkte i databasen: A ser ingen rader fra B i noen av de nye tabellene, selv uten WHERE.
    sqlx::query("INSERT INTO customers (organization_id, name) VALUES ($1, 'B-kunde')")
        .bind(org_b)
        .execute(&pool)
        .await
        .unwrap();
    let mut tx = scoped_tx(&pool, user_a, Some(org_a)).await.unwrap();
    for table in [
        "customers",
        "sites",
        "routes",
        "route_sites",
        "route_roads",
        "agreements",
        "agreement_lines",
        "trips",
        "trip_points",
        "site_visits",
        "time_entries",
    ] {
        let other: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM {table} WHERE organization_id <> $1"))
            .bind(org_a)
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert_eq!(other, 0, "{table}");
    }
    let skriv = sqlx::query("INSERT INTO customers (organization_id, name) VALUES ($1, 'Inn hos B')")
        .bind(org_b)
        .execute(&mut *tx)
        .await;
    assert!(skriv.is_err(), "A skal ikke kunne skrive kunder i B");
}

#[sqlx::test]
async fn tur_med_gps_timeforslag_og_timer(pool: PgPool) {
    let (org_a, _) = org(&pool, "Brøyting AS", "leder@test.no").await;
    enable(&pool, org_a, &["sesongdrift", "timer"]).await;
    let ole = member(&pool, org_a, "ole@test.no", "Ole", "feltarbeider").await;
    member(&pool, org_a, "lise@test.no", "Lise", "feltarbeider").await;
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let sjafor = login(&app, "ole@test.no").await;
    let annen = login(&app, "lise@test.no").await;
    let o = Some(org_a);

    // Oppsett hos driftsleder: kunde, to steder (et punkt og en vei), rute og prisavtale.
    let (_, kunde) = call(
        &app,
        "POST",
        "/api/kunder",
        Some(&leder),
        o,
        Some(json!({ "name": "Borettslaget Lia", "kind": "bedrift" })),
    )
    .await;
    let (s, a) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&leder),
        o,
        Some(
            json!({ "name": "Fjellveien 12", "kind": "privat", "lat": 59.9, "lon": 10.7,
                     "customer_id": kunde["id"] }),
        ),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{a}");
    let (s, b) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&leder),
        o,
        Some(json!({ "name": "Skoleveien", "kind": "vei",
                     "geometry": { "type": "LineString", "coordinates": [[10.71, 59.9], [10.712, 59.9]] } })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert!(b["length_m"].as_f64().unwrap() > 100.0, "{b}");
    assert!(
        (b["lon"].as_f64().unwrap() - 10.71).abs() < 0.003,
        "punkt på linjen: {b}"
    );
    let (s, body) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&leder),
        o,
        Some(json!({ "name": "Feil", "kind": "vei", "geometry": { "type": "Sirkel" } })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{body}");

    let (s, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&leder),
        o,
        Some(json!({ "name": "Rute Nord", "site_ids": [a["id"], b["id"]] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{rute}");
    assert_eq!(rute["site_ids"], json!([a["id"], b["id"]]));
    let (s, avtale) = call(
        &app,
        "POST",
        "/api/sesongdrift/avtaler",
        Some(&leder),
        o,
        Some(json!({ "customer_id": kunde["id"], "name": "Vinter 26/27", "lines": [
            { "kind": "fastpris", "amount_ore": 1_500_000 },
            { "kind": "per_tur", "amount_ore": 45_000, "after_visits": 20 }
        ] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{avtale}");
    assert_eq!(avtale["lines"].as_array().unwrap().len(), 2);

    // Feltarbeideren kan ikke sette opp kunder eller se live-kartet.
    let (s, _) = call(&app, "GET", "/api/kunder", Some(&sjafor), o, None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = call(&app, "GET", "/api/sesongdrift/live", Some(&sjafor), o, None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Start tur (id fra appen). To ganger gir samme tur.
    let base = (Utc::now() - Duration::hours(2))
        .duration_trunc(Duration::minutes(1))
        .unwrap();
    let tur_id = Uuid::new_v4();
    let start = json!({ "id": tur_id, "started_at": ts(base, 0), "route_id": rute["id"] });
    let (s, tur) = call(
        &app,
        "POST",
        "/api/sesongdrift/turer",
        Some(&sjafor),
        o,
        Some(start.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{tur}");
    let (s, igjen) = call(&app, "POST", "/api/sesongdrift/turer", Some(&sjafor), o, Some(start)).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(igjen["id"], tur["id"]);
    let statuser = |t: &Value| -> Vec<String> {
        t["stops"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["status"].as_str().unwrap().to_string())
            .collect()
    };
    assert_eq!(
        statuser(&tur),
        vec!["venter", "venter"],
        "rutens steder vises fra start"
    );

    let (_, aktiv) = call(&app, "GET", "/api/sesongdrift/turer/aktiv", Some(&sjafor), o, None).await;
    assert_eq!(aktiv["id"], json!(tur_id));
    let (_, ingen) = call(&app, "GET", "/api/sesongdrift/turer/aktiv", Some(&annen), o, None).await;
    assert_eq!(ingen, Value::Null);

    // GPS: langt unna, ved A, mellom, på veien B.
    let punkter = json!({ "points": [
        pt(base, 1, 59.95, 10.6),
        pt(base, 5, 59.9, 10.7),
        pt(base, 6, 59.90005, 10.70005),
        pt(base, 10, 59.9, 10.705),
        pt(base, 15, 59.90005, 10.711),
        pt(base, 17, 59.90005, 10.711),
        pt(base, 19, 59.9, 10.7115),
        pt(base, 20, 59.9, 10.7115),
    ] });
    let url = format!("/api/sesongdrift/turer/{tur_id}/punkter");
    let (s, res) = call(&app, "POST", &url, Some(&sjafor), o, Some(punkter.clone())).await;
    assert_eq!(s, StatusCode::OK, "{res}");
    assert_eq!(res["received"], 8);
    assert_eq!(statuser(&json!({ "stops": res["stops"] })), vec!["besokt", "besokt"]);
    let (_, res) = call(&app, "POST", &url, Some(&sjafor), o, Some(punkter.clone())).await;
    assert_eq!(res["received"], 0, "samme punkter to ganger lagres én gang");

    // En annen sjåfør kan ikke sende punkter på turen.
    let (s, _) = call(
        &app,
        "POST",
        &url,
        Some(&annen),
        o,
        Some(json!({ "points": [pt(base, 7, 59.9, 10.7)] })),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Live for driftsleder
    let (s, live) = call(&app, "GET", "/api/sesongdrift/live", Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::OK, "{live}");
    assert_eq!(live[0]["user_name"], "Ole");
    assert_eq!(live[0]["done"], 2);
    assert_eq!(live[0]["total"], 2);
    assert!((live[0]["lon"].as_f64().unwrap() - 10.7115).abs() < 1e-6);
    // De fire siste punktene (minutt 15 til 20) ligger innenfor 30 m: bilen har stått siden minutt 15.
    let tid = |v: &Value| v.as_str().unwrap().parse::<DateTime<Utc>>().unwrap();
    assert_eq!(tid(&live[0]["still_since"]), tid(&punkter["points"][4]["t"]), "{live}");

    let (s, stopp) = call(
        &app,
        "PUT",
        &format!("/api/sesongdrift/turer/{tur_id}/steder/{}", a["id"].as_str().unwrap()),
        Some(&sjafor),
        o,
        Some(json!({ "status": "ferdig" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{stopp}");
    assert_eq!(stopp["status"], "ferdig");

    // Tidspunkt fra telefonen brukes (markering gjort uten dekning), men ikke fra fremtiden.
    let sted_url = format!("/api/sesongdrift/turer/{tur_id}/steder/{}", a["id"].as_str().unwrap());
    let (s, _) = call(
        &app,
        "PUT",
        &sted_url,
        Some(&sjafor),
        o,
        Some(json!({ "status": "ferdig", "at": ts(base, 12) })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (s, feil) = call(
        &app,
        "PUT",
        &sted_url,
        Some(&sjafor),
        o,
        Some(json!({ "status": "ferdig", "at": ts(Utc::now(), 120) })),
    )
    .await;
    assert_eq!(s, StatusCode::TOO_EARLY, "{feil}");
    let status_at: DateTime<Utc> =
        sqlx::query_scalar("SELECT status_at FROM site_visits WHERE trip_id = $1::uuid AND site_id = $2::uuid")
            .bind(tur_id)
            .bind(a["id"].as_str().unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(status_at, base + Duration::minutes(12));

    // Driftsleder kan avslutte en glemt tur. Sjåføren sender avslutningen på nytt etterpå (samme tur).
    let avslutt = json!({ "ended_at": ts(base, 30) });
    let (s, slutt) = call(
        &app,
        "POST",
        &format!("/api/sesongdrift/turer/{tur_id}/avslutt"),
        Some(&leder),
        o,
        Some(avslutt.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{slutt}");
    let (_, slutt2) = call(
        &app,
        "POST",
        &format!("/api/sesongdrift/turer/{tur_id}/avslutt"),
        Some(&sjafor),
        o,
        Some(json!({ "ended_at": ts(base, 45) })),
    )
    .await;
    assert_eq!(slutt2["ended_at"], slutt["ended_at"]);
    let (_, sent) = call(
        &app,
        "POST",
        &url,
        Some(&sjafor),
        o,
        Some(json!({ "points": [pt(base, 25, 59.9, 10.7116), pt(base, 50, 59.9, 10.7116)] })),
    )
    .await;
    assert_eq!(
        sent["received"], 1,
        "punkt innenfor turen godtas, punkt etter turen avvises"
    );

    let (_, aktiv) = call(&app, "GET", "/api/sesongdrift/turer/aktiv", Some(&sjafor), o, None).await;
    assert_eq!(aktiv, Value::Null);

    // Spor
    let (s, spor) = call(
        &app,
        "GET",
        &format!("/api/sesongdrift/turer/{tur_id}/spor"),
        Some(&leder),
        o,
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{spor}");
    assert_eq!(spor["geometry"]["type"], "LineString");
    // Minutt 1–5, 6–10 og 10–15 er hull der bilen flyttet seg. Minutt 15–25 er ikke, for bilen sto.
    assert_eq!(spor["gaps"].as_array().unwrap().len(), 3, "{spor}");
    let (s, _) = call(
        &app,
        "GET",
        &format!("/api/sesongdrift/turer/{tur_id}/spor"),
        Some(&annen),
        o,
        None,
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "andre sjåfører ser ikke sporet");

    // Turlogg: driftsleder ser turen med teller og distanse, andre sjåfører ser den ikke.
    let (s, logg) = call(&app, "GET", "/api/sesongdrift/turer", Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::OK, "{logg}");
    assert_eq!(logg.as_array().unwrap().len(), 1, "{logg}");
    assert_eq!(logg[0]["id"], json!(tur_id));
    assert_eq!(logg[0]["route_name"], "Rute Nord");
    assert_eq!(logg[0]["total"], 2);
    assert_eq!(logg[0]["visited"], 2, "{logg}");
    assert!(logg[0]["distance_m"].as_f64().unwrap() > 500.0, "{logg}");
    let (_, egne) = call(&app, "GET", "/api/sesongdrift/turer", Some(&sjafor), o, None).await;
    assert_eq!(egne.as_array().unwrap().len(), 1);
    let (_, andres) = call(&app, "GET", "/api/sesongdrift/turer", Some(&annen), o, None).await;
    assert_eq!(andres, json!([]), "feltarbeidere ser bare sine egne turer");
    let (_, filtrert) = call(
        &app,
        "GET",
        &format!("/api/sesongdrift/turer?site_id={}", a["id"].as_str().unwrap()),
        Some(&leder),
        o,
        None,
    )
    .await;
    assert_eq!(filtrert.as_array().unwrap().len(), 1);
    for (id, antall) in [
        (rute["id"].as_str().unwrap().to_string(), 1),
        (Uuid::new_v4().to_string(), 0),
    ] {
        let uri = format!("/api/sesongdrift/turer?route_id={id}");
        let (_, paa_ruta) = call(&app, "GET", &uri, Some(&leder), o, None).await;
        assert_eq!(paa_ruta.as_array().unwrap().len(), antall, "{paa_ruta}");
    }
    let (_, gammelt) = call(
        &app,
        "GET",
        "/api/sesongdrift/turer?fra=2020-01-01&til=2020-01-31",
        Some(&leder),
        o,
        None,
    )
    .await;
    assert_eq!(gammelt, json!([]));
    let (s, _) = call(
        &app,
        "GET",
        "/api/sesongdrift/turer?fra=2020-01-01&til=2026-01-31",
        Some(&leder),
        o,
        None,
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "for lang periode");

    // Timeforslag: A fra turstart til bilen forlot A, B resten av turen.
    let (s, forslag) = call(
        &app,
        "GET",
        &format!("/api/sesongdrift/turer/{tur_id}/timeforslag"),
        Some(&sjafor),
        o,
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{forslag}");
    let linjer = forslag["lines"].as_array().unwrap();
    assert_eq!(linjer.len(), 2, "{forslag}");
    assert_eq!(linjer[0]["site_name"], "Fjellveien 12");
    assert_eq!(linjer[0]["minutes"], 6);
    assert_eq!(linjer[0]["customer_name"], "Borettslaget Lia");
    assert_eq!(linjer[0]["price_label"], "Fastpris + per tur over 20");
    assert_eq!(linjer[1]["site_name"], "Skoleveien");
    assert_eq!(linjer[1]["minutes"], 24);
    assert_eq!(forslag["total_minutes"], 30);

    // Lagre timene (to ganger erstatter), godkjenn, og sjåføren kan ikke lenger rette.
    let lagre = json!({ "lines": linjer.iter().map(|l| json!({ "site_id": l["site_id"], "start": l["start"], "end": l["end"] })).collect::<Vec<_>>() });
    let timer_url = format!("/api/sesongdrift/turer/{tur_id}/timer");
    let (s, timer) = call(&app, "POST", &timer_url, Some(&sjafor), o, Some(lagre.clone())).await;
    assert_eq!(s, StatusCode::OK, "{timer}");
    let (_, timer) = call(&app, "POST", &timer_url, Some(&sjafor), o, Some(lagre.clone())).await;
    assert_eq!(timer.as_array().unwrap().len(), 2);
    assert_eq!(timer[0]["user_id"], json!(ole));

    let (_, mine) = call(&app, "GET", "/api/timer", Some(&sjafor), o, None).await;
    assert_eq!(mine.as_array().unwrap().len(), 2);
    let (_, lises) = call(&app, "GET", "/api/timer", Some(&annen), o, None).await;
    assert_eq!(lises, json!([]));

    let id = timer[0]["id"].as_str().unwrap();
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/timer/{id}/godkjenn"),
        Some(&sjafor),
        o,
        None,
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, godkjent) = call(
        &app,
        "POST",
        &format!("/api/timer/{id}/godkjenn"),
        Some(&leder),
        o,
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{godkjent}");
    assert_eq!(godkjent["status"], "godkjent");
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/timer/{id}"),
        Some(&sjafor),
        o,
        Some(json!({ "start": ts(base, 0), "end": ts(base, 10) })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);
    let (s, _) = call(&app, "POST", &timer_url, Some(&sjafor), o, Some(lagre)).await;
    assert_eq!(s, StatusCode::CONFLICT, "kan ikke erstatte godkjente timer");

    // Driftsleder kan angre godkjenningen; sjåføren kan ikke.
    let godkjenn_url = format!("/api/timer/{id}/godkjenn");
    let (s, _) = call(&app, "DELETE", &godkjenn_url, Some(&sjafor), o, None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, angret) = call(&app, "DELETE", &godkjenn_url, Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::OK, "{angret}");
    assert_eq!(angret["status"], "lagret");
    assert_eq!(angret["approved_at"], Value::Null);
    let (s, _) = call(&app, "POST", &godkjenn_url, Some(&leder), o, None).await;
    assert_eq!(s, StatusCode::OK);

    // Alt er logget
    let handlinger: Vec<String> =
        sqlx::query_scalar("SELECT DISTINCT action FROM audit_log WHERE organization_id = $1 ORDER BY action")
            .bind(org_a)
            .fetch_all(&pool)
            .await
            .unwrap();
    for h in [
        "agreement.create",
        "customer.create",
        "route.create",
        "site.create",
        "time.approve",
        "time.save_trip",
        "time.unapprove",
        "trip.end",
        "trip.points",
        "trip.start",
        "trip.stop",
    ] {
        assert!(handlinger.contains(&h.to_string()), "mangler {h} i {handlinger:?}");
    }
}

#[sqlx::test]
async fn ny_tur_avslutter_glemt_tur(pool: PgPool) {
    let (org_a, _) = org(&pool, "A", "a@test.no").await;
    enable(&pool, org_a, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let t = login(&app, "a@test.no").await;
    let base = (Utc::now() - Duration::hours(5))
        .duration_trunc(Duration::minutes(1))
        .unwrap();
    let gammel = Uuid::new_v4();
    call(
        &app,
        "POST",
        "/api/sesongdrift/turer",
        Some(&t),
        Some(org_a),
        Some(json!({ "id": gammel, "started_at": ts(base, 0) })),
    )
    .await;
    call(
        &app,
        "POST",
        &format!("/api/sesongdrift/turer/{gammel}/punkter"),
        Some(&t),
        Some(org_a),
        Some(json!({ "points": [pt(base, 40, 59.9, 10.7)] })),
    )
    .await;
    let (s, ny) = call(
        &app,
        "POST",
        "/api/sesongdrift/turer",
        Some(&t),
        Some(org_a),
        Some(json!({ "id": Uuid::new_v4(), "started_at": ts(base, 180) })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{ny}");
    let (_, g) = call(
        &app,
        "GET",
        &format!("/api/sesongdrift/turer/{gammel}"),
        Some(&t),
        Some(org_a),
        None,
    )
    .await;
    let slutt: DateTime<Utc> = g["ended_at"].as_str().unwrap().parse().unwrap();
    assert_eq!(
        slutt,
        base + Duration::minutes(40),
        "avsluttes ved siste kjente posisjon"
    );
    let (_, aktiv) = call(&app, "GET", "/api/sesongdrift/turer/aktiv", Some(&t), Some(org_a), None).await;
    assert_eq!(aktiv["id"], ny["id"]);
}

#[sqlx::test]
async fn gammel_gps_slettes_etter_90_dager(pool: PgPool) {
    let (org_a, user) = org(&pool, "A", "a@test.no").await;
    let tur = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO trips (id, organization_id, user_id, started_at, ended_at, last_position, last_position_at)
                 VALUES ($1, $2, $3, now() - interval '100 days', now() - interval '100 days' + interval '1 hour',
                         ST_SetSRID(ST_MakePoint(10.7, 59.9), 4326), now() - interval '100 days')",
    )
    .bind(tur)
    .bind(org_a)
    .bind(user)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO trip_points (organization_id, trip_id, recorded_at, position) VALUES
                 ($1, $2, now() - interval '100 days', ST_SetSRID(ST_MakePoint(10.7, 59.9), 4326)),
                 ($1, $2, now() - interval '10 days', ST_SetSRID(ST_MakePoint(10.7, 59.9), 4326))",
    )
    .bind(org_a)
    .bind(tur)
    .execute(&pool)
    .await
    .unwrap();

    // Jobben kjører som spjelkdrift_app (under RLS, uten organisasjon), slik den gjør i drift.
    let mut tx = scoped_tx(&pool, Uuid::nil(), None).await.unwrap();
    let slettet: i64 = sqlx::query_scalar("SELECT slett_gammel_gps(90)")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(slettet, 1);

    spjelkdrift_server::jobs::enqueue(&pool, None, spjelkdrift_server::jobs::kind::DELETE_OLD_GPS, Value::Null)
        .await
        .unwrap();
    assert!(spjelkdrift_server::jobs::tick(&pool).await.unwrap());
    let igjen: i64 = sqlx::query_scalar("SELECT count(*) FROM trip_points")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(igjen, 1);
    let pos: Option<String> = sqlx::query_scalar("SELECT ST_AsText(last_position) FROM trips")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(pos, None, "siste posisjon tømmes også");
}

/// «Bør sjekkes»: bare når sporet er godt nok til å si at GPS-en og sjåføren ikke er enige.
#[sqlx::test]
async fn steder_der_gps_og_sjafor_ikke_er_enige(pool: PgPool) {
    let (org_a, _) = org(&pool, "A", "a@test.no").await;
    enable(&pool, org_a, &["sesongdrift"]).await;
    member(&pool, org_a, "kari@test.no", "Kari", "feltarbeider").await;
    let app = app(pool.clone());
    let t = login(&app, "a@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let o = Some(org_a);
    let base = (Utc::now() - Duration::hours(5))
        .duration_trunc(Duration::minutes(1))
        .unwrap();

    let mut id = std::collections::HashMap::new();
    for (navn, lat, lon) in [
        ("besøkt", 59.9, 10.70),
        ("aldri der", 59.95, 10.70),
        ("ikke markert", 59.9, 10.72),
        ("kjørt forbi", 59.9, 10.74),
        ("litt utenfor", 59.9, 10.762),
        ("langt unna", 61.0, 10.70),
    ] {
        let (s, sted) = call(
            &app,
            "POST",
            "/api/steder",
            Some(&t),
            o,
            Some(json!({ "name": navn, "kind": "privat", "lat": lat, "lon": lon })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{sted}");
        id.insert(navn, sted["id"].as_str().unwrap().to_string());
    }
    let (s, rute) = call(
        &app,
        "POST",
        "/api/sesongdrift/ruter",
        Some(&t),
        o,
        Some(json!({ "name": "Nord", "site_ids": id.values().collect::<Vec<_>>() })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{rute}");

    // Kjører en hel tur og gir turen slik lederen ser den.
    let kjor = async |hvem: &str, fra: i64, punkter: Vec<Value>, ferdig: &[&str], slutt: i64, hjelper: Option<Uuid>| {
        let tur = Uuid::new_v4();
        let url = format!("/api/sesongdrift/turer/{tur}");
        let start = json!({ "id": tur, "started_at": ts(base, fra), "route_id": rute["id"], "helps": hjelper });
        let (s, svar) = call(&app, "POST", "/api/sesongdrift/turer", Some(hvem), o, Some(start)).await;
        assert_eq!(s, StatusCode::OK, "{svar}");
        let body = json!({ "points": punkter });
        let (s, svar) = call(&app, "POST", &format!("{url}/punkter"), Some(hvem), o, Some(body)).await;
        assert_eq!(s, StatusCode::OK, "{svar}");
        for navn in ferdig {
            let body = json!({ "status": "ferdig", "at": ts(base, slutt) });
            let sted = format!("{url}/steder/{}", id[navn]);
            let (s, svar) = call(&app, "PUT", &sted, Some(hvem), o, Some(body)).await;
            assert_eq!(s, StatusCode::OK, "{svar}");
        }
        let (_, underveis) = call(&app, "GET", &url, Some(&t), o, None).await;
        assert!(
            underveis["stops"]
                .as_array()
                .unwrap()
                .iter()
                .all(|s| s.get("check").is_none()),
            "turen pågår, så ingenting er glemt ennå: {underveis}"
        );
        let body = json!({ "ended_at": ts(base, slutt) });
        call(&app, "POST", &format!("{url}/avslutt"), Some(hvem), o, Some(body)).await;
        tur
    };
    let sjekk = async |tur: Uuid| -> (Vec<(String, String)>, Value) {
        let (_, svar) = call(&app, "GET", &format!("/api/sesongdrift/turer/{tur}"), Some(&t), o, None).await;
        let mut ut: Vec<(String, String)> = svar["stops"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|s| Some((s["name"].as_str()?.into(), s.get("check")?.as_str()?.into())))
            .collect();
        ut.sort();
        let (_, logg) = call(&app, "GET", "/api/sesongdrift/turer", Some(&t), o, None).await;
        let rad = logg.as_array().unwrap().iter().find(|r| r["id"] == json!(tur)).unwrap();
        (ut, rad["to_check"].clone())
    };
    let par = |v: &[(&str, &str)]| {
        v.iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect::<Vec<_>>()
    };

    // Helt spor: ett punkt i minuttet.
    let lon = [
        10.70, 10.70, 10.70, 10.72, 10.72, 10.72, 10.72, 10.74, 10.761, 10.761, 10.761,
    ];
    let helt = lon
        .iter()
        .enumerate()
        .map(|(m, lon)| pt(base, m as i64, 59.9, *lon))
        .collect();
    let tur = kjor(&t, 0, helt, &["besøkt", "aldri der", "litt utenfor"], 10, None).await;
    let (steder, antall) = sjekk(tur).await;
    assert_eq!(
        steder,
        par(&[("aldri der", "ikke_sett"), ("ikke markert", "ikke_markert")])
    );
    assert_eq!(antall, 2);

    // GPS-en var borte i 11 minutter. Bilen kan ha vært 5 km unna og tilbake, men ikke 12 mil.
    let hull = [30, 31, 42].map(|m| pt(base, m, 59.9, 10.70)).to_vec();
    let tur = kjor(&t, 30, hull, &["besøkt", "aldri der", "langt unna"], 43, None).await;
    let (steder, antall) = sjekk(tur).await;
    assert_eq!(
        steder,
        par(&[("aldri der", "gps_mangler"), ("langt unna", "ikke_sett")])
    );
    assert_eq!(antall, 1, "manglende GPS er ikke noe å sjekke");

    // Hull på 90 sekunder mens bilen kjørte, som når telefonen stopper appen. Turlogg sier hvor mye som mangler.
    let p = |s: i64, lon: f64| json!({ "t": (base + Duration::seconds(48 * 60 + s)).to_rfc3339(), "lat": 59.9, "lon": lon });
    let tur = kjor(
        &t,
        48,
        vec![p(0, 10.70), p(5, 10.7005), p(95, 10.71), p(100, 10.7105)],
        &[],
        50,
        None,
    )
    .await;
    let (_, spor) = call(
        &app,
        "GET",
        &format!("/api/sesongdrift/turer/{tur}/spor"),
        Some(&t),
        o,
        None,
    )
    .await;
    assert_eq!(spor["gaps"].as_array().unwrap().len(), 1, "{spor}");
    let (_, logg) = call(&app, "GET", "/api/sesongdrift/turer", Some(&t), o, None).await;
    let rad = logg.as_array().unwrap().iter().find(|r| r["id"] == json!(tur)).unwrap();
    let mangler = rad["missing_m"].as_f64().unwrap();
    assert!((500.0..560.0).contains(&mangler), "{mangler}");

    // Uten et eneste punkt kan vi ikke si noe.
    let tur = kjor(&t, 50, vec![], &["besøkt"], 60, None).await;
    assert_eq!(sjekk(tur).await, (par(&[("besøkt", "gps_mangler")]), json!(0)));

    // Kari hjalp til og markerte stedet der den andre bilen sto.
    let sto = |fra: i64| (fra..fra + 6).map(|m| pt(base, m, 59.9, 10.72)).collect::<Vec<_>>();
    let tur = kjor(&t, 70, sto(70), &[], 76, None).await;
    assert_eq!(sjekk(tur).await, (par(&[("ikke markert", "ikke_markert")]), json!(1)));
    let hjelp = kjor(&kari, 70, sto(70), &["ikke markert"], 76, None).await;
    sqlx::query("UPDATE trips SET helps_trip_id = $2 WHERE id = $1")
        .bind(hjelp)
        .bind(tur)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(sjekk(tur).await, (vec![], json!(0)));

    // Lederen svarer: det ene ble ikke kjørt, det andre ble gjort, men ikke markert.
    let tur = kjor(&kari, 80, sto(80), &["aldri der"], 86, None).await;
    assert_eq!(sjekk(tur).await.1, 2);
    let avklar = async |hvem: &str, navn: &str, done: bool| {
        let url = format!("/api/sesongdrift/turer/{tur}/steder/{}/avklar", id[navn]);
        call(&app, "PUT", &url, Some(hvem), o, Some(json!({ "done": done }))).await
    };
    let status = |tur: &Value, navn: &str| {
        let stops = tur["stops"].as_array().unwrap();
        stops.iter().find(|s| s["name"] == navn).unwrap()["status"].clone()
    };
    let (s, _) = avklar(&kari, "aldri der", true).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "sjåføren svarer ikke for lederen");
    let (s, svar) = avklar(&t, "aldri der", false).await;
    assert_eq!((s, status(&svar, "aldri der")), (StatusCode::OK, json!("hoppet_over")));
    let avklart = |s: &&Value| s["resolved"] == true;
    assert_eq!(svar["stops"].as_array().unwrap().iter().filter(avklart).count(), 1);
    let (_, svar) = avklar(&t, "ikke markert", true).await;
    assert_eq!(status(&svar, "ikke markert"), "ferdig");
    assert_eq!(sjekk(tur).await, (vec![], json!(0)));
    // Et sted vi ikke spør om, kan ikke endres denne veien.
    let (_, svar) = avklar(&t, "ikke markert", false).await;
    assert_eq!(status(&svar, "ikke markert"), "ferdig");
}
