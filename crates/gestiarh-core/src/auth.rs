use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use chrono::{Duration, Utc};
use rand_core::{OsRng, RngCore};
use rusqlite::{params, Connection};
use uuid::Uuid;

use crate::db::sha256_hex;
use crate::error::{RhError, RhResult};
use crate::models::{
    AdminUserSaveInput, AdminUserSaveResult, AuthAuditEntry, BootstrapResult, LoginUserProfile,
    PasswordResetResult, Role, SessionInfo, SystemUiSettings, UserAccount, UserNotification,
};

const MAX_AVATAR_BYTES: usize = 220_000;
const MAX_AVATAR_DECODED_BYTES: usize = 160_000;

fn decode_base64_strict(input: &str) -> RhResult<Vec<u8>> {
    fn val(b: u8) -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }

    let bytes: Vec<u8> = input
        .bytes()
        .filter(|b| !matches!(b, b'\r' | b'\n' | b' ' | b'\t'))
        .collect();
    if bytes.is_empty() || bytes.len() % 4 != 0 {
        let msg = "La imagen del avatar contiene codificación base64 inválida.";
        return Err(RhError::Validation(msg.into()));
    }
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for (chunk_idx, chunk) in bytes.as_chunks::<4>().0.iter().enumerate() {
        let is_last = chunk_idx + 1 == bytes.len() / 4;
        let a = val(chunk[0])
            .ok_or_else(|| RhError::Validation("Caracter inválido en imagen del avatar.".into()))?;
        let b = val(chunk[1])
            .ok_or_else(|| RhError::Validation("Caracter inválido en imagen del avatar.".into()))?;
        if chunk[2] == b'=' {
            if !is_last || chunk[3] != b'=' {
                let msg = "Relleno base64 inválido en imagen del avatar.";
                return Err(RhError::Validation(msg.into()));
            }
            out.push((a << 2) | (b >> 4));
        } else {
            let c = val(chunk[2]).ok_or_else(|| {
                RhError::Validation("Caracter inválido en imagen del avatar.".into())
            })?;
            out.push((a << 2) | (b >> 4));
            if chunk[3] == b'=' {
                if !is_last {
                    let msg = "Relleno base64 inválido en imagen del avatar.";
                    return Err(RhError::Validation(msg.into()));
                }
                out.push(((b & 0x0F) << 4) | (c >> 2));
            } else {
                let d = val(chunk[3]).ok_or_else(|| {
                    RhError::Validation("Caracter inválido en imagen del avatar.".into())
                })?;
                out.push(((b & 0x0F) << 4) | (c >> 2));
                out.push(((c & 0x03) << 6) | d);
            }
        }
        if out.len() > MAX_AVATAR_DECODED_BYTES {
            let msg = "La imagen del avatar supera el límite permitido (150 KB aprox.).";
            return Err(RhError::Validation(msg.into()));
        }
    }
    Ok(out)
}

fn has_valid_image_magic(mime: &str, data: &[u8]) -> bool {
    match mime {
        "image/png" => data.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => data.starts_with(&[0xFF, 0xD8, 0xFF]),
        "image/webp" => data.len() >= 12 && data.starts_with(b"RIFF") && &data[8..12] == b"WEBP",
        _ => false,
    }
}

fn normalize_avatar_data(raw: Option<String>) -> RhResult<Option<String>> {
    let Some(val) = raw else {
        return Ok(None);
    };
    let trimmed = val.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.len() > MAX_AVATAR_BYTES {
        let msg = "La imagen del avatar supera el límite permitido (150 KB aprox.).";
        return Err(RhError::Validation(msg.into()));
    }
    let Some((header, payload)) = trimmed.split_once(";base64,") else {
        let msg = "El avatar debe enviarse como PNG, JPEG o WebP en base64.";
        return Err(RhError::Validation(msg.into()));
    };
    let mime = header
        .strip_prefix("data:")
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(mime.as_str(), "image/png" | "image/jpeg" | "image/webp") {
        let msg = "Solo se permiten imágenes PNG, JPEG o WebP para la foto de perfil.";
        return Err(RhError::Validation(msg.into()));
    }
    let decoded = decode_base64_strict(payload)?;
    if !has_valid_image_magic(&mime, &decoded) {
        let msg =
            "El contenido real del archivo no coincide con una imagen PNG, JPEG o WebP válida.";
        return Err(RhError::Validation(msg.into()));
    }
    Ok(Some(trimmed.to_string()))
}

const SESSION_TTL_HOURS: i64 = 12;
const RATE_LIMIT_THRESHOLD: i64 = 5;
const MAX_LOCKOUT_SECONDS: i64 = 900;

fn hash_session_token(token: &str) -> String {
    sha256_hex(token.trim().as_bytes())
}

fn lockout_seconds_for_attempts(attempts: i64) -> i64 {
    if attempts < RATE_LIMIT_THRESHOLD {
        return 0;
    }
    let exp = (attempts - RATE_LIMIT_THRESHOLD).min(5) as u32;
    (30_i64 * 2_i64.pow(exp)).min(MAX_LOCKOUT_SECONDS)
}

fn check_rate_limit(conn: &Connection, rate_key: &str) -> RhResult<()> {
    // Fail-closed: un error al leer el bloqueo nunca deja pasar el intento.
    let row = conn.query_row(
        "SELECT failed_attempts, locked_until, locked_until_epoch
         FROM auth_rate_limits WHERE rate_key = ?1",
        params![rate_key],
        |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, Option<i64>>(2)?,
            ))
        },
    );
    let (attempts, until_str, until_epoch) = match row {
        Ok(v) => v,
        Err(rusqlite::Error::QueryReturnedNoRows) => return Ok(()),
        Err(e) => return Err(RhError::Database(e)),
    };
    // El epoch numérico manda; el texto solo es respaldo de bases viejas.
    let until_epoch = match (until_epoch, until_str.as_deref()) {
        (Some(epoch), _) => Some(epoch),
        (None, Some(text)) => match chrono::DateTime::parse_from_rfc3339(text) {
            Ok(dt) => Some(dt.timestamp()),
            // Fecha ilegible con bloqueo registrado: se mantiene el bloqueo.
            Err(_) => {
                return Err(RhError::RateLimited(
                    "Demasiados intentos fallidos. Espere unos minutos y vuelva a intentarlo."
                        .into(),
                ))
            }
        },
        (None, None) => None,
    };
    if let Some(until) = until_epoch {
        let remaining = until - Utc::now().timestamp();
        if remaining > 0 {
            let msg = format!(
                "Cuenta bloqueada temporalmente tras {attempts} intentos fallidos. \
                 Reintente en {remaining} s."
            );
            return Err(RhError::RateLimited(msg));
        }
    }
    Ok(())
}

