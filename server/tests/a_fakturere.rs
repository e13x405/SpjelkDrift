//! «Å fakturere»: hva hver kunde skal betale etter snøfallet, og svarene lederen gir på siden.

mod common;

use axum::http::StatusCode;
use chrono::{Duration, DurationRound, Utc};
use common::{app, call, enable, login, member, org};
use serde_json::{Value, json};
use uuid::Uuid;

#[sqlx::test]
async fn hva_kundene_skal_betale(pool: sqlx::PgPool) {
    let (org_a, _) = org(&pool, "Brøyting AS", "leder@test.no").await;
    let (org_b, _) = org(&pool, "Annen AS", "b@test.no").await;
    // Bare Sesong, uten timer og uten Penger.
    enable(&pool, org_a, &["sesongdrift"]).await;
    enable(&pool, org_b, &["sesongdrift"]).await;
    member(&pool, org_a, "ole@test.no", "Ole", "feltarbeider").await;
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let ole = login(&app, "ole@test.no").await;
    let b = login(&app, "b@test.no").await;
    let som = async |hvem: &str, org: Uuid, metode: &str, url: &str, body: Option<Value>| {
        call(&app, metode, url, Some(hvem), Some(org), body).await
    };
    let kall = async |metode: &str, url: &str, body: Value| {
        let (s, svar) = som(&leder, org_a, metode, url, Some(body)).await;
        assert!(s.is_success(), "{url}: {svar}");
        svar
    };

    // En periode som tåler at norsk dato er en annen enn UTC-datoen.
    let fra = Utc::now().date_naive() - Duration::days(1);
    let til = Utc::now().date_naive() + Duration::days(1);
    let mut id = std::collections::HashMap::new();
    for (i, navn) in ["Per tur", "Per time", "Fastpris", "Uten avtale"]
        .into_iter()
        .enumerate()
    {
        let kunde = kall("POST", "/api/kunder", json!({ "name": navn, "kind": "bedrift" })).await;
        let sted = kall(
            "POST",
            "/api/steder",
            json!({ "name": format!("{navn}, plass"), "kind": "parkering", "lat": 59.9 + i as f64 * 0.02, "lon": 10.7,
                    "customer_id": kunde["id"] }),
        )
        .await;
        id.insert(navn, sted["id"].as_str().unwrap().to_string());
        let linjer = match navn {
            "Per tur" => json!([{ "kind": "per_tur", "amount_ore": 50_000 }]),
            "Per time" => json!([{ "kind": "per_time", "amount_ore": 120_000 }]),
            "Fastpris" => json!([{ "kind": "fastpris", "amount_ore": 900_000 }]),
            _ => continue,
        };
        // Fastprisen startet før perioden, så den er alt fakturert.
        let start = fra - Duration::days(10);
        kall(
            "POST",
            "/api/sesongdrift/avtaler",
            json!({ "customer_id": kunde["id"], "name": "Vinter", "valid_from": start, "lines": linjer }),
        )
        .await;
    }

    // Én tur innom alle fire. Bilen står 12 minutter på plassen som er priset per time.
    let start = (Utc::now() - Duration::minutes(60))
        .duration_trunc(Duration::minutes(1))
        .unwrap();
    let t = |m: i64| (start + Duration::minutes(m)).to_rfc3339();
    let tur = Uuid::new_v4();
    let (s, _) = som(
        &ole,
        org_a,
        "POST",
        "/api/sesongdrift/turer",
        Some(json!({ "id": tur, "started_at": t(0) })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let punkter: Vec<Value> = [
        (0, 0.0),
        (6, 0.0),
        (10, 0.02),
        (22, 0.02),
        (26, 0.04),
        (30, 0.04),
        (34, 0.06),
        (38, 0.06),
    ]
    .windows(2)
    .flat_map(|w| {
        let ((m0, l0), (m1, l1)) = (w[0], w[1]);
        (m0..m1).map(move |m| (m, l0 + (l1 - l0) * (m - m0) as f64 / (m1 - m0) as f64))
    })
    .chain([(38, 0.06)])
    .map(|(m, l)| json!({ "t": t(m), "lat": 59.9 + l, "lon": 10.7 }))
    .collect();
    let (s, svar) = som(
        &ole,
        org_a,
        "POST",
        &format!("/api/sesongdrift/turer/{tur}/punkter"),
        Some(json!({ "points": punkter })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{svar}");
    // Ole glemmer å markere stedet som er priset per tur.
    for navn in ["Per time", "Fastpris", "Uten avtale"] {
        let (s, svar) = som(
            &ole,
            org_a,
            "PUT",
            &format!("/api/sesongdrift/turer/{tur}/steder/{}", id[navn]),
            Some(json!({ "status": "ferdig" })),
        )
        .await;
        assert!(s.is_success(), "{svar}");
    }

    let url = format!("/api/sesongdrift/a-fakturere?fra={fra}&til={til}");
    let hent = async || som(&leder, org_a, "GET", &url, None).await.1;
    assert_eq!(hent().await["ongoing_trips"], 1);
    let (s, _) = som(
        &ole,
        org_a,
        "POST",
        &format!("/api/sesongdrift/turer/{tur}/avslutt"),
        Some(json!({ "ended_at": t(40) })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    fn kunde<'a>(o: &'a Value, navn: &str) -> &'a Value {
        let alle = o["customers"].as_array().unwrap();
        alle.iter().find(|k| k["customer_name"] == navn).unwrap()
    }
    // Ingenting er klart, men alt som mangler blir sagt. Ingen blir stående med 0 kr uten forklaring.
    let o = hent().await;
    assert_eq!(o["ongoing_trips"], 0);
    assert_eq!(o["total_ore"], 0, "{o}");
    assert_eq!(kunde(&o, "Per tur")["issues"][0]["kind"], "bor_sjekkes");
    assert_eq!(kunde(&o, "Per tur")["pending_ore"], 50_000);
    let tid = &kunde(&o, "Per time")["issues"][0];
    assert_eq!(tid["kind"], "mangler_tid");
    assert_eq!(tid["driver"], "Ole");
    let minutter = tid["minutes"].as_i64().unwrap();
    assert!((11..=13).contains(&minutter), "{tid}");
    assert_eq!(kunde(&o, "Per time")["pending_ore"], minutter * 2_000);
    assert_eq!(kunde(&o, "Fastpris")["issues"], json!([]));
    assert_eq!(kunde(&o, "Fastpris")["included"][0]["reason"], "fastpris");
    let pris = &kunde(&o, "Uten avtale")["issues"][0];
    assert_eq!(pris["kind"], "mangler_pris");
    assert_eq!(pris["activity"], "broyting");

    // Lederen svarer: ja det ble kjørt, 15 minutter, og 700 kr per tur.
    kall(
        "PUT",
        &format!("/api/sesongdrift/turer/{tur}/steder/{}/avklar", id["Per tur"]),
        json!({ "done": true }),
    )
    .await;
    let tid = json!({ "visits": [{ "trip_id": tur, "site_id": id["Per time"], "minutes": 15 }] });
    kall("PUT", "/api/sesongdrift/a-fakturere/tid", tid.clone()).await;
    let pris = json!({ "site_id": id["Uten avtale"], "kind": "per_tur", "amount_ore": 70_000,
                       "activity": "broyting", "from": pris["from"] });
    let avtale = kall("POST", "/api/sesongdrift/a-fakturere/pris", pris.clone()).await;
    assert_eq!(avtale["lines"].as_array().unwrap().len(), 1);
    let o = hent().await;
    assert_eq!(o["total_ore"], 50_000 + 30_000 + 70_000, "{o}");
    assert_eq!(o["pending_ore"], 0);
    for k in o["customers"].as_array().unwrap() {
        assert_eq!(k["issues"], json!([]), "{k}");
    }
    // Summen kan spores til avtalen og turen.
    let linje = &kunde(&o, "Uten avtale")["lines"][0];
    assert_eq!(linje["agreement_id"], avtale["id"]);
    assert_eq!(linje["visits"][0]["trip_id"], tur.to_string());
    // Regnskapsføreren får de samme tallene.
    let (_, g) = som(
        &leder,
        org_a,
        "GET",
        &url.replace("a-fakturere", "fakturagrunnlag"),
        None,
    )
    .await;
    assert_eq!(g["total_ore"], o["total_ore"]);
    assert_eq!(g["warnings"], json!([]));
    let (_, fall) = som(&leder, org_a, "GET", "/api/sesongdrift/a-fakturere/snofall", None).await;
    assert_eq!(fall.as_array().unwrap().len(), 1, "{fall}");

    // Strøing på samme sted blir en linje til på den samme avtalen.
    let mut stroing = pris.clone();
    stroing["activity"] = json!("stroing");
    let avtale2 = kall("POST", "/api/sesongdrift/a-fakturere/pris", stroing).await;
    assert_eq!(avtale2["id"], avtale["id"]);
    assert_eq!(avtale2["lines"].as_array().unwrap().len(), 2);

    // 0 kr og negativ tid avvises.
    let mut null = pris.clone();
    null["amount_ore"] = json!(0);
    let (s, _) = som(&leder, org_a, "POST", "/api/sesongdrift/a-fakturere/pris", Some(null)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let feil = json!({ "visits": [{ "trip_id": tur, "site_id": id["Per time"], "minutes": -1 }] });
    let (s, _) = som(&leder, org_a, "PUT", "/api/sesongdrift/a-fakturere/tid", Some(feil)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    // Sjåføren har ikke tilgang, og en annen bedrift ser og endrer ingenting.
    for (metode, url, body) in [
        ("GET", url.as_str(), None),
        ("GET", "/api/sesongdrift/a-fakturere/snofall", None),
        ("PUT", "/api/sesongdrift/a-fakturere/tid", Some(tid.clone())),
        ("POST", "/api/sesongdrift/a-fakturere/pris", Some(pris.clone())),
    ] {
        let (s, _) = som(&ole, org_a, metode, url, body).await;
        assert_eq!(s, StatusCode::FORBIDDEN, "{url}");
    }
    let (_, annen) = som(&b, org_b, "GET", &url, None).await;
    assert_eq!((&annen["customers"], &annen["total_ore"]), (&json!([]), &json!(0)));
    let (_, fall) = som(&b, org_b, "GET", "/api/sesongdrift/a-fakturere/snofall", None).await;
    assert_eq!(fall, json!([]));
    let (s, _) = som(&b, org_b, "PUT", "/api/sesongdrift/a-fakturere/tid", Some(tid)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = som(&b, org_b, "POST", "/api/sesongdrift/a-fakturere/pris", Some(pris)).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}
