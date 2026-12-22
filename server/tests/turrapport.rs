//! Turrapport som PDF: tilgang, valg av kunde eller sted, og bakgrunnskartet (her en lokal etterligning).

mod common;

use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

use axum::{
    Router,
    http::{StatusCode, header},
    routing::get,
};
use clap::Parser;
use common::{call, enable, get_bytes, login, member, org};
use serde_json::json;
use spjelkdrift_server::{AppState, config::Config, router};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Parser)]
struct Cli {
    #[command(flatten)]
    cfg: Config,
}

fn app(pool: &PgPool, tiles: &str) -> Router {
    router(AppState {
        pool: pool.clone(),
        cfg: Arc::new(Cli::parse_from(["test", "--cookie-secure", "false", "--kart-flis-url", tiles]).cfg),
    })
}

/// 2 x 1 piksler PNG.
const PNG: &[u8] = &[
    0x89, 0x50, 0x4e, 0x47, 0xd, 0xa, 0x1a, 0xa, 0x0, 0x0, 0x0, 0xd, 0x49, 0x48, 0x44, 0x52, 0x0, 0x0, 0x0, 0x2, 0x0,
    0x0, 0x0, 0x1, 0x8, 0x2, 0x0, 0x0, 0x0, 0x7b, 0x40, 0xe8, 0xdd, 0x0, 0x0, 0x0, 0xd, 0x49, 0x44, 0x41, 0x54, 0x78,
    0x9c, 0x63, 0xe0, 0x5a, 0x74, 0x1, 0x88, 0x0, 0x8, 0xdf, 0x2, 0xf9, 0x1b, 0xc5, 0x68, 0x9d, 0x0, 0x0, 0x0, 0x0,
    0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
];

/// Kartflis-tjener som teller kallene.
async fn tiles(status: StatusCode) -> (String, Arc<AtomicUsize>) {
    let count = Arc::new(AtomicUsize::new(0));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let c = count.clone();
    let app = Router::new().route(
        "/{z}/{y}/{x}",
        get(move || {
            c.fetch_add(1, Ordering::Relaxed);
            async move { (status, [(header::CONTENT_TYPE, "image/png")], PNG) }
        }),
    );
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("{base}/{{z}}/{{y}}/{{x}}"), count)
}

#[sqlx::test]
async fn turrapport_for_kunde_sted_og_hele_turen(pool: PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let (other, _) = org(&pool, "Nabo", "nabo@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    enable(&pool, other, &["sesongdrift"]).await;
    member(&pool, o, "ole@test.no", "Ole", "feltarbeider").await;
    let (url, count) = tiles(StatusCode::OK).await;
    let a = app(&pool, &url);
    let admin = login(&a, "admin@test.no").await;
    let ole = login(&a, "ole@test.no").await;
    let nabo = login(&a, "nabo@test.no").await;

    let post = |path: &'static str, token: String, body| {
        let a = a.clone();
        async move {
            let (s, r) = call(&a, "POST", path, Some(&token), Some(o), Some(body)).await;
            assert_eq!(s, StatusCode::OK, "{r}");
            r
        }
    };
    let customer = post(
        "/api/kunder",
        admin.clone(),
        json!({ "name": "Lia borettslag", "kind": "bedrift" }),
    )
    .await;
    let empty = post(
        "/api/kunder",
        admin.clone(),
        json!({ "name": "Uten steder", "kind": "bedrift" }),
    )
    .await;
    let site = post(
        "/api/steder",
        admin.clone(),
        json!({ "name": "Lia p-plass", "kind": "parkering", "lat": 63.4, "lon": 10.4, "customer_id": customer["id"] }),
    )
    .await;
    let trip = Uuid::new_v4();
    let start = chrono::Utc::now() - chrono::Duration::hours(2);
    let at = |s: i64| start + chrono::Duration::seconds(s);
    post(
        "/api/sesongdrift/turer",
        ole.clone(),
        json!({ "id": trip, "started_at": start }),
    )
    .await;
    let points: Vec<_> = (0..20)
        .map(|i| json!({ "t": at(i * 30), "lat": 63.4 + i as f64 * 0.00005, "lon": 10.4, "accuracy_m": 7.0 }))
        .collect();
    let (s, r) = call(
        &a,
        "POST",
        &format!("/api/sesongdrift/turer/{trip}/punkter"),
        Some(&ole),
        Some(o),
        Some(json!({ "points": points })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{r}");

    let base = format!("/api/sesongdrift/turer/{trip}/rapport");
    let (cid, sid, eid) = (
        customer["id"].as_str().unwrap(),
        site["id"].as_str().unwrap(),
        empty["id"].as_str().unwrap(),
    );
    for q in [format!("?customer_id={cid}"), format!("?site_id={sid}"), String::new()] {
        let (s, ct, cd, pdf) = get_bytes(&a, &format!("{base}{q}"), &admin, o).await;
        assert_eq!(s, StatusCode::OK, "{q}");
        assert_eq!(ct, "application/pdf");
        assert!(cd.contains("Turrapport"), "{cd}");
        assert!(pdf.starts_with(b"%PDF-"));
    }
    // Kartet hentes, men ikke de samme flisene om igjen.
    let before = count.load(Ordering::Relaxed);
    assert!(before > 0);
    get_bytes(&a, &format!("{base}?customer_id={cid}"), &admin, o).await;
    assert_eq!(count.load(Ordering::Relaxed), before);

    // Uten bakgrunnskart (tjeneren feiler, eller det er slått av) kommer rapporten likevel.
    let (broken, _) = tiles(StatusCode::INTERNAL_SERVER_ERROR).await;
    for url in [broken.as_str(), ""] {
        let (s, _, _, pdf) = get_bytes(&app(&pool, url), &format!("{base}?site_id={sid}"), &admin, o).await;
        assert_eq!(s, StatusCode::OK);
        assert!(pdf.starts_with(b"%PDF-"));
    }

    let status = async |q: String, token: &str, org: Uuid| get_bytes(&a, &format!("{base}{q}"), token, org).await.0;
    assert_eq!(
        status(format!("?customer_id={eid}"), &admin, o).await,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        status(format!("?site_id={}", Uuid::new_v4()), &admin, o).await,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        status(format!("?site_id={sid}&customer_id={cid}"), &admin, o).await,
        StatusCode::BAD_REQUEST
    );
    // Bare ledelsen, og aldri en annen bedrift.
    assert_eq!(status(String::new(), &ole, o).await, StatusCode::FORBIDDEN);
    assert_eq!(status(String::new(), &nabo, other).await, StatusCode::NOT_FOUND);
    assert_ne!(status(String::new(), &nabo, o).await, StatusCode::OK);
}
