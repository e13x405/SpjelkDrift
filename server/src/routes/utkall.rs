//! Utkall (modulen «sesongdrift»): driftsleder kaller ut sjåførene på rutene som skal kjøres. Hver sjåfør får
//! push og svarer når han er klar, eller at han ikke kan. Lederen ser rute for rute hvem som kommer, og kan gi
//! en rute til en annen. Serveren purrer den som ikke svarer, og sier fra til lederen hvis det ikke hjelper.

use axum::{
    Json,
    extract::{Path, Query, State},
};
use chrono::{DateTime, Duration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgPool;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::{self, Tx},
    error::{AppError, AppResult, ErrorBody},
    kinds::TripActivity,
    modules::Module,
    push,
    routes::sesongdrift::signering::{oslo_offset, oslo_today},
};

pub const JOB_KIND: &str = "utkall_purring";
/// Så lenge venter vi på svar før vi purrer, og like lenge til før lederen får beskjed.
const REMIND_MIN: i32 = 5;
/// Skal det ikke kjøres før om en god stund, haster det ikke like mye med svaret.
const REMIND_LATER_MIN: i32 = 30;
const SOON_HOURS: i64 = 2;
/// Så lenge etter start gjelder utkallet. Deretter er natta over, enten alle svarte eller ikke.
pub const VALID_HOURS: i64 = 12;

#[derive(Serialize, Deserialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum CalloutAnswer {
    Venter,
    Ja,
    Nei,
}

impl CalloutAnswer {
    fn parse(s: &str) -> Self {
        match s {
            "ja" => Self::Ja,
            "nei" => Self::Nei,
            _ => Self::Venter,
        }
    }
    fn key(self) -> &'static str {
        match self {
            Self::Venter => "venter",
            Self::Ja => "ja",
            Self::Nei => "nei",
        }
    }
}

/// Turen som ble kjørt etter utkallet.
#[derive(Serialize, ToSchema, Clone)]
pub struct CalloutTrip {
    pub id: Uuid,
    pub user_id: Uuid,
    pub user_name: String,
    pub started_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
}

#[derive(Serialize, ToSchema)]
pub struct CalloutReply {
    pub user_id: Uuid,
    pub name: String,
    pub answer: CalloutAnswer,
    pub answered_at: Option<DateTime<Utc>>,
    /// Når sjåføren sier at han er klar til å kjøre.
    pub ready_at: Option<DateTime<Utc>>,
    /// Når sjåføren først så utkallet i appen.
    pub seen_at: Option<DateTime<Utc>>,
    /// Når sjåføren sist ble spurt.
    pub asked_at: DateTime<Utc>,
    /// Når serveren purret, hvis den har gjort det.
    pub reminded_at: Option<DateTime<Utc>>,
    /// Sjåføren har en telefon som tar imot varsler. Uten den ses utkallet først når appen åpnes.
    pub can_notify: bool,
    pub trip: Option<CalloutTrip>,
}

#[derive(Serialize, ToSchema)]
pub struct CalloutRoute {
    pub route_id: Uuid,
    pub name: String,
    pub site_count: i64,
    /// Den som er spurt om å kjøre ruten.
    pub user_id: Option<Uuid>,
    pub user_name: Option<String>,
    pub trip: Option<CalloutTrip>,
}

#[derive(Serialize, ToSchema)]
pub struct Callout {
    pub id: Uuid,
    /// Hva det gjelder i én linje, for eksempel «Brøyting nå» eller «Strøing fra kl. 04.00».
    pub title: String,
    /// Beskjeden fra lederen, ellers det samme som `title`.
    pub message: String,
    /// Beskjeden fra lederen, hvis det er skrevet en.
    pub note: Option<String>,
    pub activity: TripActivity,
    /// Når arbeidet skal starte. Tom: med en gang.
    pub start_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub created_by_name: Option<String>,
    pub cancelled_at: Option<DateTime<Utc>>,
    /// Utkallet pågår: det er ikke avlyst eller for gammelt, og ikke alle er ferdige med å kjøre.
    pub active: bool,
    /// Den første ruten i `routes`. For sjåføren er det hans egen.
    pub route_id: Option<Uuid>,
    pub route_name: Option<String>,
    /// Rutene som skal kjøres. Ledere ser alle, sjåføren bare sine egne.
    pub routes: Vec<CalloutRoute>,
    pub site_names: Vec<String>,
    /// Ledere ser alle svarene, sjåføren bare sitt eget.
    pub answers: Vec<CalloutReply>,
}

#[derive(Deserialize, ToSchema)]
pub struct NewCalloutRoute {
    pub route_id: Uuid,
    pub user_id: Uuid,
}

#[derive(Deserialize, ToSchema)]
pub struct NewCallout {
    /// Lages av klienten, så samme utkall sendt to ganger bare gir én push.
    pub id: Uuid,
    /// Valgfri beskjed til sjåførene.
    #[serde(default)]
    pub message: String,
    /// Rutene som skal kjøres, med sjåføren som spørres. Er det en annen enn den som er satt opp, blir det et
    /// bytte for den dagen.
    #[serde(default)]
    pub routes: Vec<NewCalloutRoute>,
    /// Sjåfører som kalles ut uten en bestemt rute.
    #[serde(default)]
    pub user_ids: Vec<Uuid>,
    #[serde(default)]
    pub site_ids: Vec<Uuid>,
    pub route_id: Option<Uuid>,
    /// Standard: brøyting.
    pub activity: Option<TripActivity>,
    /// Når arbeidet skal starte. Tom: nå.
    pub start_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize, ToSchema)]