fn register_rate_failure(
    conn: &Connection,
    rate_key: &str,
    event_type: &str,
    username: &str,
    user_id: Option<&str>,
) -> RhResult<Option<i64>> {
    // Fail-closed: si no se puede leer ni guardar el intento, el error sube
    // y el acceso se deniega igual; nunca se reinicia el conteo en silencio.
    let prev = match conn.query_row(
        "SELECT failed_attempts FROM auth_rate_limits WHERE rate_key = ?1",
        params![rate_key],
        |r| r.get::<_, i64>(0),
    ) {
        Ok(v) => v,
        Err(rusqlite::Error::QueryReturnedNoRows) => 0,
        Err(e) => return Err(RhError::Database(e)),
    };
    let attempts = prev + 1;
    let lock_secs = lockout_seconds_for_attempts(attempts);
    let now = Utc::now();
    let now_str = now.to_rfc3339();
    let locked_until = if lock_secs > 0 {
        Some((now + Duration::seconds(lock_secs)).to_rfc3339())
    } else {
        None
    };
    let locked_until_epoch = if lock_secs > 0 {
        Some(now.timestamp() + lock_secs)
    } else {
        None
    };

    conn.execute(
        "INSERT INTO auth_rate_limits
            (rate_key, failed_attempts, locked_until, locked_until_epoch, last_failed_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(rate_key) DO UPDATE SET
            failed_attempts = excluded.failed_attempts,
            locked_until = excluded.locked_until,
            locked_until_epoch = excluded.locked_until_epoch,
            last_failed_at = excluded.last_failed_at",
        params![
            rate_key,
            attempts,
            locked_until,
            locked_until_epoch,
            now_str
        ],
    )?;

    if lock_secs > 0 {
        let detail = format!(
            "Bloqueo temporal aplicado por {lock_secs} s tras {attempts} intentos ({event_type})."
        );
        record_auth_audit(conn, "rate_limited", username, user_id, false, &detail)?;
        return Ok(Some(lock_secs));
    }
    Ok(None)
}

fn clear_rate_limit(conn: &Connection, rate_key: &str) -> RhResult<()> {
    conn.execute(
        "DELETE FROM auth_rate_limits WHERE rate_key = ?1",
        params![rate_key],
    )?;
    Ok(())
}

/// Parámetros Argon2id explícitos (recomendación OWASP: 19 MiB de memoria,
/// 2 pasadas, 1 hilo, salida de 32 bytes). Son los mismos valores que traía
/// `Argon2::default()`, ahora fijados en el código para que una actualización
/// de la librería no los cambie en silencio. Los hashes ya guardados llevan
/// sus parámetros dentro del propio texto PHC y se siguen verificando igual,
/// así que ningún usuario queda fuera al fijarlos.
fn argon2id() -> Argon2<'static> {
    let params = Params::new(19_456, 2, 1, Some(32)).unwrap_or_else(|_| Params::default());
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

fn hash_secret(secret: &str) -> RhResult<String> {
    let salt = SaltString::generate(&mut OsRng);
    argon2id()
        .hash_password(secret.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| RhError::Auth(format!("No se pudo generar hash Argon2id: {e}")))
}

fn verify_secret(secret: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .ok()
        .and_then(|parsed| argon2id().verify_password(secret.as_bytes(), &parsed).ok())
        .is_some()
}

/// Hash de relleno para verificar también cuando la cuenta no existe: así
/// el tiempo de respuesta no revela si un usuario está registrado.
fn dummy_secret_hash() -> &'static str {
    static DUMMY: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    DUMMY.get_or_init(|| hash_secret("cuenta-inexistente-relleno").unwrap_or_default())
}

pub fn generate_recovery_code() -> String {
    let mut raw = [0u8; 10];
    OsRng.fill_bytes(&mut raw);
    let encoded = hex::encode_upper(raw);
    format!(
        "{}-{}-{}-{}",
        &encoded[0..5],
        &encoded[5..10],
        &encoded[10..15],
        &encoded[15..20]
    )
}

fn generate_temporary_password() -> String {
    let mut raw = [0u8; 9];
    OsRng.fill_bytes(&mut raw);
    format!("Rh-{}!", hex::encode(raw))
}

fn generate_session_token() -> String {
    let mut raw = [0u8; 32];
    OsRng.fill_bytes(&mut raw);
    hex::encode(raw)
}

pub fn record_auth_audit(
    conn: &Connection,
    event_type: &str,
    username: &str,
    user_id: Option<&str>,
    success: bool,
    detail: &str,
) -> RhResult<()> {
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let ok = success as i64;
    conn.execute(
        "INSERT INTO auth_audit_logs (
            id, event_type, username, user_id, success, detail, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![id, event_type, username, user_id, ok, detail, now],
    )?;
    Ok(())
}

/// Igual que `record_auth_audit`, pero para sitios donde la auditoría no
/// debe tumbar la operación principal: si guardar el registro falla, queda
/// anotado en el registro diagnóstico local (solo evento y código de error,
/// sin datos sensibles) en vez de descartarse en silencio.
pub fn record_auth_audit_best_effort(
    conn: &Connection,
    event_type: &str,
    username: &str,
    user_id: Option<&str>,
    success: bool,
    detail: &str,
) {
    if let Err(err) = record_auth_audit(conn, event_type, username, user_id, success, detail) {
        crate::diag_log::log_audit_failure(event_type, &err);
    }
}

