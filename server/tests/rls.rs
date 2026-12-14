//! Vakt for kundeskillet i databasen: hver tabell med `organization_id` skal ha radnivåsikkerhet
//! med minst én policy, og app-rollen skal ikke kunne gå forbi den. Ny tabell som glemmer det, faller her.

use sqlx::PgPool;

/// Tabeller med organization_id som bevisst ikke har RLS. Begrunn hver.
const UNNTAK: &[&str] = &[
    // Jobbkøen er systemets egen: arbeideren leser alle organisasjoners jobber, og ingen rute gir
    // kundene innsyn i den (bare plattform-admin ser tall i driftsstatus).
    "jobs",
];

#[sqlx::test]
async fn alle_kundetabeller_har_rls(pool: PgPool) {
    let rader: Vec<(String, bool, i64)> = sqlx::query_as(
        r#"SELECT c.relname::text, c.relrowsecurity,
                  (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid)
             FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r'
              AND EXISTS (SELECT 1 FROM pg_attribute a
                           WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped)
            ORDER BY 1"#,
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert!(rader.len() > 20, "fant bare {} tabeller", rader.len());
    let mangler: Vec<String> = rader
        .iter()
        .filter(|(navn, rls, policyer)| !UNNTAK.contains(&navn.as_str()) && (!rls || *policyer == 0))
        .map(|(navn, rls, policyer)| format!("{navn} (rls={rls}, policyer={policyer})"))
        .collect();
    assert!(
        mangler.is_empty(),
        "Tabeller med organization_id uten RLS og policy:\n{}",
        mangler.join("\n")
    );

    let bypass: bool =
        sqlx::query_scalar("SELECT rolbypassrls OR rolsuper FROM pg_roles WHERE rolname = 'spjelkdrift_app'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(!bypass, "spjelkdrift_app må ikke kunne gå forbi RLS");
}
