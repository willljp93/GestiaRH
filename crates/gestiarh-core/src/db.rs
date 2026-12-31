//! Acceso a la base de datos SQLite de GestiaRH.
//!
//! La raíz (`db.rs`, equivalente a `db/mod.rs`) solo abre la base y reexporta
//! la API pública; el detalle vive en submódulos: `schema` (constantes y
//! comprobaciones), `migrations` (migraciones versionadas), `seeds` (datos
//! semilla) y `backups` (copias verificadas y restauración).

mod backups;
mod migrations;
mod schema;
mod seeds;

use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use sha2::{Digest, Sha256};

use crate::error::{RhError, RhResult};

pub use backups::{
    create_backup_kind, create_verified_backup, list_backups, restore_verified_backup,
    verify_backup_file,
};
pub use migrations::run_migrations;
pub use schema::CURRENT_SCHEMA_VERSION;

use schema::has_table;

/// Ruta oficial en `%LOCALAPPDATA%\GestiaRH\gestiarh.sqlite`.
/// Sin migración desde carpetas anteriores: todo archivo y carpeta lleva el nombre GestiaRH.
pub(crate) fn gestiarh_db_path_from(base: &Path) -> PathBuf {
    base.join("GestiaRH").join("gestiarh.sqlite")
}

pub(crate) fn gestiarh_backup_file_name(ts: &str) -> String {
    format!("gestiarh_backup_{ts}.sqlite")
}

pub fn default_db_path() -> RhResult<PathBuf> {
    let base = dirs::data_local_dir().ok_or_else(|| {
        RhError::Io(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "No se pudo determinar %LOCALAPPDATA%.",
        ))
    })?;
    let path = gestiarh_db_path_from(&base);
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    Ok(path)
}

pub fn default_backup_dir(db_path: &Path) -> PathBuf {
    db_path
        .parent()
        .map(|p| p.join("backups"))
        .unwrap_or_else(|| PathBuf::from("backups"))
}

pub fn open_database(path: &Path) -> RhResult<Connection> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )?;
    let prev_ver: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    // Copia verificada antes de migrar una base existente: si no se puede
    // respaldar, no se migra (la v13 elimina columnas; sin copia no hay vuelta).
    if (2..CURRENT_SCHEMA_VERSION).contains(&prev_ver) && has_table(&conn, "backups_log")? {
        create_verified_backup(&conn, path)?;
    }
    run_migrations(&conn)?;
    Ok(conn)
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}
