//! Copias de seguridad verificadas: creación atómica, listado y restauración con rollback.

use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::schema::{has_column, has_table, CORE_TABLES, CURRENT_SCHEMA_VERSION};
use super::{default_backup_dir, gestiarh_backup_file_name, open_database, sha256_hex};
use crate::error::{RhError, RhResult};
use crate::models::{BackupInfo, RestoreBackupResult};

fn verify_backup_schema_and_fks(conn: &Connection) -> RhResult<()> {
    if !has_table(conn, "schema_migrations")? {
        let msg = "Falta la tabla 'schema_migrations' en el respaldo.";
        return Err(RhError::BackupFailed(msg.into()));
    }
    let version: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |r| r.get(0),
        )
        .map_err(|e| RhError::BackupFailed(format!("No se pudo leer versión de esquema: {e}")))?;
    if !(1..=CURRENT_SCHEMA_VERSION).contains(&version) {
        let msg = format!(
            "Versión de esquema no compatible en respaldo ({version}; permitido 1..={CURRENT_SCHEMA_VERSION})."
        );
        return Err(RhError::BackupFailed(msg));
    }

    let required_columns: &[(&str, &[&str])] = &[
        (
            "workers",
            &[
                "id",
                "month_id",
                "ci",
                "plaza",
                "calculated_total_cents",
                "fields_json",
            ],
        ),
        ("months", &["month_id", "period", "closed"]),
        ("users", &["id", "username", "role"]),
        ("schema_columns", &["key", "field_type"]),
        ("catalogs", &["id", "catalog_key", "label"]),
        ("salary_scales", &["grupo", "salario_escala_cents"]),
        ("audit_items", &["id", "month_id", "status"]),
        ("dashboard_widgets", &["id", "kind", "metric"]),
    ];
    for (table, cols) in required_columns {
        for col in *cols {
            if !has_column(conn, table, col)? {
                let msg = format!(
                    "Falta la columna obligatoria '{col}' en la tabla '{table}' del respaldo."
                );
                return Err(RhError::BackupFailed(msg));
            }
        }
    }

    if version >= 12 {
        for (table, cols) in [
            (
                "worker_amounts",
                &["worker_id", "column_key", "amount_cents"][..],
            ),
            ("worker_work_history", &["id", "ci", "fecha_inicio"][..]),
        ] {
            for col in cols {
                if !has_column(conn, table, col)? {
                    let msg = format!(
                        "Falta la columna obligatoria '{col}' en la tabla '{table}' del respaldo."
                    );
                    return Err(RhError::BackupFailed(msg));
                }
            }
        }
    }

    let mut fk_stmt = conn.prepare("PRAGMA foreign_key_check;")?;
    let fk_broken = fk_stmt.query_map([], |_| Ok(()))?.next().is_some();
    if fk_broken {
        let msg = "El respaldo presenta inconsistencias de claves foráneas (foreign_key_check).";
        return Err(RhError::BackupFailed(msg.into()));
    }
    Ok(())
}

/// Verifica una copia de respaldo comprobando `PRAGMA integrity_check`, existencia de tablas
/// clave, columnas esenciales, claves foráneas, conteos exactos y cálculo SHA-256.
pub fn verify_backup_file(
    source_conn: &Connection,
    backup_path: &Path,
) -> RhResult<(String, u64, String)> {
    if !backup_path.exists() {
        let msg = "El archivo de respaldo no fue creado en disco.";
        return Err(RhError::BackupFailed(msg.into()));
    }
    let verify_conn = Connection::open(backup_path)
        .map_err(|e| RhError::BackupFailed(format!("No se pudo abrir el respaldo: {e}")))?;
    let integrity: String = verify_conn
        .query_row("PRAGMA integrity_check;", [], |r| r.get(0))
        .map_err(|e| RhError::BackupFailed(format!("PRAGMA integrity_check falló: {e}")))?;
    if integrity.to_lowercase() != "ok" {
        let msg = format!("PRAGMA integrity_check devolvió: {integrity}");
        return Err(RhError::BackupFailed(msg));
    }

    let mut table_counts = Vec::new();
    for table in CORE_TABLES {
        let exists: i64 = verify_conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
            params![table],
            |r| r.get(0),
        )?;
        if exists == 0 {
            let msg = format!("Falta la tabla obligatoria '{table}' en el respaldo.");
            return Err(RhError::BackupFailed(msg));
        }

        let src_count: i64 =
            source_conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))?;
        let bak_count: i64 =
            verify_conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))?;
        if src_count != bak_count {
            let msg = format!(
                "Conteo inconsistente en tabla '{table}': origen {src_count}, respaldo {bak_count}."
            );
            return Err(RhError::BackupFailed(msg));
        }
        table_counts.push(format!("{table}:{bak_count}"));
    }
    verify_backup_schema_and_fks(&verify_conn)?;

    let bytes = fs::read(backup_path)?;
    if bytes.is_empty() {
        let msg = "El archivo de respaldo está vacío.";
        return Err(RhError::BackupFailed(msg.into()));
    }
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    let sha256 = hex::encode(hasher.finalize());
    let summary = format!("{} tablas ({})", CORE_TABLES.len(), table_counts.join(", "));
    Ok((sha256, bytes.len() as u64, summary))
}

