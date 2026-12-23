//! Turer som ikke går etter boka: telefonen byttes eller mister strømmen, klokka går feil, turen glemmes, og bilen
//! kjører forbi steder uten å stoppe. Funnet med simuleringen i mobile/simulering.

mod common;

use axum::{Router, http::StatusCode};
use chrono::{DateTime, Duration, DurationRound, Utc};
use common::{app, call, enable, login, org};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

struct Sjafor {
    app: Router,
    org: Uuid,
    token: String,
    base: DateTime<Utc>,
}

impl Sjafor {
    async fn ny(pool: &PgPool) -> Self {
        let (org_id, _) = org(pool, "Brøyting AS", "ole@test.no").await;
        enable(pool, org_id, &["sesongdrift", "timer"]).await;
        let app = app(pool.clone());
        let token = login(&app, "ole@test.no").await;
        let base = (Utc::now() - Duration::hours(5))
            .duration_trunc(Duration::minutes(1))
            .unwrap();
        Self {
            app,
            org: org_id,
            token,
            base,
        }
    }

    fn min(&self, min: i64) -> DateTime<Utc> {
        self.base + Duration::minutes(min)
    }

    async fn post(&self, uri: &str, body: Value) -> (StatusCode, Value) {
        call(&self.app, "POST", uri, Some(&self.token), Some(self.org), Some(body)).await
    }

    async fn start(&self, id: Uuid, min: i64) -> Value {
        let (s, tur) = self
            .post(
                "/api/sesongdrift/turer",
                json!({ "id": id, "started_at": self.min(min) }),
            )
            .await;
        assert_eq!(s, StatusCode::OK, "{tur}");
        tur
    }

    /// Ett punkt hvert 30. sekund på samme sted.
    async fn staar(&self, id: Uuid, fra: i64, til: i64, lat: f64) -> Value {
        let punkter: Vec<Value> = (0..=(til - fra) * 2)
            .map(|i| json!({ "t": self.min(fra) + Duration::seconds(30 * i), "lat": lat, "lon": 10.7, "accuracy_m": 5.0 }))
            .collect();
        self.punkter(id, punkter).await
    }

    async fn punkter(&self, id: Uuid, punkter: Vec<Value>) -> Value {
        let (s, svar) = self
            .post(
                &format!("/api/sesongdrift/turer/{id}/punkter"),
                json!({ "points": punkter }),
            )
            .await;
        assert_eq!(s, StatusCode::OK, "{svar}");
        svar
    }

    async fn avslutt(&self, id: Uuid, min: i64) -> Value {
        let (s, tur) = self
            .post(
                &format!("/api/sesongdrift/turer/{id}/avslutt"),
                json!({ "ended_at": self.min(min) }),
            )
            .await;
        assert_eq!(s, StatusCode::OK, "{tur}");
        tur
    }

    async fn hent(&self, uri: &str) -> Value {
        let (s, svar) = call(&self.app, "GET", uri, Some(&self.token), Some(self.org), None).await;
        assert_eq!(s, StatusCode::OK, "{svar}");
        svar
    }

    async fn sted(&self, navn: &str, lat: f64) -> Value {
        let (s, sted) = self
            .post(
                "/api/steder",
                json!({ "name": navn, "kind": "parkering", "lat": lat, "lon": 10.7 }),
            )
            .await;
        assert_eq!(s, StatusCode::OK, "{sted}");
        sted
    }
}

fn tid(v: &Value) -> DateTime<Utc> {
    v.as_str()
        .unwrap_or_else(|| panic!("ikke et tidspunkt: {v}"))
        .parse()
        .unwrap()
}

