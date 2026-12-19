//! Bygget: hva som finnes hvor. Etasjer, utstyrstyper og enhetene, med historikk per enhet.
//!
//! Driftsleder skriver antall per etasje og type i en tabell, og enhetene lages av seg selv («Slange 1»,
//! «Slange 2» …). Typen er en sjekklistemal med `equipment_type`, så den bestemmer sjekklisten og hvor ofte
//! enhetene kontrolleres (kvartalsvis som standard). Ferdige typer for brannvern kan tas i bruk direkte fra
//! tabellen, så det første bygget ikke starter på null.

use std::collections::HashMap;

use axum::{
    Json,
    extract::{Path, State},
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use super::{
    can_work, check_place,
    sjekklister::{ChecklistItem, items_from_db},
};
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{
        ChecklistItemKind::{self, Sjekk},
        clean, required_name,
    },
    modules::Module,
};

/// Standard intervall for nye typer: hvert kvartal.
pub const STANDARD_INTERVALL: i32 = 3;
/// Meter per piksel for den første tegningen i en etasje. Meterne trenger ikke være ekte: de holder bare
/// plasseringene fast når tegningen byttes.
pub const STANDARD_SKALA: f64 = 0.02;
/// Høyeste antall av én type i én etasje. Vern mot skrivefeil («3000» i stedet for «30»).
const MAKS_PER_RUTE: i32 = 500;

/// Ferdig utstyrstype som kan tas i bruk fra tabellen. Punktene gjelder én enhet, så de passer runden.
struct Ready {
    key: &'static str,
    equipment_type: &'static str,
    name: &'static str,
    module: Module,
    items: &'static [(&'static str, ChecklistItemKind)],
}

const READY: &[Ready] = &[
    Ready {
        key: "slange",
        equipment_type: "Slange",
        name: "Brannslange – egenkontroll",
        module: Module::Brannvern,
        items: &[
            ("Fri adkomst, og skap og skilt er synlige", Sjekk),
            ("Slangen er hel, uten sprekker eller lekkasje", Sjekk),
            ("Strålerør og ventil er hele og lette å bruke", Sjekk),
            ("Trommelen ruller fritt og slangen er rullet pent opp", Sjekk),
        ],
    },
    Ready {
        key: "dor",
        equipment_type: "Dør",
        name: "Branndør – egenkontroll",
        module: Module::Brannvern,
        items: &[
            ("Lukker og smekker i lås av seg selv", Sjekk),
            ("Holdes ikke åpen med kile eller lignende", Sjekk),
            ("Dørblad, karm og pakninger er hele", Sjekk),
            ("Merking og skilt er på plass", Sjekk),
        ],
    },
    Ready {
        key: "nodlys",
        equipment_type: "Nødlys",
        name: "Nødlys – egenkontroll",
        module: Module::Brannvern,
        items: &[
            ("Lyser", Sjekk),
            ("Virker ved test av nødstrøm", Sjekk),
            ("Skiltet er helt og ikke tildekket", Sjekk),
        ],
    },
    Ready {
        key: "slukker",
        equipment_type: "Slukker",
        name: "Brannslukker – egenkontroll",
        module: Module::Brannvern,
        items: &[
            ("Står på merket plass og er lett å komme til", Sjekk),
            ("Plombe og splint er hele", Sjekk),
            ("Trykkmåleren står i grønt felt", Sjekk),
            ("Ingen synlige skader, rust eller lekkasje", Sjekk),
            ("Slange og munnstykke er hele", Sjekk),
        ],
    },
    Ready {
        key: "roykvarsler",
        equipment_type: "Røykvarsler",
        name: "Røykvarsler – egenkontroll",
        module: Module::Brannvern,
        items: &[
            ("Gir lyd ved test", Sjekk),
            ("Sitter på plass og er ikke tildekket", Sjekk),
        ],
    },
];

fn ready_items(r: &Ready) -> Vec<ChecklistItem> {
    r.items
        .iter()
        .enumerate()
        .map(|(i, (text, kind))| ChecklistItem {
            id: format!("p{}", i + 1),
            text: (*text).to_string(),
            kind: *kind,
        })
        .collect()
}

#[derive(Serialize, ToSchema, Clone)]
pub struct EquipmentType {
    /// Id-en til malen.
    pub id: Uuid,
    /// Kort navn i tabellen og på enhetene, for eksempel «Slange».
    pub equipment_type: String,
    /// Navnet på sjekklisten.
    pub name: String,
    pub interval_months: i32,
    pub items: Vec<ChecklistItem>,
}