pub struct AnswerInput {
    pub answer: CalloutAnswer,
    /// Når sjåføren er klar til å kjøre. Et klokkeslett og ikke minutter, for svaret kan ha ligget i køen.
    pub ready_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize, ToSchema)]
pub struct CalloutDriverInput {
    pub user_id: Uuid,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Fra og med dato (norsk tid). Standard: i går.
    pub fra: Option<NaiveDate>,
    /// Til og med dato (norsk tid).
    pub til: Option<NaiveDate>,
}

fn clock(t: DateTime<Utc>) -> String {
    t.with_timezone(&oslo_offset(t)).format("%H.%M").to_string()
}

/// «Brøyting nå», «Brøyting fra kl. 04.00» eller «Brøyting fra 24.12. kl. 04.00» når det ikke er samme dag.
fn headline(activity: TripActivity, created_at: DateTime<Utc>, start_at: Option<DateTime<Utc>>) -> String {
    let label = activity.label();
    let mut chars = label.chars();
    let what: String = chars
        .next()
        .into_iter()
        .flat_map(char::to_uppercase)
        .chain(chars)
        .collect();
    let Some(start) = start_at else {
        return format!("{what} nå");
    };
    let day = |t: DateTime<Utc>| t.with_timezone(&oslo_offset(t)).date_naive();
    if day(start) == day(created_at) {
        format!("{what} fra kl. {}", clock(start))
    } else {
        format!("{what} fra {} kl. {}", day(start).format("%d.%m."), clock(start))
    }
}

fn first_name(name: &str) -> &str {
    name.split_whitespace().next().unwrap_or(name)
}

/// «Rute Nord», «Rute Nord og Rute Sør» eller «Rute Nord, Rute Sør og Rute Vest».
fn join_names(names: &[String]) -> String {
    match names {
        [] => String::new(),
        [one] => one.clone(),
        [first @ .., last] => format!("{} og {last}", first.join(", ")),
    }
}

