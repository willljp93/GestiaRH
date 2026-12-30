//! Registro diagnóstico local, solo para fallos internos que antes se
//! descartaban en silencio (auditoría no guardada, estado de ventana).
//!
//! Reglas: nunca datos sensibles (sin nombres, rutas, contraseñas ni
//! detalles de registros): solo el nombre del evento y el código de error.
//! Nunca se muestra al usuario ni puede tumbar la operación que lo llama:
//! si el archivo no se puede escribir, se ignora.
//!
//! Archivo: `<datos locales>/GestiaRH/logs/gestiarh.log`, con rotación por
//! tamaño (512 KiB) conservando dos copias anteriores (`.1` y `.2`).

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use chrono::Utc;

use crate::error::RhError;

const MAX_LOG_BYTES: u64 = 512 * 1024;
const KEPT_ROTATIONS: usize = 2;

/// Deja solo caracteres seguros para una línea de registro: cualquier otra
/// cosa (espacios, saltos, rutas) se sustituye por `_` y se recorta.
fn sanitize_token(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .take(64)
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "sin_evento".to_string()
    } else {
        cleaned
    }
}

fn log_dir() -> Option<PathBuf> {
    dirs::data_local_dir().map(|base| base.join("GestiaRH").join("logs"))
}

fn rotate_if_needed(log_path: &Path, max_bytes: u64) {
    let size = fs::metadata(log_path).map(|m| m.len()).unwrap_or(0);
    if size < max_bytes {
        return;
    }
    // gestiarh.log.1 -> gestiarh.log.2 (la más vieja se pierde),
    // gestiarh.log -> gestiarh.log.1
    for idx in (1..KEPT_ROTATIONS).rev() {
        let from = log_path.with_extension(format!("log.{idx}"));
        let to = log_path.with_extension(format!("log.{}", idx + 1));
        let _ = fs::rename(&from, &to);
    }
    let first = log_path.with_extension("log.1");
    let _ = fs::rename(log_path, &first);
}

fn log_diag_at(dir: &Path, event: &str, code: &str, max_bytes: u64) {
    if fs::create_dir_all(dir).is_err() {
        return;
    }
    let log_path = dir.join("gestiarh.log");
    rotate_if_needed(&log_path, max_bytes);
    let line = format!(
        "{} {} {}\n",
        Utc::now().to_rfc3339(),
        sanitize_token(event),
        sanitize_token(code)
    );
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&log_path) {
        let _ = file.write_all(line.as_bytes());
    }
}

/// Anota un fallo interno con su evento y código. Sin datos sensibles:
/// quien llama pasa solo nombres de evento y códigos, nunca textos libres.
pub fn log_diag(event: &str, code: &str) {
    if let Some(dir) = log_dir() {
        log_diag_at(&dir, event, code, MAX_LOG_BYTES);
    }
}

/// Anota que un registro de auditoría no se pudo guardar. Solo el tipo de
/// evento y el código del error; el detalle de la auditoría no se copia.
pub fn log_audit_failure(event_type: &str, err: &RhError) {
    log_diag(&format!("audit_{event_type}"), err.code());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("gestiarh-diag-log-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn sanitize_quita_espacios_saltos_y_rutas() {
        assert_eq!(sanitize_token("audit login\nok"), "audit_login_ok");
        assert_eq!(sanitize_token("C:\\datos\\x"), "C__datos_x");
        assert_eq!(sanitize_token(""), "sin_evento");
    }

    #[test]
    fn escribe_linea_con_evento_y_codigo() {
        let dir = temp_dir("escribe");
        log_diag_at(&dir, "audit_login", "DB_ERROR", MAX_LOG_BYTES);
        let content = fs::read_to_string(dir.join("gestiarh.log")).unwrap();
        assert!(content.contains("audit_login DB_ERROR"), "{content}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rota_por_tamano_y_conserva_dos_copias() {
        let dir = temp_dir("rota");
        // Límite mínimo: cada escritura nueva rota la anterior.
        for _ in 0..4 {
            log_diag_at(&dir, "window_state_save", "DB_ERROR", 1);
        }
        assert!(dir.join("gestiarh.log").exists());
        assert!(dir.join("gestiarh.log.1").exists());
        assert!(dir.join("gestiarh.log.2").exists());
        assert!(!dir.join("gestiarh.log.3").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