/// Crea un respaldo consistente mediante `VACUUM INTO`, verifica integridad + tablas + conteos
/// y guarda el registro verificado en `backups_log`. Obligatorio antes de operaciones destructivas.
pub fn create_verified_backup(conn: &Connection, db_path: &Path) -> RhResult<BackupInfo> {
    create_backup_kind(conn, db_path, "previa", None, 0)
}

/// Copia verificada por tipo: rapida/automatica en la carpeta de la app,
/// elegida en la ruta que escogió el usuario. `keep` limita cuántas se
/// guardan de ese tipo en la carpeta de la app (0 = sin límite).
pub fn create_backup_kind(
    conn: &Connection,
    db_path: &Path,
    kind: &str,
    dest: Option<&Path>,
    keep: usize,
) -> RhResult<BackupInfo> {
    let kind = match kind {
        "rapida" | "automatica" | "elegida" => kind,
        _ => "previa",
    };
    let backup_path = if let Some(dest) = dest {
        let parent = dest
            .parent()
            .ok_or_else(|| RhError::BackupFailed("La carpeta elegida no es válida.".into()))?;
        if !parent.exists() {
            return Err(RhError::BackupFailed(
                "La carpeta elegida no existe.".into(),
            ));
        }
        let ext_ok = dest
            .extension()
            .map(|e| e.eq_ignore_ascii_case("sqlite") || e.eq_ignore_ascii_case("db"))
            .unwrap_or(false);
        if !ext_ok {
            return Err(RhError::BackupFailed(
                "El nombre de la copia debe terminar en .sqlite.".into(),
            ));
        }
        let canon_db = fs::canonicalize(db_path).unwrap_or_else(|_| db_path.to_path_buf());
        let canon_dest = fs::canonicalize(dest).unwrap_or_else(|_| dest.to_path_buf());
        if canon_db == canon_dest {
            return Err(RhError::BackupFailed(
                "No se puede guardar la copia encima de los datos en uso.".into(),
            ));
        }
        // Nunca se borra el destino antes: la copia nueva se prepara y se
        // verifica en un temporal hermano y solo al final lo reemplaza.
        dest.to_path_buf()
    } else {
        let backup_dir = default_backup_dir(db_path);
        fs::create_dir_all(&backup_dir)?;
        let ts = Utc::now().format("%Y%m%d_%H%M%S_%3f");
        backup_dir.join(if kind == "previa" {
            gestiarh_backup_file_name(&ts.to_string())
        } else {
            format!("gestiarh_copia_{kind}_{ts}.sqlite")
        })
    };
    // Temporal hermano único: si algo falla, el destino anterior queda
    // intacto y el temporal se limpia. La ruta va como parámetro, nunca
    // interpolada en el SQL.
    let tmp_path = {
        let mut os = backup_path.as_os_str().to_os_string();
        os.push(format!(".tmp-{}", Uuid::new_v4()));
        PathBuf::from(os)
    };
    let prepare = (|| -> RhResult<(String, u64, String)> {
        conn.execute(
            "VACUUM INTO ?1",
            params![tmp_path.to_string_lossy().as_ref()],
        )?;
        let verified = verify_backup_file(conn, &tmp_path)?;
        // Volcar a disco antes de activar el nombre definitivo. En Windows
        // sync_all exige un handle con escritura, no de solo lectura.
        fs::OpenOptions::new()
            .write(true)
            .open(&tmp_path)?
            .sync_all()?;
        fs::rename(&tmp_path, &backup_path)?;
        Ok(verified)
    })();
    let (sha256, byte_len, verified_tables) = match prepare {
        Ok(v) => v,
        Err(e) => {
            let _ = fs::remove_file(&tmp_path);
            let _ = fs::remove_file(sidecar_path(&tmp_path, "-wal"));
            let _ = fs::remove_file(sidecar_path(&tmp_path, "-shm"));
            return Err(e);
        }
    };
    let id = Uuid::new_v4().to_string();
    let created_at = Utc::now().to_rfc3339();
    let path_str = backup_path.to_string_lossy().to_string();
    ensure_backup_kind_column(conn);
    conn.execute(
        "INSERT INTO backups_log (id, path, sha256, bytes, integrity_ok, verified_tables, created_at, kind)
         VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7)",
        params![id, path_str, sha256, byte_len as i64, verified_tables, created_at, kind],
    )?;
    if keep > 0 && dest.is_none() {
        prune_backups(conn, kind, keep);
    }
    Ok(BackupInfo {
        id,
        path: path_str,
        sha256,
        bytes: byte_len,
        integrity_ok: true,
        verified_tables,
        created_at,
        kind: kind.to_string(),
    })
}