async fn fetch(
    tx: &mut Tx,
    id: Option<Uuid>,
    only_user: Option<Uuid>,
    fra: Option<NaiveDate>,
    til: Option<NaiveDate>,
) -> AppResult<Vec<Callout>> {
    let rows = sqlx::query!(
        r#"SELECT c.id, c.message, c.activity, c.start_at, c.cancelled_at, c.created_at,
                  u.name AS "created_by_name?", c.route_id, r.name AS "route_name?",
                  ARRAY(SELECT s.name FROM sites s WHERE s.id = ANY(c.site_ids) ORDER BY s.name) AS "site_names!"
             FROM callouts c
             LEFT JOIN users u ON u.id = c.created_by
             LEFT JOIN routes r ON r.id = c.route_id
            WHERE ($1::uuid IS NULL OR c.id = $1)
              AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM callout_answers a WHERE a.callout_id = c.id AND a.user_id = $2))
              -- Et avlyst utkall skal ikke dukke opp hos sjåføren, men varselet om det kan åpnes.
              AND ($1::uuid IS NOT NULL OR $2::uuid IS NULL OR c.cancelled_at IS NULL)
              AND ($3::date IS NULL OR (c.created_at AT TIME ZONE 'Europe/Oslo')::date >= $3)
              AND ($4::date IS NULL OR (c.created_at AT TIME ZONE 'Europe/Oslo')::date <= $4)
            ORDER BY c.created_at DESC
            LIMIT 200"#,
        id,
        only_user,
        fra,
        til,
    )
    .fetch_all(&mut **tx)
    .await?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.id).collect();
    let answers = sqlx::query!(
        r#"SELECT a.callout_id, a.user_id, u.name, a.answer, a.answered_at, a.ready_at, a.seen_at, a.asked_at, a.reminded_at,
                  EXISTS (SELECT 1 FROM push_tokens p WHERE p.user_id = a.user_id) AS "can_notify!",
                  t.id AS "trip_id?", t.started_at AS "trip_started?", t.ended_at AS "trip_ended?"
             FROM callout_answers a
             JOIN callouts c ON c.id = a.callout_id
             JOIN users u ON u.id = a.user_id
             LEFT JOIN LATERAL (
                 SELECT t.id, t.started_at, t.ended_at FROM trips t
                  WHERE t.user_id = a.user_id
                    AND (t.ended_at IS NULL OR t.ended_at > c.created_at)
                    AND t.started_at > c.created_at - make_interval(hours => $3)
                    AND t.started_at < GREATEST(c.created_at, c.start_at) + make_interval(hours => $3)
                  ORDER BY t.started_at DESC LIMIT 1) t ON true
            WHERE a.callout_id = ANY($1) AND ($2::uuid IS NULL OR a.user_id = $2)
            ORDER BY u.name"#,
        &ids,
        only_user,
        VALID_HOURS as i32,
    )
    .fetch_all(&mut **tx)
    .await?;
    let routes = sqlx::query!(
        r#"SELECT cr.callout_id, cr.route_id, r.name, cr.user_id, u.name AS "user_name?",
                  (SELECT count(*) FROM route_sites rs
                     JOIN sites s ON s.id = rs.site_id
                     LEFT JOIN customers k ON k.id = s.customer_id
                    WHERE rs.route_id = r.id AND work_includes(site_work(s.work, k.work), c.activity)) AS "site_count!",
                  t.id AS "trip_id?", t.user_id AS "trip_user_id?", t.user_name AS "trip_user_name?",
                  t.started_at AS "trip_started?", t.ended_at AS "trip_ended?"
             FROM callout_routes cr
             JOIN callouts c ON c.id = cr.callout_id
             JOIN routes r ON r.id = cr.route_id
             LEFT JOIN users u ON u.id = cr.user_id
             -- Ruten er kjørt av den som startet på den, også om det var en annen enn den som ble spurt. En sjåfør
             -- som kjører uten å ha valgt rute, er trolig på den han ble kalt ut til.
             LEFT JOIN LATERAL (
                 SELECT t.id, t.user_id, tu.name AS user_name, t.started_at, t.ended_at
                   FROM trips t JOIN users tu ON tu.id = t.user_id
                  WHERE (t.route_id = cr.route_id OR (t.route_id IS NULL AND t.user_id = cr.user_id))
                    AND (t.ended_at IS NULL OR t.ended_at > c.created_at)
                    AND t.started_at > c.created_at - make_interval(hours => $3)
                    AND t.started_at < GREATEST(c.created_at, c.start_at) + make_interval(hours => $3)
                  ORDER BY (t.route_id IS NOT NULL) DESC, (t.ended_at IS NULL) DESC, t.started_at DESC LIMIT 1) t ON true
            WHERE cr.callout_id = ANY($1) AND ($2::uuid IS NULL OR cr.user_id = $2)
            ORDER BY r.name"#,
        &ids,
        only_user,
        VALID_HOURS as i32,
    )
    .fetch_all(&mut **tx)
    .await?;

    let now = Utc::now();
    rows.into_iter()
        .map(|r| {
            let activity = TripActivity::from_db(&r.activity)?;
            let title = headline(activity, r.created_at, r.start_at);
            let note = Some(r.message).filter(|m| !m.is_empty());
            let answers: Vec<CalloutReply> = answers
                .iter()
                .filter(|a| a.callout_id == r.id)
                .map(|a| CalloutReply {
                    user_id: a.user_id,
                    name: a.name.clone(),
                    answer: CalloutAnswer::parse(&a.answer),
                    answered_at: a.answered_at,
                    ready_at: a.ready_at,
                    seen_at: a.seen_at,
                    asked_at: a.asked_at,
                    reminded_at: a.reminded_at,
                    can_notify: a.can_notify,
                    trip: a.trip_id.zip(a.trip_started).map(|(id, started_at)| CalloutTrip {
                        id,
                        user_id: a.user_id,
                        user_name: a.name.clone(),
                        started_at,
                        ended_at: a.trip_ended,
                    }),
                })
                .collect();
            let routes: Vec<CalloutRoute> = routes
                .iter()
                .filter(|x| x.callout_id == r.id)
                .map(|x| CalloutRoute {
                    route_id: x.route_id,
                    name: x.name.clone(),
                    site_count: x.site_count,
                    user_id: x.user_id,
                    user_name: x.user_name.clone(),
                    trip: x
                        .trip_id
                        .zip(x.trip_user_id)
                        .zip(x.trip_started)
                        .map(|((id, user_id), started_at)| CalloutTrip {
                            id,
                            user_id,
                            user_name: x.trip_user_name.clone().unwrap_or_default(),
                            started_at,
                            ended_at: x.trip_ended,
                        }),
                })
                .collect();
            let finished = |t: &Option<CalloutTrip>| t.as_ref().is_some_and(|t| t.ended_at.is_some());
            let has_route = |user: Uuid| routes.iter().any(|x| x.user_id == Some(user));
            let done = routes.iter().all(|x| finished(&x.trip))
                && answers
                    .iter()
                    .filter(|a| !has_route(a.user_id))
                    .all(|a| a.answer == CalloutAnswer::Nei || finished(&a.trip));
            let valid_until = r.start_at.unwrap_or(r.created_at).max(r.created_at) + Duration::hours(VALID_HOURS);
            let first = routes.first().map(|x| (x.route_id, x.name.clone()));
            Ok(Callout {
                id: r.id,
                message: note.clone().unwrap_or_else(|| title.clone()),
                title,
                note,
                activity,
                start_at: r.start_at,
                created_at: r.created_at,
                created_by_name: r.created_by_name,
                cancelled_at: r.cancelled_at,
                active: r.cancelled_at.is_none() && now < valid_until && !done,
                route_id: first.as_ref().map(|f| f.0).or(r.route_id),
                route_name: first.map(|f| f.1).or(r.route_name),
                routes,
                site_names: r.site_names,
                answers,
            })
        })
        .collect()
}

