//! Faste verdier som lagres som tekst i databasen (med CHECK) og vises som enum i API-et.

use crate::error::AppError;

macro_rules! text_enum {
    ($(#[$m:meta])* $name:ident { $($(#[$vm:meta])* $var:ident => $s:literal),+ $(,)? }) => {
        $(#[$m])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, serde::Serialize, serde::Deserialize, utoipa::ToSchema)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { $($(#[$vm])* $var),+ }

        impl $name {
            pub fn as_str(self) -> &'static str {
                match self { $($name::$var => $s),+ }
            }

            /// Leser verdien fra databasen. En ukjent verdi er en feil hos oss, ikke hos klienten.
            pub fn from_db(s: &str) -> Result<Self, AppError> {
                match s {
                    $($s => Ok($name::$var),)+
                    other => Err(AppError::Other(anyhow::anyhow!(
                        "ukjent {} i databasen: {other}", stringify!($name)
                    ))),
                }
            }
        }
    };
}

text_enum!(
    /// Hva slags kunde.
    CustomerKind {
        Privat => "privat",
        Bedrift => "bedrift",
        Offentlig => "offentlig",
    }
);

text_enum!(
    /// Hva som skal gjøres hos kunden eller på stedet.
    WorkScope {
        /// Både brøyting og strøing.
        Begge => "begge",
        /// Bare brøyting.
        Broyting => "broyting",
        /// Bare strøing.
        Stroing => "stroing",
    }
);

text_enum!(
    /// Stedets eget valg av hva som skal gjøres.
    SiteWork {
        /// Det samme som kunden. Uten kunde: begge deler.
        SomKunden => "som_kunden",
        Begge => "begge",
        Broyting => "broyting",
        Stroing => "stroing",
    }
);

text_enum!(
    /// Hva slags sted. Samme rute kan blande alle typene.
    SiteKind {
        Vei => "vei",
        Parkering => "parkering",
        Naering => "naering",
        Privat => "privat",
        Annet => "annet",
    }
);

text_enum!(
    /// Det sjåføren trenger å vite om på et sted.
    SitePointKind {
        /// Kumlokk.
        Kum => "kum",
        Fartshump => "fartshump",
        /// Kantstein eller annen kant skjæret kan ta i.
        Kant => "kant",
        /// Noe annet å passe på.
        Hinder => "hinder",
        /// Her skal snøen ligge.
        Snoplass => "snoplass",
    }
);

text_enum!(
    /// Linjetype i en prisavtale.
    PriceKind {
        /// Fast beløp for avtaleperioden.
        Fastpris => "fastpris",
        /// Beløp per tur, eventuelt først etter `after_visits` turer.
        PerTur => "per_tur",
        /// Beløp per time.
        PerTime => "per_time",
        /// Beløp per utført jobb (oppgave i sesongdrift på stedet), f.eks. gressklipp.
        PerJobb => "per_jobb",
    }
);

text_enum!(
    /// Status som sjåføren setter på et sted under en tur.
    VisitMark {
        Ferdig => "ferdig",
        HoppetOver => "hoppet_over",
    }
);

text_enum!(
    /// Hvorfor sjåføren hoppet over stedet.
    SkipReason {
        BilIVeien => "bil_i_veien",
        LastPort => "last_port",
        AlleredeRyddet => "allerede_ryddet",
        IkkeBehov => "ikke_behov",
    }
);

impl SkipReason {
    /// Slik det står i turrapporten, med liten forbokstav.
    pub fn label(self) -> &'static str {
        match self {
            SkipReason::BilIVeien => "bil i veien",
            SkipReason::LastPort => "låst port",
            SkipReason::AlleredeRyddet => "allerede ryddet",
            SkipReason::IkkeBehov => "ikke behov",
        }
    }
}

text_enum!(
    /// Hva bildet fra turen dokumenterer.
    PhotoKind {
        Skade => "skade",
        BilIVeien => "bil_i_veien",
        Hinder => "hinder",
        Annet => "annet",
    }
);