fn ensure_backup_kind_column(conn: &Connection) {
    let _ = conn.execute(
        "ALTER TABLE backups_log ADD COLUMN kind TEXT NOT NULL DEFAULT ''",
        [],
    );
}

fn backup_kind_of(path: &str) -> String {
    let name = path.rsplit(['\\', '/']).next().unwrap_or(path);
    for k in ["rapida", "automatica", "elegida"] {
        if name.contains(&format!("copia_{k}_")) {
            return k.to_string();
        }
    }
    "previa".to_string()
}

/// Borra copias viejas de un tipo dejando las `keep` más recientes.
fn prune_backups(conn: &Connection, kind: &str, keep: usize) {
    let Ok(mut stmt) =
        conn.prepare("SELECT id, path FROM backups_log ORDER BY created_at DESC LIMIT 200")
    else {
        return;
    };
    let rows: Vec<(String, String)> = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map(|it| it.filter_map(|r| r.ok()).collect())
        .unwrap_or_default();
    let mut seen = 0usize;
    for (id, path) in rows {
        if backup_kind_of(&path) != kind {
            continue;
        }
        seen += 1;
        if seen > keep {
            let _ = fs::remove_file(&path);
            let _ = conn.execute("DELETE FROM backups_log WHERE id = ?1", params![id]);
        }
    }
}