/// Telefonen går tom uten å ha fått sendt noe, og sjåføren fortsetter på en annen. Når den første får strøm, kommer
/// starten dens sist. Den skal ikke avslutte turen som pågår, og ingenting av det den lagret skal forsvinne.
#[sqlx::test]
async fn eldre_tur_som_kommer_sent_avslutter_ikke_den_nye(pool: PgPool) {
    let s = Sjafor::ny(&pool).await;
    let (gammel, ny) = (Uuid::new_v4(), Uuid::new_v4());
    s.start(ny, 60).await;

    let sen = s.start(gammel, 0).await;
    assert_eq!(tid(&sen["ended_at"]), s.min(0), "over fra før");
    let aktiv = s.hent("/api/sesongdrift/turer/aktiv").await;
    assert_eq!(aktiv["id"], json!(ny), "den nye går fortsatt");

    let svar = s.staar(gammel, 0, 40, 59.9).await;
    assert_eq!(svar["received"], 81, "hele sporet kommer med");
    assert_eq!(tid(&svar["ended_at"]), s.min(40), "turen varer like lenge som punktene");

    // Punkter etter at den nye startet, forlenger ikke den gamle inn i den.
    let svar = s.staar(gammel, 41, 70, 59.9).await;
    assert_eq!(tid(&svar["ended_at"]), s.min(60));
}

/// Serveren gjettet at turen var over da en ny startet. Sjåførens egen «Avslutt» vet bedre når den kommer, men en tur
/// som et menneske har avsluttet, står fast.
#[sqlx::test]
async fn sjaforens_slutt_gjelder_foran_serverens(pool: PgPool) {
    let s = Sjafor::ny(&pool).await;
    let (gammel, ny) = (Uuid::new_v4(), Uuid::new_v4());
    s.start(gammel, 0).await;
    s.staar(gammel, 0, 10, 59.9).await;
    s.start(ny, 90).await;
    let tur = s.hent(&format!("/api/sesongdrift/turer/{gammel}")).await;
    assert_eq!(tid(&tur["ended_at"]), s.min(10), "siste kjente posisjon");

    assert_eq!(tid(&s.avslutt(gammel, 50).await["ended_at"]), s.min(50));
    assert_eq!(tid(&s.avslutt(gammel, 80).await["ended_at"]), s.min(50), "bare én gang");
    let svar = s.staar(gammel, 60, 65, 59.9).await;
    assert_eq!(tid(&svar["ended_at"]), s.min(50), "punkter flytter den ikke lenger");
}

/// Appen får vite at lederen har avsluttet turen når den sender punkter, så GPS-en kan slås av.
#[sqlx::test]
async fn punktsvaret_sier_om_turen_er_avsluttet(pool: PgPool) {
    let s = Sjafor::ny(&pool).await;
    let id = Uuid::new_v4();
    s.start(id, 0).await;
    assert_eq!(s.staar(id, 0, 5, 59.9).await["ended_at"], Value::Null);
    s.avslutt(id, 6).await;
    assert_eq!(tid(&s.punkter(id, vec![]).await["ended_at"]), s.min(6));
    assert_eq!(tid(&s.staar(id, 5, 6, 59.9).await["ended_at"]), s.min(6));
}

/// Telefonen fikk ikke svar og sender starten på nytt mens den første fortsatt behandles.
#[sqlx::test]
async fn samme_start_to_ganger_samtidig(pool: PgPool) {
    let s = Sjafor::ny(&pool).await;
    for _ in 0..5 {
        let id = Uuid::new_v4();
        let (a, b, c) = tokio::join!(s.start(id, 0), s.start(id, 0), s.start(id, 0));
        assert_eq!((&a["id"], &b["id"], &c["id"]), (&json!(id), &json!(id), &json!(id)));
    }
}

/// Går klokka på telefonen for fort, skal appen vente og prøve igjen. 400 ville kastet turen.
#[sqlx::test]
async fn klokke_foran_gir_ikke_opp(pool: PgPool) {
    let s = Sjafor::ny(&pool).await;
    let foran = Utc::now() + Duration::minutes(20);
    let (status, svar) = s
        .post(
            "/api/sesongdrift/turer",
            json!({ "id": Uuid::new_v4(), "started_at": foran }),
        )
        .await;
    assert_eq!(status, StatusCode::TOO_EARLY, "{svar}");
    assert_eq!(svar["code"], "clock_ahead", "{svar}");
}

