//! Aktivitet på turen: brøyting, strøing, høvling osv.
//!
//! Sjåføren velger aktivitet når turen starter og kan bytte underveis. Hvert bytte lagres med
//! tidspunktet fra telefonen, så bytter gjort uten dekning havner riktig når de kommer fram.
//! Besøk og timer får aktiviteten som gjaldt mens bilen var på stedet.

use std::collections::HashMap;

use axum::{
    Json,
    extract::{Path, State},
};
use chrono::{DateTime, Duration, Utc};
use serde::Deserialize;
use serde_json::json;
use utoipa::ToSchema;
use uuid::Uuid;

use super::turer::{Trip, detail, load_own};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::TripActivity,
    modules::Module,
};

/// En aktivitet som begynte på et tidspunkt og varer til neste bytte.
#[derive(Debug, Clone, PartialEq)]
pub struct Span {
    pub from: DateTime<Utc>,
    pub activity: TripActivity,
}

/// Bytter på turene, sortert etter tid.
pub async fn load(tx: &mut Tx, trip_ids: &[Uuid]) -> AppResult<HashMap<Uuid, Vec<Span>>> {
    let mut out: HashMap<Uuid, Vec<Span>> = HashMap::new();
    for r in sqlx::query!(
        r#"SELECT trip_id, started_at, activity FROM trip_activities
            WHERE trip_id = ANY($1) ORDER BY trip_id, started_at"#,
        trip_ids,
    )
    .fetch_all(&mut **tx)
    .await?
    {
        out.entry(r.trip_id).or_default().push(Span {
            from: r.started_at,
            activity: TripActivity::from_db(&r.activity)?,
        });
    }
    Ok(out)
}

/// Aktiviteten som gjaldt på tidspunktet. Før første bytte gjelder den første.
pub fn at(spans: &[Span], t: DateTime<Utc>) -> Option<TripActivity> {
    spans
        .iter()
        .rev()
        .find(|s| s.from <= t)
        .or(spans.first())
        .map(|s| s.activity)
}

/// Aktivitetene som gjaldt en gang i tidsrommet, i rekkefølge og uten dubletter.
pub fn between(spans: &[Span], from: DateTime<Utc>, to: DateTime<Utc>) -> Vec<TripActivity> {
    let mut out: Vec<TripActivity> = at(spans, from).into_iter().collect();
    for s in spans.iter().filter(|s| s.from > from && s.from <= to) {
        if !out.contains(&s.activity) {
            out.push(s.activity);
        }
    }
    out
}

/// Biter kortere enn dette slås sammen med biten før (et bytte gjort i farten skal ikke gi
/// en timelinje på null minutter).
const MIN_PIECE: i64 = 60;

/// Deler et tidsrom der aktiviteten byttes. Uten bytter blir det én bit uten aktivitet.
pub fn split(
    spans: &[Span],
    start: DateTime<Utc>,
    end: DateTime<Utc>,
) -> Vec<(Option<TripActivity>, DateTime<Utc>, DateTime<Utc>)> {
    let mut cuts = vec![start];
    cuts.extend(spans.iter().map(|s| s.from).filter(|t| *t > start && *t < end));
    cuts.push(end);
    let mut out: Vec<(Option<TripActivity>, DateTime<Utc>, DateTime<Utc>)> = Vec::new();
    for w in cuts.windows(2) {
        let (a, b) = (w[0], w[1]);
        let activity = at(spans, a);
        let first_only = out.len() == 1;
        match out.last_mut() {
            // Samme aktivitet som før, eller en for kort bit: forleng forrige.
            Some(last) if last.0 == activity || (b - a).num_seconds() < MIN_PIECE => last.2 = b,
            // Første bit er for kort: den går til neste aktivitet.
            Some(last) if (last.2 - last.1).num_seconds() < MIN_PIECE && first_only => {
                *last = (activity, last.1, b);
            }
            _ => out.push((activity, a, b)),
        }
    }
    out
}

#[derive(Deserialize, ToSchema)]
pub struct SetActivity {
    pub activity: TripActivity,
    /// Når sjåføren byttet, fra telefonen. Utelatt betyr nå.
    pub at: Option<DateTime<Utc>>,
}

