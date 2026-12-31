//! Migraciones versionadas del esquema (aditivas, sin borrar datos).

use std::collections::HashSet;

use chrono::Utc;
use rusqlite::{params, Connection};

use super::schema::{has_column, has_table};
use super::seeds::{
    apply_exact_base_schema, seed_default_schema_and_catalogs, seed_v2_metadata,
    seed_v4_schema_columns, BaseColumnSeed,
};
use super::sha256_hex;
use crate::error::{RhError, RhResult};
use crate::models::ESTAMENTOS;

/// Migraciones aditivas y seguras: nunca borra datos del usuario.
pub fn run_migrations(conn: &Connection) -> RhResult<()> {
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            description TEXT NOT NULL,
            applied_at TEXT NOT NULL
         );",
    )?;

    let current: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )?;

    if current < 1 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL UNIQUE,
                display_name TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('admin', 'reader')),
                password_hash TEXT NOT NULL,
                recovery_code_hash TEXT,
                can_export INTEGER NOT NULL DEFAULT 0,
                must_change_password INTEGER NOT NULL DEFAULT 1,
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS months (
                month_id TEXT PRIMARY KEY,
                period TEXT NOT NULL UNIQUE,
                label TEXT NOT NULL,
                closed INTEGER NOT NULL DEFAULT 0,
                source_note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_state (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS schema_columns (
                key TEXT PRIMARY KEY,
                label TEXT NOT NULL,
                field_type TEXT NOT NULL,
                note TEXT NOT NULL DEFAULT '',
                sort_order INTEGER NOT NULL,
                visible INTEGER NOT NULL DEFAULT 1,
                sums_to_total INTEGER NOT NULL DEFAULT 0,
                excel_col TEXT,
                required INTEGER NOT NULL DEFAULT 0,
                unique_in_month INTEGER NOT NULL DEFAULT 0,
                default_value TEXT,
                catalog_key TEXT,
                formula TEXT,
                format TEXT,
                width INTEGER NOT NULL DEFAULT 120,
                editable_by_role TEXT NOT NULL DEFAULT 'admin',
                exportable INTEGER NOT NULL DEFAULT 1,
                locked_base INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS catalogs (
                id TEXT PRIMARY KEY,
                catalog_key TEXT NOT NULL,
                code TEXT NOT NULL,
                label TEXT NOT NULL,
                sort_order INTEGER NOT NULL,
                active INTEGER NOT NULL DEFAULT 1,
                description TEXT NOT NULL DEFAULT '',
                alt_name TEXT NOT NULL DEFAULT '',
                UNIQUE(catalog_key, label)
            );

            CREATE TABLE IF NOT EXISTS salary_scales (
                grupo TEXT PRIMARY KEY,
                salario_escala_cents INTEGER NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                sort_order INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS workers (
                id TEXT PRIMARY KEY,
                month_id TEXT NOT NULL,
                row_order INTEGER NOT NULL DEFAULT 0,
                estamento TEXT NOT NULL,
                nombre TEXT NOT NULL,
                categoria TEXT NOT NULL DEFAULT '',
                grupo TEXT NOT NULL DEFAULT '',
                ci TEXT NOT NULL,
                cargo TEXT NOT NULL DEFAULT '',
                vinculo TEXT NOT NULL DEFAULT 'Plantilla',
                plaza_ocupada INTEGER NOT NULL DEFAULT 1,
                en_mision INTEGER NOT NULL DEFAULT 0,
                excel_total_cents INTEGER,
                fields_json TEXT NOT NULL DEFAULT '{}',
                calculated_total_cents INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                FOREIGN KEY(month_id) REFERENCES months(month_id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_workers_month ON workers(month_id);
            CREATE INDEX IF NOT EXISTS idx_workers_ci ON workers(ci);

            CREATE TABLE IF NOT EXISTS audit_items (
                id TEXT PRIMARY KEY,
                month_id TEXT NOT NULL,
                worker_id TEXT,
                worker_name TEXT NOT NULL,
                ci TEXT NOT NULL DEFAULT '',
                kind TEXT NOT NULL,
                severity TEXT NOT NULL CHECK(severity IN ('error', 'warning', 'info')),
                message TEXT NOT NULL,
                field_key TEXT,
                current_value TEXT NOT NULL DEFAULT '',
                suggested_value TEXT,
                status TEXT NOT NULL CHECK(status IN ('open', 'applied', 'ignored')) DEFAULT 'open',
                created_at TEXT NOT NULL,
                FOREIGN KEY(month_id) REFERENCES months(month_id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_audit_month ON audit_items(month_id);

            CREATE TABLE IF NOT EXISTS dashboard_widgets (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL CHECK(kind IN ('kpi', 'chart')),
                title TEXT NOT NULL,
                subtitle TEXT NOT NULL DEFAULT '',
                metric TEXT NOT NULL,
                column_key TEXT NOT NULL,
                group_by TEXT,
                chart_type TEXT,
                sort_order INTEGER NOT NULL
            );",
        )?;

        seed_default_schema_and_catalogs(&tx)?;

        let description = "Esquema inicial GestiaRH v1";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![1_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if current < 2 {
        let needs_plaza = !has_column(conn, "workers", "plaza")?;
        let needs_scale_eff = !has_column(conn, "salary_scales", "effective_from")?;
        let needs_widget_fk = !has_column(conn, "dashboard_widgets", "filter_key")?;
        let needs_widget_fv = !has_column(conn, "dashboard_widgets", "filter_value")?;

        let tx = conn.unchecked_transaction()?;
        if needs_plaza {
            tx.execute(
                "ALTER TABLE workers ADD COLUMN plaza TEXT NOT NULL DEFAULT 'Plantilla'",
                [],
            )?;
            // Si existían registros previos con vínculo Pluriempleo compartiendo CI,
            // se diferencian preservando todos los datos antes del índice compuesto.
            let mut stmt = tx.prepare(
                "SELECT id, month_id, ci, plaza, vinculo, row_order
                 FROM workers ORDER BY month_id, row_order, id",
            )?;
            let existing = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, i64>(5)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            drop(stmt);

            let mut seen = HashSet::new();
            for (id, month_id, ci, plaza, vinculo, row_order) in existing {
                let mut candidate = plaza.trim().to_string();
                if candidate.is_empty() {
                    candidate = "Plantilla".to_string();
                }
                if !seen.insert((month_id.clone(), ci.clone(), candidate.clone())) {
                    let base = if vinculo == "Pluriempleo" {
                        "Pluriempleo"
                    } else {
                        "Plaza"
                    };
                    let mut suffix = row_order.max(2);
                    loop {
                        let next = format!("{base} #{suffix}");
                        if seen.insert((month_id.clone(), ci.clone(), next.clone())) {
                            candidate = next;
                            break;
                        }
                        suffix += 1;
                    }
                    tx.execute(
                        "UPDATE workers SET plaza = ?1 WHERE id = ?2",
                        params![candidate, id],
                    )?;
                }
            }
        }

        if needs_scale_eff {
            tx.execute(
                "ALTER TABLE salary_scales ADD COLUMN effective_from TEXT",
                [],
            )?;
        }
        if needs_widget_fk {
            tx.execute(
                "ALTER TABLE dashboard_widgets ADD COLUMN filter_key TEXT",
                [],
            )?;
        }
        if needs_widget_fv {
            tx.execute(
                "ALTER TABLE dashboard_widgets ADD COLUMN filter_value TEXT",
                [],
            )?;
        }

        tx.execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_workers_month_ci_plaza
             ON workers(month_id, ci, plaza);

             CREATE INDEX IF NOT EXISTS idx_workers_month_estamento
             ON workers(month_id, estamento);

             CREATE TABLE IF NOT EXISTS sessions (
                 token TEXT PRIMARY KEY,
                 user_id TEXT NOT NULL,
                 created_at TEXT NOT NULL,
                 expires_at TEXT NOT NULL,
                 revoked_at TEXT,
                 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
             );

             CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

             CREATE TABLE IF NOT EXISTS auth_audit_logs (
                 id TEXT PRIMARY KEY,
                 event_type TEXT NOT NULL,
                 username TEXT NOT NULL,
                 user_id TEXT,
                 success INTEGER NOT NULL,
                 detail TEXT NOT NULL DEFAULT '',
                 created_at TEXT NOT NULL
             );

             CREATE INDEX IF NOT EXISTS idx_auth_audit_created
             ON auth_audit_logs(created_at DESC);

             CREATE TABLE IF NOT EXISTS backups_log (
                 id TEXT PRIMARY KEY,
                 path TEXT NOT NULL,
                 sha256 TEXT NOT NULL,
                 bytes INTEGER NOT NULL,
                 integrity_ok INTEGER NOT NULL,
                 verified_tables TEXT NOT NULL DEFAULT '',
                 created_at TEXT NOT NULL
             );",
        )?;

        tx.execute(
            "UPDATE schema_columns
             SET unique_in_month = 0,
                 note = 'Carnet de identidad (11 dígitos; combinable con plaza para pluriempleo)'
             WHERE key = 'ci'",
            [],
        )?;

        seed_v2_metadata(&tx)?;

        let description = "Sesiones, auth audit, pluriempleo (month_id, ci, plaza) y backups v2";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![2_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if current < 3 {
        let has_plain_token = has_column(conn, "sessions", "token")?;
        let has_token_hash = has_column(conn, "sessions", "token_hash")?;
        let has_revoked_at = has_column(conn, "sessions", "revoked_at")?;
        let tx = conn.unchecked_transaction()?;

        if has_plain_token && !has_token_hash {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS sessions_v3 (
                    token_hash TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    revoked_at TEXT,
                    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
                 );",
            )?;
            let select_sql = if has_revoked_at {
                "SELECT token, user_id, created_at, expires_at, revoked_at FROM sessions"
            } else {
                "SELECT token, user_id, created_at, expires_at, NULL FROM sessions"
            };
            let mut stmt = tx.prepare(select_sql)?;
            let existing = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, Option<String>>(4)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            drop(stmt);

            for (token, user_id, created_at, expires_at, revoked_at) in existing {
                let token_hash = sha256_hex(token.as_bytes());
                tx.execute(
                    "INSERT OR IGNORE INTO sessions_v3 (
                        token_hash, user_id, created_at, expires_at, revoked_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![token_hash, user_id, created_at, expires_at, revoked_at],
                )?;
            }

            tx.execute_batch(
                "DROP TABLE sessions;
                 ALTER TABLE sessions_v3 RENAME TO sessions;
                 CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);",
            )?;
        } else if !has_token_hash {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    revoked_at TEXT,
                    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
                 );
                 CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);",
            )?;
        }

        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS auth_rate_limits (
                rate_key TEXT PRIMARY KEY,
                failed_attempts INTEGER NOT NULL DEFAULT 0,
                locked_until TEXT,
                last_failed_at TEXT NOT NULL
             );",
        )?;

        let description = "Sesiones con hash SHA-256 y control de intentos fallidos v3";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![3_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if current < 4 {
        let has_workers = has_table(conn, "workers")?;
        let has_users = has_table(conn, "users")?;
        let has_schema_cols = has_table(conn, "schema_columns")?;
        let has_catalogs = has_table(conn, "catalogs")?;
        let has_widgets = has_table(conn, "dashboard_widgets")?;

        let add_card_id = has_workers && !has_column(conn, "workers", "id_tarjeta")?;
        let add_es_cuadro = has_workers && !has_column(conn, "workers", "es_cuadro")?;
        let add_cert_med = has_workers && !has_column(conn, "workers", "certificado_medico")?;
        let add_lic_mat = has_workers && !has_column(conn, "workers", "licencia_maternidad")?;
        let add_avatar = has_users && !has_column(conn, "users", "avatar_data")?;

        let tx = conn.unchecked_transaction()?;

        if add_card_id {
            tx.execute("ALTER TABLE workers ADD COLUMN id_tarjeta INTEGER", [])?;
        }
        if add_es_cuadro {
            tx.execute(
                "ALTER TABLE workers ADD COLUMN es_cuadro INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        if add_cert_med {
            tx.execute(
                "ALTER TABLE workers ADD COLUMN certificado_medico INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        if add_lic_mat {
            tx.execute(
                "ALTER TABLE workers ADD COLUMN licencia_maternidad INTEGER NOT NULL DEFAULT 0",
                [],
            )?;
        }
        if add_avatar {
            tx.execute("ALTER TABLE users ADD COLUMN avatar_data TEXT", [])?;
        }

        if has_workers {
            tx.execute(
                "UPDATE workers
                 SET es_cuadro = 1, estamento = 'Sin clasificar'
                 WHERE lower(trim(estamento)) = 'cuadros'",
                [],
            )?;
            tx.execute_batch(
                "DROP INDEX IF EXISTS idx_workers_month_ci_plaza;
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_workers_month_ci_plaza
                 ON workers(month_id, ci, plaza) WHERE trim(ci) <> '';
                 CREATE INDEX IF NOT EXISTS idx_workers_card_id
                 ON workers(id_tarjeta);",
            )?;
        }

        if has_catalogs {
            tx.execute(
                "DELETE FROM catalogs
                 WHERE catalog_key = 'estamentos' AND lower(trim(label)) = 'cuadros'",
                [],
            )?;
            if has_table(&tx, "salary_scales")? {
                let mut g_stmt = tx.prepare(
                    "SELECT grupo, sort_order FROM salary_scales ORDER BY sort_order ASC",
                )?;
                let g_rows = g_stmt
                    .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
                    .collect::<Result<Vec<_>, _>>()?;
                drop(g_stmt);
                for (grp, ord) in g_rows {
                    let gid = format!("grp-{grp}");
                    tx.execute(
                        "INSERT OR IGNORE INTO catalogs (
                            id, catalog_key, code, label, sort_order, active
                         ) VALUES (?1, 'grupos', ?2, ?2, ?3, 1)",
                        params![gid, grp, ord],
                    )?;
                }
            }
        }

        if has_schema_cols {
            tx.execute(
                "UPDATE schema_columns
                 SET label = 'Área'
                 WHERE key = 'estamento' AND label = 'Estamento'",
                [],
            )?;
            tx.execute(
                "UPDATE schema_columns
                 SET required = 0,
                     note = 'Carnet de identidad (11 dígitos en ocupadas; vacío válido en vacantes)'
                 WHERE key = 'ci'",
                [],
            )?;
            seed_v4_schema_columns(&tx)?;
        }

        if has_widgets {
            tx.execute(
                "UPDATE dashboard_widgets
                 SET title = 'Nómina por área'
                 WHERE id = 'chart-est' AND title = 'Nómina por estamento'",
                [],
            )?;
        }

        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS approved_positions (
                id TEXT PRIMARY KEY,
                year INTEGER NOT NULL,
                area_label TEXT NOT NULL,
                cargo_label TEXT NOT NULL DEFAULT '',
                approved_count INTEGER NOT NULL DEFAULT 0,
                note TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL,
                UNIQUE(year, area_label, cargo_label)
            );",
        )?;

        let description =
            "ID de tarjeta anual, vacantes sin colisión, Cuadro booleano, plazas aprobadas y avatares v4";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![4_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if current < 5 {
        let has_workers = has_table(conn, "workers")?;
        let has_schema_cols = has_table(conn, "schema_columns")?;
        let tx = conn.unchecked_transaction()?;

        if has_workers {
            let mut seen_cards: HashSet<(String, i64)> = HashSet::new();
            let mut card_stmt = tx.prepare(
                "SELECT id, month_id, id_tarjeta
                 FROM workers
                 WHERE id_tarjeta IS NOT NULL
                 ORDER BY month_id ASC, row_order ASC, id ASC",
            )?;
            let card_rows = card_stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, i64>(2)?,
                    ))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            drop(card_stmt);

            for (wid, mid, cid) in card_rows {
                if !seen_cards.insert((mid, cid)) {
                    tx.execute(
                        "UPDATE workers SET id_tarjeta = NULL WHERE id = ?1",
                        params![wid],
                    )?;
                }
            }

            tx.execute_batch(
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_workers_month_card_id
                 ON workers(month_id, id_tarjeta) WHERE id_tarjeta IS NOT NULL;",
            )?;
        }

        if has_schema_cols {
            tx.execute(
                "UPDATE schema_columns
                 SET locked_base = 1
                 WHERE excel_col IS NOT NULL AND length(trim(excel_col)) = 1",
                [],
            )?;
        }

        let description = "Blindaje columnas base A-Z y unicidad mensual de ID de tarjeta v5";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![5_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if current < 6 {
        let tx = conn.unchecked_transaction()?;
        if has_table(&tx, "catalogs")? {
            if !has_column(&tx, "catalogs", "description")? {
                tx.execute(
                    "ALTER TABLE catalogs ADD COLUMN description TEXT NOT NULL DEFAULT ''",
                    [],
                )?;
            }
            if !has_column(&tx, "catalogs", "alt_name")? {
                tx.execute(
                    "ALTER TABLE catalogs ADD COLUMN alt_name TEXT NOT NULL DEFAULT ''",
                    [],
                )?;
            }

            let cat_defaults = [
                ("C", "Cuadro", "Personal con funciones de dirección"),
                ("T", "Técnico", "Personal técnico y profesional"),
                ("S", "Servicio", "Personal de servicios de apoyo"),
                ("O", "Operario", "Personal operario"),
                ("A", "Administrativo", "Personal administrativo"),
            ];
            for (code, alt, desc) in cat_defaults {
                tx.execute(
                    "UPDATE catalogs
                     SET alt_name = CASE WHEN trim(alt_name) = '' THEN ?1 ELSE alt_name END,
                         description = CASE WHEN trim(description) = '' THEN ?2 ELSE description END
                     WHERE catalog_key = 'categorias' AND code = ?3",
                    params![alt, desc, code],
                )?;
            }

            let grupo_defaults = [
                ("IV", "Grupo 4", "Escala salarial IV (nivel básico)"),
                ("V", "Grupo 5", "Escala salarial V"),
                ("VI", "Grupo 6", "Escala salarial VI"),
                ("VII", "Grupo 7", "Escala salarial VII"),
                ("VIII", "Grupo 8", "Escala salarial VIII"),
                ("IX", "Grupo 9", "Escala salarial IX"),
                ("X", "Grupo 10", "Escala salarial X"),
                ("XI", "Grupo 11", "Escala salarial XI"),
                ("XII", "Grupo 12", "Escala salarial XII"),
                ("XIII", "Grupo 13", "Escala salarial XIII"),
                ("XIV", "Grupo 14", "Escala salarial XIV"),
                ("XV", "Grupo 15", "Escala salarial XV"),
                ("XVI", "Grupo 16", "Escala salarial XVI"),
                ("XVII", "Grupo 17", "Escala salarial XVII"),
                ("XVIII", "Grupo 18", "Escala salarial XVIII"),
                ("XIX", "Grupo 19", "Escala salarial XIX"),
                ("XX", "Grupo 20", "Escala salarial XX"),
                ("XXI", "Grupo 21", "Escala salarial XXI"),
                ("XXII", "Grupo 22", "Escala salarial XXII"),
                ("XXIII", "Grupo 23", "Escala salarial XXIII"),
                ("XXIV", "Grupo 24", "Escala salarial XXIV"),
                ("XXV", "Grupo 25", "Escala salarial XXV"),
            ];
            for (code, alt, desc) in grupo_defaults {
                tx.execute(
                    "UPDATE catalogs
                     SET alt_name = CASE WHEN trim(alt_name) = '' THEN ?1 ELSE alt_name END,
                         description = CASE WHEN trim(description) = '' THEN ?2 ELSE description END
                     WHERE catalog_key = 'grupos' AND code = ?3",
                    params![alt, desc, code],
                )?;
            }
        }

        if has_table(&tx, "schema_columns")? {
            tx.execute(
                "UPDATE schema_columns SET locked_base = 0 WHERE key IN ('prov_r', 'prov_s')",
                [],
            )?;
        }

        let description =
            "Descripción y nombre alternativo en catálogos, y liberación de Provisional R/S v6";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![6_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if current < 7 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS user_notifications (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                intent TEXT NOT NULL CHECK(intent IN ('info', 'success', 'warning', 'error')),
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                created_at TEXT NOT NULL,
                read_at TEXT,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_user_notifications_user_created
                ON user_notifications(user_id, created_at DESC);",
        )?;
        let description = "Avisos y notificaciones persistidos por usuario v7";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![7_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if current < 8 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS worker_profiles (
                ci TEXT PRIMARY KEY,
                photo_data TEXT,
                direccion TEXT NOT NULL DEFAULT '',
                movil_1 TEXT NOT NULL DEFAULT '',
                movil_2 TEXT NOT NULL DEFAULT '',
                telefono_fijo TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL
            );",
        )?;
        let add_col = |col_sql: &str| {
            let _ = tx.execute(col_sql, []);
        };
        add_col("ALTER TABLE workers ADD COLUMN photo_data TEXT");
        add_col("ALTER TABLE workers ADD COLUMN direccion TEXT NOT NULL DEFAULT ''");
        add_col("ALTER TABLE workers ADD COLUMN movil_1 TEXT NOT NULL DEFAULT ''");
        add_col("ALTER TABLE workers ADD COLUMN movil_2 TEXT NOT NULL DEFAULT ''");
        add_col("ALTER TABLE workers ADD COLUMN telefono_fijo TEXT NOT NULL DEFAULT ''");

        let description = "Perfiles de trabajadores persistidos entre meses v8";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![8_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if current < 9 {
        let tx = conn.unchecked_transaction()?;
        // GestiaRH: deduplicar Categorías por código (conserva la primera, sin tocar trabajadores).
        if has_table(&tx, "catalogs")? {
            tx.execute(
                "DELETE FROM catalogs WHERE catalog_key = 'categorias' AND rowid NOT IN (
                SELECT MIN(rowid) FROM catalogs WHERE catalog_key = 'categorias' GROUP BY upper(trim(code))
                )",
                [],
            )?;
        }
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS vacaciones (
                id TEXT PRIMARY KEY,
                ci TEXT NOT NULL,
                nombre TEXT NOT NULL DEFAULT '',
                area TEXT NOT NULL DEFAULT '',
                fecha_inicio TEXT NOT NULL,
                dias INTEGER NOT NULL CHECK(dias IN (7,10,15,20,30)),
                estado TEXT NOT NULL DEFAULT 'Solicitado' CHECK(estado IN ('Solicitado','Aprobado','Disfrutado','Pospuesto')),
                motivo TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_vacaciones_ci ON vacaciones(ci);
            CREATE INDEX IF NOT EXISTS idx_vacaciones_inicio ON vacaciones(fecha_inicio);",
        )?;
        let _ = tx.execute(
            "ALTER TABLE worker_profiles ADD COLUMN fecha_nacimiento TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = tx.execute(
            "ALTER TABLE worker_profiles ADD COLUMN fecha_ingreso TEXT NOT NULL DEFAULT ''",
            [],
        );
        // Textos llanos y gráfico de barras en instalaciones existentes.
        let _ = tx.execute("UPDATE dashboard_widgets SET subtitle = 'Total del mes, incluidas columnas ocultas' WHERE subtitle LIKE 'Fuente única SQL%'", []);
        let _ = tx.execute("UPDATE dashboard_widgets SET title = 'Masa salarial por escala salarial', subtitle = 'Grupo 4 al 25', chart_type = 'bar' WHERE id = 'chart-grp'", []);
        let description =
            "GestiaRH: vacaciones, cumpleaños, fecha de ingreso y categorías sin duplicados v9";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![9_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if current < 10 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS report_templates (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                config_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_report_templates_title ON report_templates(title);",
        )?;
        let description = "GestiaRH: plantillas de informes persistentes v10";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![10_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if current < 11 {
        let tx = conn.unchecked_transaction()?;
        if has_table(&tx, "workers")? {
            tx.execute_batch(
                "DROP INDEX IF EXISTS idx_workers_month_ci_plaza;
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_workers_month_ci_plaza_area
                 ON workers(month_id, ci, plaza, estamento) WHERE trim(ci) <> '';",
            )?;
        }

        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS vacaciones_planes (
                id TEXT PRIMARY KEY,
                year INTEGER NOT NULL,
                ci TEXT NOT NULL,
                nombre TEXT NOT NULL DEFAULT '',
                area TEXT NOT NULL DEFAULT '',
                mes_1 INTEGER NOT NULL CHECK(mes_1 BETWEEN 1 AND 12),
                quincena_1 INTEGER NOT NULL CHECK(quincena_1 IN (1, 2)),
                mes_2 INTEGER NOT NULL CHECK(mes_2 BETWEEN 1 AND 12),
                quincena_2 INTEGER NOT NULL CHECK(quincena_2 IN (1, 2)),
                notas TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                UNIQUE(year, ci)
            );
            CREATE INDEX IF NOT EXISTS idx_vacaciones_planes_year ON vacaciones_planes(year);
            CREATE INDEX IF NOT EXISTS idx_vacaciones_planes_ci ON vacaciones_planes(ci);",
        )?;

        if has_table(&tx, "vacaciones")? {
            tx.execute_batch(
                "CREATE TABLE vacaciones_v11 (
                    id TEXT PRIMARY KEY,
                    ci TEXT NOT NULL,
                    nombre TEXT NOT NULL DEFAULT '',
                    area TEXT NOT NULL DEFAULT '',
                    fecha_inicio TEXT NOT NULL,
                    fecha_fin TEXT NOT NULL DEFAULT '',
                    dias INTEGER NOT NULL CHECK(dias BETWEEN 1 AND 60),
                    estado TEXT NOT NULL DEFAULT 'Solicitado' CHECK(estado IN ('Solicitado','Aprobado','Disfrutado','Pospuesto')),
                    motivo TEXT NOT NULL DEFAULT '',
                    plan_id TEXT,
                    periodo_num INTEGER,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                INSERT INTO vacaciones_v11 (
                    id, ci, nombre, area, fecha_inicio, fecha_fin, dias, estado, motivo,
                    plan_id, periodo_num, created_at, updated_at
                )
                SELECT id, ci, nombre, area, fecha_inicio, '', dias, estado, motivo,
                       NULL, NULL, created_at, updated_at
                FROM vacaciones;
                DROP TABLE vacaciones;
                ALTER TABLE vacaciones_v11 RENAME TO vacaciones;
                CREATE INDEX IF NOT EXISTS idx_vacaciones_ci ON vacaciones(ci);
                CREATE INDEX IF NOT EXISTS idx_vacaciones_inicio ON vacaciones(fecha_inicio);",
            )?;
        } else {
            tx.execute_batch(
                "CREATE TABLE IF NOT EXISTS vacaciones (
                    id TEXT PRIMARY KEY,
                    ci TEXT NOT NULL,
                    nombre TEXT NOT NULL DEFAULT '',
                    area TEXT NOT NULL DEFAULT '',
                    fecha_inicio TEXT NOT NULL,
                    fecha_fin TEXT NOT NULL DEFAULT '',
                    dias INTEGER NOT NULL CHECK(dias BETWEEN 1 AND 60),
                    estado TEXT NOT NULL DEFAULT 'Solicitado' CHECK(estado IN ('Solicitado','Aprobado','Disfrutado','Pospuesto')),
                    motivo TEXT NOT NULL DEFAULT '',
                    plan_id TEXT,
                    periodo_num INTEGER,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_vacaciones_ci ON vacaciones(ci);
                CREATE INDEX IF NOT EXISTS idx_vacaciones_inicio ON vacaciones(fecha_inicio);",
            )?;
        }

        if has_table(&tx, "schema_columns")? {
            tx.execute(
                "UPDATE schema_columns
                 SET label = 'Situación laboral'
                 WHERE key = 'vinculo' AND label IN ('Vínculo', 'Vínculo laboral')",
                [],
            )?;
        }
        if has_table(&tx, "dashboard_widgets")? {
            tx.execute(
                "UPDATE dashboard_widgets
                 SET title = 'Composición por situación laboral'
                 WHERE id = 'chart-vin' AND title = 'Composición por vínculo'",
                [],
            )?;
        }

        let description =
            "GestiaRH: pluriempleo entre áreas, plan anual de vacaciones por quincenas y Situación laboral v11";
        let applied_at = Utc::now().to_rfc3339();
        tx.execute(
            "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
            params![11_i64, description, applied_at],
        )?;
        tx.commit()?;
    }

    if has_table(conn, "workers")? && has_column(conn, "workers", "plaza")? {
        let has_legacy_idx: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master
             WHERE type = 'index' AND name = 'idx_workers_month_ci_plaza'",
            [],
            |r| r.get(0),
        )?;
        let area_idx_sql: Option<String> = conn
            .query_row(
                "SELECT COALESCE(sql, '') FROM sqlite_master
                 WHERE type = 'index' AND name = 'idx_workers_month_ci_plaza_area'",
                [],
                |r| r.get(0),
            )
            .ok();
        let needs_area_idx = match area_idx_sql.as_deref() {
            Some(sql) => !sql.to_ascii_lowercase().contains("estamento"),
            None => true,
        };
        if has_legacy_idx > 0 || needs_area_idx {
            let tx = conn.unchecked_transaction()?;
            if needs_area_idx {
                let mut dup_stmt = tx.prepare(
                    "SELECT id, month_id, ci, plaza, estamento, vinculo, row_order
                     FROM workers
                     WHERE trim(ci) <> ''
                     ORDER BY month_id, row_order, id",
                )?;
                let rows = dup_stmt
                    .query_map([], |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, String>(3)?,
                            r.get::<_, String>(4)?,
                            r.get::<_, String>(5)?,
                            r.get::<_, i64>(6)?,
                        ))
                    })?
                    .collect::<Result<Vec<_>, _>>()?;
                drop(dup_stmt);

                let mut seen = HashSet::new();
                for (id, m, c, plaza, e, vinculo, row_order) in rows {
                    let mut candidate = plaza.trim().to_string();
                    if candidate.is_empty() {
                        candidate = "Plantilla".to_string();
                    }
                    if !seen.insert((m.clone(), c.clone(), candidate.clone(), e.clone())) {
                        let base = if vinculo == "Pluriempleo" {
                            "Pluriempleo"
                        } else {
                            "Plaza"
                        };
                        let mut suffix = row_order.max(2);
                        loop {
                            let next = format!("{base} #{suffix}");
                            if seen.insert((m.clone(), c.clone(), next.clone(), e.clone())) {
                                candidate = next;
                                break;
                            }
                            suffix += 1;
                        }
                        tx.execute(
                            "UPDATE workers SET plaza = ?1 WHERE id = ?2",
                            params![candidate, id],
                        )?;
                    }
                }
            }
            tx.execute_batch(
                "DROP INDEX IF EXISTS idx_workers_month_ci_plaza;
                 DROP INDEX IF EXISTS idx_workers_month_ci_plaza_area;
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_workers_month_ci_plaza_area
                 ON workers(month_id, ci, plaza, estamento) WHERE trim(ci) <> '';",
            )?;
            tx.commit()?;
        }
    }

    if current < 12 {
        migrate_to_v12(conn)?;
    }

    // Reparación idempotente (2026-12-29): candado solo en ID, Nombre y CI
    // en bases ya creadas, y situaciones Cert. médico / Lic. maternidad en
    // el catálogo de Situación laboral si aún no están.
    if has_table(conn, "schema_columns")? {
        conn.execute(
            "UPDATE schema_columns
             SET locked_base = CASE WHEN key IN ('id_tarjeta', 'nombre', 'ci') THEN 1 ELSE 0 END",
            [],
        )?;
    }
    if has_table(conn, "catalogs")? {
        for (code, label, desc, ord) in [
            (
                "CM",
                "Cert. médico",
                "Personal con certificado médico vigente",
                100_i64,
            ),
            (
                "LM",
                "Lic. maternidad",
                "Personal en licencia de maternidad",
                110_i64,
            ),
        ] {
            let id = format!("vin-{code}");
            conn.execute(
                "INSERT OR IGNORE INTO catalogs (
                    id, catalog_key, code, label, sort_order, active, description
                 ) VALUES (?1, 'vinculos', ?2, ?3, ?4, 1, ?5)",
                params![id, code, label, ord, desc],
            )?;
        }
    }

    if current < 13 {
        migrate_to_v13(conn)?;
    }

    // Reparación idempotente post-v13: índice de unicidad CI+área presente y
    // sin índices heredados con plaza (p. ej. si una base v13 perdió el índice).
    if has_table(conn, "workers")? && !has_column(conn, "workers", "plaza")? {
        let area_idx_sql: Option<String> = conn
            .query_row(
                "SELECT COALESCE(sql, '') FROM sqlite_master
                 WHERE type = 'index' AND name = 'idx_workers_month_ci_area'",
                [],
                |r| r.get(0),
            )
            .ok();
        let legacy_idx: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index'
             AND name IN ('idx_workers_month_ci_plaza', 'idx_workers_month_ci_plaza_area')",
            [],
            |r| r.get(0),
        )?;
        let needs_idx = legacy_idx > 0
            || !area_idx_sql
                .as_deref()
                .is_some_and(|sql| sql.to_ascii_lowercase().contains("estamento"));
        if needs_idx {
            let dup_groups: i64 = conn.query_row(
                "SELECT COUNT(*) FROM (
                     SELECT 1 FROM workers WHERE trim(ci) <> ''
                     GROUP BY month_id, ci, estamento HAVING COUNT(*) > 1
                 )",
                [],
                |r| r.get(0),
            )?;
            let unique = if dup_groups == 0 { "UNIQUE " } else { "" };
            conn.execute_batch(&format!(
                "DROP INDEX IF EXISTS idx_workers_month_ci_plaza;
                 DROP INDEX IF EXISTS idx_workers_month_ci_plaza_area;
                 DROP INDEX IF EXISTS idx_workers_month_ci_area;
                 CREATE {unique}INDEX idx_workers_month_ci_area
                 ON workers(month_id, ci, estamento) WHERE trim(ci) <> '';"
            ))?;
        }
    }

    // Expiración numérica (epoch, segundos UTC): la comparación de fechas
    // como texto es frágil ante formatos distintos. Las columnas de texto
    // se conservan por compatibilidad; el epoch manda al validar.
    if has_table(conn, "sessions")? && !has_column(conn, "sessions", "expires_at_epoch")? {
        conn.execute(
            "ALTER TABLE sessions ADD COLUMN expires_at_epoch INTEGER",
            [],
        )?;
    }
    if has_table(conn, "sessions")? {
        conn.execute(
            "UPDATE sessions
             SET expires_at_epoch = CAST(strftime('%s', expires_at) AS INTEGER)
             WHERE expires_at_epoch IS NULL",
            [],
        )?;
    }
    if has_table(conn, "auth_rate_limits")?
        && !has_column(conn, "auth_rate_limits", "locked_until_epoch")?
    {
        conn.execute(
            "ALTER TABLE auth_rate_limits ADD COLUMN locked_until_epoch INTEGER",
            [],
        )?;
    }
    if has_table(conn, "auth_rate_limits")? {
        conn.execute(
            "UPDATE auth_rate_limits
             SET locked_until_epoch = CAST(strftime('%s', locked_until) AS INTEGER)
             WHERE locked_until_epoch IS NULL AND locked_until IS NOT NULL",
            [],
        )?;
    }

    Ok(())
}

#[derive(Default)]
struct MonthMigrationSnapshot {
    plazas: i64,
    occupied: i64,
    vacant: i64,
    pluriempleo: i64,
    card_count: i64,
    card_sum: i64,
    total_calc_after_drop: i64,
    sums_by_key: std::collections::BTreeMap<String, i64>,
}

fn migrate_to_v12(conn: &Connection) -> RhResult<()> {
    use std::collections::{BTreeMap, HashMap};

    let tx = conn.unchecked_transaction()?;

    // Asegurar tablas referenciadas cuando se migran bases de prueba mínimas.
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS catalogs (
            id TEXT PRIMARY KEY,
            catalog_key TEXT NOT NULL,
            code TEXT NOT NULL,
            label TEXT NOT NULL,
            sort_order INTEGER NOT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            description TEXT NOT NULL DEFAULT '',
            alt_name TEXT NOT NULL DEFAULT '',
            UNIQUE(catalog_key, label)
         );
         CREATE TABLE IF NOT EXISTS salary_scales (
            grupo TEXT PRIMARY KEY,
            salario_escala_cents INTEGER NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            sort_order INTEGER NOT NULL,
            effective_from TEXT
         );",
    )?;

    // 1. Instantánea antes de migrar (mes por mes) si existen trabajadores.
    let mut pre_snapshots: BTreeMap<String, MonthMigrationSnapshot> = BTreeMap::new();
    let mut surviving_money_keys: HashSet<String> = HashSet::new();
    let mut summing_money_keys: HashSet<String> = HashSet::new();
    if has_table(&tx, "schema_columns")? {
        let mut s_stmt = tx.prepare(
            "SELECT key, sums_to_total FROM schema_columns
             WHERE field_type = 'money' AND key != 'g_elec'",
        )?;
        for row in s_stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))? {
            let (k, sums) = row?;
            if sums != 0 {
                summing_money_keys.insert(k.clone());
            }
            surviving_money_keys.insert(k);
        }
    }
    // Incluir nuevas columnas monetarias docentes si aún no existían.
    for new_k in ["cat_docente_b", "cat_docente_c"] {
        surviving_money_keys.insert(new_k.to_string());
        summing_money_keys.insert(new_k.to_string());
    }

    if has_table(&tx, "workers")? {
        let mut m_stmt = tx.prepare("SELECT month_id FROM months")?;
        for row in m_stmt.query_map([], |r| r.get::<_, String>(0))? {
            pre_snapshots.entry(row?).or_default();
        }
        drop(m_stmt);

        let mut w_stmt = tx.prepare(
            "SELECT month_id, plaza_ocupada, vinculo, id_tarjeta,
                    calculated_total_cents, fields_json
             FROM workers",
        )?;
        for row in w_stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<i64>>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, String>(5)?,
            ))
        })? {
            let (mid, occ, vinc, card, calc_cents, fjson) = row?;
            let entry = pre_snapshots.entry(mid).or_default();
            entry.plazas += 1;
            if occ != 0 {
                entry.occupied += 1;
            } else {
                entry.vacant += 1;
            }
            if vinc == "Pluriempleo" {
                entry.pluriempleo += 1;
            }
            if let Some(c) = card {
                entry.card_count += 1;
                entry.card_sum += c;
            }
            let map: BTreeMap<String, serde_json::Value> =
                serde_json::from_str(&fjson).unwrap_or_default();
            let g_elec_cents = map.get("g_elec").and_then(|v| v.as_i64()).unwrap_or(0);
            entry.total_calc_after_drop += calc_cents - g_elec_cents;
            for k in &surviving_money_keys {
                if let Some(cents) = map.get(k).and_then(|v| v.as_i64()) {
                    *entry.sums_by_key.entry(k.clone()).or_insert(0) += cents;
                }
            }
        }
    }

    // 2. Actualizar nombre de institución predeterminado en ajustes visuales.
    if has_table(&tx, "app_state")? {
        if let Ok(raw) = tx.query_row(
            "SELECT value FROM app_state WHERE key = 'system_ui_settings'",
            [],
            |r| r.get::<_, String>(0),
        ) {
            if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(obj) = val.as_object_mut() {
                    let is_legacy = obj
                        .get("institutionName")
                        .and_then(|v| v.as_str())
                        .is_some_and(|s| {
                            s.trim().is_empty()
                                || s.trim().eq_ignore_ascii_case("Plantilla Hospitalaria")
                        });
                    if is_legacy {
                        obj.insert(
                            "institutionName".to_string(),
                            serde_json::json!("Gestión Integral de Recursos Humanos"),
                        );
                        let updated_raw = serde_json::to_string(&val)?;
                        tx.execute(
                            "UPDATE app_state SET value = ?1 WHERE key = 'system_ui_settings'",
                            params![updated_raw],
                        )?;
                    }
                }
            }
        }
    }

    // 3. Catálogos v12: eliminar 'plazas', asegurar Cargos activos, descripciones y 5 situaciones.
    tx.execute("DELETE FROM catalogs WHERE catalog_key = 'plazas'", [])?;
    tx.execute(
        "UPDATE catalogs SET active = 1 WHERE catalog_key = 'cargos'",
        [],
    )?;
    for (label, desc) in [
        ("Plantilla", "Personal propio en plantilla aprobada"),
        ("Pluriempleo", "Segunda plaza laboral autorizada"),
        (
            "Contrato Determinado",
            "Personal contratado por tiempo determinado",
        ),
        ("Misión", "Personal en colaboración internacional"),
        (
            "Prestación Económica",
            "Personal acogido a prestación económica",
        ),
        ("Prestación Social", "Personal acogido a prestación social"),
        ("Subsidio", "Personal acogido a subsidio salarial"),
        ("Peritaje", "Personal en proceso de peritaje médico"),
        ("Licencia sin Sueldo", "Personal con licencia sin sueldo"),
    ] {
        tx.execute(
            "UPDATE catalogs
             SET description = CASE WHEN trim(description) = '' THEN ?1 ELSE description END
             WHERE catalog_key = 'vinculos' AND label = ?2",
            params![desc, label],
        )?;
    }
    for (code, label, desc, ord) in [
        (
            "PE",
            "Prestación Económica",
            "Personal acogido a prestación económica",
            50_i64,
        ),
        (
            "PS",
            "Prestación Social",
            "Personal acogido a prestación social",
            60_i64,
        ),
        (
            "SB",
            "Subsidio",
            "Personal acogido a subsidio salarial",
            70_i64,
        ),
        (
            "PJ",
            "Peritaje",
            "Personal en proceso de peritaje médico",
            80_i64,
        ),
        (
            "LS",
            "Licencia sin Sueldo",
            "Personal con licencia sin sueldo",
            90_i64,
        ),
    ] {
        let id = format!("vin-{code}");
        tx.execute(
            "INSERT OR IGNORE INTO catalogs (
                id, catalog_key, code, label, sort_order, active, description
             ) VALUES (?1, 'vinculos', ?2, ?3, ?4, 1, ?5)",
            params![id, code, label, ord, desc],
        )?;
    }
    for (idx, est) in ESTAMENTOS.iter().enumerate() {
        let est_id = format!("est-{idx}");
        let est_code = format!("E{}", idx + 1);
        let sort_order = (idx as i64 + 1) * 10;
        let desc = format!("Área organizativa {est}");
        tx.execute(
            "INSERT OR IGNORE INTO catalogs (
                id, catalog_key, code, label, sort_order, active, description
             ) VALUES (?1, 'estamentos', ?2, ?3, ?4, 1, ?5)",
            params![est_id, est_code, est, sort_order, desc],
        )?;
        tx.execute(
            "UPDATE catalogs
             SET description = CASE WHEN trim(description) = '' THEN ?1 ELSE description END
             WHERE catalog_key = 'estamentos' AND label = ?2",
            params![desc, est],
        )?;
    }

    // 4. Escala salarial única Grupos 1..32 (I..XXXII) sincronizada con catálogo 'grupos'.
    let mut scale_presets: HashMap<&str, (i64, &str)> = HashMap::new();
    for (g, cents, desc) in [
        ("IV", 245_000_i64, "Servicios básicos"),
        ("VI", 281_000, "Operarios generales"),
        ("VIII", 311_000, "Operarios calificados"),
        ("X", 341_000, "Auxiliares y soporte"),
        ("XI", 361_000, "Técnicos nivel medio"),
        ("XII", 381_000, "Enfermería técnica / Admin"),
        ("XIV", 421_000, "Tecnólogos de la salud"),
        ("XV", 441_000, "Lic. Enfermería / Especialistas"),
        ("XVII", 481_000, "Médicos / Estomatólogos"),
        ("XIX", 531_000, "Especialistas II grado"),
        ("XXI", 581_000, "Cuadros de dirección"),
        ("XXV", 671_000, "Alta dirección hospitalaria"),
    ] {
        scale_presets.insert(g, (cents, desc));
    }
    for (idx, roman) in crate::ci::ROMAN_GROUPS_1_TO_32.iter().enumerate() {
        let num = idx + 1;
        let sort_order = (num as i64) * 10;
        let (default_cents, default_desc) =
            scale_presets.get(roman).copied().unwrap_or((0_i64, ""));
        let scale_desc = if default_desc.is_empty() {
            format!("Grupo salarial {num}")
        } else {
            default_desc.to_string()
        };
        tx.execute(
            "INSERT OR IGNORE INTO salary_scales (
                grupo, salario_escala_cents, description, sort_order
             ) VALUES (?1, ?2, ?3, ?4)",
            params![roman, default_cents, scale_desc, sort_order],
        )?;
        tx.execute(
            "UPDATE salary_scales SET sort_order = ?1 WHERE grupo = ?2",
            params![sort_order, roman],
        )?;

        let gid = format!("grp-{roman}");
        let alt = format!("Grupo {num}");
        let cat_desc = format!("Escala salarial {roman} (Grupo {num})");
        tx.execute(
            "INSERT OR IGNORE INTO catalogs (
                id, catalog_key, code, label, sort_order, active, description, alt_name
             ) VALUES (?1, 'grupos', ?2, ?2, ?3, 1, ?4, ?5)",
            params![gid, roman, sort_order, cat_desc, alt],
        )?;
        tx.execute(
            "UPDATE catalogs
             SET sort_order = ?1,
                 alt_name = CASE WHEN trim(alt_name) = '' THEN ?2 ELSE alt_name END,
                 description = CASE WHEN trim(description) = '' THEN ?3 ELSE description END
             WHERE catalog_key = 'grupos' AND upper(trim(code)) = ?4",
            params![sort_order, alt, cat_desc, roman],
        )?;
    }

    // Deduplicar códigos dentro del mismo catalog_key antes del índice único tipo+código.
    {
        let mut c_stmt = tx.prepare(
            "SELECT rowid, catalog_key, code FROM catalogs ORDER BY catalog_key ASC, sort_order ASC, rowid ASC",
        )?;
        let c_rows = c_stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(c_stmt);

        let mut seen_codes: HashSet<(String, String)> = HashSet::new();
        for (rowid, ckey, code) in c_rows {
            let trimmed = code.trim();
            let base = if trimmed.is_empty() {
                format!("C{rowid}")
            } else {
                trimmed.to_string()
            };
            let mut candidate = base.clone();
            if !seen_codes.insert((ckey.clone(), candidate.clone())) {
                let mut suffix = 2_usize;
                loop {
                    let next = format!("{base}-{suffix}");
                    if seen_codes.insert((ckey.clone(), next.clone())) {
                        candidate = next;
                        break;
                    }
                    suffix += 1;
                }
            }
            if candidate != code {
                tx.execute(
                    "UPDATE catalogs SET code = ?1 WHERE rowid = ?2",
                    params![candidate, rowid],
                )?;
            }
        }
    }
    tx.execute_batch(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_catalogs_key_code
         ON catalogs(catalog_key, code);",
    )?;

    // 5. Esquema fijo v12: renombres, nuevas columnas, antig_anios años.meses y eliminar G. ELEC.
    if has_table(&tx, "schema_columns")? {
        tx.execute("DELETE FROM schema_columns WHERE key = 'g_elec'", [])?;

        let renames = [
            ("id_tarjeta", "ID", 1_i64),
            ("nombre", "Nombre y apellidos", 1),
            ("categoria", "Categoría", 1),
            ("grupo", "Grupo Salarial", 1),
            ("estamento", "Área", 1),
            ("antig_1", "Cond. esp. 1", 1),
            ("antig_2", "Cond. esp. 2", 1),
            ("antig_3", "Cond. esp. GB", 1),
            ("antig_4", "Cond. esp. 3", 1),
            ("cond_laborables", "Cond. Lab", 1),
            ("pac_hosp", "Pac. Hosp.", 1),
            ("cond_especiales", "Cond. Esp", 1),
            ("ptes_hosp_x", "Cond. esp. P. Hosp.", 1),
            ("cat_docente", "Cat. Docente A", 1),
        ];
        for (k, lbl, locked) in renames {
            tx.execute(
                "UPDATE schema_columns SET label = ?1, locked_base = ?2 WHERE key = ?3",
                params![lbl, locked, k],
            )?;
        }
        tx.execute(
            "UPDATE schema_columns
             SET field_type = 'text',
                 format = 'años.meses',
                 note = 'Antigüedad acumulada desde historial laboral (años.meses)',
                 locked_base = 1
             WHERE key = 'antig_anios'",
            [],
        )?;
        tx.execute(
            "UPDATE schema_columns
             SET locked_base = 1
             WHERE key IN (
                 'ci', 'cargo', 'vinculo', 'plaza', 'sal_escala', 'antiguedad',
                 'sium', 'maestria', 'as_doc', 'c_espc', 'guayabo',
                 'es_cuadro', 'certificado_medico', 'licencia_maternidad', 'total_calculado'
             )",
            [],
        )?;
        tx.execute(
            "UPDATE schema_columns
             SET note = 'Grupo escala salarial I–XXXII'
             WHERE key = 'grupo'",
            [],
        )?;

        let new_cols = [
            BaseColumnSeed {
                key: "cat_docente_b",
                label: "Cat. Docente B",
                field_type: "money",
                note: "Categoría docente B",
                sort_order: 172,
                visible: 1,
                sums_to_total: 1,
                excel_col: None,
                required: 0,
                unique_in_month: 0,
                catalog_key: None,
                width: 120,
                exportable: 1,
                locked_base: 1,
                format: None,
                default_value: Some("0"),
                editable_by_role: "admin",
            },
            BaseColumnSeed {
                key: "cat_docente_c",
                label: "Cat. Docente C",
                field_type: "money",
                note: "Categoría docente C",
                sort_order: 174,
                visible: 1,
                sums_to_total: 1,
                excel_col: None,
                required: 0,
                unique_in_month: 0,
                catalog_key: None,
                width: 120,
                exportable: 1,
                locked_base: 1,
                format: None,
                default_value: Some("0"),
                editable_by_role: "admin",
            },
            BaseColumnSeed {
                key: "vac_acumuladas",
                label: "Vac. Acumuladas",
                field_type: "integer",
                note: "Días enteros de vacaciones acumuladas",
                sort_order: 256,
                visible: 1,
                sums_to_total: 0,
                excel_col: None,
                required: 0,
                unique_in_month: 0,
                catalog_key: None,
                width: 120,
                exportable: 1,
                locked_base: 1,
                format: None,
                default_value: Some("0"),
                editable_by_role: "admin",
            },
        ];
        for col in new_cols {
            let fmt = if col.key == "vac_acumuladas" {
                Some("0")
            } else {
                None
            };
            tx.execute(
                "INSERT OR IGNORE INTO schema_columns (
                    key, label, field_type, note, sort_order, visible, sums_to_total,
                    excel_col, required, unique_in_month, catalog_key, format, width,
                    exportable, locked_base
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                params![
                    col.key,
                    col.label,
                    col.field_type,
                    col.note,
                    col.sort_order,
                    col.visible,
                    col.sums_to_total,
                    col.excel_col,
                    col.required,
                    col.unique_in_month,
                    col.catalog_key,
                    fmt,
                    col.width,
                    col.exportable,
                    col.locked_base
                ],
            )?;
        }
    }

    if has_table(&tx, "dashboard_widgets")? {
        tx.execute(
            "UPDATE dashboard_widgets
             SET subtitle = 'Grupo 1 al 32'
             WHERE id = 'chart-grp' AND subtitle = 'Grupo 4 al 25'",
            [],
        )?;
    }

    // 6. Reconstruir workers con FKs reales a catálogos y escala, mover importes a worker_amounts
    //    y crear historial laboral por persona.
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS worker_work_history (
            id TEXT PRIMARY KEY,
            ci TEXT NOT NULL,
            fecha_inicio TEXT NOT NULL,
            fecha_fin TEXT,
            entidad TEXT NOT NULL DEFAULT '',
            cargo TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
         );
         CREATE INDEX IF NOT EXISTS idx_work_history_ci
         ON worker_work_history(ci, fecha_inicio);",
    )?;

    if has_table(&tx, "workers")? {
        // Leer catálogos y escalas en mapas para enlazar FKs manteniendo foto histórica en texto.
        let mut area_ids: HashMap<String, String> = HashMap::new();
        let mut cat_ids: HashMap<String, String> = HashMap::new();
        let mut vin_ids: HashMap<String, String> = HashMap::new();
        let mut cargo_ids: HashMap<String, String> = HashMap::new();
        let mut c_stmt = tx.prepare("SELECT id, catalog_key, code, label FROM catalogs")?;
        for row in c_stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })? {
            let (id, ckey, code, label) = row?;
            let lc_lbl = label.trim().to_lowercase();
            let lc_code = code.trim().to_lowercase();
            match ckey.as_str() {
                "estamentos" => {
                    area_ids.insert(lc_lbl, id.clone());
                    area_ids.entry(lc_code).or_insert(id);
                }
                "categorias" => {
                    cat_ids.insert(lc_lbl, id.clone());
                    cat_ids.entry(lc_code).or_insert(id);
                }
                "vinculos" => {
                    vin_ids.insert(lc_lbl, id.clone());
                    vin_ids.entry(lc_code).or_insert(id);
                }
                "cargos" => {
                    cargo_ids.insert(lc_lbl, id.clone());
                    cargo_ids.entry(lc_code).or_insert(id);
                }
                _ => {}
            }
        }
        drop(c_stmt);

        let mut scale_keys: HashSet<String> = HashSet::new();
        let mut sc_stmt = tx.prepare("SELECT grupo FROM salary_scales")?;
        for row in sc_stmt.query_map([], |r| r.get::<_, String>(0))? {
            scale_keys.insert(row?);
        }
        drop(sc_stmt);

        let has_dir = has_column(&tx, "workers", "direccion")?;
        let has_m1 = has_column(&tx, "workers", "movil_1")?;
        let has_m2 = has_column(&tx, "workers", "movil_2")?;
        let has_tf = has_column(&tx, "workers", "telefono_fijo")?;
        let has_photo = has_column(&tx, "workers", "photo_data")?;

        let extra_select = format!(
            "{}, {}, {}, {}, {}",
            if has_dir { "direccion" } else { "''" },
            if has_m1 { "movil_1" } else { "''" },
            if has_m2 { "movil_2" } else { "''" },
            if has_tf { "telefono_fijo" } else { "''" },
            if has_photo { "photo_data" } else { "NULL" }
        );

        let select_workers_sql = format!(
            "SELECT id, month_id, row_order, id_tarjeta, estamento, nombre, categoria, grupo,
                    ci, plaza, cargo, vinculo, plaza_ocupada, en_mision, es_cuadro,
                    certificado_medico, licencia_maternidad, excel_total_cents, fields_json,
                    calculated_total_cents, updated_at, {extra_select}
             FROM workers"
        );
        struct LegacyWorkerRow {
            id: String,
            month_id: String,
            row_order: i64,
            id_tarjeta: Option<i64>,
            estamento: String,
            nombre: String,
            categoria: String,
            grupo: String,
            ci: String,
            plaza: String,
            cargo: String,
            vinculo: String,
            plaza_ocupada: i64,
            en_mision: i64,
            es_cuadro: i64,
            certificado_medico: i64,
            licencia_maternidad: i64,
            excel_total_cents: Option<i64>,
            fields_json: String,
            calculated_total_cents: i64,
            updated_at: String,
            direccion: String,
            movil_1: String,
            movil_2: String,
            telefono_fijo: String,
            photo_data: Option<String>,
        }
        let mut lw_stmt = tx.prepare(&select_workers_sql)?;
        let legacy_rows = lw_stmt
            .query_map([], |r| {
                Ok(LegacyWorkerRow {
                    id: r.get(0)?,
                    month_id: r.get(1)?,
                    row_order: r.get(2)?,
                    id_tarjeta: r.get(3)?,
                    estamento: r.get(4)?,
                    nombre: r.get(5)?,
                    categoria: r.get(6)?,
                    grupo: r.get(7)?,
                    ci: r.get(8)?,
                    plaza: r.get(9)?,
                    cargo: r.get(10)?,
                    vinculo: r.get(11)?,
                    plaza_ocupada: r.get(12)?,
                    en_mision: r.get(13)?,
                    es_cuadro: r.get(14)?,
                    certificado_medico: r.get(15)?,
                    licencia_maternidad: r.get(16)?,
                    excel_total_cents: r.get(17)?,
                    fields_json: r.get(18)?,
                    calculated_total_cents: r.get(19)?,
                    updated_at: r.get(20)?,
                    direccion: r.get(21)?,
                    movil_1: r.get(22)?,
                    movil_2: r.get(23)?,
                    telefono_fijo: r.get(24)?,
                    photo_data: r.get(25)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(lw_stmt);

        tx.execute_batch(
            "CREATE TABLE workers_v12 (
                id TEXT PRIMARY KEY,
                month_id TEXT NOT NULL,
                row_order INTEGER NOT NULL DEFAULT 0,
                id_tarjeta INTEGER,
                estamento TEXT NOT NULL,
                nombre TEXT NOT NULL,
                categoria TEXT NOT NULL DEFAULT '',
                grupo TEXT NOT NULL DEFAULT '',
                ci TEXT NOT NULL,
                plaza TEXT NOT NULL DEFAULT 'Plantilla',
                cargo TEXT NOT NULL DEFAULT '',
                vinculo TEXT NOT NULL DEFAULT 'Plantilla',
                plaza_ocupada INTEGER NOT NULL DEFAULT 1,
                en_mision INTEGER NOT NULL DEFAULT 0,
                es_cuadro INTEGER NOT NULL DEFAULT 0,
                certificado_medico INTEGER NOT NULL DEFAULT 0,
                licencia_maternidad INTEGER NOT NULL DEFAULT 0,
                excel_total_cents INTEGER,
                fields_json TEXT NOT NULL DEFAULT '{}',
                calculated_total_cents INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                direccion TEXT NOT NULL DEFAULT '',
                movil_1 TEXT NOT NULL DEFAULT '',
                movil_2 TEXT NOT NULL DEFAULT '',
                telefono_fijo TEXT NOT NULL DEFAULT '',
                photo_data TEXT,
                area_catalog_id TEXT REFERENCES catalogs(id) ON UPDATE CASCADE ON DELETE SET NULL,
                categoria_catalog_id TEXT REFERENCES catalogs(id) ON UPDATE CASCADE ON DELETE SET NULL,
                vinculo_catalog_id TEXT REFERENCES catalogs(id) ON UPDATE CASCADE ON DELETE SET NULL,
                cargo_catalog_id TEXT REFERENCES catalogs(id) ON UPDATE CASCADE ON DELETE SET NULL,
                grupo_scale_id TEXT REFERENCES salary_scales(grupo) ON UPDATE CASCADE ON DELETE SET NULL,
                FOREIGN KEY(month_id) REFERENCES months(month_id) ON DELETE CASCADE
             );",
        )?;

        let mut extracted_amounts: Vec<(String, String, i64)> = Vec::new();
        for w in legacy_rows {
            let mut map: BTreeMap<String, serde_json::Value> =
                serde_json::from_str(&w.fields_json).unwrap_or_default();
            let g_elec_cents = map.remove("g_elec").and_then(|v| v.as_i64()).unwrap_or(0);

            for key in &surviving_money_keys {
                if let Some(val) = map.remove(key) {
                    if let Some(cents) = val.as_i64() {
                        extracted_amounts.push((w.id.clone(), key.clone(), cents));
                    }
                }
            }

            let new_calc = w.calculated_total_cents - g_elec_cents;
            let clean_fields_json = serde_json::to_string(&map)?;

            let area_fk = area_ids.get(&w.estamento.trim().to_lowercase()).cloned();
            let cat_fk = cat_ids.get(&w.categoria.trim().to_lowercase()).cloned();
            let vin_fk = vin_ids.get(&w.vinculo.trim().to_lowercase()).cloned();
            let cargo_fk = cargo_ids.get(&w.cargo.trim().to_lowercase()).cloned();
            let grupo_upper = w.grupo.trim().to_uppercase();
            let grupo_fk = scale_keys.contains(&grupo_upper).then_some(grupo_upper);

            tx.execute(
                "INSERT INTO workers_v12 (
                    id, month_id, row_order, id_tarjeta, estamento, nombre, categoria, grupo,
                    ci, plaza, cargo, vinculo, plaza_ocupada, en_mision, es_cuadro,
                    certificado_medico, licencia_maternidad, excel_total_cents, fields_json,
                    calculated_total_cents, updated_at, direccion, movil_1, movil_2,
                    telefono_fijo, photo_data, area_catalog_id, categoria_catalog_id,
                    vinculo_catalog_id, cargo_catalog_id, grupo_scale_id
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16,
                    ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31
                 )",
                params![
                    w.id,
                    w.month_id,
                    w.row_order,
                    w.id_tarjeta,
                    w.estamento,
                    w.nombre,
                    w.categoria,
                    w.grupo,
                    w.ci,
                    w.plaza,
                    w.cargo,
                    w.vinculo,
                    w.plaza_ocupada,
                    w.en_mision,
                    w.es_cuadro,
                    w.certificado_medico,
                    w.licencia_maternidad,
                    w.excel_total_cents,
                    clean_fields_json,
                    new_calc,
                    w.updated_at,
                    w.direccion,
                    w.movil_1,
                    w.movil_2,
                    w.telefono_fijo,
                    w.photo_data,
                    area_fk,
                    cat_fk,
                    vin_fk,
                    cargo_fk,
                    grupo_fk
                ],
            )?;
        }

        tx.execute_batch(
            "DROP TABLE workers;
             ALTER TABLE workers_v12 RENAME TO workers;
             CREATE INDEX IF NOT EXISTS idx_workers_month ON workers(month_id);
             CREATE INDEX IF NOT EXISTS idx_workers_ci ON workers(ci);
             CREATE UNIQUE INDEX IF NOT EXISTS idx_workers_month_ci_plaza_area
             ON workers(month_id, ci, plaza, estamento) WHERE trim(ci) <> '';
             CREATE INDEX IF NOT EXISTS idx_workers_card_id ON workers(id_tarjeta);
             CREATE UNIQUE INDEX IF NOT EXISTS idx_workers_month_card_id
             ON workers(month_id, id_tarjeta) WHERE id_tarjeta IS NOT NULL;
             CREATE INDEX IF NOT EXISTS idx_workers_month_estamento
             ON workers(month_id, estamento);
             CREATE INDEX IF NOT EXISTS idx_workers_month_vinculo
             ON workers(month_id, vinculo);
             CREATE INDEX IF NOT EXISTS idx_workers_month_categoria
             ON workers(month_id, categoria);",
        )?;

        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS worker_amounts (
                worker_id TEXT NOT NULL,
                column_key TEXT NOT NULL,
                amount_cents INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (worker_id, column_key),
                FOREIGN KEY (worker_id) REFERENCES workers(id) ON DELETE CASCADE,
                FOREIGN KEY (column_key) REFERENCES schema_columns(key)
                    ON UPDATE CASCADE ON DELETE CASCADE
             );
             CREATE INDEX IF NOT EXISTS idx_worker_amounts_col
             ON worker_amounts(column_key);",
        )?;

        for (wid, col_key, cents) in extracted_amounts {
            tx.execute(
                "INSERT OR REPLACE INTO worker_amounts (worker_id, column_key, amount_cents)
                 VALUES (?1, ?2, ?3)",
                params![wid, col_key, cents],
            )?;
        }
    }

    if has_table(&tx, "audit_items")? {
        tx.execute_batch(
            "CREATE INDEX IF NOT EXISTS idx_audit_month_status
             ON audit_items(month_id, status);",
        )?;
    }

    // 7. Verificación estricta dentro de la misma transacción: claves foráneas e invariantes mes a mes.
    {
        let mut fk_stmt = tx.prepare("PRAGMA foreign_key_check;")?;
        if fk_stmt.query_map([], |_| Ok(()))?.next().is_some() {
            return Err(RhError::BackupFailed(
                "La migración v12 detectó inconsistencia de claves foráneas y revirtió los cambios."
                    .into(),
            ));
        }
    }

    if has_table(&tx, "workers")? {
        let mut post_snapshots: BTreeMap<String, MonthMigrationSnapshot> = BTreeMap::new();
        for mid in pre_snapshots.keys() {
            post_snapshots.insert(mid.clone(), MonthMigrationSnapshot::default());
        }
        let mut pw_stmt = tx.prepare(
            "SELECT month_id, plaza_ocupada, vinculo, id_tarjeta, calculated_total_cents
             FROM workers",
        )?;
        for row in pw_stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, Option<i64>>(3)?,
                r.get::<_, i64>(4)?,
            ))
        })? {
            let (mid, occ, vinc, card, calc_cents) = row?;
            let entry = post_snapshots.entry(mid).or_default();
            entry.plazas += 1;
            if occ != 0 {
                entry.occupied += 1;
            } else {
                entry.vacant += 1;
            }
            if vinc == "Pluriempleo" {
                entry.pluriempleo += 1;
            }
            if let Some(c) = card {
                entry.card_count += 1;
                entry.card_sum += c;
            }
            entry.total_calc_after_drop += calc_cents;
        }
        drop(pw_stmt);

        let mut pa_stmt = tx.prepare(
            "SELECT w.month_id, wa.column_key, SUM(wa.amount_cents)
             FROM worker_amounts wa
             INNER JOIN workers w ON w.id = wa.worker_id
             GROUP BY w.month_id, wa.column_key",
        )?;
        for row in pa_stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })? {
            let (mid, k, sum) = row?;
            let entry = post_snapshots.entry(mid).or_default();
            entry.sums_by_key.insert(k, sum);
        }
        drop(pa_stmt);

        if pre_snapshots.len() != post_snapshots.len() {
            return Err(RhError::BackupFailed(
                "Migración v12 abortada: discrepancia en cantidad de meses.".into(),
            ));
        }
        for (mid, pre) in &pre_snapshots {
            let post = post_snapshots.get(mid).ok_or_else(|| {
                RhError::BackupFailed(format!(
                    "Migración v12 abortada: falta mes '{mid}' tras migrar."
                ))
            })?;
            if pre.plazas != post.plazas
                || pre.occupied != post.occupied
                || pre.vacant != post.vacant
                || pre.pluriempleo != post.pluriempleo
                || pre.card_count != post.card_count
                || pre.card_sum != post.card_sum
                || pre.total_calc_after_drop != post.total_calc_after_drop
            {
                return Err(RhError::BackupFailed(format!(
                    "Migración v12 abortada en mes '{mid}': discrepancia en totales o conteos."
                )));
            }
            for (k, &pre_sum) in &pre.sums_by_key {
                let post_sum = post.sums_by_key.get(k).copied().unwrap_or(0);
                if pre_sum != post_sum {
                    return Err(RhError::BackupFailed(format!(
                        "Migración v12 abortada en mes '{mid}' concepto '{k}': antes {pre_sum}, después {post_sum}."
                    )));
                }
            }
        }
    }

    let description =
        "GestiaRH v12: FKs a catálogos/escala, worker_amounts, historial laboral, Res. 17/2026 y verificación mes a mes";
    let applied_at = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
        params![12_i64, description, applied_at],
    )?;
    tx.commit()?;
    Ok(())
}