/// Å kjøre forbi er ikke et besøk. Kommer punktene i to bunter, eller er bilen så vidt utenfor stedet, er det fortsatt
/// samme opphold.
#[sqlx::test]
async fn forbikjoring_er_ikke_besok(pool: PgPool) {
    let s = Sjafor::ny(&pool).await;
    let forbi = s.sted("Forbi", 59.90).await;
    let plass = s.sted("Plass", 59.91).await;
    let id = Uuid::new_v4();
    s.start(id, 0).await;
    let p = |sek: i64, lat: f64| json!({ "t": s.min(1) + Duration::seconds(sek), "lat": lat, "lon": 10.7, "accuracy_m": 5.0 });

    let svar = s
        .punkter(id, vec![p(0, 59.899), p(5, 59.8998), p(10, 59.9002), p(15, 59.901)])
        .await;
    assert_eq!(svar["stops"], json!([]), "{}", forbi["name"]);
    // Tilbake forbi samme sted ti minutter senere blir heller ikke til et langt besøk.
    let svar = s.punkter(id, vec![p(600, 59.9002), p(605, 59.8998)]).await;
    assert_eq!(svar["stops"], json!([]));

    let svar = s.punkter(id, vec![p(900, 59.91), p(930, 59.91)]).await;
    assert_eq!(svar["stops"], json!([]), "bare et halvt minutt så langt");
    let svar = s.punkter(id, vec![p(960, 59.912), p(1020, 59.91)]).await;
    let stopp = svar["stops"].as_array().unwrap();
    assert_eq!(stopp.len(), 1, "{svar}");
    assert_eq!(stopp[0]["site_id"], plass["id"]);
    assert_eq!(tid(&stopp[0]["arrived_at"]), s.min(16));
    assert_eq!(tid(&stopp[0]["left_at"]), s.min(18));
}

/// Turen ble glemt og avsluttes tilbake i tid. Siste sted får ikke med timene bilen sto parkert der.
#[sqlx::test]
async fn glemt_tur_kutter_siste_opphold(pool: PgPool) {
    let s = Sjafor::ny(&pool).await;
    s.sted("Hjemme", 59.9).await;
    let id = Uuid::new_v4();
    s.start(id, 0).await;
    s.staar(id, 10, 240, 59.9).await;
    let tur = s.avslutt(id, 30).await;
    assert_eq!(tid(&tur["stops"][0]["arrived_at"]), s.min(10));
    assert_eq!(tid(&tur["stops"][0]["left_at"]), s.min(30));
}

/// Et sted sjåføren gjør utenom ruten, får besøk fra GPS-en, også når markeringen kommer etter punktene.
#[sqlx::test]
async fn sted_utenom_ruten_faar_besok(pool: PgPool) {
    let s = Sjafor::ny(&pool).await;
    let paa = s.sted("På ruten", 59.95).await;
    let utenom = s.sted("Utenom", 59.9).await;
    let nabo = s.sted("Nabo", 59.92).await;
    let (status, rute) = s
        .post(
            "/api/sesongdrift/ruter",
            json!({ "name": "Rute", "site_ids": [paa["id"]] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{rute}");
    let id = Uuid::new_v4();
    let (status, tur) = s
        .post(
            "/api/sesongdrift/turer",
            json!({ "id": id, "started_at": s.min(0), "route_id": rute["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{tur}");
    s.staar(id, 5, 15, 59.9).await;
    s.staar(id, 16, 20, 59.92).await;
    let (status, svar) = call(
        &s.app,
        "PUT",
        &format!("/api/sesongdrift/turer/{id}/steder/{}", utenom["id"].as_str().unwrap()),
        Some(&s.token),
        Some(s.org),
        Some(json!({ "status": "ferdig", "at": s.min(15) })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{svar}");

    let tur = s.avslutt(id, 30).await;
    let stopp = tur["stops"].as_array().unwrap();
    let u = stopp.iter().find(|x| x["site_id"] == utenom["id"]).unwrap();
    assert_eq!(tid(&u["arrived_at"]), s.min(5));
    assert_eq!(tid(&u["left_at"]), s.min(15));
    assert!(
        stopp.iter().all(|x| x["site_id"] != nabo["id"]),
        "naboen er ikke besøkt"
    );
}