pub fn list_auth_audit_logs(
    conn: &Connection,
    actor: &UserAccount,
    limit: usize,
) -> RhResult<Vec<AuthAuditEntry>> {
    require_admin(actor)?;
    let lim = limit.clamp(1, 500) as i64;
    let mut stmt = conn.prepare(
        "SELECT id, event_type, username, user_id, success, detail, created_at
         FROM auth_audit_logs ORDER BY created_at DESC LIMIT ?1",
    )?;
    let rows = stmt
        .query_map(params![lim], |r| {
            Ok(AuthAuditEntry {
                id: r.get(0)?,
                event_type: r.get(1)?,
                username: r.get(2)?,
                user_id: r.get(3)?,
                success: r.get::<_, i64>(4)? != 0,
                detail: r.get(5)?,
                created_at: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn create_session_for_user(conn: &Connection, user: UserAccount) -> RhResult<SessionInfo> {
    let token = generate_session_token();
    let token_hash = hash_session_token(&token);
    let now = Utc::now();
    let created_at = now.to_rfc3339();
    let expires = now + Duration::hours(SESSION_TTL_HOURS);
    let expires_at = expires.to_rfc3339();
    conn.execute(
        "INSERT INTO sessions
            (token_hash, user_id, created_at, expires_at, expires_at_epoch, revoked_at)
         VALUES (?1, ?2, ?3, ?4, ?5, NULL)",
        params![
            token_hash,
            user.id,
            created_at,
            expires_at,
            expires.timestamp()
        ],
    )?;
    Ok(SessionInfo {
        user,
        token,
        expires_at,
    })
}

pub fn needs_first_run_setup(conn: &Connection) -> RhResult<bool> {
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))?;
    Ok(count == 0)
}

/// Crea el administrador inicial sobre base vacía. Sin usuario/clave por defecto en código.
/// Genera un código de recuperación de un solo uso (almacenado solo como hash Argon2id)
/// y abre la sesión inicial autenticada.
pub fn bootstrap_admin(
    conn: &mut Connection,
    username: &str,
    display_name: &str,
    password: &str,
) -> RhResult<BootstrapResult> {
    if !needs_first_run_setup(conn)? {
        let msg =
            "La base de datos ya contiene usuarios. No es posible repetir el arranque inicial.";
        return Err(RhError::Conflict(msg.into()));
    }
    let uname = username.trim().to_lowercase();
    let dname = display_name.trim();
    if uname.len() < 3 {
        let msg = "El nombre de usuario debe tener al menos 3 caracteres.";
        return Err(RhError::Validation(msg.into()));
    }
    if dname.len() < 2 {
        let msg = "El nombre visible debe tener al menos 2 caracteres.";
        return Err(RhError::Validation(msg.into()));
    }
    if password.len() < 8 {
        let msg = "La contraseña debe tener al menos 8 caracteres.";
        return Err(RhError::Validation(msg.into()));
    }

    let id = Uuid::new_v4().to_string();
    let pw_hash = hash_secret(password)?;
    let recovery_code = generate_recovery_code();
    let rec_hash = hash_secret(&recovery_code)?;
    let now = Utc::now().to_rfc3339();

    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO users (
            id, username, display_name, role, password_hash, recovery_code_hash,
            can_export, must_change_password, active, created_at, avatar_data
        ) VALUES (?1, ?2, ?3, 'admin', ?4, ?5, 1, 0, 1, ?6, NULL)",
        params![id, uname, dname, pw_hash, rec_hash, now],
    )?;

    let user = UserAccount {
        id: id.clone(),
        username: uname.clone(),
        display_name: dname.to_string(),
        role: Role::Admin,
        can_export: true,
        must_change_password: false,
        active: true,
        created_at: now,
        avatar_data: None,
    };

    let session = create_session_for_user(&tx, user)?;
    record_auth_audit(
        &tx,
        "bootstrap_admin",
        &uname,
        Some(&id),
        true,
        "Administrador inicial creado con código de recuperación.",
    )?;
    tx.commit()?;

    Ok(BootstrapResult {
        session,
        recovery_code,
    })
}

fn fetch_user_with_hash(
    conn: &Connection,
    username: &str,
) -> RhResult<Option<(UserAccount, String)>> {
    let uname = username.trim().to_lowercase();
    conn.query_row(
        "SELECT id, username, display_name, role, password_hash, can_export,
                must_change_password, active, created_at, avatar_data
         FROM users WHERE username = ?1",
        params![uname],
        |r| {
            let role_s: String = r.get(3)?;
            let role = if role_s == "admin" {
                Role::Admin
            } else {
                Role::Reader
            };
            Ok((
                UserAccount {
                    id: r.get(0)?,
                    username: r.get(1)?,
                    display_name: r.get(2)?,
                    role,
                    can_export: r.get::<_, i64>(5)? != 0,
                    must_change_password: r.get::<_, i64>(6)? != 0,
                    active: r.get::<_, i64>(7)? != 0,
                    created_at: r.get(8)?,
                    avatar_data: r.get(9)?,
                },
                r.get::<_, String>(4)?,
            ))
        },
    )
    .map(Some)
    .or_else(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => Ok(None),
        other => Err(RhError::Database(other)),
    })
}

pub fn login_session(conn: &Connection, username: &str, password: &str) -> RhResult<SessionInfo> {
    let uname = username.trim().to_lowercase();
    let rate_key = format!("login:{uname}");
    if let Err(err) = check_rate_limit(conn, &rate_key) {
        record_auth_audit(
            conn,
            "login",
            &uname,
            None,
            false,
            "Intento durante bloqueo.",
        )?;
        return Err(err);
    }

    // Sin enumeración: cuenta inexistente, clave incorrecta y cuenta
    // deshabilitada responden igual y tardan lo mismo (verificación de
    // relleno cuando no hay cuenta). El detalle solo queda en auditoría.
    let found = fetch_user_with_hash(conn, &uname)?;
    let (user, password_ok) = match &found {
        Some((user, hash)) => (Some(user.clone()), verify_secret(password, hash)),
        None => (None, verify_secret(password, dummy_secret_hash())),
    };
    let active_ok = user.as_ref().map(|u| u.active).unwrap_or(false);
    if !password_ok || !active_ok {
        let detail = match (&user, password_ok) {
            (None, _) => "Usuario no encontrado.",
            (Some(_), false) => "Contraseña incorrecta.",
            (Some(_), true) => "Intento de acceso a cuenta deshabilitada.",
        };
        record_auth_audit(
            conn,
            "login",
            &uname,
            user.as_ref().map(|u| u.id.as_str()),
            false,
            detail,
        )?;
        // Fail-closed: si no se puede registrar el fallo, ese error manda.
        if let Some(secs) = register_rate_failure(
            conn,
            &rate_key,
            "login",
            &uname,
            user.as_ref().map(|u| u.id.as_str()),
        )? {
            let msg = format!("Demasiados intentos fallidos. Reintente en {secs} s.");
            return Err(RhError::RateLimited(msg));
        }
        return Err(RhError::Auth("Credenciales inválidas.".into()));
    }
    let user = user.expect("cuenta activa verificada");

    clear_rate_limit(conn, &rate_key)?;
    let session = create_session_for_user(conn, user.clone())?;
    record_auth_audit(
        conn,
        "login",
        &user.username,
        Some(&user.id),
        true,
        "Inicio de sesión exitoso.",
    )?;
    Ok(session)
}

pub fn validate_session(conn: &Connection, token: &str) -> RhResult<UserAccount> {
    let clean_token = token.trim();
    if clean_token.is_empty() {
        return Err(RhError::Auth("Debe iniciar sesión primero.".into()));
    }
    let token_hash = hash_session_token(clean_token);

    let row = conn.query_row(
        "SELECT s.expires_at, s.expires_at_epoch, s.revoked_at, u.id, u.username, u.display_name, u.role,
                u.can_export, u.must_change_password, u.active, u.created_at, u.avatar_data
         FROM sessions s
         INNER JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?1",
        params![token_hash],
        |r| {
            let role_s: String = r.get(6)?;
            let role = if role_s == "admin" {
                Role::Admin
            } else {
                Role::Reader
            };
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<i64>>(1)?,
                r.get::<_, Option<String>>(2)?,
                UserAccount {
                    id: r.get(3)?,
                    username: r.get(4)?,
                    display_name: r.get(5)?,
                    role,
                    can_export: r.get::<_, i64>(7)? != 0,
                    must_change_password: r.get::<_, i64>(8)? != 0,
                    active: r.get::<_, i64>(9)? != 0,
                    created_at: r.get(10)?,
                    avatar_data: r.get(11)?,
                },
            ))
        },
    );

    let (expires_at, expires_epoch, revoked_at, user) = row.map_err(|e| match e {
        rusqlite::Error::QueryReturnedNoRows => {
            RhError::Auth("Sesión inválida o cerrada. Inicie sesión.".into())
        }
        other => RhError::Database(other),
    })?;

    if revoked_at.is_some() {
        let msg = "La sesión fue cerrada. Inicie sesión nuevamente.";
        return Err(RhError::Auth(msg.into()));
    }

    // Expiración por epoch numérico; el texto solo respalda bases viejas y
    // una fecha ilegible cuenta como expirada (fail-closed).
    let expires_epoch = expires_epoch.or_else(|| {
        chrono::DateTime::parse_from_rfc3339(&expires_at)
            .ok()
            .map(|dt| dt.timestamp())
    });
    if expires_epoch
        .map(|e| e <= Utc::now().timestamp())
        .unwrap_or(true)
    {
        conn.execute(
            "UPDATE sessions SET revoked_at = ?1 WHERE token_hash = ?2 AND revoked_at IS NULL",
            params![Utc::now().to_rfc3339(), token_hash],
        )?;
        let msg = "La sesión ha expirado. Inicie sesión nuevamente.";
        return Err(RhError::Auth(msg.into()));
    }

    if !user.active {
        let msg = "Esta cuenta se encuentra deshabilitada.";
        return Err(RhError::Auth(msg.into()));
    }

    Ok(user)
}