/// Migración v13 (CI #132): fuera Plaza / Cert. médico / Lic. maternidad como
/// columnas y campos. Cert./Lic. quedan como valores de Situación laboral
/// (si el marcador estaba activo y la situación era «Plantilla»/vacía, pasa a
/// ese valor), «Plantilla» sale del catálogo y se normaliza a '' (situación
/// opcional), entra Sexo derivado del carné (orden 27, no guardado) y el
/// esquema base queda exacto sin borrar columnas personalizadas.
/// La copia verificada previa la hace `open_database` antes de migrar.
fn migrate_to_v13(conn: &Connection) -> RhResult<()> {
    // Rebuild de `workers` sin cascadas: FK fuera durante la transacción y
    // comprobación de integridad antes de confirmar.
    conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
    let result = migrate_to_v13_inner(conn);
    let _ = conn.execute_batch("PRAGMA foreign_keys = ON;");
    result
}

fn migrate_to_v13_inner(conn: &Connection) -> RhResult<()> {
    let tx = conn.unchecked_transaction()?;

    // Situaciones Cert. médico / Lic. maternidad aseguradas en catálogo.
    if has_table(&tx, "catalogs")? {
        for (code, label, desc, ord) in [
            (
                "CM",
                "Cert. médico",
                "Personal con certificado médico vigente",
                100_i64,
            ),
            (
                "LM",
                "Lic. maternidad",
                "Personal en licencia de maternidad",
                110_i64,
            ),
        ] {
            tx.execute(
                "INSERT OR IGNORE INTO catalogs (
                    id, catalog_key, code, label, sort_order, active, description
                 ) VALUES (?1, 'vinculos', ?2, ?3, ?4, 1, ?5)",
                params![format!("vin-{code}"), code, label, ord, desc],
            )?;
        }
    }
    let vinculo_id = |label: &str| -> RhResult<Option<String>> {
        if !has_table(&tx, "catalogs")? {
            return Ok(None);
        }
        Ok(tx
            .query_row(
                "SELECT id FROM catalogs
                 WHERE catalog_key = 'vinculos' AND lower(trim(label)) = lower(trim(?1))
                 LIMIT 1",
                params![label],
                |r| r.get(0),
            )
            .ok())
    };
    let cert_id = vinculo_id("Cert. médico")?;
    let lic_id = vinculo_id("Lic. maternidad")?;

    if has_table(&tx, "workers")? {
        // Columnas conservadas (las opcionales pueden faltar en bases mínimas).
        let kept: &[(&str, &str)] = &[
            ("id", "id"),
            ("month_id", "month_id"),
            ("row_order", "row_order"),
            ("id_tarjeta", "NULL"),
            ("estamento", "estamento"),
            ("nombre", "nombre"),
            ("categoria", "categoria"),
            ("grupo", "grupo"),
            ("ci", "ci"),
            ("cargo", "cargo"),
            ("vinculo", "''"),
            ("plaza_ocupada", "1"),
            ("en_mision", "0"),
            ("es_cuadro", "0"),
            ("excel_total_cents", "NULL"),
            ("fields_json", "'{}'"),
            ("calculated_total_cents", "0"),
            ("updated_at", "updated_at"),
            ("direccion", "''"),
            ("movil_1", "''"),
            ("movil_2", "''"),
            ("telefono_fijo", "''"),
            ("photo_data", "NULL"),
            ("area_catalog_id", "NULL"),
            ("categoria_catalog_id", "NULL"),
            ("vinculo_catalog_id", "NULL"),
            ("cargo_catalog_id", "NULL"),
            ("grupo_scale_id", "NULL"),
        ];
        let mut select_exprs: Vec<String> = Vec::new();
        for (col, fallback) in kept {
            if has_column(&tx, "workers", col)? {
                select_exprs.push((*col).to_string());
            } else {
                select_exprs.push((*fallback).to_string());
            }
        }
        let has_cert = has_column(&tx, "workers", "certificado_medico")?;
        let has_lic = has_column(&tx, "workers", "licencia_maternidad")?;
        select_exprs.push(if has_cert {
            "certificado_medico".into()
        } else {
            "0".into()
        });
        select_exprs.push(if has_lic {
            "licencia_maternidad".into()
        } else {
            "0".into()
        });

        let select_sql = format!("SELECT {} FROM workers", select_exprs.join(", "));
        let mut stmt = tx.prepare(&select_sql)?;
        let rows = stmt
            .query_map([], |r| {
                let mut vals: Vec<rusqlite::types::Value> = Vec::new();
                for i in 0..(kept_len() + 2) {
                    vals.push(r.get(i)?);
                }
                Ok(vals)
            })?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        tx.execute_batch(
            "CREATE TABLE workers_v13 (
                id TEXT PRIMARY KEY,
                month_id TEXT NOT NULL,
                row_order INTEGER NOT NULL DEFAULT 0,
                id_tarjeta INTEGER,
                estamento TEXT NOT NULL,
                nombre TEXT NOT NULL,
                categoria TEXT NOT NULL DEFAULT '',
                grupo TEXT NOT NULL DEFAULT '',
                ci TEXT NOT NULL,
                cargo TEXT NOT NULL DEFAULT '',
                vinculo TEXT NOT NULL DEFAULT '',
                plaza_ocupada INTEGER NOT NULL DEFAULT 1,
                en_mision INTEGER NOT NULL DEFAULT 0,
                es_cuadro INTEGER NOT NULL DEFAULT 0,
                excel_total_cents INTEGER,
                fields_json TEXT NOT NULL DEFAULT '{}',
                calculated_total_cents INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                direccion TEXT NOT NULL DEFAULT '',
                movil_1 TEXT NOT NULL DEFAULT '',
                movil_2 TEXT NOT NULL DEFAULT '',
                telefono_fijo TEXT NOT NULL DEFAULT '',
                photo_data TEXT,
                area_catalog_id TEXT REFERENCES catalogs(id) ON UPDATE CASCADE ON DELETE SET NULL,
                categoria_catalog_id TEXT REFERENCES catalogs(id) ON UPDATE CASCADE ON DELETE SET NULL,
                vinculo_catalog_id TEXT REFERENCES catalogs(id) ON UPDATE CASCADE ON DELETE SET NULL,
                cargo_catalog_id TEXT REFERENCES catalogs(id) ON UPDATE CASCADE ON DELETE SET NULL,
                grupo_scale_id TEXT REFERENCES salary_scales(grupo) ON UPDATE CASCADE ON DELETE SET NULL,
                FOREIGN KEY(month_id) REFERENCES months(month_id) ON DELETE CASCADE
             );",
        )?;

        // Índices por posición en `kept`: vinculo=10, fields_json=15, vinculo_catalog_id=25.
        let insert_sql = format!(
            "INSERT INTO workers_v13 ({}) VALUES ({})",
            kept.iter().map(|(c, _)| *c).collect::<Vec<_>>().join(", "),
            (1..=kept.len())
                .map(|i| format!("?{i}"))
                .collect::<Vec<_>>()
                .join(", ")
        );
        for mut vals in rows {
            let cert = vals.pop().unwrap_or(rusqlite::types::Value::Integer(0));
            let lic = vals.pop().unwrap_or(rusqlite::types::Value::Integer(0));
            // Ojo: se extrajo en orden inverso; `lic` es certificado y `cert` licencia.
            let (certificado, licencia) = (lic, cert);
            let is_true = |v: &rusqlite::types::Value| matches!(v, rusqlite::types::Value::Integer(n) if *n != 0);
            let vinculo_raw = match &vals[10] {
                rusqlite::types::Value::Text(s) => s.trim().to_string(),
                _ => String::new(),
            };
            let mut vinculo = if vinculo_raw.eq_ignore_ascii_case("plantilla") {
                String::new()
            } else {
                vinculo_raw
            };
            if vinculo.is_empty() && is_true(&licencia) {
                vinculo = "Lic. maternidad".to_string();
                vals[25] = lic_id
                    .clone()
                    .map(rusqlite::types::Value::Text)
                    .unwrap_or(rusqlite::types::Value::Null);
            } else if vinculo.is_empty() && is_true(&certificado) {
                vinculo = "Cert. médico".to_string();
                vals[25] = cert_id
                    .clone()
                    .map(rusqlite::types::Value::Text)
                    .unwrap_or(rusqlite::types::Value::Null);
            }
            if vinculo.is_empty() {
                vals[25] = rusqlite::types::Value::Null;
            }
            vals[10] = rusqlite::types::Value::Text(vinculo);

            // fields_json sin claves retiradas ni sexo guardado (derivado).
            if let rusqlite::types::Value::Text(fjson) = &vals[15] {
                if let Ok(mut map) = serde_json::from_str::<
                    std::collections::BTreeMap<String, serde_json::Value>,
                >(fjson)
                {
                    for k in ["plaza", "certificado_medico", "licencia_maternidad", "sexo"] {
                        map.remove(k);
                    }
                    vals[15] = rusqlite::types::Value::Text(
                        serde_json::to_string(&map).unwrap_or_else(|_| "{}".into()),
                    );
                }
            }
            tx.execute(&insert_sql, rusqlite::params_from_iter(vals.iter()))?;
        }

        tx.execute_batch("DROP TABLE workers; ALTER TABLE workers_v13 RENAME TO workers;")?;

        // Duplicados CI+área heredados (pluriempleo en la misma área con otra
        // plaza) no deben impedir abrir la app: índice único solo si no hay
        // duplicados; la validación de guardado/importación bloquea los nuevos
        // y la auditoría señala los heredados.
        let dup_count: i64 = tx.query_row(
            "SELECT COUNT(*) FROM (
                SELECT 1 FROM workers
                WHERE trim(ci) <> ''
                GROUP BY month_id, ci, estamento
                HAVING COUNT(*) > 1
             )",
            [],
            |r| r.get(0),
        )?;
        let unique = if dup_count == 0 { "UNIQUE " } else { "" };
        tx.execute_batch(&format!(
            "CREATE INDEX IF NOT EXISTS idx_workers_month ON workers(month_id);
             CREATE INDEX IF NOT EXISTS idx_workers_ci ON workers(ci);
             CREATE {unique}INDEX IF NOT EXISTS idx_workers_month_ci_area
             ON workers(month_id, ci, estamento) WHERE trim(ci) <> '';
             CREATE INDEX IF NOT EXISTS idx_workers_card_id ON workers(id_tarjeta);
             CREATE UNIQUE INDEX IF NOT EXISTS idx_workers_month_card_id
             ON workers(month_id, id_tarjeta) WHERE id_tarjeta IS NOT NULL;
             CREATE INDEX IF NOT EXISTS idx_workers_month_estamento
             ON workers(month_id, estamento);
             CREATE INDEX IF NOT EXISTS idx_workers_month_vinculo
             ON workers(month_id, vinculo);
             CREATE INDEX IF NOT EXISTS idx_workers_month_categoria
             ON workers(month_id, categoria);"
        ))?;
    }

    // Esquema: fuera columnas retiradas, base exacta (con Sexo), personalizadas intactas.
    if has_table(&tx, "worker_amounts")? {
        tx.execute(
            "DELETE FROM worker_amounts
             WHERE column_key IN ('plaza', 'certificado_medico', 'licencia_maternidad', 'sexo')",
            [],
        )?;
    }
    if has_table(&tx, "schema_columns")? {
        tx.execute(
            "DELETE FROM schema_columns
             WHERE key IN ('plaza', 'certificado_medico', 'licencia_maternidad')",
            [],
        )?;
        apply_exact_base_schema(&tx)?;
    }

    // Catálogo sin «Plantilla».
    if has_table(&tx, "catalogs")? {
        tx.execute(
            "DELETE FROM catalogs
             WHERE catalog_key = 'vinculos' AND lower(trim(label)) = 'plantilla'",
            [],
        )?;
    }

    // Widgets que apuntaban a columnas retiradas: se reorientan, no se pierden.
    if has_table(&tx, "dashboard_widgets")? {
        tx.execute(
            "UPDATE dashboard_widgets
             SET filter_key = 'vinculo', filter_value = 'Cert. médico'
             WHERE filter_key IN ('certificado_medico', 'certificadoMedico')",
            [],
        )?;
        tx.execute(
            "UPDATE dashboard_widgets
             SET filter_key = 'vinculo', filter_value = 'Lic. maternidad'
             WHERE filter_key IN ('licencia_maternidad', 'licenciaMaternidad')",
            [],
        )?;
        tx.execute(
            "UPDATE dashboard_widgets SET group_by = 'estamento' WHERE group_by = 'plaza'",
            [],
        )?;
        tx.execute(
            "UPDATE dashboard_widgets SET column_key = 'ci' WHERE column_key = 'plaza'",
            [],
        )?;
    }

    // Integridad FK tras el rebuild (worker_amounts, catálogos, meses).
    {
        let mut fk_stmt = tx.prepare("PRAGMA foreign_key_check;")?;
        if fk_stmt.query_map([], |_| Ok(()))?.next().is_some() {
            return Err(RhError::BackupFailed(
                "La migración v13 detectó inconsistencia de claves foráneas y revirtió los cambios."
                    .into(),
            ));
        }
    }

    let description =
        "GestiaRH v13: sin Plaza/Cert./Lic. como columnas, Situación laboral opcional sin Plantilla, Sexo derivado y esquema base exacto";
    tx.execute(
        "INSERT INTO schema_migrations (version, description, applied_at) VALUES (?1, ?2, ?3)",
        params![13_i64, description, Utc::now().to_rfc3339()],
    )?;
    tx.commit()?;
    Ok(())
}

const fn kept_len() -> usize {
    28
}
