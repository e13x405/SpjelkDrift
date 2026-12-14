//! Morgenpåminnelse om oppgaver og avvik over fristen.

mod common;

use common::{member, org};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

async fn push_til(pool: &PgPool, user: Uuid) -> Vec<Value> {
    sqlx::query_scalar("SELECT payload FROM jobs WHERE kind = 'push' AND payload->'user_ids' ? $1::text")
        .bind(user.to_string())
        .fetch_all(pool)
        .await
        .unwrap()
}

#[sqlx::test]
async fn morgenpaminnelse(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let leser = member(&pool, o, "les@test.no", "Lise", "leser").await;
    let ola = member(&pool, o, "ola@test.no", "Ola", "feltarbeider").await;

    // Kari: én i dag, to over fristen, én ferdig (teller ikke). Leseren har en oppgave, men får ingen push.
    for (user, due, status) in [
        (kari, 0, "apen"),
        (kari, 2, "apen"),
        (kari, 5, "pagar"),
        (kari, 1, "utfort"),
        (leser, 0, "apen"),
    ] {
        sqlx::query(&format!(
            "INSERT INTO tasks (organization_id, title, assigned_to, due_date, status)
             VALUES ($1, 'Oppgave', $2, (now() AT TIME ZONE 'Europe/Oslo')::date - {due}, $3)"
        ))
        .bind(o)
        .bind(user)
        .bind(status)
        .execute(&pool)
        .await
        .unwrap();
    }
    // Ola har bare et avvik over fristen.
    sqlx::query(
        "INSERT INTO deviations (id, organization_id, title, responsible_id, due_date)
         VALUES ($1, $2, 'Løs rekkverk', $3, (now() AT TIME ZONE 'Europe/Oslo')::date - 1)",
    )
    .bind(Uuid::new_v4())
    .bind(o)
    .bind(ola)
    .execute(&pool)
    .await
    .unwrap();

    // Før kl. 7: ingenting. (Timen 25 kommer aldri.)
    let n: i64 = sqlx::query_scalar("SELECT oppgave_paminnelser(25)")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);

    let n: i64 = sqlx::query_scalar("SELECT oppgave_paminnelser(0)")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 2, "Kari og Ola");
    let k = push_til(&pool, kari).await;
    assert_eq!(k.len(), 1);
    assert_eq!(k[0]["body"], "Du har 1 oppgave i dag, 2 oppgaver over fristen.");
    assert_eq!(k[0]["path"], "/oppgaver");
    let ol = push_til(&pool, ola).await;
    assert_eq!(ol[0]["body"], "Du har 1 avvik å rette over fristen.");
    assert_eq!(ol[0]["path"], "/apne-avvik");
    assert!(push_til(&pool, leser).await.is_empty());
    assert!(push_til(&pool, admin_id).await.is_empty(), "ingenting å gjøre");

    // Bare én gang per dag.
    let n: i64 = sqlx::query_scalar("SELECT oppgave_paminnelser(0)")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
}

