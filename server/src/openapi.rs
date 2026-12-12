use utoipa::{
    Modify, OpenApi,
    openapi::security::{ApiKey, ApiKeyValue, HttpAuthScheme, HttpBuilder, SecurityScheme},
};

#[derive(OpenApi)]
#[openapi(
    info(title = "SpjelkDrift API", description = "API for web-appen, mobilappen og integrasjoner."),
    modifiers(&Security),
    security(("bearer" = []), ("cookie" = []))
)]
pub struct ApiDoc;

struct Security;

impl Modify for Security {
    fn modify(&self, openapi: &mut utoipa::openapi::OpenApi) {
        let components = openapi.components.get_or_insert_with(Default::default);
        components.add_security_scheme(
            "bearer",
            SecurityScheme::Http(HttpBuilder::new().scheme(HttpAuthScheme::Bearer).build()),
        );
        components.add_security_scheme(
            "cookie",
            SecurityScheme::ApiKey(ApiKey::Cookie(ApiKeyValue::new(crate::auth::SESSION_COOKIE))),
        );
    }
}

pub fn spec() -> utoipa::openapi::OpenApi {
    crate::app::api_router().split_for_parts().1
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    /// Like operationId-er får openapi-typescript til å slå operasjoner sammen, med feil typer som følge.
    #[test]
    fn operasjons_id_er_unike() {
        let spec = super::spec();
        let mut seen = HashSet::new();
        for (path, item) in &spec.paths.paths {
            for op in [&item.get, &item.post, &item.put, &item.delete, &item.patch]
                .into_iter()
                .flatten()
            {
                let id = op.operation_id.clone().unwrap_or_default();
                assert!(
                    seen.insert(id.clone()),
                    "operationId «{id}» brukes flere ganger ({path})"
                );
            }
        }
    }
}
