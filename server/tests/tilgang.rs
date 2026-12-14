//! Vakt mot glemt innlogging: hvert endepunkt i API-et som ikke er merket offentlig (`security(())`),
//! skal svare 401 uten innlogging. Et nytt endepunkt som glemmer `OrgContext`/`CurrentUser`, faller her.

mod common;

use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use common::app;
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

#[sqlx::test]
async fn alt_som_ikke_er_offentlig_krever_innlogging(pool: PgPool) {
    let app = app(pool);
    let spec = spjelkdrift_server::openapi::spec();
    let id = Uuid::new_v4().to_string();
    let mut feil = Vec::new();
    let mut sjekket = 0;
    for (path, item) in &spec.paths.paths {
        let ops = [
            ("GET", &item.get),
            ("POST", &item.post),
            ("PUT", &item.put),
            ("DELETE", &item.delete),
            ("PATCH", &item.patch),
        ];
        for (method, op) in ops {
            let Some(op) = op else { continue };
            // `security(())` gir ett tomt krav: offentlig med vilje.
            let offentlig = op.security.as_ref().is_some_and(|s| {
                s.iter()
                    .any(|k| serde_json::to_value(k).is_ok_and(|v| v.as_object().is_some_and(|o| o.is_empty())))
            });
            if offentlig {
                continue;
            }
            // Stiparametre fylles med en gyldig uuid, så det er innloggingen som stopper kallet.
            let mut uri = String::new();
            let mut i = 0;
            while let Some(start) = path[i..].find('{') {
                let end = path[i + start..].find('}').unwrap();
                uri.push_str(&path[i..i + start]);
                uri.push_str(&id);
                i += start + end + 1;
            }
            uri.push_str(&path[i..]);
            let mut req = Request::builder()
                .method(method)
                .uri(&uri)
                .header("x-org-id", Uuid::new_v4().to_string());
            let body = if method == "GET" || method == "DELETE" {
                Body::empty()
            } else {
                req = req.header(header::CONTENT_TYPE, "application/json");
                Body::from("{}")
            };
            let status = app.clone().oneshot(req.body(body).unwrap()).await.unwrap().status();
            sjekket += 1;
            if status != StatusCode::UNAUTHORIZED {
                feil.push(format!("{method} {path} ga {status}"));
            }
        }
    }
    assert!(sjekket > 100, "fant bare {sjekket} endepunkter");
    assert!(feil.is_empty(), "Svarte ikke 401 uten innlogging:\n{}", feil.join("\n"));
}