pub fn list_backups(conn: &Connection) -> RhResult<Vec<BackupInfo>> {
    ensure_backup_kind_column(conn);
    let mut stmt = conn.prepare(
        "SELECT id, path, sha256, bytes, integrity_ok, verified_tables, created_at, kind
         FROM backups_log ORDER BY created_at DESC LIMIT 50",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(BackupInfo {
                id: r.get(0)?,
                path: r.get(1)?,
                sha256: r.get(2)?,
                bytes: r.get::<_, i64>(3)?.max(0) as u64,
                integrity_ok: r.get::<_, i64>(4)? != 0,
                verified_tables: r.get(5)?,
                created_at: r.get(6)?,
                kind: {
                    let stored: String = r.get(7).unwrap_or_default();
                    if stored.is_empty() {
                        backup_kind_of(&r.get::<_, String>(1)?)
                    } else {
                        stored
                    }
                },
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

const MAX_BACKUP_BYTES: u64 = 512 * 1024 * 1024;

fn validate_standalone_backup(
    backup_path: &Path,
    expected_sha256: Option<&str>,
) -> RhResult<(String, String)> {
    if !backup_path.exists() {
        let msg = "El archivo de respaldo seleccionado no existe.";
        return Err(RhError::BackupFailed(msg.into()));
    }
    let meta = fs::metadata(backup_path)?;
    if meta.len() == 0 {
        let msg = "El archivo de respaldo está vacío.";
        return Err(RhError::BackupFailed(msg.into()));
    }
    if meta.len() > MAX_BACKUP_BYTES {
        let msg = "El archivo de respaldo supera el límite máximo permitido (512 MB).";
        return Err(RhError::BackupFailed(msg.into()));
    }
    let bytes = fs::read(backup_path)?;
    let actual_sha = sha256_hex(&bytes);
    if let Some(exp) = expected_sha256.map(str::trim).filter(|s| !s.is_empty()) {
        if !actual_sha.eq_ignore_ascii_case(exp) {
            let msg =
                format!("El hash SHA-256 no coincide (esperado: {exp}, obtenido: {actual_sha}).");
            return Err(RhError::BackupFailed(msg));
        }
    }

    let check_conn = Connection::open(backup_path)
        .map_err(|e| RhError::BackupFailed(format!("No se pudo abrir el respaldo: {e}")))?;
    let integrity: String = check_conn
        .query_row("PRAGMA integrity_check;", [], |r| r.get(0))
        .map_err(|e| RhError::BackupFailed(format!("PRAGMA integrity_check falló: {e}")))?;
    if integrity.to_lowercase() != "ok" {
        let msg = format!("PRAGMA integrity_check devolvió: {integrity}");
        return Err(RhError::BackupFailed(msg));
    }

    let mut table_counts = Vec::new();
    for table in CORE_TABLES {
        let exists: i64 = check_conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
            params![table],
            |r| r.get(0),
        )?;
        if exists == 0 {
            let msg = format!("Falta la tabla obligatoria '{table}' en el respaldo.");
            return Err(RhError::BackupFailed(msg));
        }
        let count: i64 =
            check_conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))?;
        table_counts.push(format!("{table}:{count}"));
    }
    verify_backup_schema_and_fks(&check_conn)?;

    let summary = format!("{} tablas ({})", CORE_TABLES.len(), table_counts.join(", "));
    Ok((actual_sha, summary))
}

fn sidecar_path(db_path: &Path, suffix: &str) -> PathBuf {
    let mut os = db_path.as_os_str().to_os_string();
    os.push(suffix);
    PathBuf::from(os)
}

fn rollback_db_files(
    db_path: &Path,
    prev_db: &Path,
    prev_wal: &Path,
    prev_shm: &Path,
    wal_path: &Path,
    shm_path: &Path,
) -> Vec<String> {
    let mut errs = Vec::new();
    for path in [db_path, wal_path, shm_path] {
        if path.exists() {
            if let Err(e) = fs::remove_file(path) {
                errs.push(format!("No se pudo limpiar '{}': {e}", path.display()));
            }
        }
    }
    for (src, dst) in [
        (prev_db, db_path),
        (prev_wal, wal_path),
        (prev_shm, shm_path),
    ] {
        if src.exists() {
            if let Err(e) = fs::rename(src, dst) {
                errs.push(format!(
                    "No se pudo restaurar '{}' hacia '{}': {e}",
                    src.display(),
                    dst.display()
                ));
            }
        }
    }
    errs
}

/// Tras un fallo de restauración: devuelve los archivos anteriores a su
/// sitio y reabre la base original en `conn`. Si ni así abre, activa la
/// copia previa verificada como base. Solo si todo falla devuelve los
/// errores acumulados (la copia previa sigue en disco para rescate manual).
#[allow(clippy::too_many_arguments)]
fn reopen_after_failed_restore(
    conn: &mut Connection,
    db_path: &Path,
    prev_db: &Path,
    prev_wal: &Path,
    prev_shm: &Path,
    wal_path: &Path,
    shm_path: &Path,
    safety_path: &Path,
) -> Vec<String> {
    let mut errs = rollback_db_files(db_path, prev_db, prev_wal, prev_shm, wal_path, shm_path);
    match open_database(db_path) {
        Ok(reopened) => {
            *conn = reopened;
            return errs;
        }
        Err(e) => errs.push(format!("No se pudo reabrir la base anterior: {e}")),
    }
    for path in [db_path, wal_path, shm_path] {
        if path.exists() {
            let _ = fs::remove_file(path);
        }
    }
    match fs::copy(safety_path, db_path) {
        Ok(_) => match open_database(db_path) {
            Ok(reopened) => *conn = reopened,
            Err(e) => errs.push(format!(
                "No se pudo abrir ni la copia previa verificada ({}): {e}",
                safety_path.display()
            )),
        },
        Err(e) => errs.push(format!(
            "No se pudo recuperar la copia previa verificada ({}): {e}",
            safety_path.display()
        )),
    }
    errs
}

