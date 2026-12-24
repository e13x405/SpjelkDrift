//! Brøyting eller strøing per kunde: ruta følger det sjåføren velger når turen starter.

mod common;

use axum::{Router, http::StatusCode};
use chrono::{DateTime, Duration, DurationRound, Utc};
use common::{app, call, enable, login, member, org};
use serde_json::{Value, json};
use spjelkdrift_server::db::scoped_tx;
use sqlx::PgPool;
use uuid::Uuid;

struct Natt {
    app: Router,
    org: Uuid,
    leder: String,
    sjafor: String,
    steder: Vec<Value>,
    rute: Value,
}

impl Natt {
    async fn kall(&self, hvem: &str, metode: &str, sti: &str, body: Option<Value>) -> Value {
        let (s, svar) = call(&self.app, metode, sti, Some(hvem), Some(self.org), body).await;
        assert!(s.is_success(), "{metode} {sti}: {s} {svar}");
        svar
    }

    async fn start(&self, hvem: &str, aktivitet: &str, start: DateTime<Utc>) -> Value {
        let body =
            json!({ "id": Uuid::new_v4(), "started_at": start, "route_id": self.rute["id"], "activity": aktivitet });
        self.kall(hvem, "POST", "/api/sesongdrift/turer", Some(body)).await
    }
}

fn navn(tur: &Value) -> Vec<&str> {
    let stopp = tur["stops"].as_array().unwrap();
    stopp.iter().map(|s| s["name"].as_str().unwrap()).collect()
}

/// Ruta: «Begge», «Bare brøyting», «Bare strøing» og «Eget valg» (kunden skal bare ha brøyting, stedet skal strøs).
async fn natt(pool: &PgPool) -> Natt {
    let (org, _) = org(pool, "Brøyting AS", "leder@test.no").await;
    enable(pool, org, &["sesongdrift"]).await;
    member(pool, org, "ole@test.no", "Ole", "feltarbeider").await;
    member(pool, org, "lise@test.no", "Lise", "feltarbeider").await;
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let sjafor = login(&app, "ole@test.no").await;
    let mut n = Natt {
        app,
        org,
        leder,
        sjafor,
        steder: vec![],
        rute: Value::Null,
    };
    let l = n.leder.clone();
    for (i, (navn, kunde, sted)) in [
        ("Begge", None, None),
        ("Bare brøyting", Some("broyting"), None),
        ("Bare strøing", Some("stroing"), None),
        ("Eget valg", Some("broyting"), Some("stroing")),
    ]
    .into_iter()
    .enumerate()
    {
        let body = json!({ "name": navn, "kind": "bedrift", "work": kunde });
        let k = n.kall(&l, "POST", "/api/kunder", Some(body)).await;
        assert_eq!(k["work"], kunde.unwrap_or("begge"));
        let body = json!({ "name": navn, "kind": "parkering", "lat": 59.9, "lon": 10.70 + i as f64 * 0.01,
                           "customer_id": k["id"], "work": sted });
        let s = n.kall(&l, "POST", "/api/steder", Some(body)).await;
        assert_eq!(s["work"], sted.unwrap_or("som_kunden"));
        assert_eq!(s["effective_work"], sted.or(kunde).unwrap_or("begge"));
        n.steder.push(s);
    }
    let ids: Vec<&Value> = n.steder.iter().map(|s| &s["id"]).collect();
    let body = json!({ "name": "Nord", "site_ids": ids });
    n.rute = n.kall(&l, "POST", "/api/sesongdrift/ruter", Some(body)).await;
    n
}

fn for_minutter_siden(min: i64) -> DateTime<Utc> {
    (Utc::now() - Duration::minutes(min))
        .duration_trunc(Duration::minutes(1))
        .unwrap()
}

