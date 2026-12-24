//! Påminnelser som sendes av seg selv: timer, uka som gikk, og avtaler og dokumenter som utløper.

mod common;

use common::{enable, member, org};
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
async fn timer_til_godkjenning(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    enable(&pool, o, &["timer", "penger"]).await;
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
    assert_eq!(a[0]["path"], "/godkjenn-timer");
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
    enable(&pool, o, &["bygg"]).await;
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
    enable(&pool, o, &["bygg"]).await;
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
    assert_eq!(a[0]["path"], format!("/?web=/kunder/{kunde}"));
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

/// En bedrift som bare brøyter, får ukesvarsel om turene, og ingenting om det som hører til de andre appene.
#[sqlx::test]
async fn bare_broyting(pool: PgPool) {
    let (o, admin_id) = org(&pool, "Troas", "admin@test.no").await;
    let kari = member(&pool, o, "kari@test.no", "Kari", "feltarbeider").await;
    enable(&pool, o, &["sesongdrift", "timer", "brannvern"]).await;
    let kjor = |sql: &'static str| sqlx::query(sql).bind(o).bind(kari).execute(&pool);
    // Oppgave over fristen, avvik på bygg, maskin som trenger service, og timer som venter.
    kjor(
        "INSERT INTO tasks (organization_id, title, assigned_to, due_date) VALUES ($1, 'Måk trapp', $2, '2026-12-01')",
    )
    .await
    .unwrap();
    kjor(
        "INSERT INTO deviations (id, organization_id, title, responsible_id, due_date, created_at)
         VALUES (gen_random_uuid(), $1, 'Knust lampe', $2, '2026-12-01', '2026-12-08')",
    )
    .await
    .unwrap();
    kjor("INSERT INTO equipment (organization_id, name, driver_id, next_service_on) VALUES ($1, 'Traktor', $2, '2026-01-01')")
        .await
        .unwrap();
    kjor(
        "INSERT INTO time_entries (organization_id, user_id, started_at, ended_at, status)
         VALUES ($1, $2, '2026-11-10 08:00+01', '2026-11-10 10:00+01', 'lagret')",
    )
    .await
    .unwrap();
    for sql in [
        "SELECT ukeoppsummering(0, '2026-12-14')",
        "SELECT maskin_paminnelser()",
        "SELECT timer_paminnelser(0, '2026-12-02')",
        "SELECT brannvern_paminnelser()",
    ] {
        let n: i64 = sqlx::query_scalar(sql).fetch_one(&pool).await.unwrap();
        assert_eq!(n, 0, "{sql}");
    }
    assert!(push_til(&pool, kari).await.is_empty());

    // Uka etter er det kjørt en tur, og sjåføren meldte et avvik.
    kjor(
        "INSERT INTO trips (id, organization_id, user_id, started_at, ended_at)
         VALUES (gen_random_uuid(), $1, $2, '2026-12-16 04:00+01', '2026-12-16 07:00+01')",
    )
    .await
    .unwrap();
    kjor(
        "WITH f AS (INSERT INTO files (organization_id, entity, entity_id, kind, filename, content_type, size_bytes, sha256, data)
                    SELECT $1, 'trip', t.id, 'bilde', 'a.jpg', 'image/jpeg', 1, sha256('a'), 'a'
                      FROM trips t WHERE t.user_id = $2 RETURNING id, entity_id)
         INSERT INTO trip_photos (file_id, organization_id, trip_id, taken_at, kind)
         SELECT id, $1, entity_id, '2026-12-16 05:00+01', 'skade' FROM f",
    )
    .await
    .unwrap();
    let n: i64 = sqlx::query_scalar("SELECT ukeoppsummering(0, '2026-12-21')")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(n, 1);
    let a = push_til(&pool, admin_id).await;
    assert_eq!(a[0]["body"], "Forrige uke: 1 tur, 1 avvik meldt fra turene.");
    assert_eq!(a[0]["path"], "/?web=/turlogg");
}
