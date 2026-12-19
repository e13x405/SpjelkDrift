//! Objekter: ting på et sted som skal kontrolleres eller vedlikeholdes (brannslukker, sluk, lekeplass).

use axum::{
    Json,
    extract::{Path, Query, State},
    response::IntoResponse,
};
use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{clean, required_name},
    pdf::{Label, Pdf},
    routes::{brannvern::pdf_response, feilmelding::qr_modules, profil},
};

#[derive(Serialize, Clone, ToSchema)]
/// Heter `Objekt` fordi utoipa gjør navnet `Object` om til et tomt objekt i OpenAPI.
pub struct Objekt {
    pub id: Uuid,
    pub site_id: Uuid,
    pub site_name: String,
    pub name: String,
    pub category: Option<String>,
    pub location: Option<String>,
    pub note: Option<String>,
    pub archived: bool,
    /// Lesbar ID, f.eks. «BS201» (brannslange, 2. etasje, nr. 1).
    pub asset_code: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct ObjectInput {
    pub site_id: Uuid,
    pub name: String,
    pub category: Option<String>,
    pub location: Option<String>,
    pub note: Option<String>,
    #[serde(default)]
    pub archived: bool,
    /// ID. Uten verdi foreslås en ved nytt objekt og den gamle beholdes ved endring. Tom tekst fjerner den.
    pub asset_code: Option<String>,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Bare objekter på dette stedet.
    pub site_id: Option<Uuid>,
    /// Ta med arkiverte.
    #[serde(default)]
    pub arkiverte: bool,
}

async fn fetch(tx: &mut Tx, id: Option<Uuid>, site_id: Option<Uuid>, archived: bool) -> AppResult<Vec<Objekt>> {
    Ok(sqlx::query_as!(
        Objekt,
        r#"SELECT o.id, o.site_id, s.name AS site_name, o.name, o.category, o.location, o.note,
                  o.archived_at IS NOT NULL AS "archived!", o.asset_code
             FROM objects o JOIN sites s ON s.id = o.site_id
            WHERE ($1::uuid IS NULL OR o.id = $1)
              AND ($2::uuid IS NULL OR o.site_id = $2)
              AND ($3 OR o.archived_at IS NULL)
            ORDER BY s.name, o.name"#,
        id,
        site_id,
        archived,
    )
    .fetch_all(&mut **tx)
    .await?)
}

async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<Objekt> {
    fetch(tx, Some(id), None, true).await?.pop().ok_or(AppError::NotFound)
}

/// Objekter i organisasjonen.
#[utoipa::path(get, operation_id = "objekter_list", path = "/api/objekter", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Objekt]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Objekt>>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, q.site_id, q.arkiverte).await?;
    tx.commit().await?;
    Ok(Json(list))
}