/// Bytt aktivitet på turen. Trygt å sende på nytt: samme tidspunkt gir samme bytte.
#[utoipa::path(post, operation_id = "tur_set_activity", path = "/api/sesongdrift/turer/{id}/aktivitet", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = SetActivity,
    responses((status = 200, body = Trip), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn set(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<SetActivity>,
) -> AppResult<Json<Trip>> {
    ctx.require_module(Module::Sesongdrift)?;
    let now = Utc::now();
    let at = input.at.unwrap_or(now);
    if at > now + Duration::minutes(10) {
        return Err(AppError::BadRequest(
            "Tidspunktet er i fremtiden. Sjekk klokka på telefonen.".into(),
        ));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let trip = load_own(&mut tx, &ctx, id).await?;
    // Et bytte før turen startet gjelder fra start.
    let at = at.max(trip.started_at);
    sqlx::query!(
        r#"INSERT INTO trip_activities (organization_id, trip_id, started_at, activity)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (trip_id, started_at) DO UPDATE SET activity = EXCLUDED.activity"#,
        ctx.org_id,
        trip.id,
        at,
        input.activity.as_str(),
    )
    .execute(&mut *tx)
    .await?;
    let after = json!({ "activity": input.activity, "at": at });
    audit::record(
        &mut tx,
        ctx.audit("trip.activity", "trip", trip.id, None::<&()>, Some(&after)),
    )
    .await?;
    let trip = detail(&mut tx, trip).await?;
    tx.commit().await?;
    Ok(Json(trip))
}

#[cfg(test)]
mod tests {
    use super::*;
    use TripActivity::*;
    use chrono::TimeZone;

    fn t(h: u32, m: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(2026, 12, 15, h, m, 0).unwrap()
    }

    fn spans() -> Vec<Span> {
        vec![
            Span {
                from: t(6, 0),
                activity: Broyting,
            },
            Span {
                from: t(7, 0),
                activity: Stroing,
            },
            Span {
                from: t(8, 0),
                activity: Broyting,
            },
        ]
    }

    #[test]
    fn aktivitet_paa_tidspunkt() {
        let s = spans();
        assert_eq!(at(&s, t(5, 50)), Some(Broyting));
        assert_eq!(at(&s, t(7, 0)), Some(Stroing));
        assert_eq!(at(&s, t(7, 59)), Some(Stroing));
        assert_eq!(at(&[], t(7, 0)), None);
    }

    #[test]
    fn aktiviteter_i_tidsrom() {
        let s = spans();
        assert_eq!(between(&s, t(6, 30), t(6, 50)), vec![Broyting]);
        assert_eq!(between(&s, t(6, 50), t(7, 10)), vec![Broyting, Stroing]);
        assert_eq!(between(&s, t(7, 30), t(8, 30)), vec![Stroing, Broyting]);
        assert_eq!(between(&s, t(6, 0), t(9, 0)), vec![Broyting, Stroing]);
    }

    #[test]
    fn deler_ved_bytte() {
        let s = spans();
        assert_eq!(
            split(&s, t(6, 30), t(7, 30)),
            vec![(Some(Broyting), t(6, 30), t(7, 0)), (Some(Stroing), t(7, 0), t(7, 30))]
        );
        assert_eq!(split(&[], t(6, 30), t(7, 30)), vec![(None, t(6, 30), t(7, 30))]);
    }

    #[test]
    fn korte_biter_slaas_sammen() {
        let s = vec![
            Span {
                from: t(6, 0),
                activity: Broyting,
            },
            Span {
                from: Utc.with_ymd_and_hms(2026, 12, 15, 6, 20, 30).unwrap(),
                activity: Stroing,
            },
            Span {
                from: t(6, 21),
                activity: Broyting,
            },
        ];
        // Strøing i 30 sekunder blir ikke en egen linje.
        assert_eq!(split(&s, t(6, 0), t(6, 40)), vec![(Some(Broyting), t(6, 0), t(6, 40))]);
        // Bytte rett etter starten av tidsrommet: hele biten får den nye aktiviteten.
        let s = vec![
            Span {
                from: t(6, 0),
                activity: Broyting,
            },
            Span {
                from: Utc.with_ymd_and_hms(2026, 12, 15, 6, 30, 20).unwrap(),
                activity: Stroing,
            },
        ];
        assert_eq!(split(&s, t(6, 30), t(6, 50)), vec![(Some(Stroing), t(6, 30), t(6, 50))]);
    }
}