impl PhotoKind {
    /// Slik det står under bildet i turrapporten. «Annet» sier ingenting der.
    pub fn label(self) -> Option<&'static str> {
        match self {
            PhotoKind::Skade => Some("Skade"),
            PhotoKind::BilIVeien => Some("Bil i veien"),
            PhotoKind::Hinder => Some("Hinder"),
            PhotoKind::Annet => None,
        }
    }
}

text_enum!(
    /// Hva sjåføren gjør på turen. Kan byttes underveis.
    TripActivity {
        Broyting => "broyting",
        Stroing => "stroing",
        Hovling => "hovling",
        /// Bortkjøring av snø.
        Bortkjoring => "bortkjoring",
        Annet => "annet",
    }
);

impl TripActivity {
    /// Navnet slik det står i fakturagrunnlag og PDF, med liten forbokstav.
    pub fn label(self) -> &'static str {
        match self {
            TripActivity::Broyting => "brøyting",
            TripActivity::Stroing => "strøing",
            TripActivity::Hovling => "høvling",
            TripActivity::Bortkjoring => "bortkjøring av snø",
            TripActivity::Annet => "annet arbeid",
        }
    }
}

text_enum!(
    /// Status for et sted på turen, slik appen viser den.
    StopStatus {
        /// Ikke besøkt ennå.
        Venter => "venter",
        /// GPS har sett bilen på stedet.
        Besokt => "besokt",
        Ferdig => "ferdig",
        HoppetOver => "hoppet_over",
    }
);

text_enum!(
    /// Når GPS-en og sjåføren ikke er enige om et sted på en avsluttet tur.
    StopCheck {
        /// Markert ferdig, men bilen var ikke i nærheten.
        IkkeSett => "ikke_sett",
        /// Bilen sto på stedet, men det er ikke markert.
        IkkeMarkert => "ikke_markert",
        /// Markert ferdig, men GPS-en var borte, så vi kan ikke se om bilen var der. Ikke noe å sjekke.
        GpsMangler => "gps_mangler",
    }
);

text_enum!(
    /// Hva som må avklares før summen til kunden er riktig.
    InvoiceIssueKind {
        /// Ingen avtale har pris for stedet eller aktiviteten den dagen.
        ManglerPris => "mangler_pris",
        /// Stedet er ikke knyttet til noen kunde.
        UtenKunde => "uten_kunde",
        /// Besøket står under «Bør sjekkes».
        BorSjekkes => "bor_sjekkes",
        /// Priset per time, men tiden er ikke godkjent.
        ManglerTid => "mangler_tid",
        /// Fastpris uten startdato, så vi vet ikke når den skal faktureres.
        ManglerStartdato => "mangler_startdato",
        /// To like priser gjelder for det samme besøket. Begge er tatt med.
        ToPriser => "to_priser",
        /// Utført jobb (oppgave) uten pris.
        JobbUtenPris => "jobb_uten_pris",
    }
);

text_enum!(
    /// Hvorfor et besøk ikke gir en egen sum.
    IncludedReason {
        Fastpris => "fastpris",
        /// Avtalen har pris per tur først etter et antall turer.
        UnderTerskel => "under_terskel",
    }
);

text_enum!(
    TimeStatus {
        Lagret => "lagret",
        Godkjent => "godkjent",
    }
);

text_enum!(
    /// Hvor langt en oppgave har kommet.
    TaskStatus {
        Apen => "apen",
        Pagar => "pagar",
        Utfort => "utfort",
        Avbrutt => "avbrutt",
    }
);

text_enum!(
    /// Enhet for hvor ofte en plan gjentas.
    IntervalUnit {
        Dag => "dag",
        Uke => "uke",
        Maaned => "maaned",
        Aar => "aar",
    }
);