#[sqlx::test]
async fn timer_til_godkjenning(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    sqlx::query(
        "INSERT INTO organization_modules (organization_id, module, enabled) VALUES ($1, 'timer', true)
         ON CONFLICT (organization_id, module) DO UPDATE SET enabled = true",
    )
    .bind(o)
    .execute(&pool)
    .await
    .unwrap();
    // Tre timeføringer i november: to venter, én er godkjent. Én i desember teller ikke.
    for (dag, status) in [
        ("2026-11-10", "lagret"),
        ("2026-11-20", "lagret"),
        ("2026-11-21", "godkjent"),
        ("2026-12-01", "lagret"),
    ] {
        sqlx::query(
            "INSERT INTO time_entries (organization_id, user_id, started_at, ended_at, status)
             VALUES ($1, $2, ($3::date + time '08:00') AT TIME ZONE 'Europe/Oslo',
                     ($3::date + time '10:00') AT TIME ZONE 'Europe/Oslo', $4)",
        )
        .bind(o)
        .bind(kari)
        .bind(dag)
        .bind(status)
        .execute(&pool)
        .await
        .unwrap();
    }
    // Midt i måneden: ingenting.
    let n: i64 = sqlx::query_scalar("SELECT timer_paminnelser(0, '2026-12-15')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
    let n: i64 = sqlx::query_scalar("SELECT timer_paminnelser(0, '2026-12-02')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);
    let a = push_til(&pool, admin_id).await;
    assert_eq!(a[0]["body"], "2 timeføringer fra november venter på godkjenning.");
    assert!(push_til(&pool, kari).await.is_empty(), "feltarbeideren godkjenner ikke");
    // Én gang per måned.
    let n: i64 = sqlx::query_scalar("SELECT timer_paminnelser(0, '2026-12-03')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
}

#[sqlx::test]
async fn ukeoppsummering(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    // To oppgaver utført i uke 50 (7.–13. desember), én uka før. Ett avvik over fristen nå.
    for dag in ["2026-12-07", "2026-12-13", "2026-12-04"] {
        sqlx::query(
            "INSERT INTO tasks (organization_id, title, status, completed_at)
             VALUES ($1, 'Måk trapp', 'utfort', ($2::date + time '12:00') AT TIME ZONE 'Europe/Oslo')",
        )
        .bind(o)
        .bind(dag)
        .execute(&pool)
        .await
        .unwrap();
    }
    sqlx::query(
        "INSERT INTO deviations (id, organization_id, title, due_date, created_at)
         VALUES (gen_random_uuid(), $1, 'Knust lampe', '2026-12-10', '2026-11-30')",
    )
    .bind(o)
    .execute(&pool)
    .await
    .unwrap();

    // Ikke mandag: ingenting.
    let n: i64 = sqlx::query_scalar("SELECT ukeoppsummering(0, '2026-12-15')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
    let n: i64 = sqlx::query_scalar("SELECT ukeoppsummering(0, '2026-12-14')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);
    let a = push_til(&pool, admin_id).await;
    assert_eq!(a[0]["title"], "Uka som gikk");
    assert_eq!(
        a[0]["body"],
        "Forrige uke: 2 oppgaver utført. Over fristen nå: 1 avvik."
    );
    assert!(
        push_til(&pool, kari).await.is_empty(),
        "bare ledelsen får oppsummeringen"
    );
    // Én gang per uke.
    let n: i64 = sqlx::query_scalar("SELECT ukeoppsummering(0, '2026-12-14')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
}

#[sqlx::test]
async fn utlop_av_avtaler_og_dokumenter(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    let kunde: Uuid =
        sqlx::query_scalar("INSERT INTO customers (organization_id, name) VALUES ($1, 'Lia borettslag') RETURNING id")
            .bind(o)
            .fetch_one(&pool)
            .await
            .unwrap();
    let sted: Uuid = sqlx::query_scalar(
        "INSERT INTO sites (organization_id, name, position) VALUES ($1, 'Lia', ST_SetSRID(ST_MakePoint(10.7, 59.9), 4326)) RETURNING id",
    )
    .bind(o)
    .fetch_one(&pool)
    .await
    .unwrap();
    // Avtale som utløper 31.12, en som utløper langt fram, og et dokument som utløper 10.01.
    for (navn, til) in [("Vinter 26/27", "2026-12-31"), ("Sommer", "2027-09-30")] {
        sqlx::query(
            "INSERT INTO agreements (organization_id, customer_id, name, valid_to) VALUES ($1, $2, $3, $4::date)",
        )
        .bind(o)
        .bind(kunde)
        .bind(navn)
        .bind(til)
        .execute(&pool)
        .await
        .unwrap();
    }
    sqlx::query(
        "INSERT INTO files (organization_id, entity, entity_id, kind, filename, content_type, size_bytes, sha256, data, valid_until)
         VALUES ($1, 'site', $2, 'dokument', 'Servicerapport heis.pdf', 'application/pdf', 4, sha256('%PDF'), '%PDF', '2027-01-10')",
    )
    .bind(o)
    .bind(sted)
    .execute(&pool)
    .await
    .unwrap();

    let n: i64 = sqlx::query_scalar("SELECT utlop_paminnelser(0, '2026-12-14')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);
    let a = push_til(&pool, admin_id).await;
    assert_eq!(a[0]["title"], "1 avtale og 1 dokument utløper snart");
    assert_eq!(
        a[0]["body"],
        "Lia borettslag: Vinter 26/27 (31.12), Servicerapport heis.pdf (10.01)."
    );
    assert!(push_til(&pool, kari).await.is_empty());
    // Ikke på nytt neste dag, men igjen hvis datoen flyttes.
    let n: i64 = sqlx::query_scalar("SELECT utlop_paminnelser(0, '2026-12-15')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 0);
    sqlx::query("UPDATE agreements SET valid_to = '2027-01-05' WHERE name = 'Vinter 26/27'")
        .execute(&pool)
        .await
        .unwrap();
    let n: i64 = sqlx::query_scalar("SELECT utlop_paminnelser(0, '2026-12-15')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);
}
