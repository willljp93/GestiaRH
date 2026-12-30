//! Constantes y comprobaciones básicas del esquema SQLite.

use rusqlite::{params, Connection};

use crate::error::RhResult;

pub const CURRENT_SCHEMA_VERSION: i64 = 12;

pub(super) const CORE_TABLES: &[&str] = &[
    "users",
    "months",
    "workers",
    "worker_profiles",
    "schema_columns",
    "catalogs",
    "salary_scales",
    "audit_items",
    "dashboard_widgets",
];

pub(super) fn has_table(conn: &Connection, table: &str) -> RhResult<bool> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
        params![table],
        |r| r.get(0),
    )?;
    Ok(count > 0)
}

pub(super) fn has_column(conn: &Connection, table: &str, column: &str) -> RhResult<bool> {
    if !has_table(conn, table)? {
        return Ok(false);
    }
    let sql = format!("PRAGMA table_info({table})");
    let mut stmt = conn.prepare(&sql)?;
    let cols = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(cols.iter().any(|c| c == column))
}