pub fn logout_session(conn: &Connection, token: &str) -> RhResult<()> {
    let clean = token.trim();
    if clean.is_empty() {
        return Ok(());
    }
    let token_hash = hash_session_token(clean);
    let meta: Option<(String, String)> = conn
        .query_row(
            "SELECT u.id, u.username
             FROM sessions s
             INNER JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ?1",
            params![token_hash],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .ok();

    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE sessions SET revoked_at = ?1 WHERE token_hash = ?2 AND revoked_at IS NULL",
        params![now, token_hash],
    )?;

    if let Some((uid, uname)) = meta {
        record_auth_audit(
            conn,
            "logout",
            &uname,
            Some(&uid),
            true,
            "Sesión cerrada por el usuario.",
        )?;
    }
    Ok(())
}

/// Cambia la contraseña verificando la clave actual, exigiendo política mínima (>= 8 caracteres),
/// invalidando todas las demás sesiones activas del usuario y entregando un nuevo código de
/// recuperación de un solo uso (almacenado solo como hash Argon2id).
pub fn change_password(
    conn: &mut Connection,
    token: &str,
    current_password: &str,
    new_password: &str,
) -> RhResult<PasswordResetResult> {
    let actor = validate_session(conn, token)?;
    if new_password.len() < 8 {
        let msg = "La nueva contraseña debe tener al menos 8 caracteres.";
        return Err(RhError::Validation(msg.into()));
    }
    if new_password == current_password {
        let msg = "La nueva contraseña debe ser distinta de la contraseña actual.";
        return Err(RhError::Validation(msg.into()));
    }

    let (_, current_hash) = fetch_user_with_hash(conn, &actor.username)?
        .ok_or_else(|| RhError::Auth("Credenciales inválidas.".into()))?;
    if !verify_secret(current_password, &current_hash) {
        record_auth_audit_best_effort(
            conn,
            "password_change",
            &actor.username,
            Some(&actor.id),
            false,
            "Contraseña actual incorrecta.",
        );
        let msg = "La contraseña actual es incorrecta.";
        return Err(RhError::Auth(msg.into()));
    }

    let pw_hash = hash_secret(new_password)?;
    let recovery = generate_recovery_code();
    let rec_hash = hash_secret(&recovery)?;
    let now = Utc::now().to_rfc3339();
    let current_hash_tok = hash_session_token(token);

    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE users
         SET password_hash = ?1, recovery_code_hash = ?2, must_change_password = 0
         WHERE id = ?3",
        params![pw_hash, rec_hash, actor.id],
    )?;

    // Invalida otras sesiones activas para proteger la cuenta tras cambio de clave.
    tx.execute(
        "UPDATE sessions
         SET revoked_at = ?1
         WHERE user_id = ?2 AND token_hash != ?3 AND revoked_at IS NULL",
        params![now, actor.id, current_hash_tok],
    )?;

    record_auth_audit(
        &tx,
        "password_change",
        &actor.username,
        Some(&actor.id),
        true,
        "Contraseña actualizada y otras sesiones invalidadas.",
    )?;
    tx.commit()?;

    Ok(PasswordResetResult {
        new_recovery_code: recovery,
    })
}

