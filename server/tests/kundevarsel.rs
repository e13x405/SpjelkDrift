//! Meldingen kunden får når stedet er ferdig, og lenken til turrapporten.
//! E-post slås på for hele filen (`epost::init` er global), men jobbene sendes aldri: testene leser dem i køen.

mod common;

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode},
};
use chrono::{DateTime, Duration, Utc};
use common::{app, call, login, member, org};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use spjelkdrift_server::{
    epost::{self, EpostConfig},
    routes::sesongdrift::kundevarsel,
};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

/// Lia har p-plass og vei, naboen har én tomt. Alle ligger på samme rute, og Ole kjører den.
struct Natt {
    pool: PgPool,
    app: Router,
    org: Uuid,
    admin: String,
    ole: String,
    lia: Uuid,
    nabo: Uuid,
    /// Lia p-plass, Lia vei, Nabotomt.
    steder: Vec<Uuid>,
    tur: Uuid,
    start: DateTime<Utc>,
}

impl Natt {
    async fn ny(pool: PgPool) -> Natt {
        epost::init(EpostConfig {
            smtp_url: Some("smtp://127.0.0.1:1".into()),
            from: Some("SpjelkDrift <ikke-svar@test.no>".into()),
            app_url: Some("https://app.test".into()),
        });
        let (o, _) = org(&pool, "Troas", "admin@test.no").await;
        sqlx::query(
            "INSERT INTO organization_modules (organization_id, module, enabled) VALUES ($1, 'sesongdrift', true)
             ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true",
        )
        .bind(o)
        .execute(&pool)
        .await
        .unwrap();
        member(&pool, o, "ole@test.no", "Ole Sjåfør", "feltarbeider").await;
        let app = app(pool.clone());
        let admin = login(&app, "admin@test.no").await;
        let ole = login(&app, "ole@test.no").await;
        let mut n = Natt {
            pool,
            app,
            org: o,
            admin,
            ole,
            lia: Uuid::nil(),
            nabo: Uuid::nil(),
            steder: vec![],
            tur: Uuid::new_v4(),
            start: Utc::now() - Duration::hours(1),
        };
        n.lia = n.kunde("Lia borettslag", "styret@lia.no").await;
        n.nabo = n.kunde("Nabo Kjøpesenter", "drift@nabo.no").await;
        for (navn, lon, kunde) in [
            ("Lia p-plass", 10.70, n.lia),
            ("Lia vei", 10.71, n.lia),
            ("Nabotomt", 10.72, n.nabo),
        ] {
            let sted = n
                .ok(
                    "POST",
                    "/api/steder",
                    json!({ "name": navn, "kind": "naering", "lat": 59.9, "lon": lon, "customer_id": kunde,
                            "note": "Hemmelig notat" }),
                )
                .await;
            n.steder.push(sted["id"].as_str().unwrap().parse().unwrap());
        }
        let rute = Uuid::new_v4();
        sqlx::query("INSERT INTO routes (id, organization_id, name) VALUES ($1, $2, 'Hemmelig rute')")
            .bind(rute)
            .bind(o)
            .execute(&n.pool)
            .await
            .unwrap();
        for (i, sted) in n.steder.iter().enumerate() {
            sqlx::query(
                "INSERT INTO route_sites (organization_id, route_id, site_id, position, step) VALUES ($1, $2, $3, $4, $4)",
            )
            .bind(o)
            .bind(rute)
            .bind(sted)
            .bind(i as i32 + 1)
            .execute(&n.pool)
            .await
            .unwrap();
        }
        let (s, r) = n
            .ole(
                "POST",
                "/api/sesongdrift/turer",
                json!({ "id": n.tur, "route_id": rute, "started_at": n.start.to_rfc3339() }),
            )
            .await;
        assert_eq!(s, StatusCode::OK, "{r}");
        n
    }