#[derive(Serialize, ToSchema)]
pub struct SuggestedType {
    /// Brukes som `library_key` i `PUT /api/steder/{id}/bygget`.
    pub key: &'static str,
    pub equipment_type: &'static str,
    pub name: &'static str,
}

#[derive(Serialize, ToSchema)]
pub struct TypeCount {
    pub type_id: Uuid,
    pub count: i64,
}

/// Tegningen av en etasje, og hvordan pikslene ligger i meterne enhetene står i:
/// x_m = origin_x_m + m_per_px · (cos r · px − sin r · py), y_m = origin_y_m + m_per_px · (sin r · px + cos r · py).
#[derive(Serialize, ToSchema, Clone)]
pub struct Drawing {
    pub file_id: Uuid,
    pub width_px: i32,
    pub height_px: i32,
    pub m_per_px: f64,
    /// Rotasjon r i radianer.
    pub rotation: f64,
    pub origin_x_m: f64,
    pub origin_y_m: f64,
}

#[derive(Serialize, ToSchema)]
pub struct Floor {
    pub id: Uuid,
    pub name: String,
    pub sort_order: i32,
    pub drawing: Option<Drawing>,
    pub counts: Vec<TypeCount>,
    pub total: i64,
}

#[derive(Serialize, ToSchema)]
pub struct Unit {
    pub id: Uuid,
    pub name: String,
    pub floor_id: Option<Uuid>,
    pub type_id: Option<Uuid>,
    pub round_order: Option<i32>,
    pub pos_x_m: Option<f64>,
    pub pos_y_m: Option<f64>,
    /// Lesbar ID (BS201), foreslått automatisk når enheten lages.
    pub asset_code: Option<String>,
    /// Sist kontrollert i en runde.
    pub last_checked_at: Option<DateTime<Utc>>,
    /// Om alt var i orden sist (avvik fikset på stedet teller som i orden).
    pub last_ok: Option<bool>,
    /// Neste kontroll etter typens intervall. Tom: aldri kontrollert, altså nå.
    pub next_due: Option<NaiveDate>,
    /// Åpne avvik på enheten.
    pub open_deviations: i64,
}

#[derive(Serialize, ToSchema)]
pub struct Bygget {
    pub site_id: Uuid,
    pub floors: Vec<Floor>,
    /// Typene bedriften har, også de uten enheter her.
    pub types: Vec<EquipmentType>,
    /// Ferdige typer som ikke er tatt i bruk ennå, for modulene som er på.
    pub suggestions: Vec<SuggestedType>,
    /// Enhetene som er i bruk, i rekkefølgen i runden.
    pub units: Vec<Unit>,
    pub total: i64,
}

#[derive(Deserialize, ToSchema)]
pub struct CountInput {
    /// En type bedriften har.
    pub type_id: Option<Uuid>,
    /// Eller en ferdig type (`suggestions`), som tas i bruk når bygget lagres.
    pub library_key: Option<String>,
    pub count: i32,
}

#[derive(Deserialize, ToSchema)]
pub struct FloorInput {
    /// Etasjen som endres. Uten: ny etasje (eller den med samme navn).
    pub id: Option<Uuid>,
    pub name: String,
    #[serde(default)]
    pub counts: Vec<CountInput>,
}

#[derive(Deserialize, ToSchema)]
pub struct ByggetInput {
    /// Alle etasjene, i rekkefølgen de skal vises. Etasjer som ikke er med, slettes hvis de er tomme.
    pub floors: Vec<FloorInput>,
}

async fn types(tx: &mut Tx) -> AppResult<Vec<EquipmentType>> {
    let rows = sqlx::query!(
        r#"SELECT id, equipment_type AS "equipment_type!", name, interval_months, items
             FROM checklist_templates
            WHERE equipment_type IS NOT NULL AND archived_at IS NULL
            ORDER BY created_at, name"#
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(EquipmentType {
                id: r.id,
                equipment_type: r.equipment_type,
                name: r.name,
                interval_months: r.interval_months.unwrap_or(STANDARD_INTERVALL),
                items: items_from_db(r.items)?,
            })
        })
        .collect()
}

