//! Maler for egne vilkår på prisavtaler, f.eks. «Standard vinter». Malen kopieres inn i avtalen,
//! så en endring i malen endrer ikke avtaler som allerede er laget.

use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

use super::avtaler::MAX_TERMS;
use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::required_name,
    modules::Module,
};

#[derive(Serialize, ToSchema)]
pub struct TermTemplate {
    pub id: Uuid,
    pub name: String,
    pub body: String,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Deserialize, ToSchema)]
pub struct TermTemplateInput {
    pub name: String,
    pub body: String,
}

#[derive(Serialize, ToSchema)]
pub struct TermSuggestion {
    pub name: &'static str,
    pub body: &'static str,
}

/// Forslag til vilkår for brøyting, som bedriften kan starte fra og tilpasse.
pub const STANDARD_VINTER: &str = "\
Tidspunkt
Brøyting starter når det har kommet mer enn 5 cm snø. Innkjørsler og parkeringsplasser skal være \
brøytet innen kl. 07.00 på hverdager og kl. 09.00 i helger og på helligdager, så langt været tillater det. \
Ved vedvarende snøfall brøytes det fortløpende.

Strøing
Strøing med grus eller sand gjøres ved behov, eller når kunden ber om det. Strøing faktureres etter avtalte priser.

Kundens ansvar
- Biler, søppeldunker og andre hindringer skal være flyttet før brøyting.
- Kunden merker kummer, kantstein, beplantning og annet som kan bli skadet, med brøytestikker før sesongen.
- Snø fra tak og rundt dører og trapper måkes av kunden.

Skader
Leverandøren er ansvarlig for skade som skyldes uaktsomhet. Skade på umerkede gjenstander under snøen dekkes ikke. \
Skader meldes til leverandøren så snart de oppdages, og senest innen 14 dager.

Oppsigelse
Avtalen kan sies opp skriftlig av begge parter med én måneds varsel. Fastpris for sesongen betales i sin helhet \
når avtalen sies opp etter 1. desember.";

async fn fetch(tx: &mut Tx, id: Option<Uuid>) -> AppResult<Vec<TermTemplate>> {
    Ok(sqlx::query_as!(
        TermTemplate,
        "SELECT id, name, body, updated_at FROM agreement_term_templates WHERE ($1::uuid IS NULL OR id = $1) ORDER BY name",
        id
    )
    .fetch_all(&mut **tx)
    .await?)
}

fn check(input: &TermTemplateInput) -> AppResult<String> {
    if input.body.chars().count() > MAX_TERMS {
        return Err(AppError::BadRequest("Vilkårene er for lange".into()));
    }
    required_name(&input.name, "Malen")
}

#[utoipa::path(get, operation_id = "vilkar_list", path = "/api/sesongdrift/vilkarsmaler", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [TermTemplate]), (status = 403, body = ErrorBody)))]
pub async fn list(State(state): State<AppState>, ctx: OrgContext) -> AppResult<Json<Vec<TermTemplate>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None).await?;
    tx.commit().await?;
    Ok(Json(list))
}

/// Forslag til vilkår for brøyting. Ikke lagret; bruk det som utgangspunkt for en egen mal.
#[utoipa::path(get, operation_id = "vilkar_forslag", path = "/api/sesongdrift/vilkarsmaler/forslag",
    tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    responses((status = 200, body = [TermSuggestion]), (status = 403, body = ErrorBody)))]
pub async fn suggestions(ctx: OrgContext) -> AppResult<Json<Vec<TermSuggestion>>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    Ok(Json(vec![TermSuggestion {
        name: "Standard vinter",
        body: STANDARD_VINTER,
    }]))
}

#[utoipa::path(post, operation_id = "vilkar_create", path = "/api/sesongdrift/vilkarsmaler", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = TermTemplateInput,
    responses((status = 200, body = TermTemplate), (status = 400, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<TermTemplateInput>,
) -> AppResult<Json<TermTemplate>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let name = check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let id = sqlx::query_scalar!(
        "INSERT INTO agreement_term_templates (organization_id, name, body) VALUES ($1, $2, $3) RETURNING id",
        ctx.org_id,
        name,
        input.body.trim(),
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(duplicate)?;
    let created = fetch(&mut tx, Some(id)).await?.pop().ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit(
            "terms_template.create",
            "terms_template",
            id,
            None::<&()>,
            Some(&created),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

#[utoipa::path(put, operation_id = "vilkar_update", path = "/api/sesongdrift/vilkarsmaler/{id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    request_body = TermTemplateInput,
    responses((status = 200, body = TermTemplate), (status = 404, body = ErrorBody), (status = 409, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<TermTemplateInput>,
) -> AppResult<Json<TermTemplate>> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let name = check(&input)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch(&mut tx, Some(id)).await?.pop().ok_or(AppError::NotFound)?;
    sqlx::query!(
        "UPDATE agreement_term_templates SET name = $2, body = $3, updated_at = now() WHERE id = $1",
        id,
        name,
        input.body.trim(),
    )
    .execute(&mut *tx)
    .await
    .map_err(duplicate)?;
    let after = fetch(&mut tx, Some(id)).await?.pop().ok_or(AppError::NotFound)?;
    audit::record(
        &mut tx,
        ctx.audit(
            "terms_template.update",
            "terms_template",
            id,
            Some(&before),
            Some(&after),
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}

#[utoipa::path(delete, operation_id = "vilkar_delete", path = "/api/sesongdrift/vilkarsmaler/{id}", tag = "sesongdrift",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."),
           ("id" = Uuid, Path)),
    responses((status = 204), (status = 404, body = ErrorBody)))]
pub async fn delete(State(state): State<AppState>, ctx: OrgContext, Path(id): Path<Uuid>) -> AppResult<StatusCode> {
    ctx.require_module(Module::Sesongdrift)?;
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch(&mut tx, Some(id)).await?.pop().ok_or(AppError::NotFound)?;
    sqlx::query!("DELETE FROM agreement_term_templates WHERE id = $1", id)
        .execute(&mut *tx)
        .await?;
    audit::record(
        &mut tx,
        ctx.audit(
            "terms_template.delete",
            "terms_template",
            id,
            Some(&before),
            None::<&()>,
        ),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

fn duplicate(e: sqlx::Error) -> AppError {
    match &e {
        sqlx::Error::Database(d) if d.code().as_deref() == Some("23505") => {
            AppError::Conflict("Det finnes allerede en mal med det navnet".into())
        }
        _ => e.into(),
    }
}
