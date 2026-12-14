//! Import av kunder fra CSV.

mod common;

use axum::http::StatusCode;
use common::{app, call, login, member, org, post_bytes};
use sqlx::PgPool;

#[sqlx::test]
async fn import_av_kunder_fra_csv(pool: PgPool) {
    let (o, _) = org(&pool, "Brøyting AS", "leder@test.no").await;
    let (annen, _) = org(&pool, "Annen AS", "annen@test.no").await;
    member(&pool, o, "ola@test.no", "Ola", "feltarbeider").await;
    let app = app(pool.clone());
    let leder = login(&app, "leder@test.no").await;
    let ola = login(&app, "ola@test.no").await;
    let annen_leder = login(&app, "annen@test.no").await;

    let fil = "Kundenr;Navn;Adresse;Postnr;Poststed\n\
               1001;Moholt Borettslag;Moholt allé 10;7050;Trondheim\n\
               1002;Kari Nordmann;Ranheimsvegen 5;7054;Ranheim\n"
        .as_bytes()
        .to_vec();

    // Prøvekjøring lagrer ingenting.
    let (s, prov) = post_bytes(&app, "/api/kunder/import?prov=true", &leder, o, "text/csv", fil.clone()).await;
    assert_eq!(s, StatusCode::OK, "{prov}");
    assert_eq!(prov["dry_run"], true);
    assert_eq!(prov["rows"].as_array().unwrap().len(), 2);
    assert_eq!(prov["rows"][0]["address"], "Moholt allé 10, 7050 Trondheim");
    let (_, liste) = call(&app, "GET", "/api/kunder", Some(&leder), Some(o), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 0);

    // Feltarbeidere kan ikke importere.
    let (s, _) = post_bytes(&app, "/api/kunder/import", &ola, o, "text/csv", fil.clone()).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    let (_, svar) = post_bytes(&app, "/api/kunder/import", &leder, o, "text/csv", fil.clone()).await;
    assert_eq!(svar["dry_run"], false, "{svar}");
    assert_eq!(svar["created"].as_array().unwrap().len(), 2);
    assert_eq!(svar["created"][0]["customer_number"], "1001");

    // Samme fil igjen: alle finnes fra før, ingen nye.
    let (_, igjen) = post_bytes(&app, "/api/kunder/import", &leder, o, "text/csv", fil.clone()).await;
    assert_eq!(igjen["created"].as_array().unwrap().len(), 0);
    assert_eq!(igjen["rows"][0]["exists"], true);

    // Samme navn uten nummer på den gamle kunden: finnes. Samme navn med annet nummer: ny kunde.
    call(
        &app,
        "POST",
        "/api/kunder",
        Some(&leder),
        Some(o),
        Some(serde_json::json!({ "name": "Coop Lia", "kind": "bedrift" })),
    )
    .await;
    let (_, navn) = post_bytes(
        &app,
        "/api/kunder/import?prov=true",
        &leder,
        o,
        "text/csv",
        "Kundenr;Navn\n3003;coop lia\n1003;Kari Nordmann\n".as_bytes().to_vec(),
    )
    .await;
    assert_eq!(navn["rows"][0]["exists"], true, "{navn}");
    assert_eq!(navn["rows"][1]["exists"], false, "annen Kari Nordmann");

    // En annen bedrift ser ikke disse kundene, og importerer dem som nye hos seg.
    let (_, hos_annen) = post_bytes(
        &app,
        "/api/kunder/import?prov=true",
        &annen_leder,
        annen,
        "text/csv",
        fil,
    )
    .await;
    assert_eq!(hos_annen["rows"][0]["exists"], false);
    let (_, liste) = call(&app, "GET", "/api/kunder", Some(&annen_leder), Some(annen), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 0);

    // Feil i filen: ingenting lagres.
    let feil = "Navn;Kundenr\nNy kunde;2001\n;2002\n".as_bytes().to_vec();
    let (_, svar) = post_bytes(&app, "/api/kunder/import", &leder, o, "text/csv", feil).await;
    assert_eq!(svar["dry_run"], true);
    assert_eq!(svar["errors"][0]["line"], 3);
    let (_, liste) = call(&app, "GET", "/api/kunder", Some(&leder), Some(o), None).await;
    assert_eq!(liste.as_array().unwrap().len(), 3);
}
