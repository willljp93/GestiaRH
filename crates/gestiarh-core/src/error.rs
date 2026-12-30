use serde::Serialize;
use thiserror::Error;

/// Errores explícitos de dominio y persistencia. Nunca se enmascaran fallos.
#[derive(Debug, Error)]
pub enum RhError {
    #[error("No se pudieron guardar los datos: {0}")]
    Database(#[from] rusqlite::Error),

    #[error("Error de entrada/salida: {0}")]
    Io(#[from] std::io::Error),

    #[error("Error de serialización JSON: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Error leyendo archivo Excel (.xlsx): {0}")]
    ExcelRead(String),

    #[error("Error escribiendo archivo Excel (.xlsx): {0}")]
    ExcelWrite(String),

    #[error("Error de autenticación: {0}")]
    Auth(String),

    #[error("Permiso denegado: {0}")]
    PermissionDenied(String),

    #[error("Revise los datos: {0}")]
    Validation(String),

    #[error("Registro no encontrado: {0}")]
    NotFound(String),

    #[error("No se pudo guardar porque ese dato ya existe o choca con otro registro: {0}")]
    Conflict(String),

    #[error("El mes '{0}' está cerrado y no permite modificaciones.")]
    MonthClosed(String),

    #[error("La copia de seguridad no pasó la comprobación: {0}")]
    BackupFailed(String),

    #[error("Cambio de contraseña obligatorio: {0}")]
    MustChangePassword(String),

    #[error("Demasiados intentos: {0}")]
    RateLimited(String),
}

/// DTO serializable para respuestas hacia Tauri u otros frontends (p.ej. Slint futuro).
#[derive(Debug, Clone, Serialize)]
pub struct ErrorPayload {
    pub code: &'static str,
    pub message: String,
}

impl RhError {
    /// Código corto y estable del error, sin datos sensibles: sirve para el
    /// registro diagnóstico local y para la respuesta hacia la interfaz.
    pub fn code(&self) -> &'static str {
        match self {
            RhError::Database(_) => "DB_ERROR",
            RhError::Io(_) => "IO_ERROR",
            RhError::Json(_) => "JSON_ERROR",
            RhError::ExcelRead(_) => "EXCEL_READ_ERROR",
            RhError::ExcelWrite(_) => "EXCEL_WRITE_ERROR",
            RhError::Auth(_) => "AUTH_ERROR",
            RhError::PermissionDenied(_) => "PERMISSION_DENIED",
            RhError::Validation(_) => "VALIDATION_ERROR",
            RhError::NotFound(_) => "NOT_FOUND",
            RhError::Conflict(_) => "CONFLICT",
            RhError::MonthClosed(_) => "MONTH_CLOSED",
            RhError::BackupFailed(_) => "BACKUP_FAILED",
            RhError::MustChangePassword(_) => "MUST_CHANGE_PASSWORD",
            RhError::RateLimited(_) => "RATE_LIMITED",
        }
    }
}

impl From<RhError> for ErrorPayload {
    fn from(err: RhError) -> Self {
        Self {
            code: err.code(),
            message: err.to_string(),
        }
    }
}

pub type RhResult<T> = Result<T, RhError>;