pub(crate) async fn fetch(tx: &mut Tx, ctx: &OrgContext, site_id: Uuid) -> AppResult<Bygget> {
    let types = types(tx).await?;
    let floors = sqlx::query!(
        "SELECT id, name, sort_order, drawing_file_id, drawing_width_px, drawing_height_px, drawing_m_per_px,
                drawing_rotation, drawing_origin_x_m, drawing_origin_y_m
           FROM site_floors WHERE site_id = $1 ORDER BY sort_order, name",
        site_id
    )
    .fetch_all(&mut **tx)
    .await?;
    let units = sqlx::query_as!(
        Unit,
        r#"SELECT o.id, o.name, o.floor_id, o.template_id AS type_id, o.round_order, o.pos_x_m, o.pos_y_m, o.asset_code,
                  c.checked_at AS "last_checked_at?", c.ok AS "last_ok?",
                  (c.checked_at + make_interval(months => COALESCE(t.interval_months, 3)))::date AS "next_due?",
                  (SELECT count(*) FROM deviations d WHERE d.object_id = o.id AND d.status = 'apen') AS "open_deviations!"
             FROM objects o
             LEFT JOIN site_floors f ON f.id = o.floor_id
             LEFT JOIN checklist_templates t ON t.id = o.template_id
             LEFT JOIN LATERAL (SELECT checked_at, ok FROM object_checks
                                 WHERE object_id = o.id ORDER BY checked_at DESC LIMIT 1) c ON true
            WHERE o.site_id = $1 AND o.archived_at IS NULL AND o.template_id IS NOT NULL
            ORDER BY f.sort_order NULLS LAST, o.round_order NULLS LAST, o.created_at"#,
        site_id
    )
    .fetch_all(&mut **tx)
    .await?;
    let mut counts: HashMap<(Uuid, Uuid), i64> = HashMap::new();
    for u in &units {
        if let (Some(f), Some(t)) = (u.floor_id, u.type_id) {
            *counts.entry((f, t)).or_default() += 1;
        }
    }
    let floors = floors
        .into_iter()
        .map(|f| {
            let counts: Vec<TypeCount> = types
                .iter()
                .map(|t| TypeCount {
                    type_id: t.id,
                    count: counts.get(&(f.id, t.id)).copied().unwrap_or(0),
                })
                .collect();
            let drawing = match (f.drawing_file_id, f.drawing_width_px, f.drawing_height_px) {
                (Some(file_id), Some(width_px), Some(height_px)) => Some(Drawing {
                    file_id,
                    width_px,
                    height_px,
                    m_per_px: f.drawing_m_per_px.unwrap_or(STANDARD_SKALA),
                    rotation: f.drawing_rotation.unwrap_or(0.0),
                    origin_x_m: f.drawing_origin_x_m.unwrap_or(0.0),
                    origin_y_m: f.drawing_origin_y_m.unwrap_or(0.0),
                }),
                _ => None,
            };
            Floor {
                id: f.id,
                name: f.name,
                sort_order: f.sort_order,
                drawing,
                total: counts.iter().map(|c| c.count).sum(),
                counts,
            }
        })
        .collect();
    let taken: Vec<String> = types.iter().map(|t| t.equipment_type.to_lowercase()).collect();
    let suggestions = READY
        .iter()
        .filter(|r| ctx.has_module(r.module) && !taken.contains(&r.equipment_type.to_lowercase()))
        .map(|r| SuggestedType {
            key: r.key,
            equipment_type: r.equipment_type,
            name: r.name,
        })
        .collect();
    Ok(Bygget {
        site_id,
        floors,
        types,
        suggestions,
        total: units.len() as i64,
        units,
    })
}

/// Hva som finnes hvor på stedet: etasjer, typer og enheter.
#[utoipa::path(get, operation_id = "bygget_get", path = "/api/steder/{id}/bygget", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = Bygget), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn get(State(state): State<AppState>, ctx: OrgContext, Path(site_id): Path<Uuid>) -> AppResult<Json<Bygget>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    check_place(&mut tx, Some(site_id), None).await?;
    let b = fetch(&mut tx, &ctx, site_id).await?;
    tx.commit().await?;
    Ok(Json(b))
}

