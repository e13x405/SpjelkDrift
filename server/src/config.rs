use std::{net::SocketAddr, path::PathBuf};

/// Innstillinger. Alle kan settes som miljøvariabler (se `.env.example`).
#[derive(clap::Args, Clone, Debug)]
pub struct Config {
    /// Eier-rollen. Brukes til migrasjoner og admin-kommandoer.
    #[arg(long, env = "DATABASE_URL")]
    pub database_url: Option<String>,

    /// Rollen serveren kjører som (spjelkdrift_app). Faller tilbake til DATABASE_URL i utvikling.
    #[arg(long, env = "APP_DATABASE_URL")]
    pub app_database_url: Option<String>,

    #[arg(long, env = "BIND", default_value = "0.0.0.0:8080")]
    pub bind: SocketAddr,

    /// Mappe med ferdigbygget web-app. Serveren leverer den på alle stier som ikke er /api.
    #[arg(long, env = "WEB_DIST")]
    pub web_dist: Option<PathBuf>,

    /// Sett til false bare lokalt uten HTTPS.
    #[arg(long, env = "COOKIE_SECURE", default_value_t = true, action = clap::ArgAction::Set)]
    pub cookie_secure: bool,

    /// OSRM for å la tegnede veier følge veinettet, på internt nett uten TLS, f.eks. http://osrm:5000.
    /// Uten den tegnes rette streker.
    #[arg(long, env = "OSRM_URL")]
    pub osrm_url: Option<String>,

    /// Kjør bakgrunnsjobber i denne prosessen.
    #[arg(long, env = "RUN_WORKER", default_value_t = true, action = clap::ArgAction::Set)]
    pub run_worker: bool,
}

impl Config {
    pub fn owner_url(&self) -> anyhow::Result<&str> {
        self.database_url
            .as_deref()
            .ok_or_else(|| anyhow::anyhow!("DATABASE_URL mangler"))
    }

    pub fn app_url(&self) -> anyhow::Result<&str> {
        match self.app_database_url.as_deref() {
            Some(url) => Ok(url),
            None => self.owner_url(),
        }
    }
}