#[utoipa::path(post, operation_id = "objekter_create", path = "/api/objekter", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = ObjectInput,
    responses((status = 200, body = Objekt), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<ObjectInput>,
) -> AppResult<Json<Objekt>> {
    ctx.require_manager()?;
    let name = required_name(&input.name, "Objektet")?;
    let mut tx = ctx.begin(&state.pool).await?;
    super::check_place(&mut tx, Some(input.site_id), None).await?;
    let category = clean(input.category);
    let asset_code = match input.asset_code.as_deref().map(normalize_code) {
        Some(c) if !c.is_empty() => {
            check_code_free(&mut tx, input.site_id, &c, None).await?;
            Some(c)
        }
        Some(_) => None,
        None => Some(suggest_code(&mut tx, input.site_id, category.as_deref().unwrap_or(&name), None).await?),
    };
    let id = sqlx::query_scalar!(
        r#"INSERT INTO objects (organization_id, site_id, name, category, location, note, archived_at, asset_code)
           VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7 THEN now() END, $8)
           RETURNING id"#,
        ctx.org_id,
        input.site_id,
        name,
        category,
        clean(input.location),
        clean(input.note),
        input.archived,
        asset_code,
    )
    .fetch_one(&mut *tx)
    .await?;
    let created = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("object.create", "object", id, None::<&()>, Some(&created)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

#[utoipa::path(put, operation_id = "objekter_update", path = "/api/objekter/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = ObjectInput,
    responses((status = 200, body = Objekt), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<ObjectInput>,
) -> AppResult<Json<Objekt>> {
    ctx.require_manager()?;
    let name = required_name(&input.name, "Objektet")?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    super::check_place(&mut tx, Some(input.site_id), None).await?;
    // None beholder ID-en, tom tekst fjerner den, ellers settes den.
    let asset_code = match input.asset_code.as_deref().map(normalize_code) {
        Some(c) if !c.is_empty() => {
            check_code_free(&mut tx, input.site_id, &c, Some(id)).await?;
            Some(c)
        }
        Some(_) => None,
        None => before.asset_code.clone(),
    };
    sqlx::query!(
        r#"UPDATE objects
              SET site_id = $2, name = $3, category = $4, location = $5, note = $6,
                  archived_at = CASE WHEN $7 THEN COALESCE(archived_at, now()) END, asset_code = $8
            WHERE id = $1"#,
        id,
        input.site_id,
        name,
        clean(input.category),
        clean(input.location),
        clean(input.note),
        input.archived,
        asset_code,
    )
    .execute(&mut *tx)
    .await?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("object.update", "object", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

#[derive(Serialize, ToSchema)]
pub struct ObjektDetalj {
    pub object: Objekt,
    /// Sist en oppgave på objektet ble utført, uansett hvem som gjorde den. Uten navn.
    pub last_completed_at: Option<DateTime<Utc>>,
    pub last_completed_title: Option<String>,
    /// Neste forfall i årshjulet for objektet.
    pub next_due: Option<NaiveDate>,
    pub next_due_title: Option<String>,
}

/// Ett objekt med siste utførte oppgave og neste forfall. Brukes når QR-etiketten skannes.
#[utoipa::path(get, operation_id = "objekter_get", path = "/api/objekter/{id}", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    responses((status = 200, body = ObjektDetalj), (status = 403, body = ErrorBody), (status = 404, body = ErrorBody)))]
pub async fn get(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
) -> AppResult<Json<ObjektDetalj>> {
    ctx.require_staff()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let object = fetch_one(&mut tx, id).await?;
    let last = sqlx::query!(
        r#"SELECT title, completed_at AS "completed_at!" FROM tasks
            WHERE object_id = $1 AND status = 'utfort' AND completed_at IS NOT NULL
            ORDER BY completed_at DESC LIMIT 1"#,
        id
    )
    .fetch_optional(&mut *tx)
    .await?;
    let next = sqlx::query!(
        r#"SELECT title, next_due FROM task_plans WHERE object_id = $1 AND active ORDER BY next_due LIMIT 1"#,
        id
    )
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(ObjektDetalj {
        object,
        last_completed_at: last.as_ref().map(|l| l.completed_at),
        last_completed_title: last.map(|l| l.title),
        next_due: next.as_ref().map(|n| n.next_due),
        next_due_title: next.map(|n| n.title),
    }))
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct LabelQuery {
    /// Bare objekter på dette stedet. Uten: alle.
    pub site_id: Option<Uuid>,
    /// Adressen til web-appen. Lenken i QR-koden blir `{base}/o/{kort-id}`, som appen kjenner igjen (den lange uuid-en virker også).
    pub base: String,
}

/// Typekoden i en ID: «BS» for brannslange, «BD» for branndør og så videre. Ukjente typer får de to første
/// bokstavene i navnet (eller forbokstavene hvis navnet har flere ord).
pub(crate) fn type_code(name: &str) -> String {
    let n = name.to_lowercase();
    let known = [
        ("slange", "BS"),
        ("dør", "BD"),
        ("slukker", "SL"),
        ("slokker", "SL"),
        ("nødlys", "NL"),
        ("røyk", "RV"),
        ("alarm", "BA"),
        ("sprinkler", "SP"),
    ];
    if let Some((_, code)) = known.iter().find(|(k, _)| n.contains(k)) {
        return (*code).to_string();
    }
    let words: Vec<&str> = n.split_whitespace().collect();
    let letters = |w: &str| w.chars().filter(|c| c.is_alphabetic()).collect::<Vec<_>>();
    let code: String = if words.len() > 1 {
        words
            .iter()
            .filter_map(|w| letters(w).first().copied())
            .take(2)
            .collect()
    } else {
        words
            .first()
            .map(|w| letters(w).into_iter().take(2).collect())
            .unwrap_or_default()
    };
    let code: String = code
        .to_uppercase()
        .chars()
        .map(|c| if c.is_ascii() { c } else { 'X' })
        .collect();
    if code.is_empty() { "OB".to_string() } else { code }
}

/// Etasjen i en ID: tallet i navnet («2. etg» gir 2), K for kjeller og underetasjer, ellers første bokstav.
pub(crate) fn floor_part(name: &str) -> String {
    let n = name.trim().to_lowercase();
    if n.starts_with("kjeller")
        || n.starts_with("sokkel")
        || n.starts_with("under")
        || (n.starts_with('u') && n[1..].starts_with(|c: char| c.is_ascii_digit()))
    {
        return "K".into();
    }
    let digits: String = n
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit())
        .collect();
    if !digits.is_empty() {
        let t = digits.trim_start_matches('0');
        return if t.is_empty() { "0".into() } else { t.to_string() };
    }
    n.chars()
        .find(|c| c.is_alphabetic())
        .map(|c| c.to_uppercase().to_string())
        .unwrap_or_else(|| "0".into())
}

/// ID uten mellomrom og med store bokstaver.
fn normalize_code(code: &str) -> String {
    code.chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_uppercase()
        .chars()
        .take(16)
        .collect()
}

async fn check_code_free(tx: &mut Tx, site_id: Uuid, code: &str, except: Option<Uuid>) -> AppResult<()> {
    let used = sqlx::query_scalar!(
        r#"SELECT EXISTS (SELECT 1 FROM objects WHERE site_id = $1 AND upper(asset_code) = $2
                            AND ($3::uuid IS NULL OR id <> $3)) AS "used!""#,
        site_id,
        code,
        except
    )
    .fetch_one(&mut **tx)
    .await?;
    if used {
        return Err(AppError::BadRequest(format!(
            "ID-en {code} er allerede i bruk på stedet"
        )));
    }
    Ok(())
}

/// Foreslår neste ID på stedet: typekode, etasje og to sifre løpenummer («BS201»). Uten etasje: «BS01».
pub(crate) async fn suggest_code(
    tx: &mut Tx,
    site_id: Uuid,
    type_name: &str,
    floor: Option<&str>,
) -> AppResult<String> {
    let prefix = format!("{}{}", type_code(type_name), floor.map(floor_part).unwrap_or_default());
    let codes = sqlx::query_scalar!(
        r#"SELECT upper(asset_code) AS "code!" FROM objects WHERE site_id = $1 AND asset_code IS NOT NULL"#,
        site_id
    )
    .fetch_all(&mut **tx)
    .await?;
    let next = codes
        .iter()
        .filter_map(|c| c.strip_prefix(&prefix))
        .filter(|rest| !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()))
        .filter_map(|rest| rest.parse::<u32>().ok())
        .max()
        .map_or(1, |m| m + 1);
    Ok(format!("{prefix}{next:02}"))
}

