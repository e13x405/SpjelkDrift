//! Utkall: leder kaller ut sjåfører med push, de svarer ja eller nei.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, member, org};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

#[sqlx::test]
async fn utkall_med_svar(pool: PgPool) {
    let (o, _) = org(&pool, "Brøyt AS", "admin@test.no").await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let ole = member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let lise = member(&pool, o, "lise@test.no", "Lise", "leser").await;
    let (annen, _) = org(&pool, "Andre", "annen@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    enable(&pool, annen, &["sesongdrift"]).await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari_t = login(&app, "kari@test.no").await;
    let ole_t = login(&app, "ole@test.no").await;
    let fremmed = login(&app, "annen@test.no").await;
    let _ = ole;

    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Coop-parkeringen", "kind": "naering", "lat": 63.4, "lon": 10.4 })),
    )
    .await;
    let id = Uuid::new_v4();
    let body =
        json!({ "id": id, "message": "15 cm nysnø. Ut og brøyt nå.", "user_ids": [kari], "site_ids": [sted["id"]] });

    // Feltarbeider kan ikke kalle ut, og en leser kan ikke kalles ut.
    let (s, _) = call(&app, "POST", "/api/utkall", Some(&kari_t), Some(o), Some(body.clone())).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let feil = json!({ "id": Uuid::new_v4(), "message": "Ut", "user_ids": [lise] });
    let (s, _) = call(&app, "POST", "/api/utkall", Some(&admin), Some(o), Some(feil)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    let (s, u) = call(&app, "POST", "/api/utkall", Some(&admin), Some(o), Some(body.clone())).await;
    assert_eq!(s, StatusCode::OK, "{u}");
    assert_eq!(u["site_names"], json!(["Coop-parkeringen"]));
    assert_eq!(u["answers"][0]["answer"], "venter");
    // Sendt på nytt: ingen ny push.
    let (s, _) = call(&app, "POST", "/api/utkall", Some(&admin), Some(o), Some(body)).await;
    assert_eq!(s, StatusCode::OK);
    let push: i64 =
        sqlx::query_scalar("SELECT count(*) FROM jobs WHERE kind = 'push' AND payload->>'title' = 'Utkall'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(push, 1);

    // Kari ser utkallet, Ole (ikke kalt ut) og en annen bedrift gjør ikke det.
    let (_, liste) = call(&app, "GET", "/api/utkall", Some(&kari_t), Some(o), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 1);
    let (_, liste) = call(&app, "GET", "/api/utkall", Some(&ole_t), Some(o), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 0);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/utkall/{id}/svar"),
        Some(&ole_t),
        Some(o),
        Some(json!({ "answer": "ja" })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/utkall/{id}/svar"),
        Some(&fremmed),
        Some(annen),
        Some(json!({ "answer": "ja" })),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    let (s, svar) = call(
        &app,
        "POST",
        &format!("/api/utkall/{id}/svar"),
        Some(&kari_t),
        Some(o),
        Some(json!({ "answer": "ja" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{svar}");
    assert_eq!(svar["answers"][0]["answer"], "ja");
    let til_leder: i64 =
        sqlx::query_scalar("SELECT count(*) FROM jobs WHERE kind = 'push' AND payload->>'title' = 'Svar på utkall'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(til_leder, 1);
    let (_, alle) = call(&app, "GET", "/api/utkall", Some(&admin), Some(o), None).await;
    assert_eq!(alle[0]["answers"][0]["name"], "Kari");
}

/// Bedrift med to ruter, der Kari og Ole er faste sjåfører, og Per er ledig.
struct Natt {
    app: axum::Router,
    o: Uuid,
    leder: String,
    kari: (Uuid, String),
    ole: (Uuid, String),
    per: (Uuid, String),
    nord: Uuid,
    sor: Uuid,
}

async fn natt(pool: &PgPool) -> Natt {
    let (o, _) = org(pool, "Brøyt AS", "admin@test.no").await;
    enable(pool, o, &["sesongdrift"]).await;
    let kari = member(pool, o, "kari@test.no", "Kari Lund", "feltarbeider").await;
    let ole = member(pool, o, "ole@test.no", "Ole Moe", "feltarbeider").await;
    let per = member(pool, o, "per@test.no", "Per Vik", "feltarbeider").await;
    let app = app(pool.clone());
    let leder = login(&app, "admin@test.no").await;
    let mut ruter = vec![];
    for (navn, sjafor) in [("Rute Nord", kari), ("Rute Sør", ole)] {
        let (s, r) = call(
            &app,
            "POST",
            "/api/sesongdrift/ruter",
            Some(&leder),
            Some(o),
            Some(json!({ "name": navn, "site_ids": [], "assignment": { "user_id": sjafor } })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{r}");
        ruter.push(r["id"].as_str().unwrap().parse().unwrap());
    }
    let kari_t = login(&app, "kari@test.no").await;
    let ole_t = login(&app, "ole@test.no").await;
    let per_t = login(&app, "per@test.no").await;
    Natt {
        app,
        o,
        leder,
        kari: (kari, kari_t),
        ole: (ole, ole_t),
        per: (per, per_t),
        nord: ruter[0],
        sor: ruter[1],
    }
}

impl Natt {
    async fn gjor(&self, token: &str, metode: &str, sti: &str, body: Option<serde_json::Value>) -> serde_json::Value {
        let (s, v) = call(&self.app, metode, sti, Some(token), Some(self.o), body).await;
        assert!(s.is_success(), "{metode} {sti}: {s} {v}");
        v
    }
    /// Begge rutene, med de faste sjåførene.
    async fn kall_ut(&self) -> String {
        let id = Uuid::new_v4();
        let body = json!({ "id": id, "routes": [
            { "route_id": self.nord, "user_id": self.kari.0 }, { "route_id": self.sor, "user_id": self.ole.0 }] });
        self.gjor(&self.leder, "POST", "/api/utkall", Some(body)).await;
        format!("/api/utkall/{id}")
    }
    async fn svar(&self, token: &str, sti: &str, svar: &str) -> serde_json::Value {
        self.gjor(token, "POST", &format!("{sti}/svar"), Some(json!({ "answer": svar })))
            .await
    }
}

/// Varslene til én person, i rekkefølgen de ble sendt.
async fn varsler(pool: &PgPool, til: Uuid) -> Vec<(String, String)> {
    sqlx::query_as(
        "SELECT payload->>'title', payload->>'body' FROM jobs
          WHERE kind = 'push' AND payload->'user_ids' ? $1::text ORDER BY id",
    )
    .bind(til)
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn leder_id(pool: &PgPool) -> Uuid {
    sqlx::query_scalar("SELECT id FROM users WHERE email = 'admin@test.no'")
        .fetch_one(pool)
        .await
        .unwrap()
}

/// Skrur klokka fram ved å flytte utkallet og jobbene bakover, og kjører purringen som arbeideren ville gjort.
async fn vent(pool: &PgPool, minutter: i32) {
    sqlx::query(
        "UPDATE callout_answers SET asked_at = asked_at - make_interval(mins => $1),
                reminded_at = reminded_at - make_interval(mins => $1)",
    )
    .bind(minutter)
    .execute(pool)
    .await
    .unwrap();
    let jobber: Vec<(i64, serde_json::Value)> = sqlx::query_as(
        "UPDATE jobs SET done_at = now() WHERE kind = 'utkall_purring' AND done_at IS NULL
            AND run_at <= now() + make_interval(mins => $1, secs => 5) RETURNING id, payload",
    )
    .bind(minutter)
    .fetch_all(pool)
    .await
    .unwrap();
    for (_, payload) in jobber {
        spjelkdrift_server::routes::utkall::run_reminders(pool, &payload)
            .await
            .unwrap();
    }
}

#[sqlx::test]
async fn hver_sjafor_far_sin_rute_og_svarer_nar_han_er_klar(pool: PgPool) {
    let n = natt(&pool).await;
    let sti = n.kall_ut().await;
    assert_eq!(
        varsler(&pool, n.kari.0).await,
        [("Utkall: Rute Nord".into(), "Brøyting nå".into())]
    );
    let hos_kari = n.gjor(&n.kari.1, "GET", &sti, None).await;
    assert_eq!(hos_kari["routes"].as_array().unwrap().len(), 1, "bare sin egen rute");
    assert_eq!(hos_kari["route_name"], "Rute Nord");
    assert_eq!(hos_kari["answers"].as_array().unwrap().len(), 1);

    n.gjor(&n.kari.1, "POST", &format!("{sti}/sett"), None).await;
    let klar = chrono::Utc::now() + chrono::Duration::minutes(30);
    let body = json!({ "answer": "ja", "ready_at": klar });
    n.gjor(&n.kari.1, "POST", &format!("{sti}/svar"), Some(body)).await;
    let leder = leder_id(&pool).await;
    assert!(varsler(&pool, leder).await.is_empty(), "ikke vekk lederen for hvert ja");
    n.svar(&n.ole.1, &sti, "ja").await;
    assert_eq!(
        varsler(&pool, leder).await,
        [("Svar på utkall".into(), "Alle 2 kommer".into())]
    );

    let u = n.gjor(&n.leder, "GET", &sti, None).await;
    assert_eq!(u["active"], true);
    assert_eq!(u["title"], "Brøyting nå");
    assert!(!u["answers"][0]["seen_at"].is_null());
    assert!(!u["answers"][0]["ready_at"].is_null());
}

#[sqlx::test]
async fn ruten_gis_til_en_annen_nar_sjaforen_ikke_kan(pool: PgPool) {
    let n = natt(&pool).await;
    let sti = n.kall_ut().await;
    n.svar(&n.ole.1, &sti, "nei").await;
    let leder = leder_id(&pool).await;
    assert_eq!(
        varsler(&pool, leder).await,
        [(
            "Svar på utkall".into(),
            "Ole Moe kan ikke. Rute Sør mangler sjåfør.".into()
        )]
    );

    // En sjåfør kan ikke flytte ruter selv.
    let bytt = format!("{sti}/rute/{}", n.sor);
    let til_per = json!({ "user_id": n.per.0 });
    let (s, _) = call(&n.app, "PUT", &bytt, Some(&n.kari.1), Some(n.o), Some(til_per.clone())).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let u = n.gjor(&n.leder, "PUT", &bytt, Some(til_per)).await;
    assert_eq!(u["routes"][1]["user_name"], "Per Vik");
    assert_eq!(u["answers"].as_array().unwrap().len(), 3, "nei-et til Ole blir stående");
    assert_eq!(varsler(&pool, n.per.0).await[0].0, "Utkall: Rute Sør");
    // Ruten viser Per i dag, men Ole er fortsatt fast sjåfør.
    let ruter = n.gjor(&n.leder, "GET", "/api/sesongdrift/ruter", None).await;
    assert_eq!(ruter[1]["assignment"]["user_name"], "Ole Moe");
    assert_eq!(ruter[1]["nights"][0]["assignment"]["user_name"], "Per Vik");

    // Kari har sagt ja til Nord. Får hun ruten til Per også, må hun svare for begge, og Per slipper.
    n.svar(&n.kari.1, &sti, "ja").await;
    let u = n
        .gjor(&n.leder, "PUT", &bytt, Some(json!({ "user_id": n.kari.0 })))
        .await;
    let kari = u["answers"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["name"] == "Kari Lund")
        .unwrap();
    assert_eq!(kari["answer"], "venter");
    assert_eq!(varsler(&pool, n.kari.0).await[1].0, "Utkall: Rute Nord og Rute Sør");
    assert_eq!(
        varsler(&pool, n.per.0).await[1].1,
        "En annen tar Rute Sør. Du trenger ikke å kjøre."
    );
    let (s, _) = call(&n.app, "GET", &sti, Some(&n.per.1), Some(n.o), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[sqlx::test]
async fn lederen_ser_hvem_som_ikke_kan_varsles(pool: PgPool) {
    let n = natt(&pool).await;
    sqlx::query("INSERT INTO push_tokens (token, user_id, platform) VALUES ('ExponentPushToken[ole]', $1, 'ios')")
        .bind(n.ole.0)
        .execute(&pool)
        .await
        .unwrap();
    let sti = n.kall_ut().await;
    let u = n.gjor(&n.leder, "GET", &sti, None).await;
    let kan = |id: Uuid| {
        let svar = u["answers"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["user_id"] == json!(id));
        svar.unwrap()["can_notify"].clone()
    };
    assert_eq!(kan(n.ole.0), true);
    assert_eq!(kan(n.kari.0), false);
}

#[sqlx::test]
async fn den_som_ikke_svarer_purres_og_sa_far_lederen_vite_det(pool: PgPool) {
    let n = natt(&pool).await;
    let sti = n.kall_ut().await;
    n.svar(&n.ole.1, &sti, "ja").await;
    let leder = leder_id(&pool).await;

    vent(&pool, 5).await;
    assert_eq!(varsler(&pool, n.kari.0).await[1].0, "Venter på svar: Rute Nord");
    assert_eq!(varsler(&pool, n.ole.0).await.len(), 1, "den som har svart, purres ikke");
    assert!(varsler(&pool, leder).await.is_empty());

    vent(&pool, 5).await;
    assert_eq!(
        varsler(&pool, leder).await,
        [(
            "Ingen svar på utkallet".into(),
            "Kari har ikke svart. Ring, eller gi ruten til en annen.".into()
        )]
    );
    // Bare én gang.
    vent(&pool, 5).await;
    vent(&pool, 5).await;
    assert_eq!(varsler(&pool, n.kari.0).await.len(), 2);
    assert_eq!(varsler(&pool, leder).await.len(), 1);
}

#[sqlx::test]
async fn avlyst_utkall_purres_ikke_og_kan_ikke_besvares(pool: PgPool) {
    let n = natt(&pool).await;
    let sti = n.kall_ut().await;
    n.svar(&n.ole.1, &sti, "nei").await;
    let (s, _) = call(
        &n.app,
        "POST",
        &format!("{sti}/avlys"),
        Some(&n.kari.1),
        Some(n.o),
        None,
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    n.gjor(&n.leder, "POST", &format!("{sti}/avlys"), None).await;
    let u = n.gjor(&n.leder, "POST", &format!("{sti}/avlys"), None).await;
    assert_eq!(u["active"], false);
    let kari = varsler(&pool, n.kari.0).await;
    assert_eq!(kari.len(), 2, "beskjed én gang");
    assert_eq!(kari[1].0, "Utkallet er avlyst");
    assert_eq!(
        varsler(&pool, n.ole.0).await.len(),
        1,
        "den som sa nei, trenger ikke vite det"
    );

    vent(&pool, 5).await;
    assert_eq!(varsler(&pool, n.kari.0).await.len(), 2);
    let ja = Some(json!({ "answer": "ja" }));
    let (s, _) = call(&n.app, "POST", &format!("{sti}/svar"), Some(&n.kari.1), Some(n.o), ja).await;
    assert_eq!(s, StatusCode::CONFLICT);
    let liste = n.gjor(&n.kari.1, "GET", "/api/utkall", None).await;
    assert_eq!(liste, json!([]));
}

#[sqlx::test]
async fn den_som_starter_turen_har_svart(pool: PgPool) {
    let n = natt(&pool).await;
    let sti = n.kall_ut().await;
    let tur = Uuid::new_v4();
    let start = json!({ "id": tur, "route_id": n.nord, "started_at": chrono::Utc::now() });
    n.gjor(&n.kari.1, "POST", "/api/sesongdrift/turer", Some(start)).await;
    let u = n.gjor(&n.leder, "GET", &sti, None).await;
    assert_eq!(u["routes"][0]["trip"]["id"], json!(tur));
    assert_eq!(u["answers"][0]["answer"], "ja");
    assert!(u["routes"][1]["trip"].is_null());

    // En rute noen kjører, kan ikke gis bort.
    let (s, _) = call(
        &n.app,
        "PUT",
        &format!("{sti}/rute/{}", n.nord),
        Some(&n.leder),
        Some(n.o),
        Some(json!({ "user_id": n.per.0 })),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);
}

#[sqlx::test]
async fn utkall_fram_i_tid_og_fra_en_annen_bedrift(pool: PgPool) {
    let n = natt(&pool).await;
    let id = Uuid::new_v4();
    let om_tre_timer = chrono::Utc::now() + chrono::Duration::hours(3);
    let body = json!({ "id": id, "activity": "stroing", "start_at": om_tre_timer, "message": "Start med skolen",
                       "routes": [{ "route_id": n.nord, "user_id": n.kari.0 }] });
    let u = n.gjor(&n.leder, "POST", "/api/utkall", Some(body)).await;
    assert!(u["title"].as_str().unwrap().starts_with("Strøing fra "), "{u}");
    assert_eq!(u["message"], "Start med skolen");
    // Det haster ikke med svar på noe som starter om tre timer: purring etter en halvtime, ikke fem minutter.
    vent(&pool, 5).await;
    assert_eq!(varsler(&pool, n.kari.0).await.len(), 1);
    vent(&pool, 30).await;
    assert_eq!(varsler(&pool, n.kari.0).await.len(), 2);

    // En annen bedrift ser verken utkallet eller rutene i det, og kan ikke bruke dem.
    let (annen, _) = org(&pool, "Andre", "annen@test.no").await;
    enable(&pool, annen, &["sesongdrift"]).await;
    let fremmed = login(&n.app, "annen@test.no").await;
    let sti = format!("/api/utkall/{id}");
    for (metode, sti) in [("GET", sti.clone()), ("POST", format!("{sti}/avlys"))] {
        let (s, _) = call(&n.app, metode, &sti, Some(&fremmed), Some(annen), None).await;
        assert_eq!(s, StatusCode::NOT_FOUND);
    }
    let bruker: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE email = 'annen@test.no'")
        .fetch_one(&pool)
        .await
        .unwrap();
    let body = json!({ "id": Uuid::new_v4(), "routes": [{ "route_id": n.nord, "user_id": bruker }] });
    let (s, _) = call(&n.app, "POST", "/api/utkall", Some(&fremmed), Some(annen), Some(body)).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let mut tx = spjelkdrift_server::db::scoped_tx(&pool, bruker, Some(annen))
        .await
        .unwrap();
    let rader: i64 = sqlx::query_scalar("SELECT count(*) FROM callout_routes")
        .fetch_one(&mut *tx)
        .await
        .unwrap();
    assert_eq!(rader, 0);
}

/// Sletting er arkivering: ruta forsvinner fra listen, men turene beholder navnet, og den kan hentes tilbake.
#[sqlx::test]
async fn rute_i_bruk_kan_ikke_slettes_og_turene_blir_staende(pool: PgPool) {
    let n = natt(&pool).await;
    let sti = format!("/api/sesongdrift/ruter/{}", n.nord);
    let rute = |archived: bool| Some(json!({ "name": "Rute Nord", "site_ids": [], "archived": archived }));
    let utkall = n.kall_ut().await;

    let (s, svar) = call(&n.app, "PUT", &sti, Some(&n.leder), Some(n.o), rute(true)).await;
    assert_eq!(s, StatusCode::CONFLICT, "{svar}");
    // Å endre ruta er lov selv om den er kalt ut.
    n.gjor(&n.leder, "PUT", &sti, rute(false)).await;

    let tur = Uuid::new_v4();
    let start = json!({ "id": tur, "started_at": chrono::Utc::now(), "route_id": n.nord });
    n.gjor(&n.kari.1, "POST", "/api/sesongdrift/turer", Some(start)).await;
    n.gjor(&n.leder, "POST", &format!("{utkall}/avlys"), None).await;
    let (s, svar) = call(&n.app, "PUT", &sti, Some(&n.leder), Some(n.o), rute(true)).await;
    assert_eq!(s, StatusCode::CONFLICT, "{svar}");
    assert!(svar.to_string().contains("Kari Lund kjører ruta nå"), "{svar}");

    // En glemt tur hindrer det ikke.
    sqlx::query("UPDATE trips SET started_at = now() - interval '5 hours', last_position_at = NULL WHERE id = $1")
        .bind(tur)
        .execute(&pool)
        .await
        .unwrap();
    let slettet = n.gjor(&n.leder, "PUT", &sti, rute(true)).await;
    assert_eq!(slettet["archived"], true);
    let antall = |v: serde_json::Value| v.as_array().unwrap().len();
    assert_eq!(antall(n.gjor(&n.leder, "GET", "/api/sesongdrift/ruter", None).await), 1);
    let turer = n.gjor(&n.leder, "GET", "/api/sesongdrift/turer", None).await;
    assert_eq!(turer[0]["route_name"], "Rute Nord", "{turer}");

    // Hentet tilbake har den fortsatt den faste sjåføren.
    let tilbake = n.gjor(&n.leder, "PUT", &sti, rute(false)).await;
    assert_eq!(tilbake["assignment"]["user_name"], "Kari Lund");
    assert_eq!(antall(n.gjor(&n.leder, "GET", "/api/sesongdrift/ruter", None).await), 2);
}
