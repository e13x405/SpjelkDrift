//! Veien til neste sted: sjåføren kan spørre, andre roller ikke.

mod common;

use axum::http::StatusCode;
use common::{app, call, enable, login, member, org};
use serde_json::json;
use sqlx::PgPool;

#[sqlx::test]
async fn bare_de_som_kjorer_kan_hente_vei(pool: PgPool) {
    let (o, _) = org(&pool, "A", "admin@test.no").await;
    enable(&pool, o, &["sesongdrift"]).await;
    member(&pool, o, "per@test.no", "Per", "feltarbeider").await;
    member(&pool, o, "lise@test.no", "Lise", "leser").await;
    let app = app(pool.clone());
    // Testene har ingen OSRM, så de som slipper til får 503.
    for (epost, svar) in [
        ("admin@test.no", StatusCode::SERVICE_UNAVAILABLE),
        ("per@test.no", StatusCode::SERVICE_UNAVAILABLE),
        ("lise@test.no", StatusCode::FORBIDDEN),
    ] {
        let token = login(&app, epost).await;
        let (s, r) = call(
            &app,
            "POST",
            "/api/kart/snap",
            Some(&token),
            Some(o),
            Some(json!({ "points": [[10.39, 63.43], [10.4, 63.44]] })),
        )
        .await;
        assert_eq!(s, svar, "{epost}: {r}");
    }
}