/// Tar i bruk en ferdig type, eller gir den bedriften allerede har med samme navn.
async fn use_ready(tx: &mut Tx, ctx: &OrgContext, key: &str) -> AppResult<Uuid> {
    let r = READY
        .iter()
        .find(|r| r.key == key)
        .ok_or_else(|| AppError::BadRequest(format!("Ukjent type: {key}")))?;
    ctx.require_module(r.module)?;
    if let Some(id) = sqlx::query_scalar!(
        "SELECT id FROM checklist_templates WHERE lower(equipment_type) = lower($1) AND archived_at IS NULL",
        r.equipment_type
    )
    .fetch_optional(&mut **tx)
    .await?
    {
        return Ok(id);
    }
    let id = sqlx::query_scalar!(
        // clock_timestamp, så typene som tas i bruk i samme lagring beholder rekkefølgen i tabellen.
        r#"INSERT INTO checklist_templates (organization_id, name, module, items, equipment_type, interval_months, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp()) RETURNING id"#,
        ctx.org_id,
        r.name,
        r.module.key(),
        serde_json::to_value(ready_items(r)).map_err(anyhow::Error::from)?,
        r.equipment_type,
        STANDARD_INTERVALL,
    )
    .fetch_one(&mut **tx)
    .await?;
    audit::record(
        tx,
        ctx.audit(
            "checklist_template.create",
            "checklist_template",
            id,
            None::<&()>,
            Some(&serde_json::json!({ "name": r.name, "equipment_type": r.equipment_type, "interval_months": STANDARD_INTERVALL })),
        ),
    )
    .await?;
    Ok(id)
}