/// Restaura de forma segura un respaldo SQLite verificado:
/// 1) Impide autorrestauración y valida tamaño, SHA-256, integridad y tablas.
/// 2) Crea un respaldo previo verificado de la base activa antes de tocarla.
/// 3) Sustituye el archivo mediante copias temporales y revierte intacto ante cualquier fallo.
/// 4) Reabre, ejecuta migraciones pendientes y revoca todas las sesiones activas.
pub fn restore_verified_backup(
    conn: &mut Connection,
    db_path: &Path,
    backup_path: &Path,
    expected_sha256: Option<&str>,
) -> RhResult<RestoreBackupResult> {
    let canon_db = fs::canonicalize(db_path).unwrap_or_else(|_| db_path.to_path_buf());
    let canon_backup = fs::canonicalize(backup_path).unwrap_or_else(|_| backup_path.to_path_buf());
    if canon_db == canon_backup {
        let msg = "No se puede restaurar la propia base de datos activa sobre sí misma.";
        return Err(RhError::BackupFailed(msg.into()));
    }

    let backup_str = backup_path.to_string_lossy().to_string();
    let logged_sha: Option<String> = match conn.query_row(
        "SELECT sha256 FROM backups_log WHERE path = ?1 ORDER BY created_at DESC LIMIT 1",
        params![backup_str],
        |r| r.get(0),
    ) {
        Ok(val) => Some(val),
        Err(rusqlite::Error::QueryReturnedNoRows) => None,
        Err(e) => return Err(RhError::Database(e)),
    };
    let effective_sha = expected_sha256
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or(logged_sha.as_deref());

    let (restored_sha256, verified_tables) =
        validate_standalone_backup(backup_path, effective_sha)?;

    let safety_backup = create_verified_backup(conn, db_path)?;

    let parent = db_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    let stamp = Uuid::new_v4().to_string();
    let tmp_restore = parent.join(format!("rh_restore_{stamp}.tmp"));
    let prev_db = parent.join(format!("gestiarh_prev_{stamp}.sqlite"));
    let prev_wal = parent.join(format!("rh_prev_{stamp}.wal"));
    let prev_shm = parent.join(format!("rh_prev_{stamp}.shm"));
    let wal_path = sidecar_path(db_path, "-wal");
    let shm_path = sidecar_path(db_path, "-shm");

    fs::copy(backup_path, &tmp_restore).map_err(|e| {
        let _ = fs::remove_file(&tmp_restore);
        RhError::BackupFailed(format!("No se pudo preparar copia temporal: {e}"))
    })?;

    if let Err(err) = validate_standalone_backup(&tmp_restore, Some(&restored_sha256)) {
        let _ = fs::remove_file(&tmp_restore);
        return Err(err);
    }

    // Abrir (y migrar) la copia verificada ANTES de tocar la conexión viva:
    // si no abre, no se ha movido ni un archivo de la base activa.
    match open_database(&tmp_restore) {
        Ok(probe) => {
            let _ = probe.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            drop(probe);
            let _ = fs::remove_file(sidecar_path(&tmp_restore, "-wal"));
            let _ = fs::remove_file(sidecar_path(&tmp_restore, "-shm"));
        }
        Err(err) => {
            let _ = fs::remove_file(&tmp_restore);
            let _ = fs::remove_file(sidecar_path(&tmp_restore, "-wal"));
            let _ = fs::remove_file(sidecar_path(&tmp_restore, "-shm"));
            return Err(RhError::BackupFailed(format!(
                "La copia elegida no pudo abrirse; no se tocó la base en uso: {err}"
            )));
        }
    }

    let safety_path = PathBuf::from(&safety_backup.path);
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    let old_conn = std::mem::replace(conn, Connection::open_in_memory()?);
    drop(old_conn);

    // A partir de aquí, cualquier fallo revierte los archivos y reabre la
    // base original (o, en el peor caso, la copia previa verificada): la
    // conexión nunca queda apuntando a una memoria vacía.
    macro_rules! fail_restore {
        ($msg:expr) => {{
            let _ = fs::remove_file(&tmp_restore);
            let errs = reopen_after_failed_restore(
                conn,
                db_path,
                &prev_db,
                &prev_wal,
                &prev_shm,
                &wal_path,
                &shm_path,
                &safety_path,
            );
            let suffix = if errs.is_empty() {
                " Se revirtió intacta la base anterior.".to_string()
            } else {
                format!(" Advertencias al revertir: {}", errs.join("; "))
            };
            return Err(RhError::BackupFailed(format!("{}{suffix}", $msg)));
        }};
    }

    if db_path.exists() {
        if let Err(e) = fs::rename(db_path, &prev_db) {
            // La base activa sigue en su sitio: basta reabrirla.
            match open_database(db_path) {
                Ok(reopened) => *conn = reopened,
                Err(_) => {
                    let errs = reopen_after_failed_restore(
                        conn,
                        db_path,
                        &prev_db,
                        &prev_wal,
                        &prev_shm,
                        &wal_path,
                        &shm_path,
                        &safety_path,
                    );
                    let _ = fs::remove_file(&tmp_restore);
                    return Err(RhError::BackupFailed(format!(
                        "No se pudo apartar la base activa: {e}. Advertencias al revertir: {}",
                        errs.join("; ")
                    )));
                }
            }
            let _ = fs::remove_file(&tmp_restore);
            return Err(RhError::BackupFailed(format!(
                "No se pudo apartar la base activa: {e}. Se revirtió intacta la base anterior."
            )));
        }
    }
    if wal_path.exists() {
        if let Err(e) = fs::rename(&wal_path, &prev_wal) {
            fail_restore!(format!(
                "No se pudo apartar el archivo temporal de la base: {e}."
            ));
        }
    }
    if shm_path.exists() {
        if let Err(e) = fs::rename(&shm_path, &prev_shm) {
            fail_restore!(format!(
                "No se pudo apartar el archivo temporal de la base: {e}."
            ));
        }
    }
    if let Err(e) = fs::rename(&tmp_restore, db_path) {
        fail_restore!(format!("No se pudo activar la copia restaurada: {e}."));
    }

    let reopened = match open_database(db_path) {
        Ok(c) => c,
        Err(err) => {
            fail_restore!(format!("La copia restaurada no pudo abrirse: {err}."));
        }
    };
    *conn = reopened;

    // Cerrar sesiones y registrar la copia previa; si esto falla también se
    // revierte todo (los archivos anteriores aún no se han borrado).
    let now = Utc::now().to_rfc3339();
    let finish = (|| -> RhResult<usize> {
        let revoked = conn.execute(
            "UPDATE sessions SET revoked_at = ?1 WHERE revoked_at IS NULL",
            params![now],
        )?;
        let log_id = Uuid::new_v4().to_string();
        conn.execute(
            "INSERT OR IGNORE INTO backups_log (
                id, path, sha256, bytes, integrity_ok, verified_tables, created_at
             ) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6)",
            params![
                log_id,
                safety_backup.path,
                safety_backup.sha256,
                safety_backup.bytes as i64,
                safety_backup.verified_tables,
                now
            ],
        )?;
        Ok(revoked)
    })();
    let revoked_sessions = match finish {
        Ok(n) => n,
        Err(err) => {
            let broken = std::mem::replace(conn, Connection::open_in_memory()?);
            drop(broken);
            let errs = reopen_after_failed_restore(
                conn,
                db_path,
                &prev_db,
                &prev_wal,
                &prev_shm,
                &wal_path,
                &shm_path,
                &safety_path,
            );
            let suffix = if errs.is_empty() {
                " Se revirtió intacta la base anterior.".to_string()
            } else {
                format!(" Advertencias al revertir: {}", errs.join("; "))
            };
            return Err(RhError::BackupFailed(format!(
                "No se pudo completar la restauración: {err}.{suffix}"
            )));
        }
    };

    let _ = fs::remove_file(&prev_db);
    let _ = fs::remove_file(&prev_wal);
    let _ = fs::remove_file(&prev_shm);

    Ok(RestoreBackupResult {
        restored_from_path: backup_str,
        restored_sha256,
        safety_backup,
        verified_tables,
        revoked_sessions,
    })
}