    async fn kunde(&self, navn: &str, epost: &str) -> Uuid {
        let k = self
            .ok(
                "POST",
                "/api/kunder",
                json!({ "name": navn, "kind": "bedrift", "email": epost, "notify_visits": true }),
            )
            .await;
        k["id"].as_str().unwrap().parse().unwrap()
    }

    async fn ok(&self, method: &str, uri: &str, body: Value) -> Value {
        let (s, r) = call(&self.app, method, uri, Some(&self.admin), Some(self.org), Some(body)).await;
        assert_eq!(s, StatusCode::OK, "{r}");
        r
    }

    async fn ole(&self, method: &str, uri: &str, body: Value) -> (StatusCode, Value) {
        call(&self.app, method, uri, Some(&self.ole), Some(self.org), Some(body)).await
    }

    async fn slaa_paa(&self) {
        let r = self
            .ok("PUT", "/api/sesongdrift/kundemelding", json!({ "enabled": true }))
            .await;
        assert_eq!(r["enabled"], true);
    }

    /// GPS-en ser bilen på stedene (0–2).
    async fn kjor(&self, steder: &[usize]) {
        let punkter: Vec<Value> = steder
            .iter()
            .flat_map(|i| (0..3).map(move |m| (*i, m)))
            .map(|(i, m)| {
                json!({ "t": (self.start + Duration::minutes(1 + 4 * i as i64 + m)).to_rfc3339(),
                        "lat": 59.9, "lon": 10.70 + 0.01 * i as f64, "accuracy_m": 5.0 })
            })
            .collect();
        let (s, r) = self
            .ole(
                "POST",
                &format!("/api/sesongdrift/turer/{}/punkter", self.tur),
                json!({ "points": punkter }),
            )
            .await;
        assert_eq!(s, StatusCode::OK, "{r}");
    }

    async fn marker(&self, sted: usize, status: Option<&str>) {
        let (s, r) = self
            .ole(
                "PUT",
                &format!("/api/sesongdrift/turer/{}/steder/{}", self.tur, self.steder[sted]),
                json!({ "status": status }),
            )
            .await;
        assert_eq!(s, StatusCode::OK, "{r}");
    }

    async fn avslutt(&self) {
        let (s, r) = self
            .ole(
                "POST",
                &format!("/api/sesongdrift/turer/{}/avslutt", self.tur),
                json!({ "ended_at": (self.start + Duration::minutes(50)).to_rfc3339() }),
            )
            .await;
        assert_eq!(s, StatusCode::OK, "{r}");
    }

    /// Kjører alle jobbene om igjen, uten at tiden har gått. De skal tåle å kjøres flere ganger.
    async fn kjor_jobber(&self) {
        let jobber: Vec<Value> = sqlx::query_scalar("SELECT payload FROM jobs WHERE kind = 'kundemelding' ORDER BY id")
            .fetch_all(&self.pool)
            .await
            .unwrap();
        for payload in jobber {
            kundevarsel::run(&self.pool, &payload).await.unwrap();
        }
    }

    /// Lar ti minutter gå, og kjører jobbene.
    async fn vent(&self) {
        sqlx::query("UPDATE site_visits SET message_queued_at = message_queued_at - interval '11 minutes'")
            .execute(&self.pool)
            .await
            .unwrap();
        self.kjor_jobber().await;
    }

    async fn epost(&self, til: &str) -> Vec<Value> {
        sqlx::query_scalar("SELECT payload FROM jobs WHERE kind = 'epost' AND payload->>'to' = $1 ORDER BY id")
            .bind(til)
            .fetch_all(&self.pool)
            .await
            .unwrap()
    }

    async fn lia_epost(&self) -> Vec<Value> {
        self.epost("styret@lia.no").await
    }
}

fn tekst(e: &Value) -> &str {
    e["body"].as_str().unwrap()
}

/// Token fra lenken i e-posten.
fn token(e: &Value) -> String {
    let (_, rest) = tekst(e).split_once("https://app.test/tur/").expect("har lenke");
    rest.lines().next().unwrap().to_string()
}

