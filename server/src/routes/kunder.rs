//! Kunder: sluttkundene som får utført arbeid, og som prisavtalene gjelder.

use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::{
    app::AppState,
    audit,
    auth::OrgContext,
    db::Tx,
    error::{AppError, AppResult, ErrorBody},
    kinds::{CustomerKind, WorkScope, clean, contact_name, required_name},
};

#[derive(Serialize, ToSchema)]
pub struct Customer {
    pub id: Uuid,
    pub name: String,
    pub kind: CustomerKind,
    /// Kundenummeret i regnskapssystemet. Tas med i fakturagrunnlaget.
    pub customer_number: Option<String>,
    /// Den man ringer hos kunden. Nummeret er `phone`.
    pub contact_name: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub address: Option<String>,
    pub note: Option<String>,
    /// Kunden får push og e-post når stedene er brøytet.
    pub notify_visits: bool,
    /// Brøyting, strøing eller begge deler. Gjelder alle stedene uten eget valg.
    pub work: WorkScope,
    pub archived: bool,
}

#[derive(Deserialize, ToSchema)]
pub struct CustomerInput {
    pub name: String,
    pub kind: CustomerKind,
    /// Kundenummeret i regnskapssystemet. Tas med i fakturagrunnlaget.
    pub customer_number: Option<String>,
    /// Den man ringer hos kunden. Nummeret er `phone`.
    pub contact_name: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub address: Option<String>,
    pub note: Option<String>,
    /// Varsel til kunden når stedene er brøytet. Utelatt: uendret (av for nye kunder).
    pub notify_visits: Option<bool>,
    /// Brøyting, strøing eller begge deler. Utelatt: uendret (begge for nye kunder).
    #[serde(default)]
    pub work: Option<WorkScope>,
    #[serde(default)]
    pub archived: bool,
}

#[derive(Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct ListQuery {
    /// Ta med arkiverte.
    #[serde(default)]
    pub arkiverte: bool,
}

fn duplicate_number(e: sqlx::Error) -> AppError {
    match &e {
        sqlx::Error::Database(d) if d.code().as_deref() == Some("23505") => {
            AppError::Conflict("Kundenummeret er allerede brukt på en annen kunde".into())
        }
        _ => AppError::Db(e),
    }
}

async fn fetch(tx: &mut Tx, id: Option<Uuid>, include_archived: bool) -> AppResult<Vec<Customer>> {
    let rows = sqlx::query!(
        r#"SELECT id, name, kind, customer_number, contact_name, email, phone, address, note,
                  notify_visits, work, archived_at IS NOT NULL AS "archived!"
             FROM customers
            WHERE ($1::uuid IS NULL OR id = $1)
              AND ($2 OR archived_at IS NULL)
            ORDER BY name"#,
        id,
        include_archived,
    )
    .fetch_all(&mut **tx)
    .await?;
    rows.into_iter()
        .map(|r| {
            Ok(Customer {
                id: r.id,
                name: r.name,
                kind: CustomerKind::from_db(&r.kind)?,
                customer_number: r.customer_number,
                contact_name: r.contact_name,
                email: r.email,
                phone: r.phone,
                address: r.address,
                note: r.note,
                notify_visits: r.notify_visits,
                work: WorkScope::from_db(&r.work)?,
                archived: r.archived,
            })
        })
        .collect()
}

pub(crate) async fn fetch_one(tx: &mut Tx, id: Uuid) -> AppResult<Customer> {
    fetch(tx, Some(id), true).await?.pop().ok_or(AppError::NotFound)
}

/// Alle kunder. Bare driftsleder og administrator.
#[utoipa::path(get, operation_id = "kunder_list", path = "/api/kunder", tag = "kunder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ListQuery),
    responses((status = 200, body = [Customer]), (status = 403, body = ErrorBody)))]
pub async fn list(
    State(state): State<AppState>,
    ctx: OrgContext,
    Query(q): Query<ListQuery>,
) -> AppResult<Json<Vec<Customer>>> {
    ctx.require_manager()?;
    let mut tx = ctx.begin(&state.pool).await?;
    let list = fetch(&mut tx, None, q.arkiverte).await?;
    tx.commit().await?;
    Ok(Json(list))
}

#[utoipa::path(post, operation_id = "kunder_create", path = "/api/kunder", tag = "kunder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten.")),
    request_body = CustomerInput,
    responses((status = 200, body = Customer), (status = 400, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn create(
    State(state): State<AppState>,
    ctx: OrgContext,
    Json(input): Json<CustomerInput>,
) -> AppResult<Json<Customer>> {
    ctx.require_manager()?;
    let name = required_name(&input.name, "Kunden")?;
    let number = clean(input.customer_number.clone());
    let contact = contact_name(input.contact_name)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let id = sqlx::query_scalar!(
        r#"INSERT INTO customers (organization_id, name, kind, email, phone, address, note, archived_at, customer_number,
                                  notify_visits, contact_name, work)
           VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8 THEN now() END, $9, COALESCE($10, false), $11, COALESCE($12, 'begge'))
           RETURNING id"#,
        ctx.org_id,
        name,
        input.kind.as_str(),
        clean(input.email),
        clean(input.phone),
        clean(input.address),
        clean(input.note),
        input.archived,
        number,
        input.notify_visits,
        contact,
        input.work.map(|w| w.as_str()),
    )
    .fetch_one(&mut *tx)
    .await
    .map_err(duplicate_number)?;
    let created = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("customer.create", "customer", id, None::<&()>, Some(&created)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(created))
}

#[utoipa::path(put, operation_id = "kunder_update", path = "/api/kunder/{id}", tag = "kunder",
    params(("x-org-id" = Option<Uuid>, Header, description = "Organisasjonen. Settes av API-klienten."), ("id" = Uuid, Path)),
    request_body = CustomerInput,
    responses((status = 200, body = Customer), (status = 404, body = ErrorBody), (status = 403, body = ErrorBody)))]
pub async fn update(
    State(state): State<AppState>,
    ctx: OrgContext,
    Path(id): Path<Uuid>,
    Json(input): Json<CustomerInput>,
) -> AppResult<Json<Customer>> {
    ctx.require_manager()?;
    let name = required_name(&input.name, "Kunden")?;
    let number = clean(input.customer_number.clone());
    let contact = contact_name(input.contact_name)?;
    let mut tx = ctx.begin(&state.pool).await?;
    let before = fetch_one(&mut tx, id).await?;
    sqlx::query!(
        r#"UPDATE customers
              SET name = $2, kind = $3, email = $4, phone = $5, address = $6, note = $7,
                  archived_at = CASE WHEN $8 THEN COALESCE(archived_at, now()) END, customer_number = $9,
                  notify_visits = COALESCE($10, notify_visits), contact_name = $11, work = COALESCE($12, work)
            WHERE id = $1"#,
        id,
        name,
        input.kind.as_str(),
        clean(input.email),
        clean(input.phone),
        clean(input.address),
        clean(input.note),
        input.archived,
        number,
        input.notify_visits,
        contact,
        input.work.map(|w| w.as_str()),
    )
    .execute(&mut *tx)
    .await
    .map_err(duplicate_number)?;
    let after = fetch_one(&mut tx, id).await?;
    audit::record(
        &mut tx,
        ctx.audit("customer.update", "customer", id, Some(&before), Some(&after)),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(after))
}