/// Id-en som 22 tegn (base64url av de 16 bytene). Appene gjør den om til uuid igjen, uten oppslag.
fn compact_id(id: Uuid) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(id.as_bytes())
}

/// QR-etiketter (A4-PDF, tre i bredden) for objektene, til å klistre på brannslukkere, sluk og lignende.
#[utoipa::path(get, operation_id = "objekter_labels", path = "/api/objekter/etiketter", tag = "kjerne",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), LabelQuery),
    responses((status = 200, content_type = "application/pdf", body = Vec<u8>), (status = 400, body = ErrorBody),
              (status = 403, body = ErrorBody)))]
pub async fn labels(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<LabelQuery>,
) -> AppResult<impl IntoResponse> {
    ctx.require_manager()?;
    let base = q.base.trim().trim_end_matches('/');
    if !(base.starts_with("https://") || base.starts_with("http://")) || base.len() > 200 {
        return Err(AppError::BadRequest("Ugyldig adresse til web-appen".into()));
    }
    let mut tx = ctx.begin(&state.pool).await?;
    let mut objects = fetch(&mut tx, None, q.site_id, false).await?;
    // Objekter uten ID får en foreslått ID første gang etiketten lages, så den står på etiketten.
    for o in objects.iter_mut().filter(|o| o.asset_code.is_none()) {
        let floor = sqlx::query_scalar!(
            "SELECT f.name FROM objects o JOIN site_floors f ON f.id = o.floor_id WHERE o.id = $1",
            o.id
        )
        .fetch_optional(&mut *tx)
        .await?;
        let code = suggest_code(
            &mut tx,
            o.site_id,
            o.category.as_deref().unwrap_or(&o.name),
            floor.as_deref(),
        )
        .await?;
        sqlx::query!("UPDATE objects SET asset_code = $2 WHERE id = $1", o.id, code)
            .execute(&mut *tx)
            .await?;
        let before = o.clone();
        o.asset_code = Some(code);
        audit::record(
            &mut tx,
            ctx.audit("object.assign_code", "object", o.id, Some(&before), Some(&*o)),
        )
        .await?;
    }
    let org = profil::fetch(&mut tx, ctx.org_id).await?;
    tx.commit().await?;
    if objects.is_empty() {
        return Err(AppError::BadRequest("Ingen objekter å lage etiketter for".into()));
    }
    let mut labels = Vec::with_capacity(objects.len());
    for o in &objects {
        // Id-en kortes ned (22 tegn i stedet for 36), så koden får færre moduler og blir enklere å lese.
        let (dark, width) = qr_modules(&format!("{base}/o/{}", compact_id(o.id)))?;
        let place = [Some(o.site_name.as_str()), o.location.as_deref()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · ");
        // Det universelle navnet (typen) øverst. Uten type er det objektets eget navn.
        let (title, sub) = match o.category.as_deref().filter(|c| !c.trim().is_empty()) {
            Some(kind) => (kind.to_string(), format!("{} · {place}", o.name)),
            None => (o.name.clone(), place),
        };
        labels.push(Label {
            dark,
            width,
            title,
            sub,
            code: o.asset_code.clone().unwrap_or_default(),
        });
    }
    let title = match (q.site_id, objects.first()) {
        (Some(_), Some(o)) => format!("Etiketter {}", o.site_name),
        _ => "Etiketter".to_string(),
    };
    let mut pdf = Pdf::new(title.clone(), format!("{} · laget med SpjelkDrift", org.name));
    pdf.plain();
    pdf.labels(&labels);
    Ok(pdf_response(&title, pdf.render()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kort_id_og_kode() {
        let id = Uuid::parse_str("11111111-2222-3333-4444-555555555555").unwrap();
        assert_eq!(compact_id(id), "ERERESIiMzNERFVVVVVVVQ");
    }

    #[test]
    fn typekode_og_etasje() {
        assert_eq!(type_code("Brannslange"), "BS");
        assert_eq!(type_code("Slange"), "BS");
        assert_eq!(type_code("Branndør"), "BD");
        assert_eq!(type_code("Nødlys"), "NL");
        assert_eq!(type_code("Lekeplass"), "LE");
        assert_eq!(type_code("Lys i trapp"), "LI");
        assert_eq!(floor_part("2. etg"), "2");
        assert_eq!(floor_part("1. etasje"), "1");
        assert_eq!(floor_part("Kjeller"), "K");
        assert_eq!(floor_part("U1"), "K");
        assert_eq!(floor_part("Loft"), "L");
        assert_eq!(normalize_code(" bs 201 "), "BS201");
    }
}
