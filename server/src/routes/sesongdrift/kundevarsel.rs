//! Varsel til kunden når stedet er brøytet. Slås på per kunde (`customers.notify_visits`), av bedriften
//! eller av kunden selv på kundesiden. Går når føreren markerer stedet ferdig, eller når turen avsluttes
//! for steder bilen har vært innom. Push til kundens brukere, e-post til dem og til kundens e-postadresse
//! (når e-post er satt opp). Hvert besøk varsles høyst én gang.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::{
    db::Tx,
    epost,
    error::AppResult,
    push,
    routes::{feilmelding::looks_like_email, sesongdrift::signering::oslo_offset},
};

fn klokke(t: DateTime<Utc>) -> String {
    t.with_timezone(&oslo_offset(t)).format("%H.%M").to_string()
}

/// «Lia p-plass» / «Lia p-plass og Lia vei» / «A, B og C».
fn liste(navn: &[String]) -> String {
    match navn {
        [] => String::new(),
        [en] => en.clone(),
        [forste @ .., siste] => format!("{} og {siste}", forste.join(", ")),
    }
}

/// Kundens e-postadresse, stedene og når siste ble ferdig.
type Kundebesok = (Option<String>, Vec<String>, DateTime<Utc>);

/// Varsler kundene for ferdige besøk på turen. Med `site_id` bare for det stedet.
pub(crate) async fn visits_done(tx: &mut Tx, org_id: Uuid, trip_id: Uuid, site_id: Option<Uuid>) -> AppResult<()> {
    let rows = sqlx::query!(
        r#"UPDATE site_visits v SET notified_at = now()
             FROM sites s JOIN customers c ON c.id = s.customer_id
            WHERE v.trip_id = $1 AND s.id = v.site_id
              AND ($2::uuid IS NULL OR v.site_id = $2)
              AND v.notified_at IS NULL AND c.notify_visits AND c.archived_at IS NULL
              AND (v.status = 'ferdig' OR (v.status IS NULL AND v.left_at IS NOT NULL))
        RETURNING c.id AS customer_id, c.email, s.name AS site_name,
                  COALESCE(v.status_at, v.left_at) AS "done_at!""#,
        trip_id,
        site_id,
    )
    .fetch_all(&mut **tx)
    .await?;
    if rows.is_empty() {
        return Ok(());
    }
    let org_name = sqlx::query_scalar!("SELECT name FROM organizations WHERE id = $1", org_id)
        .fetch_one(&mut **tx)
        .await?;
    let mut per_kunde: BTreeMap<Uuid, Kundebesok> = BTreeMap::new();
    for r in rows {
        let e = per_kunde.entry(r.customer_id).or_insert((r.email, vec![], r.done_at));
        e.1.push(r.site_name);
        e.2 = e.2.max(r.done_at);
    }
    for (customer_id, (kunde_epost, mut steder, done_at)) in per_kunde {
        steder.sort();
        let steder = liste(&steder);
        let brukere = sqlx::query!(
            r#"SELECT u.id, u.email::text AS "email!" FROM memberships m JOIN users u ON u.id = m.user_id
                WHERE m.organization_id = $1 AND m.role = 'kunde' AND m.customer_id = $2
                  AND u.disabled_at IS NULL"#,
            org_id,
            customer_id,
        )
        .fetch_all(&mut **tx)
        .await?;
        let tekst = format!("{steder} er brøytet (ferdig kl. {}).", klokke(done_at));
        push::enqueue(
            tx,
            org_id,
            &push::Push {
                user_ids: brukere.iter().map(|b| b.id).collect(),
                title: format!("Brøytet av {org_name}"),
                body: tekst.clone(),
                path: Some("/kunde".into()),
            },
        )
        .await?;
        if !epost::enabled() {
            continue;
        }
        let mut til: BTreeSet<String> = brukere.into_iter().map(|b| b.email.to_lowercase()).collect();
        if let Some(e) = kunde_epost.filter(|e| looks_like_email(e)) {
            til.insert(e.trim().to_lowercase());
        }
        let lenke = epost::link("/kundeside")
            .map(|l| format!("\n\nSe kundesiden: {l}"))
            .unwrap_or_default();
        for to in til {
            epost::enqueue(
                tx,
                Some(org_id),
                &epost::Epost {
                    to,
                    subject: format!("Brøytet: {steder}"),
                    body: format!(
                        "{tekst}{lenke}\n\nDu får dette fordi varsel om brøyting er slått på. Vil du ikke ha det, \
                         slå det av på kundesiden eller si fra til {org_name}.\n"
                    ),
                    from_name: Some(org_name.clone()),
                },
            )
            .await?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn liste() {
        let s = |v: &[&str]| super::liste(&v.iter().map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(s(&["A"]), "A");
        assert_eq!(s(&["A", "B"]), "A og B");
        assert_eq!(s(&["A", "B", "C"]), "A, B og C");
    }
}