/// Restablece contraseña usando el código de recuperación de un solo uso, invalida sesiones
/// previas y regenera inmediatamente un nuevo código de recuperación de un solo uso.
pub fn reset_password_with_recovery_code(
    conn: &mut Connection,
    username: &str,
    recovery_code: &str,
    new_password: &str,
) -> RhResult<PasswordResetResult> {
    if new_password.len() < 8 {
        let msg = "La nueva contraseña debe tener al menos 8 caracteres.";
        return Err(RhError::Validation(msg.into()));
    }
    let uname = username.trim().to_lowercase();
    let rate_key = format!("recover:{uname}");
    if let Err(err) = check_rate_limit(conn, &rate_key) {
        record_auth_audit(
            conn,
            "recovery_used",
            &uname,
            None,
            false,
            "Intento de recuperación durante bloqueo.",
        )?;
        return Err(err);
    }

    // Sin enumeración: usuario inexistente, cuenta deshabilitada, sin
    // código activo y código incorrecto responden igual y tardan lo mismo.
    let row = conn.query_row(
        "SELECT id, recovery_code_hash, active FROM users WHERE username = ?1",
        params![uname],
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, i64>(2)? != 0,
            ))
        },
    );
    let found = match row {
        Ok(v) => Some(v),
        Err(rusqlite::Error::QueryReturnedNoRows) => None,
        Err(e) => return Err(RhError::Database(e)),
    };
    let code_ok = match &found {
        Some((_, Some(stored), _)) => verify_secret(recovery_code.trim(), stored),
        _ => verify_secret(recovery_code.trim(), dummy_secret_hash()),
    };
    let active_ok = found
        .as_ref()
        .map(|(_, _, active)| *active)
        .unwrap_or(false);
    if !code_ok || !active_ok {
        let detail = match (&found, code_ok) {
            (None, _) => "Usuario inválido en recuperación.",
            (Some((_, None, _)), _) => "Sin código de recuperación activo.",
            (Some(_), false) => "Código de recuperación incorrecto.",
            (Some(_), true) => "Cuenta deshabilitada intentó recuperación.",
        };
        record_auth_audit(
            conn,
            "recovery_used",
            &uname,
            found.as_ref().map(|(id, _, _)| id.as_str()),
            false,
            detail,
        )?;
        if let Some(secs) = register_rate_failure(
            conn,
            &rate_key,
            "recover",
            &uname,
            found.as_ref().map(|(id, _, _)| id.as_str()),
        )? {
            let msg = format!("Demasiados intentos de recuperación. Reintente en {secs} s.");
            return Err(RhError::RateLimited(msg));
        }
        let msg = "Usuario o código de recuperación inválido.";
        return Err(RhError::Auth(msg.into()));
    }
    let (id, _, _) = found.expect("cuenta activa con código verificado");

    let new_hash = hash_secret(new_password)?;
    let next_recovery = generate_recovery_code();
    let next_rec_hash = hash_secret(&next_recovery)?;
    let now = Utc::now().to_rfc3339();

    let tx = conn.transaction()?;
    clear_rate_limit(&tx, &rate_key)?;
    tx.execute(
        "UPDATE users
         SET password_hash = ?1, recovery_code_hash = ?2, must_change_password = 0
         WHERE id = ?3",
        params![new_hash, next_rec_hash, id],
    )?;

    tx.execute(
        "UPDATE sessions SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL",
        params![now, id],
    )?;

    record_auth_audit(
        &tx,
        "recovery_used",
        &uname,
        Some(&id),
        true,
        "Recuperación ejecutada; sesiones cerradas y código regenerado.",
    )?;
    tx.commit()?;

    Ok(PasswordResetResult {
        new_recovery_code: next_recovery,
    })
}