async fn fetch_one(tx: &mut Tx, ctx: &OrgContext, id: Uuid) -> AppResult<Callout> {
    let only = (!ctx.role.can_manage()).then_some(ctx.user.id);
    fetch(tx, Some(id), only, None, None)
        .await?
        .pop()
        .ok_or(AppError::NotFound)
}

/// Låser utkallet, så bytte, svar og purring ikke går i beina på hverandre. Et avlyst utkall kan ikke endres.
async fn lock_open(tx: &mut Tx, id: Uuid) -> AppResult<()> {
    let cancelled = sqlx::query_scalar!(
        r#"SELECT cancelled_at IS NOT NULL AS "c!" FROM callouts WHERE id = $1 FOR UPDATE"#,
        id
    )
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(AppError::NotFound)?;
    if cancelled {
        return Err(AppError::Conflict("Utkallet er avlyst".into()));
    }
    Ok(())
}

/// Bare ansatte og innleide som kan kjøre tur.
async fn check_drivers(tx: &mut Tx, org_id: Uuid, users: &[Uuid]) -> AppResult<()> {
    let ok = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.organization_id = $1 AND m.user_id = ANY($2) AND u.disabled_at IS NULL
              AND m.role IN ('administrator', 'driftsleder', 'feltarbeider', 'leverandor')"#,
        org_id,
        users,
    )
    .fetch_one(&mut **tx)
    .await?;
    if ok != users.len() as i64 {
        return Err(AppError::BadRequest("Noen av mottakerne kan ikke kalles ut".into()));
    }
    Ok(())
}

/// Setter sjåføren på ruten den dagen utkallet gjelder, når det er en annen enn den som er satt opp. Maskinen
/// følger ruten. Slik viser appen og Hjem samme sjåfør som utkallet.
async fn assign(
    tx: &mut Tx,
    ctx: &OrgContext,
    route_id: Uuid,
    user_id: Uuid,
    start_at: Option<DateTime<Utc>>,
) -> AppResult<()> {
    let at = start_at.unwrap_or_else(Utc::now);
    let night = at.with_timezone(&oslo_offset(at)).date_naive();
    let changed = sqlx::query_scalar!(
        r#"INSERT INTO route_nights (organization_id, route_id, night, user_id, equipment_id)
           SELECT $1, r.id, $3, $4, CASE WHEN n.route_id IS NULL THEN r.default_equipment_id ELSE n.equipment_id END
             FROM routes r LEFT JOIN route_nights n ON n.route_id = r.id AND n.night = $3
            WHERE r.id = $2
              AND CASE WHEN n.route_id IS NULL THEN r.default_user_id ELSE n.user_id END IS DISTINCT FROM $4
           ON CONFLICT (route_id, night) DO UPDATE SET user_id = excluded.user_id
           RETURNING route_id"#,
        ctx.org_id,
        route_id,
        night,
        user_id,
    )
    .fetch_optional(&mut **tx)
    .await?;
    if changed.is_some() {
        let after = json!({ "date": night, "user_id": user_id, "reason": "utkall" });
        audit::record(
            tx,
            ctx.audit("route.night_set", "route", route_id, None::<&()>, Some(&after)),
        )
        .await?;
    }
    Ok(())
}

/// «Er du klar?» til én sjåfør, med rutene han er spurt om.
async fn ask(tx: &mut Tx, org_id: Uuid, c: &Callout, user_id: Uuid, prefix: &str) -> AppResult<()> {
    let mine: Vec<&CalloutRoute> = c.routes.iter().filter(|r| r.user_id == Some(user_id)).collect();
    let names: Vec<String> = mine.iter().map(|r| r.name.clone()).collect();
    let title = match (names.is_empty(), &c.route_name) {
        (false, _) => format!("{prefix}: {}", join_names(&names)),
        (true, Some(r)) if c.routes.is_empty() => format!("{prefix}: {r}"),
        _ => prefix.to_string(),
    };
    push::enqueue_urgent(
        tx,
        org_id,
        &push::Push {
            user_ids: vec![user_id],
            title,
            body: match &c.note {
                Some(n) => format!("{}. {n}", c.title),
                None => c.title.clone(),
            },
            path: Some(format!("/utkall/{}", c.id)),
        },
    )
    .await?;
    Ok(())
}

fn wait_minutes(start_at: Option<DateTime<Utc>>, now: DateTime<Utc>) -> i32 {
    match start_at {
        Some(s) if s > now + Duration::hours(SOON_HOURS) => REMIND_LATER_MIN,
        _ => REMIND_MIN,
    }
}