/// Lagrer tabellen: etasjene i rekkefølge og antall per etasje og type. Mangler det enheter, lages de
/// («Slange 7»); er det for mange, tas de sist lagt til ut av bruk. Historikken følger med.
#[utoipa::path(put, operation_id = "bygget_update", path = "/api/steder/{id}/bygget", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = ByggetInput,
    responses((status = 200, body = Bygget), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 409, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(site_id): Path<Uuid>,
    Json(input): Json<ByggetInput>,
) -> AppResult<Json<Bygget>> {
    ctx.require_manager()?;
    let mut names: Vec<String> = Vec::with_capacity(input.floors.len());
    for f in &input.floors {
        let n = required_name(&f.name, "Etasjen")?;
        if names.iter().any(|x| x.to_lowercase() == n.to_lowercase()) {
            return Err(AppError::BadRequest(format!("Etasjen «{n}» står to ganger")));
        }
        for c in &f.counts {
            if !(0..=MAKS_PER_RUTE).contains(&c.count) {
                return Err(AppError::BadRequest(format!(
                    "Antallet i «{n}» må være mellom 0 og {MAKS_PER_RUTE}"
                )));
            }
        }
        names.push(n);
    }
    let mut tx = ctx.begin(&state.pool).await?;
    check_place(&mut tx, Some(site_id), None).await?;
    let before = fetch(&mut tx, &ctx, site_id).await?;
    let site_name = sqlx::query_scalar!("SELECT name FROM sites WHERE id = $1", site_id)
        .fetch_one(&mut *tx)
        .await?;

    // Etasjene: endre, legg til, og slett de tomme som ikke er med lenger.
    let mut floor_ids: Vec<Uuid> = Vec::with_capacity(input.floors.len());
    for (i, (f, name)) in input.floors.iter().zip(&names).enumerate() {
        let existing = match f.id {
            Some(id) => Some(
                before
                    .floors
                    .iter()
                    .find(|x| x.id == id)
                    .map(|x| x.id)
                    .ok_or_else(|| AppError::BadRequest("Fant ikke etasjen".into()))?,
            ),
            None => before
                .floors
                .iter()
                .find(|x| x.name.to_lowercase() == name.to_lowercase())
                .map(|x| x.id),
        };
        let id = match existing {
            Some(id) => {
                // Navnet frigjøres først, så to etasjer kan bytte navn i samme lagring.
                sqlx::query!(
                    "UPDATE site_floors SET name = $2, sort_order = $3 WHERE id = $1",
                    id,
                    format!("~{id}"),
                    i as i32
                )
                .execute(&mut *tx)
                .await?;
                id
            }
            None => {
                sqlx::query_scalar!(
                    "INSERT INTO site_floors (organization_id, site_id, name, sort_order) VALUES ($1, $2, $3, $4) RETURNING id",
                    ctx.org_id,
                    site_id,
                    format!("~ny{i}"),
                    i as i32
                )
                .fetch_one(&mut *tx)
                .await?
            }
        };
        floor_ids.push(id);
    }
    for (id, name) in floor_ids.iter().zip(&names) {
        sqlx::query!("UPDATE site_floors SET name = $2 WHERE id = $1", id, name)
            .execute(&mut *tx)
            .await?;
    }
    for f in before.floors.iter().filter(|f| !floor_ids.contains(&f.id)) {
        if f.total > 0 {
            return Err(AppError::Conflict(format!(
                "«{}» har utstyr. Sett antallet til 0 før etasjen tas bort.",
                f.name
            )));
        }
        sqlx::query!("DELETE FROM site_floors WHERE id = $1", f.id)
            .execute(&mut *tx)
            .await?;
    }

    // Antall per etasje og type.
    let mut ready_ids: HashMap<String, Uuid> = HashMap::new();
    let mut created = 0usize;
    let mut removed = 0usize;
    for ((f, floor_id), floor_name) in input.floors.iter().zip(&floor_ids).zip(&names) {
        for c in &f.counts {
            let type_id = match (&c.type_id, &c.library_key) {
                (Some(id), _) => {
                    if !before.types.iter().any(|t| t.id == *id) {
                        return Err(AppError::BadRequest("Fant ikke typen".into()));
                    }
                    *id
                }
                (None, Some(key)) => match ready_ids.get(key) {
                    Some(id) => *id,
                    None => {
                        if c.count == 0 {
                            continue;
                        }
                        let id = use_ready(&mut tx, &ctx, key).await?;
                        ready_ids.insert(key.clone(), id);
                        id
                    }
                },
                (None, None) => return Err(AppError::BadRequest("Velg en type".into())),
            };
            let active: Vec<Uuid> = sqlx::query_scalar!(
                r#"SELECT id FROM objects
                    WHERE floor_id = $1 AND template_id = $2 AND archived_at IS NULL
                    ORDER BY created_at DESC, name DESC"#,
                floor_id,
                type_id
            )
            .fetch_all(&mut *tx)
            .await?;
            let have = active.len() as i32;
            if c.count > have {
                let type_name = sqlx::query_scalar!(
                    r#"SELECT equipment_type AS "t!" FROM checklist_templates WHERE id = $1"#,
                    type_id
                )
                .fetch_one(&mut *tx)
                .await?;
                for _ in have..c.count {
                    create_unit(
                        &mut tx,
                        &ctx,
                        Uuid::new_v4(),
                        site_id,
                        *floor_id,
                        floor_name,
                        type_id,
                        &type_name,
                    )
                    .await?;
                    created += 1;
                }
            } else {
                for id in active.iter().take((have - c.count) as usize) {
                    sqlx::query!("UPDATE objects SET archived_at = now() WHERE id = $1", id)
                        .execute(&mut *tx)
                        .await?;
                    sqlx::query!(
                        r#"INSERT INTO object_events (id, organization_id, object_id, kind, note, created_by)
                           VALUES ($1, $2, $3, 'fjernet', 'Antallet ble satt ned', $4)"#,
                        Uuid::new_v4(),
                        ctx.org_id,
                        id,
                        ctx.user.id,
                    )
                    .execute(&mut *tx)
                    .await?;
                    removed += 1;
                }
            }
        }
    }
    let after = fetch(&mut tx, &ctx, site_id).await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "site.building_update",
            "site",
            site_id,
            Some(&summary(&before)),
            Some(&serde_json::json!({
                "site": site_name, "floors": summary(&after), "created": created, "removed": removed,
            })),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Etasjer med antall per type, til endringsloggen.
fn summary(b: &Bygget) -> serde_json::Value {
    let navn: HashMap<Uuid, &str> = b.types.iter().map(|t| (t.id, t.equipment_type.as_str())).collect();
    serde_json::Value::Array(
        b.floors
            .iter()
            .map(|f| {
                let counts: serde_json::Map<String, serde_json::Value> = f
                    .counts
                    .iter()
                    .filter(|c| c.count > 0)
                    .map(|c| (navn.get(&c.type_id).copied().unwrap_or("?").to_string(), c.count.into()))
                    .collect();
                serde_json::json!({ "name": f.name, "counts": counts })
            })
            .collect(),
    )
}

/// Ny enhet: neste nummer for typen på stedet («Slange 7»), sist i runden i etasjen.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn create_unit(
    tx: &mut Tx,
    ctx: &OrgContext,
    id: Uuid,
    site_id: Uuid,
    floor_id: Uuid,
    floor_name: &str,
    type_id: Uuid,
    type_name: &str,
) -> AppResult<Uuid> {
    let n = sqlx::query_scalar!(
        r#"SELECT COALESCE(max(substring(name FROM '(\d+)$')::int), 0) AS "n!"
             FROM objects WHERE site_id = $1 AND template_id = $2 AND name ~ '\d+$'"#,
        site_id,
        type_id
    )
    .fetch_one(&mut **tx)
    .await?;
    let asset_code = super::objekter::suggest_code(tx, site_id, type_name, Some(floor_name)).await?;
    sqlx::query!(
        r#"INSERT INTO objects (id, organization_id, site_id, name, category, location, floor_id, template_id, round_order,
                                asset_code)
           VALUES ($8, $1, $2, $3, $4, $5, $6, $7,
                   (SELECT COALESCE(max(round_order), 0) + 1 FROM objects WHERE floor_id = $6), $9)"#,
        ctx.org_id,
        site_id,
        format!("{type_name} {}", n + 1),
        type_name,
        floor_name,
        floor_id,
        type_id,
        id,
        asset_code,
    )
    .execute(&mut **tx)
    .await?;
    sqlx::query!(
        r#"INSERT INTO object_events (id, organization_id, object_id, kind, floor_id, created_by)
           VALUES ($1, $2, $3, 'lagt_til', $4, $5)"#,
        Uuid::new_v4(),
        ctx.org_id,
        id,
        floor_id,
        ctx.user.id,
    )
    .execute(&mut **tx)
    .await?;
    Ok(id)
}

