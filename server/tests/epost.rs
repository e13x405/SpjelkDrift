//! E-post: invitasjon og svar til kunden legges i køen og sendes over SMTP (her til en liten
//! falsk SMTP-server i testen).

mod common;

use std::sync::{Arc, Mutex};

use axum::http::StatusCode;
use common::{app, call, login, org};
use serde_json::{Value, json};
use sqlx::PgPool;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};

/// Svarer som en SMTP-server og samler opp det som sendes i DATA.
async fn fake_smtp() -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let mail = Arc::new(Mutex::new(Vec::new()));
    let store = mail.clone();
    tokio::spawn(async move {
        loop {
            let (socket, _) = listener.accept().await.unwrap();
            let store = store.clone();
            tokio::spawn(async move {
                let (r, mut w) = socket.into_split();
                let mut lines = BufReader::new(r).lines();
                w.write_all(b"220 test\r\n").await.unwrap();
                let mut data: Option<String> = None;
                while let Ok(Some(line)) = lines.next_line().await {
                    if let Some(buf) = data.as_mut() {
                        if line == "." {
                            store.lock().unwrap().push(data.take().unwrap());
                            w.write_all(b"250 ok\r\n").await.unwrap();
                        } else {
                            buf.push_str(&line);
                            buf.push('\n');
                        }
                        continue;
                    }
                    let cmd = line.to_uppercase();
                    let reply: &[u8] = if cmd.starts_with("EHLO") || cmd.starts_with("HELO") {
                        b"250 test\r\n"
                    } else if cmd.starts_with("DATA") {
                        data = Some(String::new());
                        b"354 go\r\n"
                    } else if cmd.starts_with("QUIT") {
                        w.write_all(b"221 bye\r\n").await.unwrap();
                        break;
                    } else {
                        b"250 ok\r\n"
                    };
                    w.write_all(reply).await.unwrap();
                }
            });
        }
    });
    (port, mail)
}

async fn run_jobs(pool: &PgPool) {
    while spjelkdrift_server::jobs::tick(pool).await.unwrap() {}
}

#[sqlx::test]
async fn invitasjon_og_svar_pa_epost(pool: PgPool) {
    let (port, mail) = fake_smtp().await;
    spjelkdrift_server::epost::init(spjelkdrift_server::epost::EpostConfig {
        smtp_url: Some(format!("smtp://127.0.0.1:{port}")),
        from: Some("SpjelkDrift <ikke-svar@spjelkdrift.no>".into()),
        app_url: Some("https://app.test".into()),
    });
    let (o, _) = org(&pool, "Troas", "admin@test.no").await;
    let app = app(pool.clone());
    let admin = login(&app, "admin@test.no").await;
    let (_, info) = call(&app, "GET", "/api/org", Some(&admin), Some(o), None).await;
    assert_eq!(info["email_enabled"], true);

    let (_, kunde) = call(
        &app,
        "POST",
        "/api/kunder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Lia", "kind": "privat" })),
    )
    .await;
    let (_, sted) = call(
        &app,
        "POST",
        "/api/steder",
        Some(&admin),
        Some(o),
        Some(json!({ "name": "Liaveien 4", "kind": "privat", "lat": 59.9, "lon": 10.7, "customer_id": kunde["id"] })),
    )
    .await;
    let (s, inv) = call(
        &app,
        "POST",
        "/api/org/invitasjoner",
        Some(&admin),
        Some(o),
        Some(json!({ "email": "styret@lia.no", "name": "Kari", "role": "kunde", "customer_id": kunde["id"], "send_email": true })),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{inv}");
    assert_eq!(inv["email_sent"], true);
    run_jobs(&pool).await;
    {
        let sendt = mail.lock().unwrap();
        assert_eq!(sendt.len(), 1);
        assert!(sendt[0].contains(&format!(
            "https://app.test/invitasjon/{}",
            inv["token"].as_str().unwrap()
        )));
    }
    // Lenken ligger ikke igjen i køen.
    let payloads: Vec<Value> = sqlx::query_scalar("SELECT payload FROM jobs WHERE kind = 'epost'")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(payloads, vec![json!({})]);

    let (_, svar) = call(
        &app,
        "POST",
        &format!("/api/invitasjon/{}", inv["token"].as_str().unwrap()),
        None,
        None,
        Some(json!({ "password": "et-langt-passord" })),
    )
    .await;
    let kari = svar["token"].as_str().unwrap().to_string();
    let (_, req) = call(
        &app,
        "POST",
        "/api/kundeside/foresporsler",
        Some(&kari),
        Some(o),
        Some(json!({ "site_id": sted["id"], "kind": "ekstra_tur" })),
    )
    .await;
    let (s, _) = call(
        &app,
        "PUT",
        &format!("/api/oppgaver/{}/svar", req["id"].as_str().unwrap()),
        Some(&admin),
        Some(o),
        Some(json!({ "reply": "Vi kommer i kveld." })),
    )
    .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    run_jobs(&pool).await;
    {
        let sendt = mail.lock().unwrap();
        assert_eq!(sendt.len(), 2);
        assert!(sendt[1].contains("Vi kommer i kveld."));
        assert!(sendt[1].contains("https://app.test/kundeside"));
    }

    // Kundens forespørsel utføres: kunden får beskjed.
    let (s, _) = call(
        &app,
        "POST",
        &format!("/api/oppgaver/{}/ferdig", req["id"].as_str().unwrap()),
        Some(&admin),
        Some(o),
        Some(json!({ "answers": [] })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    run_jobs(&pool).await;
    {
        let sendt = mail.lock().unwrap();
        assert_eq!(sendt.len(), 3);
        assert!(sendt[2].contains("styret@lia.no"));
        assert!(sendt[2].contains("Troas har utf"), "{}", sendt[2]);
    }

    // En feilmelding med e-post: den som meldte får beskjed når saken er utført. Med telefonnummer: ingenting.
    let mut ider = vec![];
    for kontakt in ["beboer@lia.no", "99887766"] {
        let id: uuid::Uuid = sqlx::query_scalar(
            "INSERT INTO tasks (organization_id, title, site_id, source, reporter_contact)
             VALUES ($1, 'Lyset i trappen virker ikke', $2, 'feilmelding', $3) RETURNING id",
        )
        .bind(o)
        .bind(sted["id"].as_str().unwrap().parse::<uuid::Uuid>().unwrap())
        .bind(kontakt)
        .fetch_one(&pool)
        .await
        .unwrap();
        ider.push(id);
    }
    for id in &ider {
        let (s, t) = call(
            &app,
            "POST",
            &format!("/api/oppgaver/{id}/ferdig"),
            Some(&admin),
            Some(o),
            Some(json!({ "answers": [] })),
        )
        .await;
        assert_eq!(s, StatusCode::OK, "{t}");
    }
    run_jobs(&pool).await;
    let sendt = mail.lock().unwrap();
    assert_eq!(sendt.len(), 4, "bare den med e-post");
    assert!(sendt[3].contains("beboer@lia.no"));
    assert!(sendt[3].contains("Liaveien 4"));
}