text_enum!(
    /// Hvor en oppgave kom fra.
    TaskSource {
        Manuell => "manuell",
        Feilmelding => "feilmelding",
        Plan => "plan",
        /// Forespørsel eller melding fra kundesiden.
        Kunde => "kunde",
    }
);

text_enum!(
    /// Hva slags punkt i en sjekkliste.
    ChecklistItemKind {
        /// OK eller avvik.
        Sjekk => "sjekk",
        /// Fritekst.
        Tekst => "tekst",
        /// Et tall, for eksempel trykk på et slukkeapparat.
        Tall => "tall",
    }
);

text_enum!(
    /// Hvor alvorlig et avvik er.
    Severity {
        Lav => "lav",
        Middels => "middels",
        Hoy => "hoy",
    }
);

text_enum!(
    /// Om et avvik er åpent eller lukket.
    DeviationStatus {
        Apen => "apen",
        Lukket => "lukket",
    }
);

text_enum!(
    /// Status for et tiltak i vedlikeholdsplanen.
    MaintenanceStatus {
        Planlagt => "planlagt",
        Utfort => "utfort",
        /// Skjøvet ut i tid. Planlagt år bør flyttes.
        Utsatt => "utsatt",
    }
);

text_enum!(
    /// Type brannøvelse.
    DrillKind {
        /// Alle ut til møteplassen.
        Evakuering => "evakuering",
        /// Bruk av slukkeutstyr.
        Slukking => "slukking",
        /// Test av brannalarm og varsling.
        Varsling => "varsling",
        /// Gjennomgang av rutiner og rømningsveier.
        Gjennomgang => "gjennomgang",
    }
);

text_enum!(
    /// Type uønsket hendelse (HMS).
    IncidentKind {
        /// Noen ble skadet.
        Personskade => "personskade",
        /// Kunne gått galt, men gjorde det ikke.
        Nestenulykke => "nestenulykke",
        /// Skade på maskiner, biler, bygg eller utstyr.
        Materiellskade => "materiellskade",
        /// Utslipp eller annen skade på miljøet.
        Miljo => "miljo",
        Annet => "annet",
    }
);

text_enum!(
    /// Hva telleren på en maskin måler.
    MeterUnit {
        Timer => "timer",
        Km => "km",
    }
);

text_enum!(
    /// Linje i historikken til en maskin.
    EquipmentLogKind {
        /// Telleren lest av.
        Avlesning => "avlesning",
        /// Service utført.
        Service => "service",
    }
);

/// Fjerner mellomrom og gjør tom tekst om til None.
pub fn clean(s: Option<String>) -> Option<String> {
    s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// Telefonnummer slik det ble skrevet, men uten bokstaver og annet som ikke kan ringes. Tomt blir None.
pub fn phone(s: Option<String>) -> Result<Option<String>, AppError> {
    let Some(s) = clean(s) else { return Ok(None) };
    let digits = s.chars().filter(char::is_ascii_digit).count();
    let ok = s.chars().count() <= 30
        && (3..=15).contains(&digits)
        && s.chars()
            .enumerate()
            .all(|(i, c)| c.is_ascii_digit() || matches!(c, ' ' | '-' | '(' | ')') || (c == '+' && i == 0));
    if ok {
        Ok(Some(s))
    } else {
        Err(AppError::BadRequest(
            "Skriv et gyldig telefonnummer, for eksempel 912 34 567".into(),
        ))
    }
}

/// Navnet på en kontaktperson.
pub fn contact_name(s: Option<String>) -> Result<Option<String>, AppError> {
    let s = clean(s);
    if s.as_ref().is_some_and(|s| s.chars().count() > 120) {
        return Err(AppError::BadRequest("Navnet på kontaktpersonen er for langt".into()));
    }
    Ok(s)
}

/// Navn som må fylles ut.
pub fn required_name(s: &str, what: &str) -> Result<String, AppError> {
    let s = s.trim();
    if s.is_empty() {
        Err(AppError::BadRequest(format!("{what} må ha et navn")))
    } else {
        Ok(s.to_string())
    }
}