#[derive(Deserialize, ToSchema)]
pub struct TypeInput {
    /// Hvor ofte enhetene kontrolleres, i måneder (1–60).
    pub interval_months: i32,
}

/// Endre hvor ofte en utstyrstype kontrolleres.
#[utoipa::path(put, operation_id = "utstyrstyper_update", path = "/api/utstyrstyper/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = TypeInput,
    responses((status = 200, body = EquipmentType), (status = 400, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn update_type(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<TypeInput>,
) -> AppResult<Json<EquipmentType>> {
    ctx.require_manager()?;
    if !(1..=60).contains(&input.interval_months) {
        return Err(AppError::BadRequest(
            "Intervallet må være mellom 1 og 60 måneder".into(),
        ));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let before = types(&mut tx)
        .await?
        .into_iter()
        .find(|t| t.id == id)
        .ok_or(AppError::NotFound)?;
    sqlx::query!(
        "UPDATE checklist_templates SET interval_months = $2, updated_at = now() WHERE id = $1",
        id,
        input.interval_months
    )
    .execute(&mut *tx)
    .await?;
    let after = EquipmentType {
        interval_months: input.interval_months,
        ..before.clone()
    };
    audit::record(
        &mut tx,
        ctx.audit(
            "checklist_template.interval",
            "checklist_template",
            id,
            Some(&serde_json::json!({ "interval_months": before.interval_months })),
            Some(&serde_json::json!({ "interval_months": after.interval_months })),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

/// Hva som har skjedd med en enhet.
#[derive(Serialize, Deserialize, ToSchema, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum ObjectEventKind {
    LagtTil,
    Flyttet,
    Byttet,
    Fjernet,
    FinnesIkke,
    Gjenopprettet,
}

impl ObjectEventKind {
    pub(crate) fn key(self) -> &'static str {
        match self {
            Self::LagtTil => "lagt_til",
            Self::Flyttet => "flyttet",
            Self::Byttet => "byttet",
            Self::Fjernet => "fjernet",
            Self::FinnesIkke => "finnes_ikke",
            Self::Gjenopprettet => "gjenopprettet",
        }
    }
    pub(crate) fn parse(s: &str) -> Self {
        match s {
            "flyttet" => Self::Flyttet,
            "byttet" => Self::Byttet,
            "fjernet" => Self::Fjernet,
            "finnes_ikke" => Self::FinnesIkke,
            "gjenopprettet" => Self::Gjenopprettet,
            _ => Self::LagtTil,
        }
    }
}

#[derive(Serialize, ToSchema)]
pub struct ObjectEvent {
    pub id: Uuid,
    pub object_id: Uuid,
    pub kind: ObjectEventKind,
    pub note: Option<String>,
    pub floor_id: Option<Uuid>,
    pub pos_x_m: Option<f64>,
    pub pos_y_m: Option<f64>,
    pub deviation_id: Option<Uuid>,
    pub created_by_name: Option<String>,
    pub created_at: DateTime<Utc>,
    /// Når endringen ble angret.
    pub undone_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize, ToSchema)]
pub struct ObjectEventInput {
    /// Id fra appen, så samme endring sendt flere ganger lagres én gang.
    pub id: Uuid,
    pub kind: ObjectEventKind,
    pub note: Option<String>,
    /// Ved «flyttet»: ny etasje (samme sted) og plassering i meter. Alt er valgfritt.
    pub floor_id: Option<Uuid>,
    pub pos_x_m: Option<f64>,
    pub pos_y_m: Option<f64>,
    /// Når det skjedde, hvis det ble meldt uten dekning. Standard nå.
    pub occurred_at: Option<DateTime<Utc>>,
}

async fn events(tx: &mut Tx, object_id: Uuid) -> AppResult<Vec<ObjectEvent>> {
    let rows = sqlx::query!(
        r#"SELECT e.id, e.object_id, e.kind, e.note, e.floor_id, e.pos_x_m, e.pos_y_m, e.deviation_id,
                  u.name AS "created_by_name?", e.created_at, e.undone_at
             FROM object_events e LEFT JOIN users u ON u.id = e.created_by
            WHERE e.object_id = $1
            ORDER BY e.created_at DESC"#,
        object_id
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| ObjectEvent {
            id: r.id,
            object_id: r.object_id,
            kind: ObjectEventKind::parse(&r.kind),
            note: r.note,
            floor_id: r.floor_id,
            pos_x_m: r.pos_x_m,
            pos_y_m: r.pos_y_m,
            deviation_id: r.deviation_id,
            created_by_name: r.created_by_name,
            created_at: r.created_at,
            undone_at: r.undone_at,
        })
        .collect())
}

/// Historikken til en enhet, nyeste først.
#[utoipa::path(get, operation_id = "objekter_events", path = "/api/objekter/{id}/hendelser", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = [ObjectEvent]), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn list_events(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<Vec<ObjectEvent>>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    check_place(&mut tx, None, Some(id))
        .await
        .map_err(|_| AppError::NotFound)?;
    let list = events(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Meld en endring på en enhet fra runden: flyttet, byttet, fjernet eller finnes ikke. Endringen gjelder
/// med en gang. «Finnes ikke» blir et avvik. «Gjenopprettet» angrer «fjernet». Trygt å sende flere ganger.
#[utoipa::path(post, operation_id = "objekter_add_event", path = "/api/objekter/{id}/hendelser", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = ObjectEventInput,
    responses((status = 200, body = ObjectEvent), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody),
              (status = 404, body = ErrorBody)))]
