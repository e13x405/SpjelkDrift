//! Import av steder og kunder fra CSV.

mod common;

use axum::http::StatusCode;
use common::{app, call, get_text, login, member, org, post_bytes};

#[sqlx::test]
async fn importer_steder(pool: sqlx::PgPool) {
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let (o2, _) = org(&pool, "Andre", "annen@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let kari = login(&app, "kari@test.no").await;
    let annen = login(&app, "annen@test.no").await;

    // En kunde finnes fra før med kundenummer 100.
    sqlx::query("INSERT INTO customers (organization_id, name, customer_number) VALUES ($1, 'Lia borettslag', '100')")
        .bind(o)
        .execute(&pool)
        .await
        .unwrap();

    let csv = "Kunde;Kundenr;Sted;Adresse;Type;Breddegrad;Lengdegrad;Telefon\n\
               Lia borettslag;100;Lia p-plass;Liaveien 1;P-plass;63,43;10,39;\n\
               Ola Nordmann;;Ola innkjørsel;Bakken 2;privat;63,41;10,41;99999999\n\
               Ola Nordmann;;Ola garasje;Bakken 2;privat;63,41;10,41;\n\
               ;;Kommunal vei;;vei;63,40;10,40;\n\
               ;;Lia p-plass;;;63,43;10,39;\n";

    let (s, ct, mal) = get_text(&app, "/api/steder/import/mal.csv", &admin, o).await;
    assert_eq!(s, StatusCode::OK);
    assert!(ct.starts_with("text/csv"));
    assert!(mal.contains("Sted;Adresse;Kunde"));
    let (s, _, _) = get_text(&app, "/api/steder/import/mal.csv", &kari, o).await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    let (s, _) = post_bytes(
        &app,
        "/api/steder/import",
        &kari,
        o,
        "text/csv",
        csv.as_bytes().to_vec(),
    )
    .await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    let (s, svar) = post_bytes(
        &app,
        "/api/steder/import?prov=true",
        &admin,
        o,
        "text/csv",
        csv.as_bytes().to_vec(),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{svar}");
    assert_eq!(svar["dry_run"], true);
    assert_eq!(svar["created_sites"], 4);
    assert_eq!(svar["created_customers"], 1);
    assert_eq!(svar["skipped"], 1, "samme navn to ganger i filen");
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM sites WHERE organization_id = $1")
        .bind(o)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0, "prøvekjøring lagrer ingenting");

    let (s, svar) = post_bytes(
        &app,
        "/api/steder/import",
        &admin,
        o,
        "text/csv",
        csv.as_bytes().to_vec(),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{svar}");
    assert_eq!(svar["dry_run"], false, "{svar}");
    let (_, steder) = call(&app, "GET", "/api/steder", Some(&admin), Some(o), None).await;
    let steder = steder.as_array().unwrap();
    assert_eq!(steder.len(), 4);
    let ola: Vec<_> = steder
        .iter()
        .filter(|s| s["name"].as_str().unwrap().starts_with("Ola"))
        .collect();
    assert_eq!(ola.len(), 2);
    assert_eq!(
        ola[0]["customer_id"], ola[1]["customer_id"],
        "én kunde for begge stedene"
    );
    let kunder: i64 = sqlx::query_scalar("SELECT count(*) FROM customers WHERE organization_id = $1")
        .bind(o)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(kunder, 2);

    // Kjøres filen på nytt, hoppes alt over.
    let (_, svar) = post_bytes(
        &app,
        "/api/steder/import",
        &admin,
        o,
        "text/csv",
        csv.as_bytes().to_vec(),
    )
    .await;
    assert_eq!(svar["created_sites"], 0);
    assert_eq!(svar["skipped"], 5);

    // Ukjent kundenummer uten navn er en feil, og da lagres ingenting.
    let feil = "Kundenr;Sted;Breddegrad;Lengdegrad\n999;Nytt sted;63,4;10,4\n";
    let (_, svar) = post_bytes(
        &app,
        "/api/steder/import",
        &admin,
        o,
        "text/csv",
        feil.as_bytes().to_vec(),
    )
    .await;
    assert_eq!(svar["dry_run"], true);
    assert_eq!(svar["errors"][0]["line"], 2);

    // Den andre bedriften ser ingenting.
    let (_, steder) = call(&app, "GET", "/api/steder", Some(&annen), Some(o2), None).await;
    assert!(steder.as_array().unwrap().is_empty());
}
