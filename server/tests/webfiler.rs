//! Filene til web-appen: hva nettleseren kan beholde, og hva som skjer med filer som er borte etter en utrulling.

mod common;

use axum::{
    body::Body,
    http::{Request, StatusCode, header::CACHE_CONTROL},
};
use common::app_med_web;
use tower::ServiceExt;

#[sqlx::test(migrations = false)]
async fn hurtiglager_for_web_appen(pool: sqlx::PgPool) {
    let dist = std::env::temp_dir().join(format!("sd-web-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(dist.join("assets")).unwrap();
    std::fs::write(dist.join("index.html"), "<html>").unwrap();
    std::fs::write(dist.join("assets/Hjem-abc123.js"), "1").unwrap();
    let app = app_med_web(pool, Some(dist.clone()));
    let hent = async |sti: &str| {
        let res = app
            .clone()
            .oneshot(Request::get(sti).body(Body::empty()).unwrap())
            .await
            .unwrap();
        let lagres = res.headers()[CACHE_CONTROL].to_str().unwrap().to_string();
        (res.status(), lagres)
    };

    // Navnet på filen endres når innholdet endres, så den kan beholdes.
    let (s, lagres) = hent("/assets/Hjem-abc123.js").await;
    assert_eq!(s, StatusCode::OK);
    assert!(lagres.contains("immutable"), "{lagres}");
    // En gammel fil skal ikke bli til index.html, og svaret skal ikke bli liggende.
    assert_eq!(
        hent("/assets/Hjem-gammel.js").await,
        (StatusCode::NOT_FOUND, "no-store".into())
    );
    // Sidene i appen er index.html, som alltid sjekkes på nytt.
    for sti in ["/", "/ruter", "/index.html"] {
        assert_eq!(hent(sti).await, (StatusCode::OK, "no-cache".into()), "{sti}");
    }
    std::fs::remove_dir_all(dist).unwrap();
}
