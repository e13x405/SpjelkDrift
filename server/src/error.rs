use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;
use utoipa::ToSchema;

use crate::modules::Module;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Du er ikke logget inn")]
    Unauthorized,
    #[error("Feil e-post eller passord")]
    BadCredentials,
    #[error("Passnøkkelen er ikke koblet til en konto her. Logg inn med passord.")]
    UnknownPasskey,
    #[error("Skriv inn koden fra autentiseringsappen")]
    TotpRequired,
    #[error("Feil kode fra autentiseringsappen")]
    BadTotp,
    /// Det er en stund siden innloggingen, så passordet må bekreftes først.
    #[error("Bekreft med passordet ditt")]
    PasswordRequired,
    #[error("Du har ikke tilgang til dette")]
    Forbidden,
    #[error("{0}")]
    SupportReadOnly(String),
    #[error("Modulen «{}» er ikke slått på for organisasjonen", .0.name())]
    ModuleDisabled(Module),
    #[error("Fant ikke det du lette etter")]
    NotFound,
    #[error("{0}")]
    BadRequest(String),
    #[error("{0}")]
    Conflict(String),
    /// Skjemaet er fylt ut feil. Meldingen kan vises til brukeren.
    #[error("{0}")]
    Invalid(String),
    /// Tidspunktet er fram i tid. Klokka på telefonen går feil, og appen skal prøve igjen i stedet for å gi opp.
    #[error("Tidspunktet er i fremtiden. Sjekk klokka på telefonen.")]
    ClockAhead,
    #[error("For mange forsøk. Vent litt og prøv igjen.")]
    TooManyRequests,
    #[error("Kartjenesten for å følge veien er ikke tilgjengelig")]
    SnapUnavailable,
    #[error(transparent)]
    Db(#[from] sqlx::Error),
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

/// Feilsvar fra API-et. `code` er stabil og kan brukes i koden, `message` er til brukeren.
#[derive(Serialize, ToSchema)]
pub struct ErrorBody {
    pub code: &'static str,
    pub message: String,
}

impl AppError {
    fn status_and_code(&self) -> (StatusCode, &'static str) {
        match self {
            AppError::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized"),
            AppError::BadCredentials => (StatusCode::UNAUTHORIZED, "bad_credentials"),
            AppError::UnknownPasskey => (StatusCode::UNAUTHORIZED, "unknown_passkey"),
            AppError::TotpRequired => (StatusCode::UNAUTHORIZED, "totp_required"),
            AppError::BadTotp => (StatusCode::UNAUTHORIZED, "bad_totp"),
            AppError::PasswordRequired => (StatusCode::FORBIDDEN, "password_required"),
            AppError::Forbidden => (StatusCode::FORBIDDEN, "forbidden"),
            AppError::SupportReadOnly(_) => (StatusCode::FORBIDDEN, "support_read_only"),
            AppError::ModuleDisabled(_) => (StatusCode::FORBIDDEN, "module_disabled"),
            AppError::NotFound => (StatusCode::NOT_FOUND, "not_found"),
            AppError::BadRequest(_) => (StatusCode::BAD_REQUEST, "bad_request"),
            AppError::Conflict(_) => (StatusCode::CONFLICT, "conflict"),
            AppError::Invalid(_) => (StatusCode::UNPROCESSABLE_ENTITY, "invalid"),
            AppError::ClockAhead => (StatusCode::TOO_EARLY, "clock_ahead"),
            AppError::TooManyRequests => (StatusCode::TOO_MANY_REQUESTS, "too_many_requests"),
            AppError::SnapUnavailable => (StatusCode::SERVICE_UNAVAILABLE, "snap_unavailable"),
            // Kobling til noe som ikke finnes i organisasjonen (fremmednøkkel).
            AppError::Db(sqlx::Error::Database(e)) if e.code().as_deref() == Some("23503") => {
                (StatusCode::BAD_REQUEST, "invalid_reference")
            }
            AppError::Db(_) | AppError::Other(_) => (StatusCode::INTERNAL_SERVER_ERROR, "internal"),
        }
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, code) = self.status_and_code();
        let message = if code == "invalid_reference" {
            "Det du koblet til finnes ikke".to_string()
        } else if status.is_server_error() && !matches!(code, "snap_unavailable" | "map_data_unavailable") {
            tracing::error!(error = ?self, "intern feil");
            "Noe gikk galt hos oss. Prøv igjen om litt.".to_string()
        } else {
            self.to_string()
        };
        (status, Json(ErrorBody { code, message })).into_response()
    }
}

pub type AppResult<T> = Result<T, AppError>;
