use std::sync::Arc;

use clap::{Parser, Subcommand};
use rand::{Rng, distributions::Alphanumeric};
use spjelkdrift_server::{
    AppState,
    config::Config,
    db, jobs, openapi,
    orgs::{self, NewOrg},
    router, vegdata,
};
use tracing_subscriber::EnvFilter;

#[derive(Parser)]
#[command(name = "spjelkdrift", about = "SpjelkDrift-serveren")]
struct Cli {
    #[command(subcommand)]
    cmd: Option<Cmd>,
    #[command(flatten)]
    cfg: Config,
}

#[derive(Subcommand)]
enum Cmd {
    /// Kjør migrasjoner og start serveren (standard).
    Serve,
    /// Kjør bare migrasjonene.
    Migrate,
    /// Skriv ut OpenAPI-spesifikasjonen som JSON.
    Openapi,
    /// Opprett en organisasjon med en administrator. Skriver ut et engangspassord.
    CreateOrg {
        #[arg(long)]
        name: String,
        #[arg(long)]
        admin_email: String,
        #[arg(long)]
        admin_name: String,
    },
    /// Opprett (eller nullstill) plattform-administratoren med tofaktor. Skriver ut et engangspassord
    /// og koden til autentiseringsappen. Gamle økter for brukeren slettes.
    CreatePlatformAdmin {
        #[arg(long)]
        email: String,
        #[arg(long, default_value = "SpjelkDrift support")]
        name: String,
        /// Eget passord, for en demo-konto lokalt. Uten den lages et tilfeldig.
        #[arg(long)]
        password: Option<String>,
    },
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    let cmd = cli.cmd.unwrap_or(Cmd::Serve);

    if let Cmd::Openapi = cmd {
        println!("{}", openapi::spec().to_pretty_json()?);
        return Ok(());
    }

    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info,tower_http=info".into()))
        .init();

    let cfg = cli.cfg;
    let owner = db::connect(cfg.owner_url()?).await?;

    match cmd {
        Cmd::Openapi => unreachable!(),
        Cmd::Migrate => {
            db::migrate(&owner).await?;
            tracing::info!("migrasjoner kjørt");
        }
        Cmd::CreateOrg {
            name,
            admin_email,
            admin_name,
        } => {
            db::migrate(&owner).await?;
            let password: String = rand::thread_rng()
                .sample_iter(&Alphanumeric)
                .take(16)
                .map(char::from)
                .collect();
            let created = orgs::create_org(
                &owner,
                NewOrg {
                    name: &name,
                    admin_email: &admin_email,
                    admin_name: &admin_name,
                    admin_password: &password,
                },
            )
            .await?;
            println!("Organisasjon: {} ({})", name, created.org_id);
            if created.user_was_new {
                println!("Administrator: {admin_email}\nEngangspassord: {password}");
            } else {
                println!("Administrator: {admin_email} (fantes fra før, passordet er uendret)");
            }
        }
        Cmd::CreatePlatformAdmin { email, name, password } => {
            db::migrate(&owner).await?;
            let password: String = password.unwrap_or_else(|| {
                rand::thread_rng()
                    .sample_iter(&Alphanumeric)
                    .take(20)
                    .map(char::from)
                    .collect()
            });
            let created = orgs::create_platform_admin(&owner, &email, &name, &password).await?;
            println!("Plattform-administrator: {email}");
            println!("Engangspassord: {password}");
            println!("\nLegg inn tofaktor i autentiseringsappen (Microsoft/Google Authenticator, 1Password):");
            println!("Hemmelighet: {}", created.totp_secret);
            println!("Eller lag QR-kode av: {}", created.otpauth_uri);
            println!("\nTips: bruk en egen e-postadresse, ikke den du bruker som kunde.");
        }
        Cmd::Serve => {
            if cfg.lokal_uten_tofaktor && cfg.cookie_secure {
                anyhow::bail!("LOKAL_UTEN_TOFAKTOR er bare for utvikling, og kan ikke brukes med COOKIE_SECURE=true");
            }
            if cfg.lokal_uten_tofaktor {
                tracing::warn!("tofaktor er slått av (LOKAL_UTEN_TOFAKTOR), bare for lokal utvikling");
            }
            db::migrate(&owner).await?;
            owner.close().await;
            let pool = db::connect(cfg.app_url()?).await?;
            spjelkdrift_server::epost::init(cfg.epost());
            if cfg.run_worker {
                tokio::spawn(jobs::run_worker(pool.clone(), cfg.varsel()));
                tokio::spawn(vegdata::run(pool.clone(), cfg.nvdb_objekt_url.clone()));
            }
            let bind = cfg.bind;
            let app = router(AppState {
                pool,
                cfg: Arc::new(cfg),
            });
            let listener = tokio::net::TcpListener::bind(bind).await?;
            tracing::info!(%bind, "SpjelkDrift lytter");
            axum::serve(listener, app).with_graceful_shutdown(shutdown()).await?;
        }
    }
    Ok(())
}

async fn shutdown() {
    let ctrl_c = async {
        tokio::signal::ctrl_c().await.ok();
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = term => {} }
}