async fn schedule_reminder(tx: &mut Tx, org_id: Uuid, id: Uuid, minutes: i32) -> AppResult<()> {
    sqlx::query!(
        r#"INSERT INTO jobs (organization_id, kind, payload, run_at)
           VALUES ($1, $2, $3, now() + make_interval(mins => $4, secs => 1))"#,
        org_id,
        JOB_KIND,
        json!({ "org_id": org_id, "callout_id": id }),
        minutes,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// Den som sendte utkallet, eller alle lederne hvis kontoen er borte.
async fn sender(tx: &mut Tx, org_id: Uuid, id: Uuid) -> AppResult<Vec<Uuid>> {
    let by = sqlx::query_scalar!(
        r#"SELECT u.id FROM callouts c JOIN users u ON u.id = c.created_by
            WHERE c.id = $1 AND u.disabled_at IS NULL"#,
        id
    )
    .fetch_optional(&mut **tx)
    .await?;
    Ok(match by {
        Some(u) => vec![u],
        None => push::managers(tx, org_id, None).await?,
    })
}

/// Utkall i perioden. Ledere ser alle, andre bare de de er kalt ut i.
#[utoipa::path(get, operation_id = "utkall_list", path = "/api/utkall", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Callout]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Callout>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_staff()?;
    let fra = Some(q.fra.unwrap_or_else(|| oslo_today() - chrono::Days::new(1)));
    let only = (!ctx.role.can_manage()).then_some(ctx.user.id);
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, only, fra, q.til).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Ett utkall. Sjåføren ser bare sine egne, også når det er avlyst.
#[utoipa::path(get, operation_id = "utkall_get", path = "/api/utkall/{id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = Callout), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<Json<Callout>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let one = fetch_one(&mut tx, &ctx, id).await?;
    tx.commit().await?;
    Ok(Json(one))
}