pub async fn add_event(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(object_id): Path<Uuid>,
    Json(input): Json<ObjectEventInput>,
) -> AppResult<Json<ObjectEvent>> {
    if !can_work(ctx.role) {
        return Err(AppError::Forbidden);
    }
    if input.kind == ObjectEventKind::LagtTil {
        return Err(AppError::BadRequest("Nye enheter legges til i bygget".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let obj = sqlx::query!(
        "SELECT site_id, name, floor_id, pos_x_m, pos_y_m, archived_at IS NOT NULL AS \"archived!\" FROM objects WHERE id = $1",
        object_id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(AppError::NotFound)?;
    // Samme id sendt på nytt: gi tilbake det som er lagret, uten å gjøre endringen to ganger.
    if let Some(e) = events(&mut tx, object_id).await?.into_iter().find(|e| e.id == input.id) {
        tx.commit().await?;
        return Ok(Json(e));
    }
    if sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM object_events WHERE id = $1) AS "x!""#,
        input.id
    )
    .fetch_one(&mut *tx)
    .await?
    {
        return Err(AppError::Conflict("Id-en er brukt på en annen enhet".into()));
    }
    let now = Utc::now();
    let at = input.occurred_at.filter(|t| *t <= now).unwrap_or(now);
    let note = clean(input.note);
    let mut deviation_id = None;
    match input.kind {
        ObjectEventKind::Flyttet => {
            if let Some(f) = input.floor_id {
                let same_site = sqlx::query_scalar!(
                    r#"SELECT EXISTS (SELECT 1 FROM site_floors WHERE id = $1 AND site_id = $2) AS "x!""#,
                    f,
                    obj.site_id
                )
                .fetch_one(&mut *tx)
                .await?;
                if !same_site {
                    return Err(AppError::BadRequest("Etasjen hører ikke til stedet".into()));
                }
            }
            for v in [input.pos_x_m, input.pos_y_m].into_iter().flatten() {
                if !v.is_finite() || v.abs() > 10_000.0 {
                    return Err(AppError::BadRequest("Ugyldig plassering".into()));
                }
            }
            let floor_changed = input.floor_id.is_some_and(|f| Some(f) != obj.floor_id);
            sqlx::query!(
                r#"UPDATE objects
                      SET floor_id = COALESCE($2, floor_id),
                          location = COALESCE((SELECT name FROM site_floors WHERE id = $2), location),
                          pos_x_m = CASE WHEN $3::float8 IS NOT NULL OR $5 THEN $3 ELSE pos_x_m END,
                          pos_y_m = CASE WHEN $4::float8 IS NOT NULL OR $5 THEN $4 ELSE pos_y_m END,
                          round_order = CASE WHEN $5
                              THEN (SELECT COALESCE(max(round_order), 0) + 1 FROM objects WHERE floor_id = $2)
                              ELSE round_order END
                    WHERE id = $1"#,
                object_id,
                input.floor_id,
                input.pos_x_m,
                input.pos_y_m,
                floor_changed,
            )
            .execute(&mut *tx)
            .await?;
        }
        ObjectEventKind::Byttet => {}
        ObjectEventKind::Fjernet => {
            sqlx::query!(
                "UPDATE objects SET archived_at = COALESCE(archived_at, $2) WHERE id = $1",
                object_id,
                at
            )
            .execute(&mut *tx)
            .await?;
        }
        ObjectEventKind::Gjenopprettet => {
            sqlx::query!("UPDATE objects SET archived_at = NULL WHERE id = $1", object_id)
                .execute(&mut *tx)
                .await?;
        }
        ObjectEventKind::FinnesIkke => {
            let id = Uuid::new_v4();
            let title = format!("{} finnes ikke der den skal være", obj.name);
            sqlx::query!(
                r#"INSERT INTO deviations (id, organization_id, title, description, site_id, object_id, reported_by, reported_at)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8)"#,
                id,
                ctx.org_id,
                title,
                note,
                obj.site_id,
                object_id,
                ctx.user.id,
                at,
            )
            .execute(&mut *tx)
            .await?;
            audit::record(
                &mut tx,
                ctx.audit(
                    "deviation.create",
                    "deviation",
                    id,
                    None::<&()>,
                    Some(&serde_json::json!({ "title": title, "object_id": object_id })),
                ),
            )
            .await?;
            deviation_id = Some(id);
        }
        ObjectEventKind::LagtTil => unreachable!("avvist over"),
    }
    sqlx::query!(
        r#"INSERT INTO object_events (id, organization_id, object_id, kind, note, floor_id, pos_x_m, pos_y_m,
                                      deviation_id, created_by, created_at, prev_floor_id, prev_pos_x_m, prev_pos_y_m)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)"#,
        input.id,
        ctx.org_id,
        object_id,
        input.kind.key(),
        note,
        input.floor_id,
        input.pos_x_m,
        input.pos_y_m,
        deviation_id,
        ctx.user.id,
        at,
        obj.floor_id,
        obj.pos_x_m,
        obj.pos_y_m,
    )
    .execute(&mut *tx)
    .await?;
    let event = events(&mut tx, object_id)
        .await?
        .into_iter()
        .find(|e| e.id == input.id)
        .ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit(
            &format!("object.{}", input.kind.key()),
            "object",
            object_id,
            Some(&serde_json::json!({
                "floor_id": obj.floor_id, "pos_x_m": obj.pos_x_m, "pos_y_m": obj.pos_y_m, "archived": obj.archived,
            })),
            Some(&event),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(event))
}

#[cfg(test)]
mod tests {
    #[test]
    fn ferdige_typer_har_unike_nokler_og_punkter() {
        let mut keys: Vec<_> = super::READY.iter().map(|r| r.key).collect();
        assert!(
            keys.iter()
                .all(|k| k.chars().all(|c| c.is_ascii_lowercase() || c == '_'))
        );
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), super::READY.len());
        assert!(super::READY.iter().all(|r| !r.items.is_empty()));
    }
}