pub fn list_users(conn: &Connection, actor: &UserAccount) -> RhResult<Vec<UserAccount>> {
    require_admin(actor)?;
    let mut stmt = conn.prepare(
        "SELECT id, username, display_name, role, can_export,
                must_change_password, active, created_at, avatar_data
         FROM users ORDER BY created_at ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let role_s: String = r.get(3)?;
            let role = if role_s == "admin" {
                Role::Admin
            } else {
                Role::Reader
            };
            Ok(UserAccount {
                id: r.get(0)?,
                username: r.get(1)?,
                display_name: r.get(2)?,
                role,
                can_export: r.get::<_, i64>(4)? != 0,
                must_change_password: r.get::<_, i64>(5)? != 0,
                active: r.get::<_, i64>(6)? != 0,
                created_at: r.get(7)?,
                avatar_data: r.get(8)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Proyección segura previa al inicio de sesión (jamás expone hashes ni códigos).
pub fn list_login_profiles(conn: &Connection) -> RhResult<Vec<LoginUserProfile>> {
    let mut stmt = conn.prepare(
        "SELECT id, username, display_name, role, avatar_data
         FROM users
         WHERE active = 1
         ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, created_at ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            let role_s: String = r.get(3)?;
            let role = if role_s == "admin" {
                Role::Admin
            } else {
                Role::Reader
            };
            Ok(LoginUserProfile {
                id: r.get(0)?,
                username: r.get(1)?,
                display_name: r.get(2)?,
                role,
                avatar_data: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn update_own_avatar(
    conn: &Connection,
    token: &str,
    avatar_data: Option<String>,
) -> RhResult<UserAccount> {
    let actor = validate_session(conn, token)?;
    require_password_changed(&actor)?;
    let clean_avatar = normalize_avatar_data(avatar_data)?;
    conn.execute(
        "UPDATE users SET avatar_data = ?1 WHERE id = ?2",
        params![clean_avatar, actor.id],
    )?;
    let mut updated = actor;
    updated.avatar_data = clean_avatar;
    Ok(updated)
}

pub fn get_system_ui_settings(conn: &Connection) -> RhResult<SystemUiSettings> {
    let raw: Option<String> = match conn.query_row(
        "SELECT value FROM app_state WHERE key = 'system_ui_settings'",
        [],
        |r| r.get(0),
    ) {
        Ok(val) => Some(val),
        Err(rusqlite::Error::QueryReturnedNoRows) => None,
        Err(e) => return Err(RhError::Database(e)),
    };
    match raw {
        Some(json) => {
            if json.trim().is_empty() {
                return Ok(SystemUiSettings::default());
            }
            serde_json::from_str(&json).map_err(RhError::Json)
        }
        None => Ok(SystemUiSettings::default()),
    }
}

pub fn save_system_ui_settings(
    conn: &Connection,
    actor: &UserAccount,
    settings: SystemUiSettings,
) -> RhResult<SystemUiSettings> {
    require_admin(actor)?;
    let clean = SystemUiSettings {
        login_picker_enabled: settings.login_picker_enabled,
        show_avatars_in_login: settings.show_avatars_in_login,
        institution_name: if settings.institution_name.trim().is_empty() {
            "Gestión Integral de Recursos Humanos".to_string()
        } else {
            settings.institution_name.trim().to_string()
        },
    };
    let json = serde_json::to_string(&clean)?;
    conn.execute(
        "INSERT INTO app_state (key, value) VALUES ('system_ui_settings', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![json],
    )?;
    Ok(clean)
}

fn active_admin_count(conn: &Connection, exclude_user_id: Option<&str>) -> RhResult<i64> {
    let count: i64 = match exclude_user_id {
        Some(eid) => conn.query_row(
            "SELECT COUNT(*) FROM users WHERE role = 'admin' AND active = 1 AND id != ?1",
            params![eid],
            |r| r.get(0),
        )?,
        None => conn.query_row(
            "SELECT COUNT(*) FROM users WHERE role = 'admin' AND active = 1",
            [],
            |r| r.get(0),
        )?,
    };
    Ok(count)
}

pub fn admin_save_user(
    conn: &mut Connection,
    actor: &UserAccount,
    input: AdminUserSaveInput,
) -> RhResult<AdminUserSaveResult> {
    require_admin(actor)?;
    let uname = input.username.trim().to_lowercase();
    let dname = input.display_name.trim();
    if uname.len() < 3 {
        let msg = "El nombre de usuario debe tener al menos 3 caracteres.";
        return Err(RhError::Validation(msg.into()));
    }
    if dname.len() < 2 {
        let msg = "El nombre visible debe tener al menos 2 caracteres.";
        return Err(RhError::Validation(msg.into()));
    }
    let role_str = match input.role {
        Role::Admin => "admin",
        Role::Reader => "reader",
    };
    let can_export = input.role == Role::Admin || input.can_export;

    if let Some(uid) = input.id.as_deref().filter(|s| !s.trim().is_empty()) {
        let keeps_active_admin = input.role == Role::Admin && input.active;
        if !keeps_active_admin && active_admin_count(conn, Some(uid))? == 0 {
            let msg = "Debe permanecer al menos una cuenta Administrador activa.";
            return Err(RhError::Conflict(msg.into()));
        }

        let can_exp = can_export as i64;
        let act = input.active as i64;
        let has_avatar_field = input.avatar_data.is_some();
        let clean_avatar = if has_avatar_field {
            normalize_avatar_data(input.avatar_data)?
        } else {
            None
        };
        let tx = conn.transaction()?;
        let updated = if has_avatar_field {
            tx.execute(
                "UPDATE users
                 SET username = ?1, display_name = ?2, role = ?3, can_export = ?4,
                     active = ?5, avatar_data = ?6
                 WHERE id = ?7",
                params![uname, dname, role_str, can_exp, act, clean_avatar, uid],
            )
        } else {
            tx.execute(
                "UPDATE users
                 SET username = ?1, display_name = ?2, role = ?3, can_export = ?4, active = ?5
                 WHERE id = ?6",
                params![uname, dname, role_str, can_exp, act, uid],
            )
        }
        .map_err(|e| RhError::Conflict(format!("No se pudo actualizar usuario: {e}")))?;

        if updated == 0 {
            return Err(RhError::NotFound("Usuario no encontrado.".into()));
        }

        if !input.active {
            let now = Utc::now().to_rfc3339();
            tx.execute(
                "UPDATE sessions SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL",
                params![now, uid],
            )?;
        }

        record_auth_audit(
            &tx,
            "admin_user_update",
            &uname,
            Some(uid),
            true,
            &format!(
                "Actualizado por {} (rol: {role_str}, activo: {})",
                actor.username, input.active
            ),
        )?;
        tx.commit()?;

        return Ok(AdminUserSaveResult {
            users: list_users(conn, actor)?,
            recovery_code: None,
            temporary_password: None,
        });
    }

    let temp_password = match input.initial_password.filter(|p| !p.is_empty()) {
        Some(p) => {
            if p.len() < 8 {
                let msg = "La contraseña inicial debe tener al menos 8 caracteres.";
                return Err(RhError::Validation(msg.into()));
            }
            p
        }
        None => generate_temporary_password(),
    };

    let clean_avatar = normalize_avatar_data(input.avatar_data)?;
    let id = Uuid::new_v4().to_string();
    let pw_hash = hash_secret(&temp_password)?;
    let recovery_code = generate_recovery_code();
    let rec_hash = hash_secret(&recovery_code)?;
    let now = Utc::now().to_rfc3339();

    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO users (
            id, username, display_name, role, password_hash, recovery_code_hash,
            can_export, must_change_password, active, created_at, avatar_data
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10)",
        params![
            id,
            uname,
            dname,
            role_str,
            pw_hash,
            rec_hash,
            can_export as i64,
            input.active as i64,
            now,
            clean_avatar
        ],
    )
    .map_err(|e| RhError::Conflict(format!("No se pudo crear usuario '{uname}': {e}")))?;

    record_auth_audit(
        &tx,
        "admin_user_create",
        &uname,
        Some(&id),
        true,
        &format!("Cuenta creada por {} (rol: {role_str}).", actor.username),
    )?;
    tx.commit()?;

    Ok(AdminUserSaveResult {
        users: list_users(conn, actor)?,
        recovery_code: Some(recovery_code),
        temporary_password: Some(temp_password),
    })
}

pub fn admin_reset_user_password(
    conn: &mut Connection,
    actor: &UserAccount,
    user_id: &str,
    custom_temp_password: Option<String>,
) -> RhResult<AdminUserSaveResult> {
    require_admin(actor)?;
    let target_username: String = conn
        .query_row(
            "SELECT username FROM users WHERE id = ?1",
            params![user_id],
            |r| r.get(0),
        )
        .map_err(|_| RhError::NotFound("Usuario no encontrado.".into()))?;

    let temp_password = match custom_temp_password.filter(|p| !p.is_empty()) {
        Some(p) => {
            if p.len() < 8 {
                let msg = "La contraseña temporal debe tener al menos 8 caracteres.";
                return Err(RhError::Validation(msg.into()));
            }
            p
        }
        None => generate_temporary_password(),
    };

    let pw_hash = hash_secret(&temp_password)?;
    let recovery_code = generate_recovery_code();
    let rec_hash = hash_secret(&recovery_code)?;
    let now = Utc::now().to_rfc3339();

    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE users
         SET password_hash = ?1, recovery_code_hash = ?2, must_change_password = 1
         WHERE id = ?3",
        params![pw_hash, rec_hash, user_id],
    )?;

    tx.execute(
        "UPDATE sessions SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL",
        params![now, user_id],
    )?;

    record_auth_audit(
        &tx,
        "admin_password_reset",
        &target_username,
        Some(user_id),
        true,
        &format!("Clave restablecida por administrador {}.", actor.username),
    )?;
    tx.commit()?;

    Ok(AdminUserSaveResult {
        users: list_users(conn, actor)?,
        recovery_code: Some(recovery_code),
        temporary_password: Some(temp_password),
    })
}

pub fn admin_delete_user(
    conn: &mut Connection,
    actor: &UserAccount,
    user_id: &str,
) -> RhResult<Vec<UserAccount>> {
    require_admin(actor)?;
    if actor.id == user_id {
        let msg = "No puede eliminar su propia cuenta en sesión.";
        return Err(RhError::Conflict(msg.into()));
    }
    let (uname, role_s): (String, String) = conn
        .query_row(
            "SELECT username, role FROM users WHERE id = ?1",
            params![user_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| RhError::NotFound("Usuario no encontrado.".into()))?;

    if role_s == "admin" && active_admin_count(conn, Some(user_id))? == 0 {
        let msg = "Debe existir al menos una cuenta Administrador activa.";
        return Err(RhError::Conflict(msg.into()));
    }

    let tx = conn.transaction()?;
    tx.execute("DELETE FROM users WHERE id = ?1", params![user_id])?;
    record_auth_audit(
        &tx,
        "admin_user_delete",
        &uname,
        Some(user_id),
        true,
        &format!("Cuenta eliminada por {}.", actor.username),
    )?;
    tx.commit()?;
    list_users(conn, actor)
}

pub fn require_password_changed(user: &UserAccount) -> RhResult<()> {
    if user.must_change_password {
        let msg = "Debe cambiar su contraseña temporal antes de acceder al sistema.";
        return Err(RhError::MustChangePassword(msg.into()));
    }
    Ok(())
}

pub fn require_admin(user: &UserAccount) -> RhResult<()> {
    require_password_changed(user)?;
    if user.role != Role::Admin {
        let msg = "Esta operación requiere rol de Administrador.";
        return Err(RhError::PermissionDenied(msg.into()));
    }
    Ok(())
}

pub fn require_can_export(user: &UserAccount) -> RhResult<()> {
    require_password_changed(user)?;
    if user.role == Role::Admin || user.can_export {
        Ok(())
    } else {
        Err(RhError::PermissionDenied(
            "Su cuenta de solo lectura no tiene permiso de exportación.".into(),
        ))
    }
}

/// Reautenticación obligatoria de administrador con contraseña actual (sin ventana de gracia).
pub fn verify_admin_password(
    conn: &Connection,
    actor: &UserAccount,
    current_password: &str,
    operation_label: &str,
) -> RhResult<()> {
    require_admin(actor)?;
    let rate_key = format!("reauth:{}", actor.id);
    check_rate_limit(conn, &rate_key)?;
    if current_password.is_empty() {
        let msg = "Debe ingresar su contraseña actual de administrador para confirmar esta acción.";
        return Err(RhError::Auth(msg.into()));
    }
    let pw_hash: String = match conn.query_row(
        "SELECT password_hash FROM users WHERE id = ?1 AND active = 1",
        params![actor.id],
        |r| r.get(0),
    ) {
        Ok(v) => v,
        Err(rusqlite::Error::QueryReturnedNoRows) => {
            return Err(RhError::Auth(
                "La cuenta administradora no está activa.".into(),
            ))
        }
        Err(e) => return Err(RhError::Database(e)),
    };
    if !verify_secret(current_password, &pw_hash) {
        let lock_secs = register_rate_failure(
            conn,
            &rate_key,
            "reauth_danger",
            &actor.username,
            Some(&actor.id),
        )?;
        record_auth_audit_best_effort(
            conn,
            "danger_reauth_failed",
            &actor.username,
            Some(&actor.id),
            false,
            &format!("Contraseña incorrecta al intentar: {operation_label}"),
        );
        if let Some(secs) = lock_secs {
            let msg =
                format!("Demasiados intentos incorrectos. Reautenticación bloqueada por {secs} s.");
            return Err(RhError::RateLimited(msg));
        }
        let msg = "La contraseña de administrador es incorrecta. Operación cancelada.";
        return Err(RhError::Auth(msg.into()));
    }
    clear_rate_limit(conn, &rate_key)?;
    Ok(())
}

const MAX_NOTIFICATIONS_PER_USER: i64 = 100;

fn normalize_notification_intent(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "success" => "success",
        "warning" => "warning",
        "error" => "error",
        _ => "info",
    }
}

pub fn list_user_notifications(
    conn: &Connection,
    actor: &UserAccount,
) -> RhResult<Vec<UserNotification>> {
    require_password_changed(actor)?;
    let mut stmt = conn.prepare(
        "SELECT id, user_id, intent, title, body, created_at, read_at
         FROM user_notifications
         WHERE user_id = ?1
         ORDER BY created_at DESC
         LIMIT ?2",
    )?;
    let rows = stmt
        .query_map(params![actor.id, MAX_NOTIFICATIONS_PER_USER], |r| {
            Ok(UserNotification {
                id: r.get(0)?,
                user_id: r.get(1)?,
                intent: r.get(2)?,
                title: r.get(3)?,
                body: r.get(4)?,
                created_at: r.get(5)?,
                read_at: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn push_user_notification(
    conn: &Connection,
    actor: &UserAccount,
    intent: &str,
    title: &str,
    body: &str,
) -> RhResult<Vec<UserNotification>> {
    require_password_changed(actor)?;
    let clean_title = title.trim();
    if clean_title.is_empty() {
        let msg = "El título del aviso no puede estar vacío.";
        return Err(RhError::Validation(msg.into()));
    }
    let clean_intent = normalize_notification_intent(intent);
    let clean_body = body.trim();
    let title_trunc: String = clean_title.chars().take(160).collect();
    let body_trunc: String = clean_body.chars().take(1000).collect();
    let id = format!("ntf-{}", Uuid::new_v4());
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO user_notifications (id, user_id, intent, title, body, created_at, read_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)",
        params![id, actor.id, clean_intent, title_trunc, body_trunc, now],
    )?;
    conn.execute(
        "DELETE FROM user_notifications
         WHERE user_id = ?1
           AND id NOT IN (
               SELECT id FROM user_notifications
               WHERE user_id = ?1
               ORDER BY created_at DESC
               LIMIT ?2
           )",
        params![actor.id, MAX_NOTIFICATIONS_PER_USER],
    )?;
    list_user_notifications(conn, actor)
}

pub fn mark_user_notification_read(
    conn: &Connection,
    actor: &UserAccount,
    notification_id: &str,
) -> RhResult<Vec<UserNotification>> {
    require_password_changed(actor)?;
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE user_notifications
         SET read_at = COALESCE(read_at, ?1)
         WHERE id = ?2 AND user_id = ?3",
        params![now, notification_id.trim(), actor.id],
    )?;
    list_user_notifications(conn, actor)
}

pub fn mark_all_user_notifications_read(
    conn: &Connection,
    actor: &UserAccount,
) -> RhResult<Vec<UserNotification>> {
    require_password_changed(actor)?;
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE user_notifications
         SET read_at = ?1
         WHERE user_id = ?2 AND read_at IS NULL",
        params![now, actor.id],
    )?;
    list_user_notifications(conn, actor)
}

pub fn clear_user_notifications(
    conn: &Connection,
    actor: &UserAccount,
) -> RhResult<Vec<UserNotification>> {
    require_password_changed(actor)?;
    conn.execute(
        "DELETE FROM user_notifications WHERE user_id = ?1",
        params![actor.id],
    )?;
    Ok(Vec::new())
}

#[cfg(test)]
mod argon2_params_tests {
    use super::*;

    #[test]
    fn hash_nuevo_lleva_parametros_explicitos() {
        let hash = hash_secret("ClaveDePrueba2026").unwrap();
        assert!(
            hash.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"),
            "{hash}"
        );
        assert!(verify_secret("ClaveDePrueba2026", &hash));
        assert!(!verify_secret("ClaveDistinta2026", &hash));
    }

    #[test]
    fn hash_antiguo_con_valores_por_defecto_sigue_verificando() {
        // Hash tal como lo generaba `Argon2::default()` antes de fijar los
        // parámetros: debe seguir aceptándose para no dejar fuera a nadie.
        let salt = SaltString::generate(&mut OsRng);
        let legacy = Argon2::default()
            .hash_password(b"ClaveDePrueba2026", &salt)
            .unwrap()
            .to_string();
        assert!(verify_secret("ClaveDePrueba2026", &legacy));
        assert!(!verify_secret("ClaveDistinta2026", &legacy));
    }
}