#[sqlx::test]
async fn av_til_bedriften_slaar_den_paa(pool: PgPool) {
    let n = Natt::ny(pool).await;
    n.kjor(&[0, 1, 2]).await;
    for i in 0..3 {
        n.marker(i, Some("ferdig")).await;
    }
    n.avslutt().await;
    n.vent().await;
    assert!(n.lia_epost().await.is_empty());
    let r = call(
        &n.app,
        "GET",
        "/api/sesongdrift/kundemelding",
        Some(&n.admin),
        Some(n.org),
        None,
    )
    .await
    .1;
    assert_eq!((&r["enabled"], &r["customers"]), (&json!(false), &json!(2)), "{r}");
    assert!(r["example"]["body"].as_str().unwrap().contains("kl. 04.12"), "{r}");
    // Sjåføren kan ikke slå den på.
    let (s, _) = n
        .ole("PUT", "/api/sesongdrift/kundemelding", json!({ "enabled": true }))
        .await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    // Slås den på etterpå, får ikke kunden melding om turen som er kjørt.
    n.slaa_paa().await;
    let (s, _) = n
        .ole(
            "POST",
            &format!("/api/sesongdrift/turer/{}/punkter", n.tur),
            json!({ "points": [{ "t": (n.start + Duration::minutes(40)).to_rfc3339(), "lat": 59.9, "lon": 10.70 }] }),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    n.vent().await;
    assert!(n.lia_epost().await.is_empty());
}

#[sqlx::test]
async fn en_melding_per_kunde_naar_alt_er_ferdig(pool: PgPool) {
    let n = Natt::ny(pool).await;
    n.slaa_paa().await;
    let bruker = member(&n.pool, n.org, "leder@lia.no", "Lise", "kunde").await;
    sqlx::query("UPDATE memberships SET customer_id = $2 WHERE user_id = $1")
        .bind(bruker)
        .bind(n.lia)
        .execute(&n.pool)
        .await
        .unwrap();
    n.kjor(&[0, 1]).await;
    n.marker(0, Some("ferdig")).await;
    n.vent().await;
    assert!(n.lia_epost().await.is_empty(), "venter på Lia vei");
    n.marker(1, Some("ferdig")).await;
    n.kjor_jobber().await;
    assert!(n.lia_epost().await.is_empty(), "sjåføren kan fortsatt angre");
    n.vent().await;
    n.vent().await;
    let e = n.lia_epost().await;
    assert_eq!(e.len(), 1, "{e:?}");
    assert_eq!(e[0]["subject"], "2 steder er meldt ferdig");
    assert!(tekst(&e[0]).contains("- Lia p-plass, kl. ") && tekst(&e[0]).contains("- Lia vei, kl. "));
    for hemmelig in ["Nabo", "Ole", "Hemmelig", "bekreftet"] {
        assert!(!tekst(&e[0]).contains(hemmelig), "{e:?}");
    }
    assert_eq!(n.epost("leder@lia.no").await.len(), 1);
    let push: Vec<Value> = sqlx::query_scalar("SELECT payload FROM jobs WHERE kind = 'push'")
        .fetch_all(&n.pool)
        .await
        .unwrap();
    assert_eq!(push.len(), 1, "{push:?}");
    assert!(
        !push[0].to_string().contains("/tur/"),
        "lenken er en nøkkel, og skal ikke ligge i varsellisten"
    );
    assert!(n.epost("drift@nabo.no").await.is_empty());

    // Turen avsluttes: ingen ny melding til Lia. Naboens sted ble aldri meldt ferdig.
    n.avslutt().await;
    n.vent().await;
    assert_eq!(n.lia_epost().await.len(), 1);
    assert!(n.epost("drift@nabo.no").await.is_empty());
}

#[sqlx::test]
async fn sier_hva_som_ikke_er_gjort(pool: PgPool) {
    let n = Natt::ny(pool).await;
    n.slaa_paa().await;
    n.kjor(&[0, 1, 2]).await;
    n.marker(0, Some("ferdig")).await;
    n.avslutt().await;
    n.vent().await;
    let e = n.lia_epost().await;
    assert_eq!(e.len(), 1);
    assert!(
        e[0]["subject"]
            .as_str()
            .unwrap()
            .starts_with("Lia p-plass er meldt ferdig "),
        "{e:?}"
    );
    // Bilen var på veien, men sjåføren har ikke sagt at den er ferdig.
    assert!(tekst(&e[0]).contains("Ikke meldt ferdig: Lia vei."), "{e:?}");
    // Naboens tomt har bilen bare vært innom.
    assert!(n.epost("drift@nabo.no").await.is_empty());
}

/// Glemmer sjåføren å avslutte og starter en ny tur, er den forrige over, og kunden skal ikke vente på den.
#[sqlx::test]
async fn ny_tur_i_stedet_for_avslutt(pool: PgPool) {
    let n = Natt::ny(pool).await;
    n.slaa_paa().await;
    n.kjor(&[0]).await;
    n.marker(0, Some("ferdig")).await;
    n.vent().await;
    assert!(n.lia_epost().await.is_empty(), "Lia vei gjenstår");
    sqlx::query("DELETE FROM jobs WHERE kind = 'kundemelding'")
        .execute(&n.pool)
        .await
        .unwrap();

    let (s, r) = n
        .ole(
            "POST",
            "/api/sesongdrift/turer",
            json!({ "id": Uuid::new_v4(), "started_at": Utc::now().to_rfc3339() }),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    n.vent().await;
    assert_eq!(n.lia_epost().await.len(), 1);
}

#[sqlx::test]
async fn angring_foer_og_etter_meldingen(pool: PgPool) {
    let n = Natt::ny(pool).await;
    n.slaa_paa().await;
    n.kjor(&[0, 1]).await;
    n.marker(0, Some("ferdig")).await;
    n.marker(1, Some("ferdig")).await;
    n.marker(1, None).await;
    n.vent().await;
    assert!(n.lia_epost().await.is_empty(), "angret før kunden fikk beskjed");
    n.marker(1, Some("ferdig")).await;
    n.vent().await;
    assert_eq!(n.lia_epost().await.len(), 1);

    // Trykker sjåføren feil og retter det med en gang, merker ikke kunden det.
    n.marker(1, None).await;
    n.marker(1, Some("ferdig")).await;
    n.vent().await;
    assert_eq!(n.lia_epost().await.len(), 1);

    // Angres det etterpå, får kunden en rettelse, én gang, og siden viser det som gjelder.
    n.marker(1, Some("hoppet_over")).await;
    n.vent().await;
    n.vent().await;
    let e = n.lia_epost().await;
    assert_eq!(e.len(), 2, "{e:?}");
    assert_eq!(e[1]["subject"], "Rettelse: Lia vei er ikke ferdig");
    let (s, side) = call(
        &n.app,
        "GET",
        &format!("/api/delt/tur/{}", token(&e[0])),
        None,
        None,
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(side["sites"][1]["status"], "hoppet_over", "{side}");

    // Blir stedet ferdig likevel, får kunden vite det.
    n.marker(1, Some("ferdig")).await;
    n.vent().await;
    let e = n.lia_epost().await;
    assert_eq!(e.len(), 3);
    assert!(
        e[2]["subject"]
            .as_str()
            .unwrap()
            .starts_with("Lia vei er meldt ferdig ")
    );
}

#[sqlx::test]
async fn ingen_melding_naar_gps_en_ikke_er_enig(pool: PgPool) {
    let n = Natt::ny(pool).await;
    n.slaa_paa().await;
    // Bilen har bare vært på veien, men begge er krysset av.
    n.kjor(&[1]).await;
    n.marker(0, Some("ferdig")).await;
    n.marker(1, Some("ferdig")).await;
    n.vent().await;
    assert!(n.lia_epost().await.is_empty(), "sporet kan være på vei fra telefonen");
    n.avslutt().await;
    n.vent().await;
    let e = n.lia_epost().await;
    assert_eq!(e.len(), 1);
    assert!(
        e[0]["subject"]
            .as_str()
            .unwrap()
            .starts_with("Lia vei er meldt ferdig "),
        "{e:?}"
    );
    assert!(tekst(&e[0]).contains("Ikke meldt ferdig: Lia p-plass."), "{e:?}");
    let side = call(
        &n.app,
        "GET",
        &format!("/api/delt/tur/{}", token(&e[0])),
        None,
        None,
        None,
    )
    .await
    .1;
    assert_eq!(side["sites"][0]["status"], "sjekkes", "{side}");
    assert_eq!(side["sites"][0]["done_at"], Value::Null);

    // Lederen sier ja i ettertid: siden er oppdatert, men kunden får ingen ny melding.
    n.ok(
        "PUT",
        &format!("/api/sesongdrift/turer/{}/steder/{}/avklar", n.tur, n.steder[0]),
        json!({ "done": true }),
    )
    .await;
    n.vent().await;
    assert_eq!(n.lia_epost().await.len(), 1);
    let side = call(
        &n.app,
        "GET",
        &format!("/api/delt/tur/{}", token(&e[0])),
        None,
        None,
        None,
    )
    .await
    .1;
    assert_eq!(side["sites"][0]["status"], "ferdig");
}

#[sqlx::test]
async fn sporet_som_kommer_sent_loeser_det(pool: PgPool) {
    let n = Natt::ny(pool).await;
    n.slaa_paa().await;
    n.marker(0, Some("ferdig")).await;
    n.marker(1, Some("ferdig")).await;
    n.avslutt().await;
    n.vent().await;
    assert!(n.lia_epost().await.is_empty(), "GPS-en mangler");
    n.kjor(&[0, 1]).await;
    n.vent().await;
    assert_eq!(n.lia_epost().await.len(), 1);
}

#[sqlx::test]
async fn lenken_viser_bare_kundens_egne_steder(pool: PgPool) {
    let n = Natt::ny(pool).await;
    n.slaa_paa().await;
    n.kjor(&[0, 1, 2]).await;
    for i in 0..3 {
        n.marker(i, Some("ferdig")).await;
    }
    n.vent().await;
    let t = token(&n.lia_epost().await[0]);
    let nabo = token(&n.epost("drift@nabo.no").await[0]);
    assert_ne!(t, nabo);
    let uri = format!("/api/delt/tur/{t}");
    let (s, side) = call(&n.app, "GET", &uri, None, None, None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(side["sites"].as_array().unwrap().len(), 2, "{side}");
    assert_eq!(side["customer_name"], "Lia borettslag");
    // Klokkeslettene tas ut først: «18:52:59.9» ligner på en koordinat.
    let mut uten_tid = side.clone();
    uten_tid["started_at"] = Value::Null;
    for sted in uten_tid["sites"].as_array_mut().unwrap() {
        sted["done_at"] = Value::Null;
    }
    let uten_tid = uten_tid.to_string();
    for hemmelig in ["Nabo", "Ole", "Hemmelig", "10.7", "59.9", "lat"] {
        assert!(!uten_tid.contains(hemmelig), "«{hemmelig}» skal ikke være med: {side}");
    }
    let pdf = async |t: &str| {
        let req = Request::get(format!("/api/delt/tur/{t}/rapport"))
            .body(Body::empty())
            .unwrap();
        let res = n.app.clone().oneshot(req).await.unwrap();
        (res.status(), res.into_body().collect().await.unwrap().to_bytes())
    };
    let (s, data) = pdf(&t).await;
    assert_eq!(s, StatusCode::OK);
    assert!(data.starts_with(b"%PDF"));
    assert_eq!(pdf("feil").await.0, StatusCode::NOT_FOUND);
    // Bare hash av lenken ligger i databasen.
    let lagret: i64 = sqlx::query_scalar("SELECT count(*) FROM visit_messages WHERE token_sha256 = $1::bytea")
        .bind(t.as_bytes())
        .fetch_one(&n.pool)
        .await
        .unwrap();
    assert_eq!(lagret, 0);

    // Et sted som er flyttet til en annen kunde, forsvinner fra lenken.
    sqlx::query("UPDATE sites SET customer_id = $2 WHERE id = $1")
        .bind(n.steder[1])
        .bind(n.nabo)
        .execute(&n.pool)
        .await
        .unwrap();
    let side = call(&n.app, "GET", &uri, None, None, None).await.1;
    assert_eq!(side["sites"].as_array().unwrap().len(), 1, "{side}");
    // Og den nye kunden får det ikke med på sin gamle lenke.
    let andre = call(&n.app, "GET", &format!("/api/delt/tur/{nabo}"), None, None, None)
        .await
        .1;
    assert_eq!(andre["sites"].as_array().unwrap().len(), 1, "{andre}");

    // Utløpt lenke finnes ikke.
    sqlx::query("UPDATE visit_messages SET expires_at = now() - interval '1 minute'")
        .execute(&n.pool)
        .await
        .unwrap();
    assert_eq!(
        call(&n.app, "GET", &uri, None, None, None).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(pdf(&t).await.0, StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn andre_bedrifter_ser_ikke_meldingene(pool: PgPool) {
    let n = Natt::ny(pool.clone()).await;
    n.slaa_paa().await;
    n.kjor(&[0, 1]).await;
    n.marker(0, Some("ferdig")).await;
    n.marker(1, Some("ferdig")).await;
    n.vent().await;
    let (annen, _) = org(&pool, "Annen", "annen@test.no").await;
    for (o, antall) in [(n.org, 1), (annen, 0)] {
        let mut tx = spjelkdrift_server::db::public_org_tx(&pool, o).await.unwrap();
        let sett: i64 = sqlx::query_scalar("SELECT count(*) FROM visit_messages")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert_eq!(sett, antall);
    }
}

#[sqlx::test]
async fn kunden_velger_selv(pool: PgPool) {
    let n = Natt::ny(pool).await;
    let bruker = member(&n.pool, n.org, "leder@lia.no", "Lise", "kunde").await;
    sqlx::query("UPDATE memberships SET customer_id = $2 WHERE user_id = $1")
        .bind(bruker)
        .bind(n.lia)
        .execute(&n.pool)
        .await
        .unwrap();
    let lise = login(&n.app, "leder@lia.no").await;
    let side = call(&n.app, "GET", "/api/kundeside", Some(&lise), Some(n.org), None)
        .await
        .1;
    assert_eq!(
        (&side["notify_visits"], &side["visit_messages"]),
        (&json!(true), &json!(false))
    );
    n.slaa_paa().await;
    let uri = "/api/kundeside/varsel";
    let av = json!({ "notify_visits": false });
    let (s, _) = call(&n.app, "PUT", uri, Some(&lise), Some(n.org), Some(av.clone())).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    assert_eq!(n.ole("PUT", uri, av).await.0, StatusCode::FORBIDDEN);
    n.kjor(&[0, 1, 2]).await;
    for i in 0..3 {
        n.marker(i, Some("ferdig")).await;
    }
    n.vent().await;
    assert!(n.lia_epost().await.is_empty());
    assert_eq!(n.epost("drift@nabo.no").await.len(), 1);
}

/// Starter en tur til på samme rute. Den er `forsinkelse` minutter etter den første.
async fn ny_tur(n: &mut Natt, sjafor: &str, forsinkelse: i64) -> Uuid {
    let forrige = n.tur;
    n.tur = Uuid::new_v4();
    n.start += Duration::minutes(forsinkelse);
    let rute: Uuid = sqlx::query_scalar("SELECT id FROM routes")
        .fetch_one(&n.pool)
        .await
        .unwrap();
    n.ole = login(&n.app, sjafor).await;
    let (s, r) = n
        .ole(
            "POST",
            "/api/sesongdrift/turer",
            json!({ "id": n.tur, "route_id": rute, "started_at": n.start.to_rfc3339() }),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    forrige
}

#[sqlx::test]
async fn startet_paa_nytt_samme_natt(pool: PgPool) {
    let mut n = Natt::ny(pool).await;
    n.slaa_paa().await;
    // Første tur tar p-plassen, og sjåføren begynner på nytt og tar veien.
    n.kjor(&[0]).await;
    n.marker(0, Some("ferdig")).await;
    let (s, _) = n
        .ole(
            "POST",
            &format!("/api/sesongdrift/turer/{}/avslutt", n.tur),
            json!({ "ended_at": (n.start + Duration::minutes(5)).to_rfc3339() }),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    ny_tur(&mut n, "ole@test.no", 6).await;
    n.vent().await;
    let e = n.lia_epost().await;
    assert_eq!(e.len(), 1);
    assert!(
        !tekst(&e[0]).contains("Ikke meldt ferdig"),
        "ruten kjøres fortsatt: {e:?}"
    );
    n.kjor(&[1]).await;
    n.marker(1, Some("ferdig")).await;
    n.avslutt().await;
    n.vent().await;
    let e = n.lia_epost().await;
    assert_eq!(e.len(), 2, "{e:?}");
    assert!(
        e[1]["subject"]
            .as_str()
            .unwrap()
            .starts_with("Lia vei er meldt ferdig ")
    );
    assert!(!tekst(&e[1]).contains("Ikke meldt ferdig"), "{e:?}");
    // Begge lenkene viser hele natta.
    for e in &e {
        let side = call(&n.app, "GET", &format!("/api/delt/tur/{}", token(e)), None, None, None)
            .await
            .1;
        for s in side["sites"].as_array().unwrap() {
            assert_eq!(s["status"], "ferdig", "{side}");
            assert!(s["done_at"].is_string(), "{side}");
        }
    }
}

#[sqlx::test]
async fn to_kolleger_paa_samme_sted(pool: PgPool) {
    let mut n = Natt::ny(pool).await;
    n.slaa_paa().await;
    member(&n.pool, n.org, "per@test.no", "Per", "feltarbeider").await;
    n.kjor(&[0, 1]).await;
    n.marker(0, Some("ferdig")).await;
    n.marker(1, Some("ferdig")).await;
    let ole = (n.tur, n.ole.clone(), n.start);
    ny_tur(&mut n, "per@test.no", 2).await;
    n.kjor(&[0, 1]).await;
    n.marker(0, Some("ferdig")).await;
    n.marker(1, Some("ferdig")).await;
    n.vent().await;
    n.avslutt().await;
    n.vent().await;
    assert_eq!(n.lia_epost().await.len(), 1, "kunden får vite det én gang");

    // Ole angrer, men Per har også gjort stedet. Da er det fortsatt riktig.
    let per = (n.tur, n.ole.clone(), n.start);
    (n.tur, n.ole, n.start) = ole;
    n.marker(1, None).await;
    n.vent().await;
    assert_eq!(n.lia_epost().await.len(), 1);
    // Angrer Per også, får kunden rettelsen.
    (n.tur, n.ole, n.start) = per;
    n.marker(1, None).await;
    n.vent().await;
    let e = n.lia_epost().await;
    assert_eq!(e.len(), 2, "{e:?}");
    assert_eq!(e[1]["subject"], "Rettelse: Lia vei er ikke ferdig");
}
