//! Bilder sjåføren tar på turen: sending på nytt, tilgang, sletting og turrapporten.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, get_bytes, login, member, org, post_bytes};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

/// 2 x 1 piksler PNG.
const PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0xd, 0xa, 0x1a, 0xa, 0x0, 0x0, 0x0, 0xd, 0x49, 0x48, 0x44, 0x52, 0x0, 0x0, 0x0, 0x2, 0x0,
    0x0, 0x0, 0x1, 0x8, 0x2, 0x0, 0x0, 0x0, 0x7b, 0x40, 0xe8, 0xdd, 0x0, 0x0, 0x0, 0xd, 0x49, 0x44, 0x41, 0x54, 0x78,
    0x9c, 0x63, 0xe0, 0x5a, 0x74, 0x1, 0x88, 0x0, 0x8, 0xdf, 0x2, 0xf9, 0x1b, 0xc5, 0x68, 0x9d, 0x0, 0x0, 0x0, 0x0,
    0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
];

#[sqlx::test]
async fn bilder_paa_turen(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let (other, _) = org(&pool, "Nabo", "nabo@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    enable(&pool, other, &["sesongdrift"]).await;
    member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    member(&pool, o, "per@test.no", "Per", "feltarbeider").await;
    let a = app(pool.clone());
    let admin = login(&a, "admin@test.no").await;
    let ole = login(&a, "ole@test.no").await;
    let per = login(&a, "per@test.no").await;
    let nabo = login(&a, "nabo@test.no").await;

    let site = |name: &'static str, token: String, org: Uuid| {
        let a = a.clone();
        async move {
            let body = json!({ "name": name, "kind": "parkering", "lat": 63.4, "lon": 10.4 });
            let (s, r) = call(&a, "POST", "/api/steder", Some(&token), Some(org), Some(body)).await;
            assert_eq!(s, StatusCode::OK, "{r}");
            r["id"].as_str().unwrap().to_string()
        }
    };
    let lia = site("Lia", admin.clone(), o).await;
    let nabosted = site("Nabostedet", nabo.clone(), other).await;
    let trip = Uuid::new_v4();
    let start = chrono::Utc::now() - chrono::Duration::hours(1);
    let (s, r) = call(
        &a,
        "POST",
        "/api/sesongdrift/turer",
        Some(&ole),
        Some(o),
        Some(json!({ "id": trip, "started_at": start })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    // Bildet kommer etter at turen er avsluttet, slik det gjør uten dekning.
    let (s, r) = call(
        &a,
        "POST",
        &format!("/api/sesongdrift/turer/{trip}/avslutt"),
        Some(&ole),
        Some(o),
        Some(json!({ "ended_at": chrono::Utc::now() })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");

    let at = (start + chrono::Duration::minutes(10)).format("%Y-%m-%dT%H:%M:%SZ");
    let url = |id: Uuid, site: &str| format!("/api/sesongdrift/turer/{trip}/bilder?id={id}&at={at}{site}");
    let [paa_lia, underveis, ukjent] = [(); 3].map(|_| Uuid::new_v4());
    let lia_q = format!("&site_id={lia}&kind=skade&lat=63.4012&lon=10.4034");
    // Sendt to ganger gir ett bilde.
    for _ in 0..2 {
        let (s, r) = post_bytes(&a, &url(paa_lia, &lia_q), &ole, o, "image/jpeg", PNG.to_vec()).await;
        assert_eq!(s, StatusCode::OK, "{r}");
    }
    // Et sted bedriften ikke har, gir et bilde uten sted, ikke et tapt bilde.
    for (id, q) in [
        (underveis, String::new()),
        (ukjent, format!("&site_id={nabosted}&lat=163&lon=10")),
    ] {
        let (s, r) = post_bytes(&a, &url(id, &q), &ole, o, "image/jpeg", PNG.to_vec()).await;
        assert_eq!(s, StatusCode::OK, "{r}");
    }
    // Bare sjåføren selv legger bilder på turen, og bare bilder.
    let new = Uuid::new_v4();
    let post = async |token: &str, org: Uuid, body: &[u8]| {
        post_bytes(&a, &url(new, &lia_q), token, org, "image/jpeg", body.to_vec())
            .await
            .0
    };
    assert_eq!(post(&per, o, PNG).await, StatusCode::FORBIDDEN);
    assert_eq!(post(&nabo, other, PNG).await, StatusCode::NOT_FOUND);
    assert_eq!(post(&ole, o, b"%PDF-1.7").await, StatusCode::BAD_REQUEST);

    let tur = async || {
        let (s, r) = call(
            &a,
            "GET",
            &format!("/api/sesongdrift/turer/{trip}"),
            Some(&admin),
            Some(o),
            None,
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{r}");
        r
    };
    let t = tur().await;
    let photos = t["photos"].as_array().unwrap();
    assert_eq!(photos.len(), 3, "{t}");
    for p in photos {
        let expected = if p["id"] == paa_lia.to_string() {
            json!(lia)
        } else {
            Value::Null
        };
        assert_eq!(p["site_id"], expected);
        // Det sjåføren valgte, følger med. Et punkt som ikke går an, stopper ikke bildet.
        let marked = if p["id"] == paa_lia.to_string() {
            json!(["skade", 63.4012, 10.4034])
        } else {
            json!([null, null, null])
        };
        assert_eq!(json!([p["kind"], p["lat"], p["lon"]]), marked);
        assert_eq!(p["taken_at"], at.to_string());
    }
    // Stedet lå ikke i noen rute og ble ikke sett av GPS, men står på turen fordi bildet er tatt der.
    assert_eq!(t["stops"][0]["site_id"], json!(lia), "{t}");

    // Sjåføren og ledelsen ser bildet, ikke andre sjåfører eller bedrifter.
    let show = async |token: &str, org: Uuid| get_bytes(&a, &format!("/api/bilder/{paa_lia}"), token, org).await.0;
    assert_eq!(show(&ole, o).await, StatusCode::OK);
    assert_eq!(show(&admin, o).await, StatusCode::OK);
    assert_eq!(show(&per, o).await, StatusCode::NOT_FOUND);
    assert_eq!(show(&nabo, other).await, StatusCode::NOT_FOUND);
    // RLS: den andre bedriften ser ingen rader i tabellen.
    for (org, expected) in [(o, 3), (other, 0)] {
        let mut tx = spjelkdrift_server::db::scoped_tx(&pool, Uuid::new_v4(), Some(org))
            .await
            .unwrap();
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM trip_photos")
            .fetch_one(&mut *tx)
            .await
            .unwrap();
        assert_eq!(n, expected);
    }

    // Bare avviket sjåføren har merket, venter på lederen. Naboen ser det ikke, og sjåføren kan ikke ordne det.
    let open =
        async |token: &str, org: Uuid| call(&a, "GET", "/api/sesongdrift/avvik", Some(token), Some(org), None).await;
    let handle = async |token: &str, org: Uuid, handled: bool| {
        let url = format!("/api/sesongdrift/bilder/{paa_lia}/ordnet");
        call(
            &a,
            "PUT",
            &url,
            Some(token),
            Some(org),
            Some(json!({ "handled": handled })),
        )
        .await
        .0
    };
    let (s, r) = open(&admin, o).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r.as_array().unwrap().len(), 1, "{r}");
    assert_eq!(
        json!([r[0]["id"], r[0]["site_name"], r[0]["user_name"], r[0]["kind"]]),
        json!([paa_lia, "Lia", "Ole", "skade"])
    );
    // Punktet må være helt likt det appen sendte, for bilder av samme avvik samles på det.
    assert_eq!(json!([r[0]["lat"], r[0]["lon"]]), json!([63.4012, 10.4034]));
    assert_eq!(open(&ole, o).await.0, StatusCode::FORBIDDEN);
    assert_eq!(open(&nabo, other).await.1, json!([]));
    assert_eq!(handle(&ole, o, true).await, StatusCode::FORBIDDEN);
    assert_eq!(handle(&nabo, other, true).await, StatusCode::NOT_FOUND);
    for (handled, left) in [(true, 0), (false, 1), (true, 0)] {
        assert_eq!(handle(&admin, o, handled).await, StatusCode::NO_CONTENT);
        assert_eq!(open(&admin, o).await.1.as_array().unwrap().len(), left);
    }

    let report = async |q: String| {
        let (s, _, _, pdf) = get_bytes(&a, &format!("/api/sesongdrift/turer/{trip}/rapport{q}"), &admin, o).await;
        (s, pdf.len())
    };
    let (s, uten) = report(format!("?site_id={lia}")).await;
    assert_eq!(s, StatusCode::OK);
    let (s, med) = report(format!("?site_id={lia}&photos={paa_lia},{underveis}")).await;
    assert_eq!(s, StatusCode::OK);
    assert!(med > uten);
    assert_eq!(report("?photos=tull".into()).await.0, StatusCode::BAD_REQUEST);
    let many = vec![paa_lia.to_string(); 21].join(",");
    assert_eq!(report(format!("?photos={many}")).await.0, StatusCode::BAD_REQUEST);

    // Sletting: ikke andre sjåfører, og «Angre» sendt to ganger er greit.
    let delete = async |id: Uuid, token: &str, org: Uuid| {
        call(
            &a,
            "DELETE",
            &format!("/api/sesongdrift/bilder/{id}"),
            Some(token),
            Some(org),
            None,
        )
        .await
        .0
    };
    assert_eq!(delete(paa_lia, &per, o).await, StatusCode::NOT_FOUND);
    delete(paa_lia, &nabo, other).await;
    assert_eq!(tur().await["photos"].as_array().unwrap().len(), 3);
    for _ in 0..2 {
        assert_eq!(delete(paa_lia, &ole, o).await, StatusCode::NO_CONTENT);
    }
    assert_eq!(delete(underveis, &admin, o).await, StatusCode::NO_CONTENT);
    assert_eq!(tur().await["photos"].as_array().unwrap().len(), 1);
    assert_eq!(show(&admin, o).await, StatusCode::NOT_FOUND);
}