/// Send et utkall. Hver sjåfør får push med sin rute, og svarer ja eller nei.
#[utoipa::path(post, operation_id = "utkall_create", path = "/api/utkall", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = NewCallout,
    responses((status = 200, body = Callout), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<NewCallout>,
) -> AppResult<Json<Callout>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let message = input.message.trim().to_string();
    if message.chars().count() > 500 {
        return Err(AppError::BadRequest("Skriv en melding på høyst 500 tegn".into()));
    }
    let now = Utc::now();
    // Et klokkeslett som nettopp har passert, er «nå».
    let start_at = input.start_at.filter(|s| *s > now);
    if start_at.is_some_and(|s| s > now + Duration::days(7)) {
        return Err(AppError::BadRequest("Du kan kalle ut høyst en uke fram i tid".into()));
    }
    let mut routes: Vec<(Uuid, Uuid)> = input.routes.iter().map(|r| (r.route_id, r.user_id)).collect();
    // Appen fra før utkall per rute sender én rute og en liste med folk.
    if let (true, Some(r), [u]) = (routes.is_empty(), input.route_id, input.user_ids.as_slice()) {
        routes.push((r, *u));
    }
    let mut seen = std::collections::HashSet::new();
    if !routes.iter().all(|(r, _)| seen.insert(*r)) {
        return Err(AppError::BadRequest("En rute kan bare ha én sjåfør i utkallet".into()));
    }
    let mut users: Vec<Uuid> = input.user_ids.clone();
    users.extend(routes.iter().map(|(_, u)| *u));
    users.sort();
    users.dedup();
    if users.is_empty() || users.len() > 200 {
        return Err(AppError::BadRequest("Velg hvem som skal kalles ut".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    check_drivers(&mut tx, ctx.org_id, &users).await?;
    if !input.site_ids.is_empty() {
        let n = sqlx::query_scalar!(
            r#"SELECT count(*) AS "n!" FROM sites WHERE id = ANY($1)"#,
            &input.site_ids
        )
        .fetch_one(&mut *tx)
        .await?;
        if n != input.site_ids.len() as i64 {
            return Err(AppError::BadRequest("Fant ikke alle stedene".into()));
        }
    }
    let mut route_ids: Vec<Uuid> = routes.iter().map(|(r, _)| *r).chain(input.route_id).collect();
    route_ids.sort();
    route_ids.dedup();
    let n = sqlx::query_scalar!(
        r#"SELECT count(*) AS "n!" FROM routes WHERE id = ANY($1) AND archived_at IS NULL"#,
        &route_ids
    )
    .fetch_one(&mut *tx)
    .await?;
    if n != route_ids.len() as i64 {
        return Err(AppError::BadRequest("Fant ikke ruten".into()));
    }
    let ny = sqlx::query_scalar!(
        r#"INSERT INTO callouts (id, organization_id, message, route_id, site_ids, created_by, activity, start_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING RETURNING id"#,
        input.id,
        ctx.org_id,
        message,
        input.route_id,
        &input.site_ids,
        ctx.user.id,
        input.activity.unwrap_or(TripActivity::Broyting).as_str(),
        start_at,
    )
    .fetch_optional(&mut *tx)
    .await?;
    if ny.is_none() {
        let existing = fetch_one(&mut tx, &ctx, input.id).await?;
        tx.commit().await?;
        return Ok(Json(existing));
    }
    sqlx::query!(
        "INSERT INTO callout_answers (callout_id, organization_id, user_id) SELECT $1, $2, unnest($3::uuid[])",
        input.id,
        ctx.org_id,
        &users,
    )
    .execute(&mut *tx)
    .await?;
    for (route_id, user_id) in &routes {
        sqlx::query!(
            "INSERT INTO callout_routes (callout_id, organization_id, route_id, user_id) VALUES ($1, $2, $3, $4)",
            input.id,
            ctx.org_id,
            route_id,
            user_id,
        )
        .execute(&mut *tx)
        .await?;
        assign(&mut tx, &ctx, *route_id, *user_id, start_at).await?;
    }
    let created = fetch_one(&mut tx, &ctx, input.id).await?;
    for user in &users {
        ask(&mut tx, ctx.org_id, &created, *user, "Utkall").await?;
    }
    schedule_reminder(&mut tx, ctx.org_id, input.id, wait_minutes(start_at, now)).await?;
    audit::record(
        &mut tx,
        ctx.audit("callout.create", "callout", input.id, None::<&()>, Some(&created)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

/// Svar på et utkall: ja, med når du er klar, eller nei. Kan endres. Lederen får push med en gang når noen ikke
/// kan, og ellers når alle har svart.
#[utoipa::path(post, operation_id = "utkall_answer", path = "/api/utkall/{id}/svar", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = AnswerInput,
    responses((status = 200, body = Callout), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody),
              (status = 409, body = ErrorBody)))]
pub async fn answer(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<AnswerInput>,
) -> AppResult<Json<Callout>> {
    ctx.require_module(Module::Sesongdrift)?;
    if input.answer == CalloutAnswer::Venter {
        return Err(AppError::BadRequest("Svar ja eller nei".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    lock_open(&mut tx, id).await?;
    let before = sqlx::query!(
        "SELECT answer, ready_at FROM callout_answers WHERE callout_id = $1 AND user_id = $2",
        id,
        ctx.user.id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    // En klokke som går feil på telefonen, skal ikke stoppe svaret.
    let now = Utc::now();
    let ready_at = input.ready_at.filter(|t| {
        input.answer == CalloutAnswer::Ja && *t > now - Duration::hours(12) && *t < now + Duration::days(8)
    });
    if before.answer != input.answer.key() || (ready_at.is_some() && ready_at != before.ready_at) {
        sqlx::query!(
            r#"UPDATE callout_answers SET answer = $3, answered_at = now(), ready_at = $4, seen_at = COALESCE(seen_at, now())
                WHERE callout_id = $1 AND user_id = $2"#,
            id,
            ctx.user.id,
            input.answer.key(),
            ready_at,
        )
        .execute(&mut *tx)
        .await?;
        let all = fetch(&mut tx, Some(id), None, None, None)
            .await?
            .pop()
            .ok_or(AppError::NotFound)?;
        if let Some(body) = news(&all, ctx.user.id, &ctx.user.name, input.answer, ready_at) {
            let to: Vec<Uuid> = sender(&mut tx, ctx.org_id, id)
                .await?
                .into_iter()
                .filter(|u| *u != ctx.user.id)
                .collect();
            let push = push::Push {
                user_ids: to,
                title: "Svar på utkall".into(),
                body,
                path: Some(format!("/utkall/{id}")),
            };
            if input.answer == CalloutAnswer::Nei {
                push::enqueue_urgent(&mut tx, ctx.org_id, &push).await?;
            } else {
                push::enqueue(&mut tx, ctx.org_id, &push).await?;
            }
        }
        audit::record(
            &mut tx,
            ctx.audit(
                "callout.answer",
                "callout",
                id,
                Some(&json!({ "answer": before.answer, "ready_at": before.ready_at })),
                Some(&json!({ "answer": input.answer.key(), "ready_at": ready_at })),
            ),
        )
        .await?;
    }
    let after = fetch_one(&mut tx, &ctx, id).await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Det lederen må vite om svaret. Et ja mens andre ennå ikke har svart, er ikke noe å vekke noen for.
fn news(
    c: &Callout,
    user_id: Uuid,
    name: &str,
    answer: CalloutAnswer,
    ready_at: Option<DateTime<Utc>>,
) -> Option<String> {
    if answer == CalloutAnswer::Nei {
        let names: Vec<String> = c
            .routes
            .iter()
            .filter(|r| r.user_id == Some(user_id) && r.trip.is_none())
            .map(|r| r.name.clone())
            .collect();
        return Some(if names.is_empty() {
            format!("{name} kan ikke")
        } else {
            format!("{name} kan ikke. {} mangler sjåfør.", join_names(&names))
        });
    }
    if c.answers
        .iter()
        .any(|a| a.answer == CalloutAnswer::Venter && a.trip.is_none())
    {
        return None;
    }
    let coming = c.answers.iter().filter(|a| a.answer == CalloutAnswer::Ja).count();
    Some(if c.answers.len() == 1 {
        match ready_at {
            Some(t) => format!("{name} er klar kl. {}", clock(t)),
            None => format!("{name} kommer"),
        }
    } else if coming == c.answers.len() {
        format!("Alle {coming} kommer")
    } else {
        format!("Alle har svart. {coming} av {} kommer.", c.answers.len())
    })
}

/// Sjåføren har åpnet utkallet. Da vet lederen at varselet kom fram, selv om svaret ikke er gitt ennå.
#[utoipa::path(post, operation_id = "utkall_seen", path = "/api/utkall/{id}/sett", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 204), (status = 403, body = ErrorBody)))]
pub async fn seen(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<axum::http::StatusCode> {
    ctx.require_module(Module::Sesongdrift)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let first = sqlx::query!(
        "UPDATE callout_answers SET seen_at = now() WHERE callout_id = $1 AND user_id = $2 AND seen_at IS NULL",
        id,
        ctx.user.id,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if first > 0 {
        audit::record(
            &mut tx,
            ctx.audit("callout.seen", "callout", id, None::<&()>, None::<&()>),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(axum::http::StatusCode::NO_CONTENT)
}

/// Avlys utkallet. De som ikke har sagt nei og ikke har begynt å kjøre, får beskjed.
#[utoipa::path(post, operation_id = "utkall_cancel", path = "/api/utkall/{id}/avlys", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = Callout), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn cancel(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<Json<Callout>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, &ctx, id).await?;
    let cancelled = sqlx::query!(
        "UPDATE callouts SET cancelled_at = now(), cancelled_by = $2 WHERE id = $1 AND cancelled_at IS NULL",
        id,
        ctx.user.id,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if cancelled > 0 {
        push::enqueue_urgent(
            &mut tx,
            ctx.org_id,
            &push::Push {
                user_ids: before
                    .answers
                    .iter()
                    .filter(|a| a.answer != CalloutAnswer::Nei && a.trip.is_none() && a.user_id != ctx.user.id)
                    .map(|a| a.user_id)
                    .collect(),
                title: "Utkallet er avlyst".into(),
                body: format!("{}. Du trenger ikke å kjøre.", before.title),
                path: Some(format!("/utkall/{id}")),
            },
        )
        .await?;
        audit::record(
            &mut tx,
            ctx.audit("callout.cancel", "callout", id, None::<&()>, None::<&()>),
        )
        .await?;
    }
    let after = fetch_one(&mut tx, &ctx, id).await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Gi en rute i utkallet til en annen sjåfør. Den nye blir spurt med push. Den som ble spurt først og ikke har sagt
/// nei, får vite at han slipper.
#[utoipa::path(put, operation_id = "utkall_set_driver", path = "/api/utkall/{id}/rute/{route_id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path), ("route_id" = Uuid, Path)),
    request_body = CalloutDriverInput,
    responses((status = 200, body = Callout), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn set_driver(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path((id, route_id)): Path<(Uuid, Uuid)>,
    Json(input): Json<CalloutDriverInput>,
) -> AppResult<Json<Callout>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    lock_open(&mut tx, id).await?;
    let before = fetch_one(&mut tx, &ctx, id).await?;
    let route = before
        .routes
        .iter()
        .find(|r| r.route_id == route_id)
        .ok_or(AppError::NotFound)?;
    if route.user_id == Some(input.user_id) {
        tx.commit().await?;
        return Ok(Json(before));
    }
    if !before.active {
        return Err(AppError::Conflict("Utkallet er over. Lag et nytt.".into()));
    }
    if route.trip.is_some() {
        return Err(AppError::Conflict("Noen kjører alt denne ruten".into()));
    }
    check_drivers(&mut tx, ctx.org_id, &[input.user_id]).await?;
    sqlx::query!(
        "UPDATE callout_routes SET user_id = $3 WHERE callout_id = $1 AND route_id = $2",
        id,
        route_id,
        input.user_id,
    )
    .execute(&mut *tx)
    .await?;
    // Har han alt sagt ja til en annen rute, må han svare på nytt: dette er mer enn han sa ja til.
    sqlx::query!(
        r#"INSERT INTO callout_answers (callout_id, organization_id, user_id) VALUES ($1, $2, $3)
           ON CONFLICT (callout_id, user_id) DO UPDATE
              SET answer = 'venter', answered_at = NULL, ready_at = NULL, seen_at = NULL, asked_at = now(),
                  reminded_at = NULL, escalated_at = NULL"#,
        id,
        ctx.org_id,
        input.user_id,
    )
    .execute(&mut *tx)
    .await?;
    // Den som var spurt, men ikke har flere ruter i utkallet, er ute av det. Et nei blir stående, så lederen ser hvem
    // som er spurt.
    if let Some(old) = route.user_id {
        let released = sqlx::query!(
            r#"DELETE FROM callout_answers
                WHERE callout_id = $1 AND user_id = $2 AND answer <> 'nei'
                  AND NOT EXISTS (SELECT 1 FROM callout_routes r WHERE r.callout_id = $1 AND r.user_id = $2)"#,
            id,
            old,
        )
        .execute(&mut *tx)
        .await?
        .rows_affected();
        let said_no = before
            .answers
            .iter()
            .any(|a| a.user_id == old && a.answer == CalloutAnswer::Nei);
        if !said_no && old != ctx.user.id {
            push::enqueue_urgent(
                &mut tx,
                ctx.org_id,
                &push::Push {
                    user_ids: vec![old],
                    title: "Utkall endret".into(),
                    body: if released > 0 {
                        format!("En annen tar {}. Du trenger ikke å kjøre.", route.name)
                    } else {
                        format!("En annen tar {}. De andre rutene dine står.", route.name)
                    },
                    path: (released == 0).then(|| format!("/utkall/{id}")),
                },
            )
            .await?;
        }
    }
    assign(&mut tx, &ctx, route_id, input.user_id, before.start_at).await?;
    let after = fetch_one(&mut tx, &ctx, id).await?;
    ask(&mut tx, ctx.org_id, &after, input.user_id, "Utkall").await?;
    schedule_reminder(&mut tx, ctx.org_id, id, wait_minutes(before.start_at, Utc::now())).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "callout.set_driver",
            "callout",
            id,
            Some(&json!({ "route_id": route_id, "user_id": route.user_id })),
            Some(&json!({ "route_id": route_id, "user_id": input.user_id })),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Den som starter en tur etter at han ble kalt ut, har svart ja. Ellers ville utkallet ventet på ham når turen er over.
pub async fn trip_started(tx: &mut Tx, ctx: &OrgContext, started_at: DateTime<Utc>) -> AppResult<()> {
    let ids = sqlx::query_scalar!(
        r#"UPDATE callout_answers a SET answer = 'ja', answered_at = now()
             FROM callouts c
            WHERE c.id = a.callout_id AND a.user_id = $1 AND a.answer <> 'ja' AND c.cancelled_at IS NULL
              AND $2 BETWEEN c.created_at AND GREATEST(c.created_at, c.start_at) + make_interval(hours => $3)
        RETURNING a.callout_id"#,
        ctx.user.id,
        started_at,
        VALID_HOURS as i32,
    )
    .fetch_all(&mut **tx)
    .await?;
    for id in ids {
        let after = json!({ "answer": "ja", "reason": "startet tur" });
        audit::record(
            tx,
            ctx.audit("callout.answer", "callout", id, None::<&()>, Some(&after)),
        )
        .await?;
    }
    Ok(())
}

#[derive(Deserialize)]
struct Job {
    org_id: Uuid,
    callout_id: Uuid,
}

/// Purrer dem som ikke har svart, og sier fra til lederen når det heller ikke hjalp. Kalles av arbeideren, og legger
/// seg selv i køen igjen så lenge noen mangler.
pub async fn run_reminders(pool: &PgPool, payload: &Value) -> anyhow::Result<()> {
    let job: Job = serde_json::from_value(payload.clone())?;
    let mut tx = db::public_org_tx(pool, job.org_id).await?;
    remind(&mut tx, job.org_id, job.callout_id)
        .await
        .map_err(|e| anyhow::anyhow!("{e:?}"))?;
    tx.commit().await?;
    Ok(())
}

async fn remind(tx: &mut Tx, org_id: Uuid, id: Uuid) -> AppResult<()> {
    match lock_open(tx, id).await {
        Ok(()) => {}
        // Avlyst eller slettet i mellomtiden.
        Err(AppError::Conflict(_) | AppError::NotFound) => return Ok(()),
        Err(e) => return Err(e),
    }
    let Some(c) = fetch(tx, Some(id), None, None, None).await?.pop() else {
        return Ok(());
    };
    if !c.active {
        return Ok(());
    }
    let waiting: Vec<&CalloutReply> = c
        .answers
        .iter()
        .filter(|a| a.answer == CalloutAnswer::Venter && a.trip.is_none())
        .collect();
    let users: Vec<Uuid> = waiting.iter().map(|a| a.user_id).collect();
    let minutes = wait_minutes(c.start_at, Utc::now());

    // Lederen først, så den som purres nå, får sin tid til å svare.
    let silent = sqlx::query_scalar!(
        r#"UPDATE callout_answers SET escalated_at = now()
            WHERE callout_id = $1 AND user_id = ANY($2) AND escalated_at IS NULL
              AND reminded_at <= now() - make_interval(mins => $3)
        RETURNING user_id"#,
        id,
        &users,
        minutes,
    )
    .fetch_all(&mut **tx)
    .await?;
    if !silent.is_empty() {
        let names: Vec<String> = waiting
            .iter()
            .filter(|a| silent.contains(&a.user_id))
            .map(|a| first_name(&a.name).to_string())
            .collect();
        let to = sender(tx, org_id, id).await?;
        push::enqueue_urgent(
            tx,
            org_id,
            &push::Push {
                user_ids: to,
                title: "Ingen svar på utkallet".into(),
                body: format!(
                    "{} har ikke svart. Ring, eller gi ruten til en annen.",
                    join_names(&names)
                ),
                path: Some(format!("/utkall/{id}")),
            },
        )
        .await?;
    }
    let reminded = sqlx::query_scalar!(
        r#"UPDATE callout_answers SET reminded_at = now()
            WHERE callout_id = $1 AND user_id = ANY($2) AND reminded_at IS NULL
              AND asked_at <= now() - make_interval(mins => $3)
        RETURNING user_id"#,
        id,
        &users,
        minutes,
    )
    .fetch_all(&mut **tx)
    .await?;
    for user in reminded {
        ask(tx, org_id, &c, user, "Venter på svar").await?;
    }
    let left = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM callout_answers
                           WHERE callout_id = $1 AND user_id = ANY($2) AND escalated_at IS NULL) AS "left!""#,
        id,
        &users,
    )
    .fetch_one(&mut **tx)
    .await?;
    if left {
        schedule_reminder(tx, org_id, id, minutes).await?;
    }
    Ok(())
}
