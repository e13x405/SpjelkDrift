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

    /// Vegnettet fra Vegvesenets åpne NVDB-API, for å finne veiene i et tegnet område i ruteeditoren.
    #[arg(
        long,
        env = "NVDB_URL",
        default_value = "https://nvdbapiles.atlas.vegvesen.no/vegnett/api/v4/veglenkesekvenser/segmentert"
    )]
    pub nvdb_url: String,

    /// Vegobjektene i NVDB, for fartshumper og kummer på stedene. Tom: hentes ikke.
    #[arg(
        long,
        env = "NVDB_OBJEKT_URL",
        default_value = "https://nvdbapiles.atlas.vegvesen.no/vegobjekter/api/v4/vegobjekter"
    )]
    pub nvdb_objekt_url: String,

    /// Bakgrunnskart i PDF-rapporter (Kartverkets åpne kartfliser), med {z}, {y} og {x}. Tom: uten bakgrunnskart.
    #[arg(
        long,
        env = "KART_FLIS_URL",
        default_value = "https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png"
    )]
    pub kart_flis_url: String,

    /// Adressesøk for import av steder uten koordinater (Kartverkets åpne adresse-API).
    #[arg(
        long,
        env = "ADRESSE_SOK_URL",
        default_value = "https://ws.geonorge.no/adresser/v1/sok"
    )]
    pub adresse_sok_url: String,

    /// Varsler til plattform-administratoren (ny demoforespørsel) som push via ntfy, for eksempel
    /// https://ntfy.sh/spjelkdrift-<langt-tilfeldig-navn>. Uten den logges varslene bare.
    #[arg(long, env = "VARSEL_NTFY_URL")]
    pub varsel_ntfy_url: Option<String>,

    /// Send varslene også som e-post til denne adressen (ntfy.sh videresender). Valgfri.
    #[arg(long, env = "VARSEL_EPOST")]
    pub varsel_epost: Option<String>,

    /// Adressen til web-appen, for lenker i varsler. For eksempel https://app.spjelkdrift.no.
    #[arg(long, env = "APP_URL")]
    pub app_url: Option<String>,

    /// Adressen folk logger inn på i nettleseren, f.eks. https://app.spjelkdrift.no. Uten den brukes APP_URL.
    /// Passnøklene bindes til domenet og krever https (localhost går også), ellers er de av. Byttes domenet, må alle
    /// legge til passnøkkelen på nytt.
    #[arg(long, env = "INNLOGGING_URL")]
    pub innlogging_url: Option<String>,

    /// Innlogging med Google. Nøklene lages i Google Cloud Console (se deploy/README.md). Uten dem er knappen skjult.
    #[arg(long, env = "GOOGLE_CLIENT_ID")]
    pub google_client_id: Option<String>,

    #[arg(long, env = "GOOGLE_CLIENT_SECRET")]
    pub google_client_secret: Option<String>,

    /// Adressene hos Google. Byttes bare i tester.
    #[arg(
        long,
        env = "GOOGLE_AUTH_URL",
        default_value = "https://accounts.google.com/o/oauth2/v2/auth"
    )]
    pub google_auth_url: String,

    #[arg(
        long,
        env = "GOOGLE_TOKEN_URL",
        default_value = "https://oauth2.googleapis.com/token"
    )]
    pub google_token_url: String,

    /// Nettsidene som får sende «Book demo»-skjemaet hit, kommaseparert.
    /// For eksempel https://spjelkdrift.no,https://www.spjelkdrift.no.
    #[arg(long, env = "LEADS_ORIGINS", value_delimiter = ',')]
    pub leads_origins: Vec<String>,

    /// SMTP-server for e-post (invitasjoner, svar til kunder), for eksempel
    /// smtps://bruker:passord@smtp.domene.no. Uten den sendes ingen e-post. Krever også SMTP_FROM og APP_URL.
    #[arg(long, env = "SMTP_URL")]
    pub smtp_url: Option<String>,

    /// Avsender for e-post, for eksempel «SpjelkDrift <ikke-svar@spjelkdrift.no>».
    #[arg(long, env = "SMTP_FROM")]
    pub smtp_from: Option<String>,

    /// Bare lokalt: hopp over tofaktor ved innlogging, for demo-kontoer på en utviklingsmaskin.
    /// Serveren nekter å starte med denne når COOKIE_SECURE er på, altså i drift.
    #[arg(long, env = "LOKAL_UTEN_TOFAKTOR", default_value_t = false, action = clap::ArgAction::Set)]
    pub lokal_uten_tofaktor: bool,

    /// Kjør bakgrunnsjobber i denne prosessen.
    #[arg(long, env = "RUN_WORKER", default_value_t = true, action = clap::ArgAction::Set)]
    pub run_worker: bool,
}

impl Config {
    pub fn epost(&self) -> crate::epost::EpostConfig {
        crate::epost::EpostConfig {
            smtp_url: self.smtp_url.clone(),
            from: self.smtp_from.clone(),
            app_url: self.app_url.clone(),
        }
    }

    pub fn varsel(&self) -> crate::varsel::VarselConfig {
        crate::varsel::VarselConfig {
            ntfy_url: self.varsel_ntfy_url.clone(),
            epost: self.varsel_epost.clone(),
            app_url: self.app_url.clone(),
        }
    }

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