#[sqlx::test]
async fn ruta_folger_det_sjaforen_velger(pool: PgPool) {
    let n = natt(&pool).await;
    let (l, s) = (n.leder.as_str(), n.sjafor.as_str());

    let tur = n.start(s, "broyting", for_minutter_siden(90)).await;
    assert_eq!(navn(&tur), ["Begge", "Bare brøyting"]);
    // Annet arbeid enn brøyting og strøing gjelder alle.
    let tur = n.start(s, "bortkjoring", for_minutter_siden(80)).await;
    assert_eq!(navn(&tur).len(), 4);
    let tur = n.start(s, "stroing", for_minutter_siden(60)).await;
    assert_eq!(navn(&tur), ["Begge", "Bare strøing", "Eget valg"]);

    // Lederen og kollegaen teller de samme stedene, og kollegaen får vite hva som gjøres.
    let live = n.kall(l, "GET", "/api/sesongdrift/live", None).await;
    assert_eq!((live[0]["total"].as_i64(), navn(&live[0]).len()), (Some(3), 3));
    let lise = login(&n.app, "lise@test.no").await;
    let hjelp = n.kall(&lise, "GET", "/api/sesongdrift/hjelp", None).await;
    let kollega = &hjelp["colleagues"][0];
    assert_eq!((&kollega["total"], &kollega["remaining"]), (&json!(3), &json!(3)));
    assert_eq!(kollega["activity"], "stroing");

    // Et sted som ikke skal strøs, får ikke besøk av at bilen står der. Et som skal, får det.
    let base = for_minutter_siden(50);
    let mut punkter = Vec::new();
    for (i, sted) in [&n.steder[1], &n.steder[2]].into_iter().enumerate() {
        for m in 0..4 {
            let t = base + Duration::minutes(i as i64 * 10 + m);
            punkter.push(json!({ "t": t, "lat": sted["lat"], "lon": sted["lon"], "accuracy_m": 5.0 }));
        }
    }
    let sti = format!("/api/sesongdrift/turer/{}", tur["id"].as_str().unwrap());
    let body = json!({ "points": punkter });
    let svar = n.kall(s, "POST", &format!("{sti}/punkter"), Some(body)).await;
    assert_eq!(navn(&svar), ["Begge", "Bare strøing", "Eget valg"]);
    assert_eq!(svar["stops"][1]["status"], "besokt");

    // Gjør sjåføren et av de andre likevel, er det med på turen.
    let sted = format!("{sti}/steder/{}", n.steder[1]["id"].as_str().unwrap());
    n.kall(s, "PUT", &sted, Some(json!({ "status": "ferdig" }))).await;
    let tur = n.kall(s, "GET", &sti, None).await;
    assert_eq!(navn(&tur), ["Begge", "Bare strøing", "Eget valg", "Bare brøyting"]);
    let turer = n.kall(l, "GET", "/api/sesongdrift/turer", None).await;
    assert_eq!((&turer[0]["visited"], &turer[0]["total"]), (&json!(2), &json!(4)));

    // Utkallet sier hvor mange steder som skal ha det.
    let ole: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE name = 'Ole'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let body = json!({ "id": Uuid::new_v4(), "activity": "broyting", "message": "",
                       "routes": [{ "route_id": n.rute["id"], "user_id": ole }], "user_ids": [] });
    n.kall(l, "POST", "/api/utkall", Some(body)).await;
    let utkall = n.kall(l, "GET", "/api/utkall", None).await;
    assert_eq!(utkall[0]["routes"][0]["site_count"], 2, "{utkall}");
}

#[sqlx::test]
async fn valget_endres_og_star_urort(pool: PgPool) {
    let n = natt(&pool).await;
    let l = n.leder.as_str();
    let kunde = format!("/api/kunder/{}", n.steder[1]["customer_id"].as_str().unwrap());
    let sted = format!("/api/steder/{}", n.steder[3]["id"].as_str().unwrap());

    // En app eller side som ikke kjenner valget, nullstiller det ikke.
    let k = n
        .kall(
            l,
            "PUT",
            &kunde,
            Some(json!({ "name": "Nytt navn", "kind": "bedrift" })),
        )
        .await;
    assert_eq!(k["work"], "broyting");
    let body = json!({ "name": "Eget valg", "kind": "parkering", "lat": 59.9, "lon": 10.73,
                       "customer_id": n.steder[3]["customer_id"] });
    let s = n.kall(l, "PUT", &sted, Some(body.clone())).await;
    assert_eq!(
        (&s["work"], &s["effective_work"]),
        (&json!("stroing"), &json!("stroing"))
    );

    // Tilbake til det kunden har.
    let mut body = body;
    body["work"] = json!("som_kunden");
    let s = n.kall(l, "PUT", &sted, Some(body)).await;
    assert_eq!(s["effective_work"], "broyting");

    // Sjåføren kan ikke endre valget.
    let body = json!({ "name": "Nytt navn", "kind": "bedrift", "work": "begge" });
    let (status, _) = call(&n.app, "PUT", &kunde, Some(&n.sjafor), Some(n.org), Some(body)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[sqlx::test]
async fn andre_bedrifter_ser_ikke_stedene_paa_turen(pool: PgPool) {
    let n = natt(&pool).await;
    n.start(&n.sjafor, "broyting", for_minutter_siden(5)).await;
    let (org_b, _) = org(&pool, "Andre AS", "b@test.no").await;
    let leder: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE email = 'leder@test.no'")
        .fetch_one(&pool)
        .await
        .unwrap();
    for (o, antall) in [(n.org, 2i64), (org_b, 0)] {
        let mut tx = scoped_tx(&pool, leder, Some(o)).await.unwrap();
        let sett: i64 = sqlx::query_scalar("SELECT count(*) FROM trip_route_sites")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert_eq!(sett, antall);
    }
}
