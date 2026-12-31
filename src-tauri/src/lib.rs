use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use gestiarh_core::audit::{list_audit_items, update_audit_status};
use gestiarh_core::auth::{
    admin_delete_user, admin_reset_user_password, admin_save_user, bootstrap_admin,
    change_password, clear_user_notifications, get_system_ui_settings, list_auth_audit_logs,
    list_login_profiles, list_user_notifications, list_users, login_session, logout_session,
    mark_all_user_notifications_read, mark_user_notification_read, needs_first_run_setup,
    push_user_notification, record_auth_audit_best_effort, require_admin, require_password_changed,
    reset_password_with_recovery_code, save_system_ui_settings, update_own_avatar,
    validate_session, verify_admin_password,
};
use gestiarh_core::db::{
    create_backup_kind, default_db_path, list_backups, open_database, restore_verified_backup,
};
use gestiarh_core::error::{ErrorPayload, RhError};
use gestiarh_core::excel::{
    analyze_xlsx_with_db_cancelable, export_workbook_from_db, import_sheets_from_xlsx,
    import_workbook_with_options_cancelable, preview_xlsx,
};
use gestiarh_core::models::{
    AdminUserSaveInput, AdminUserSaveResult, ApprovedPosition, ApprovedPositionsOverview,
    AuditBatchResult, AuditItem, AuditStatus, AuthAuditEntry, BackupInfo, BootstrapResult,
    CatalogItem, CatalogUsage, ColumnTextFormat, ComparisonReport, DashboardFilter,
    DashboardSummaryResponse, DashboardWidget, ExcelSheetAnalysis, ExportScope,
    ImportExecutionOptions, ImportSheetMapping, ImportSummary, LoginUserProfile, MonthRecord,
    PasswordResetResult, ReportTemplate, RestoreBackupResult, Role, SalaryScale, SchemaColumn,
    SessionInfo, SheetPreview, SystemUiSettings, UserAccount, UserNotification, VacationPlan,
    VacationRecord, WindowStateConfig, WorkHistoryPeriod, WorkHistorySummary, WorkerExtraProfile,
    WorkerPageResult, WorkerQuery, WorkerRecord,
};
use gestiarh_core::pdf::{build_report_pdf, PdfOrientation};
use gestiarh_core::service::{
    apply_salary_scales_to_open_months, bulk_reclassify_workers, clear_month_with_backup,
    compare_months_from_db, compute_dashboard_summary, copy_month, create_empty_month,
    delete_approved_position, delete_catalog_item, delete_month_with_backup,
    delete_report_template, delete_schema_column, delete_vacacion, delete_vacacion_plan,
    delete_work_history_period, delete_workers, get_approved_positions_overview, get_catalog_usage,
    get_catalogs, get_dashboard_widgets, get_salary_scales, get_schema, get_window_state,
    get_work_history_summary, list_approved_positions, list_months, list_report_templates,
    list_vacacion_planes, list_vacaciones, list_worker_extra_profiles, list_workers_paginated,
    resequence_card_ids_for_year, reset_database_with_backup, save_approved_position,
    save_catalog_item, save_dashboard_widgets, save_report_template, save_salary_scale,
    save_schema_column, save_vacacion, save_vacacion_plan, save_window_state,
    save_work_history_period, save_worker, save_worker_extra_profile, set_month_closed,
};
use rusqlite::Connection;
use tauri::{Manager, PhysicalPosition, PhysicalSize, Position, Size, State, WindowEvent};
use uuid::Uuid;

pub struct AppState {
    pub db_path: PathBuf,
    pub conn: Arc<Mutex<Connection>>,
    pub window_bounds: Mutex<WindowStateConfig>,
    /// Cancelación Excel por trabajo: cada análisis/importación registra su
    /// propio `job_id`, para que cancelar uno no afecte a otro en curso.
    pub excel_jobs: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

fn map_err(err: RhError) -> ErrorPayload {
    err.into()
}

fn lock_conn_arc(
    conn_arc: &Arc<Mutex<Connection>>,
) -> Result<std::sync::MutexGuard<'_, Connection>, ErrorPayload> {
    conn_arc.lock().map_err(|_| ErrorPayload {
        code: "LOCK_ERROR",
        message: "Error interno de bloqueo en SQLite.".into(),
    })
}

fn lock_conn<'a>(
    state: &'a State<'_, AppState>,
) -> Result<std::sync::MutexGuard<'a, Connection>, ErrorPayload> {
    lock_conn_arc(&state.conn)
}

fn join_err(err: impl std::fmt::Display) -> ErrorPayload {
    ErrorPayload {
        code: "TASK_ERROR",
        message: format!("La tarea en segundo plano se interrumpió: {err}"),
    }
}

fn resolve_token(token: Option<String>) -> Result<String, ErrorPayload> {
    token
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ErrorPayload {
            code: "UNAUTHORIZED",
            message: "Debe iniciar sesión primero.".into(),
        })
}

fn validate_file_path(
    raw: &str,
    must_exist: bool,
    allowed_exts: &[&str],
) -> Result<PathBuf, ErrorPayload> {
    // Las rutas de diálogo las elige el usuario en el selector del sistema:
    // no hay una base fija que imponer sin romper ese flujo.
    validate_file_path_in(raw, must_exist, allowed_exts, None)
}

/// Como `validate_file_path`, pero canonicaliza la ruta (resuelve enlaces y
/// segmentos relativos) y, cuando el llamador conoce una carpeta base
/// permitida, exige que la ruta canónica quede dentro de ella.
fn validate_file_path_in(
    raw: &str,
    must_exist: bool,
    allowed_exts: &[&str],
    allowed_base: Option<&Path>,
) -> Result<PathBuf, ErrorPayload> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(ErrorPayload {
            code: "VALIDATION",
            message: "Ruta de archivo inválida.".into(),
        });
    }
    let path = PathBuf::from(trimmed);
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(ErrorPayload {
            code: "VALIDATION",
            message: "No se permiten segmentos '..' en la ruta de archivo.".into(),
        });
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();
    if !allowed_exts.iter().any(|allowed| *allowed == ext) {
        let joined = allowed_exts.join(", ");
        return Err(ErrorPayload {
            code: "VALIDATION",
            message: format!("Extensión de archivo no permitida (permitido: {joined})."),
        });
    }
    if must_exist && !path.is_file() {
        return Err(ErrorPayload {
            code: "NOT_FOUND",
            message: "El archivo seleccionado no existe o no es legible.".into(),
        });
    }
    // Canonicalizar: archivo existente tal cual; destino nuevo, su carpeta
    // (si existe) más el nombre, para no exigir que el archivo ya exista.
    let canonical = if must_exist {
        fs::canonicalize(&path).unwrap_or(path)
    } else {
        match (path.parent(), path.file_name()) {
            (Some(parent), Some(name)) if !parent.as_os_str().is_empty() => {
                match fs::canonicalize(parent) {
                    Ok(dir) => dir.join(name),
                    Err(_) => path,
                }
            }
            _ => path,
        }
    };
    if let Some(base) = allowed_base {
        let canon_base = fs::canonicalize(base).unwrap_or_else(|_| base.to_path_buf());
        if !canonical.starts_with(&canon_base) {
            return Err(ErrorPayload {
                code: "VALIDATION",
                message: "La ruta de archivo está fuera de la carpeta permitida.".into(),
            });
        }
    }
    Ok(canonical)
}

/// Registra un trabajo Excel cancelable y devuelve su bandera propia.
/// Sin `job_id` la bandera no queda registrada (no cancelable, como antes
/// cuando el frontend no identificaba el trabajo).
fn register_excel_job(
    jobs: &Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
    job_id: Option<String>,
) -> (Option<String>, Arc<AtomicBool>) {
    let flag = Arc::new(AtomicBool::new(false));
    let id = job_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(id) = &id {
        if let Ok(mut map) = jobs.lock() {
            map.insert(id.clone(), Arc::clone(&flag));
        }
    }
    (id, flag)
}

fn finish_excel_job(jobs: &Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>, job_id: &Option<String>) {
    if let Some(id) = job_id {
        if let Ok(mut map) = jobs.lock() {
            map.remove(id);
        }
    }
}

fn require_session_allow_pwd_change(
    conn: &Connection,
    token: Option<String>,
) -> Result<UserAccount, ErrorPayload> {
    let tok = resolve_token(token)?;
    validate_session(conn, &tok).map_err(map_err)
}

fn require_session(conn: &Connection, token: Option<String>) -> Result<UserAccount, ErrorPayload> {
    let user = require_session_allow_pwd_change(conn, token)?;
    require_password_changed(&user).map_err(map_err)?;
    Ok(user)
}

#[tauri::command]
fn get_app_info() -> serde_json::Value {
    serde_json::json!({
        "name": "GestiaRH",
        "version": gestiarh_core::models::APP_VERSION,
        "runtime": "tauri",
        "storage": "%LOCALAPPDATA%\\GestiaRH\\gestiarh.sqlite"
    })
}

#[tauri::command]
fn check_first_run(state: State<'_, AppState>) -> Result<bool, ErrorPayload> {
    let conn = lock_conn(&state)?;
    needs_first_run_setup(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_bootstrap_admin(
    state: State<'_, AppState>,
    username: String,
    display_name: String,
    password: String,
) -> Result<BootstrapResult, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    bootstrap_admin(&mut conn, &username, &display_name, &password).map_err(map_err)
}

#[tauri::command]
fn cmd_login(
    state: State<'_, AppState>,
    username: String,
    password: String,
) -> Result<SessionInfo, ErrorPayload> {
    let conn = lock_conn(&state)?;
    login_session(&conn, &username, &password).map_err(map_err)
}

#[tauri::command]
fn cmd_validate_session(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<UserAccount, ErrorPayload> {
    let conn = lock_conn(&state)?;
    require_session_allow_pwd_change(&conn, token)
}

#[tauri::command]
fn cmd_logout(state: State<'_, AppState>, token: Option<String>) -> Result<(), ErrorPayload> {
    let conn = lock_conn(&state)?;
    if let Ok(tok) = resolve_token(token) {
        logout_session(&conn, &tok).map_err(map_err)?;
    }
    Ok(())
}

#[tauri::command]
fn cmd_change_password(
    state: State<'_, AppState>,
    current_password: String,
    new_password: String,
    token: Option<String>,
) -> Result<PasswordResetResult, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let tok = resolve_token(token)?;
    change_password(&mut conn, &tok, &current_password, &new_password).map_err(map_err)
}

#[tauri::command]
fn cmd_recover_password(
    state: State<'_, AppState>,
    username: String,
    recovery_code: String,
    new_password: String,
) -> Result<PasswordResetResult, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let res =
        reset_password_with_recovery_code(&mut conn, &username, &recovery_code, &new_password);
    res.map_err(map_err)
}

#[tauri::command]
fn cmd_list_users(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<UserAccount>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    list_users(&conn, &actor).map_err(map_err)
}

#[tauri::command]
fn cmd_save_user(
    state: State<'_, AppState>,
    input: AdminUserSaveInput,
    token: Option<String>,
) -> Result<AdminUserSaveResult, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    admin_save_user(&mut conn, &actor, input).map_err(map_err)
}

#[tauri::command]
fn cmd_admin_reset_user_password(
    state: State<'_, AppState>,
    user_id: String,
    custom_temp_password: Option<String>,
    token: Option<String>,
) -> Result<AdminUserSaveResult, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    let res = admin_reset_user_password(&mut conn, &actor, &user_id, custom_temp_password);
    res.map_err(map_err)
}

#[tauri::command]
fn cmd_delete_user(
    state: State<'_, AppState>,
    user_id: String,
    token: Option<String>,
) -> Result<Vec<UserAccount>, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    admin_delete_user(&mut conn, &actor, &user_id).map_err(map_err)
}

#[tauri::command]
fn cmd_list_login_profiles(
    state: State<'_, AppState>,
) -> Result<Vec<LoginUserProfile>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    list_login_profiles(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_update_own_avatar(
    state: State<'_, AppState>,
    avatar_data: Option<String>,
    token: Option<String>,
) -> Result<UserAccount, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let tok = resolve_token(token)?;
    update_own_avatar(&conn, &tok, avatar_data).map_err(map_err)
}

#[tauri::command]
fn cmd_get_system_ui_settings(
    state: State<'_, AppState>,
) -> Result<SystemUiSettings, ErrorPayload> {
    let conn = lock_conn(&state)?;
    get_system_ui_settings(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_save_system_ui_settings(
    state: State<'_, AppState>,
    settings: SystemUiSettings,
    token: Option<String>,
) -> Result<SystemUiSettings, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_system_ui_settings(&conn, &actor, settings).map_err(map_err)
}

#[tauri::command]
fn cmd_list_auth_audit(
    state: State<'_, AppState>,
    limit: Option<usize>,
    token: Option<String>,
) -> Result<Vec<AuthAuditEntry>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    list_auth_audit_logs(&conn, &actor, limit.unwrap_or(50)).map_err(map_err)
}

#[tauri::command]
fn cmd_list_months(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<MonthRecord>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    list_months(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_create_month(
    state: State<'_, AppState>,
    period: String,
    label: String,
    token: Option<String>,
) -> Result<MonthRecord, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    create_empty_month(&conn, &actor, &period, &label).map_err(map_err)
}

#[tauri::command]
fn cmd_copy_month(
    state: State<'_, AppState>,
    source_month_id: String,
    target_period: String,
    target_label: String,
    token: Option<String>,
) -> Result<MonthRecord, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    copy_month(
        &mut conn,
        &actor,
        &source_month_id,
        &target_period,
        &target_label,
    )
    .map_err(map_err)
}

#[tauri::command]
fn cmd_set_month_closed(
    state: State<'_, AppState>,
    month_id: String,
    closed: bool,
    token: Option<String>,
) -> Result<Vec<MonthRecord>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    set_month_closed(&conn, &actor, &month_id, closed).map_err(map_err)
}

#[tauri::command]
async fn cmd_delete_month(
    state: State<'_, AppState>,
    month_id: String,
    typed_confirmation: String,
    admin_password: String,
    token: Option<String>,
) -> Result<BackupInfo, ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        delete_month_with_backup(
            &mut conn,
            &db_path,
            &actor,
            &month_id,
            &typed_confirmation,
            &admin_password,
        )
        .map_err(map_err)
    })
    .await
    .map_err(join_err)?
}

#[tauri::command]
fn cmd_get_work_history_summary(
    state: State<'_, AppState>,
    ci: String,
    token: Option<String>,
) -> Result<WorkHistorySummary, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    get_work_history_summary(&conn, &ci).map_err(map_err)
}

#[tauri::command]
fn cmd_save_work_history_period(
    state: State<'_, AppState>,
    period: WorkHistoryPeriod,
    token: Option<String>,
) -> Result<WorkHistorySummary, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_work_history_period(&mut conn, &actor, period).map_err(map_err)
}

#[tauri::command]
fn cmd_delete_work_history_period(
    state: State<'_, AppState>,
    id: String,
    ci: String,
    token: Option<String>,
) -> Result<WorkHistorySummary, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    delete_work_history_period(&mut conn, &actor, &id, &ci).map_err(map_err)
}

#[tauri::command]
async fn cmd_clear_month(
    state: State<'_, AppState>,
    month_id: String,
    typed_confirmation: String,
    admin_password: String,
    token: Option<String>,
) -> Result<BackupInfo, ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        clear_month_with_backup(
            &mut conn,
            &db_path,
            &actor,
            &month_id,
            &typed_confirmation,
            &admin_password,
        )
        .map_err(map_err)
    })
    .await
    .map_err(join_err)?
}

#[tauri::command]
fn cmd_list_workers(
    state: State<'_, AppState>,
    query: WorkerQuery,
    token: Option<String>,
) -> Result<WorkerPageResult, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    list_workers_paginated(&conn, query).map_err(map_err)
}

#[tauri::command]
fn cmd_save_worker(
    state: State<'_, AppState>,
    worker: WorkerRecord,
    token: Option<String>,
) -> Result<WorkerRecord, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_worker(&mut conn, &actor, worker).map_err(map_err)
}

#[tauri::command]
fn cmd_delete_workers(
    state: State<'_, AppState>,
    month_id: String,
    ids: Vec<String>,
    token: Option<String>,
) -> Result<usize, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    delete_workers(&mut conn, &actor, &month_id, &ids).map_err(map_err)
}

#[tauri::command]
fn cmd_bulk_reclassify_workers(
    state: State<'_, AppState>,
    month_id: String,
    ids: Vec<String>,
    new_area: Option<String>,
    new_vinculo: Option<String>,
    token: Option<String>,
) -> Result<usize, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    bulk_reclassify_workers(
        &mut conn,
        &actor,
        &month_id,
        &ids,
        new_area.as_deref(),
        new_vinculo.as_deref(),
    )
    .map_err(map_err)
}

#[tauri::command]
fn cmd_get_schema(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<SchemaColumn>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    get_schema(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_save_schema_column(
    state: State<'_, AppState>,
    col: SchemaColumn,
    token: Option<String>,
) -> Result<Vec<SchemaColumn>, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_schema_column(&mut conn, &actor, col).map_err(map_err)
}

#[tauri::command]
fn cmd_delete_schema_column(
    state: State<'_, AppState>,
    key: String,
    token: Option<String>,
) -> Result<Vec<SchemaColumn>, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    delete_schema_column(&mut conn, &actor, &key).map_err(map_err)
}

#[tauri::command]
fn cmd_get_catalogs(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<CatalogItem>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    get_catalogs(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_save_catalog_item(
    state: State<'_, AppState>,
    item: CatalogItem,
    token: Option<String>,
) -> Result<Vec<CatalogItem>, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_catalog_item(&mut conn, &actor, item).map_err(map_err)
}

#[tauri::command]
fn cmd_delete_catalog_item(
    state: State<'_, AppState>,
    id: String,
    token: Option<String>,
) -> Result<Vec<CatalogItem>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    delete_catalog_item(&conn, &actor, &id).map_err(map_err)
}

#[tauri::command]
fn cmd_get_salary_scales(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<SalaryScale>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    get_salary_scales(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_save_salary_scale(
    state: State<'_, AppState>,
    scale: SalaryScale,
    token: Option<String>,
) -> Result<Vec<SalaryScale>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_salary_scale(&conn, &actor, scale).map_err(map_err)
}

#[tauri::command]
fn cmd_recalculate_open_scales(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<usize, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    apply_salary_scales_to_open_months(&mut conn, &actor).map_err(map_err)
}

#[tauri::command]
fn cmd_get_audit_items(
    state: State<'_, AppState>,
    month_id: Option<String>,
    token: Option<String>,
) -> Result<Vec<AuditItem>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    list_audit_items(&conn, month_id.as_deref()).map_err(map_err)
}

#[tauri::command]
fn cmd_update_audit_status(
    state: State<'_, AppState>,
    ids: Vec<String>,
    status: AuditStatus,
    token: Option<String>,
) -> Result<AuditBatchResult, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    update_audit_status(&mut conn, &actor, &ids, status).map_err(map_err)
}

#[tauri::command]
fn cmd_get_dashboard_widgets(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<DashboardWidget>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    get_dashboard_widgets(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_save_dashboard_widgets(
    state: State<'_, AppState>,
    widgets: Vec<DashboardWidget>,
    token: Option<String>,
) -> Result<Vec<DashboardWidget>, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_dashboard_widgets(&mut conn, &actor, widgets).map_err(map_err)
}

#[tauri::command]
fn cmd_get_dashboard_summary(
    state: State<'_, AppState>,
    month_id: String,
    filter: Option<DashboardFilter>,
    token: Option<String>,
) -> Result<DashboardSummaryResponse, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    compute_dashboard_summary(&conn, &month_id, filter).map_err(map_err)
}

#[tauri::command]
fn cmd_compare_months(
    state: State<'_, AppState>,
    base_month_id: String,
    target_month_id: String,
    token: Option<String>,
) -> Result<ComparisonReport, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    compare_months_from_db(&conn, &base_month_id, &target_month_id).map_err(map_err)
}

#[tauri::command]
fn cmd_list_backups(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<BackupInfo>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    require_admin(&actor).map_err(map_err)?;
    list_backups(&conn).map_err(map_err)
}

#[tauri::command]
async fn cmd_create_backup(
    state: State<'_, AppState>,
    kind: Option<String>,
    keep: Option<usize>,
    token: Option<String>,
) -> Result<BackupInfo, ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        require_admin(&actor).map_err(map_err)?;
        create_backup_kind(
            &conn,
            &db_path,
            kind.as_deref().unwrap_or("rapida"),
            None,
            keep.unwrap_or(0),
        )
        .map_err(map_err)
    })
    .await
    .map_err(join_err)?
}

#[tauri::command]
async fn cmd_create_backup_to(
    state: State<'_, AppState>,
    output_path: String,
    token: Option<String>,
) -> Result<BackupInfo, ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        require_admin(&actor).map_err(map_err)?;
        let path = validate_file_path(&output_path, false, &["sqlite", "db"])?;
        create_backup_kind(&conn, &db_path, "elegida", Some(&path), 0).map_err(map_err)
    })
    .await
    .map_err(join_err)?
}

/// Material de ventana (cristal suave/marcado/desenfocado/sólido).
///
/// Como en LanEco, se aplica directo con DWM
/// (`DwmSetWindowAttribute(DWMWA_SYSTEMBACKDROP_TYPE)` +
/// `DwmExtendFrameIntoClientArea` con márgenes -1) y se comprueba el
/// HRESULT: el `set_effects` de Tauri traga el error de vibrancy y en un
/// Windows sin soporte el cristal simplemente no aparecía. Devuelve el
/// material efectivo aplicado o un error llano para la interfaz.
#[tauri::command]
fn cmd_set_window_material(
    window: tauri::WebviewWindow,
    material: String,
) -> Result<String, ErrorPayload> {
    use tauri::window::Color;

    // DWMSBT_*: NONE=1, MAINWINDOW (Mica)=2, TRANSIENTWINDOW (acrílico)=3,
    // TABBEDWINDOW (Mica translúcido/desenfoque)=4.
    let (backdrop, label): (u32, &str) = match material.trim().to_ascii_lowercase().as_str() {
        "mica" => (2, "mica"),
        "acrilico" | "acrílico" => (3, "acrilico"),
        "desenfoque" => (4, "desenfoque"),
        "solido" | "sólido" | "" => (1, "solido"),
        other => {
            return Err(ErrorPayload {
                code: "VALIDATION_ERROR",
                message: format!("Material de ventana no conocido: «{other}»."),
            });
        }
    };
    let solid = backdrop == 1;

    #[cfg(windows)]
    {
        #[repr(C)]
        #[allow(dead_code)] // los campos los lee DWM por FFI, no Rust
        struct DwmMargins {
            cx_left_width: i32,
            cx_right_width: i32,
            cy_top_height: i32,
            cy_bottom_height: i32,
        }
        #[link(name = "dwmapi")]
        extern "system" {
            fn DwmSetWindowAttribute(
                hwnd: *mut std::ffi::c_void,
                attr: u32,
                pv_attribute: *const std::ffi::c_void,
                cb_attribute: u32,
            ) -> i32;
            fn DwmExtendFrameIntoClientArea(
                hwnd: *mut std::ffi::c_void,
                margins: *const DwmMargins,
            ) -> i32;
            fn DwmIsCompositionEnabled(enabled: *mut i32) -> i32;
        }
        const DWMWA_SYSTEMBACKDROP_TYPE: u32 = 38;

        let hwnd = window.hwnd().map_err(|e| ErrorPayload {
            code: "WINDOW_ERROR",
            message: format!("No se pudo obtener la ventana para aplicar el cristal: {e}"),
        })?;
        let hwnd_ptr = hwnd.0;

        let mut composition: i32 = 0;
        // SAFETY: punteros válidos durante la llamada; hwnd es el de la ventana principal.
        let comp_hr = unsafe { DwmIsCompositionEnabled(&mut composition) };
        if !solid && (comp_hr < 0 || composition == 0) {
            return Err(ErrorPayload {
                code: "WINDOW_MATERIAL_UNSUPPORTED",
                message: "Este Windows no admite el cristal (composición desactivada);                           se mantiene el fondo sólido."
                    .into(),
            });
        }

        // Fondo transparente para que el backdrop se vea a través del WebView;
        // en sólido se restablece el fondo por defecto.
        let bg = if solid {
            window.set_background_color(None)
        } else {
            window.set_background_color(Some(Color(0, 0, 0, 0)))
        };
        if let Err(e) = bg {
            gestiarh_core::diag_log::log_diag("window_material", "background_failed");
            return Err(ErrorPayload {
                code: "WINDOW_ERROR",
                message: format!("No se pudo preparar el fondo de la ventana: {e}"),
            });
        }

        // SAFETY: backdrop y márgenes viven durante las llamadas DWM.
        let hr = unsafe {
            DwmSetWindowAttribute(
                hwnd_ptr,
                DWMWA_SYSTEMBACKDROP_TYPE,
                (&raw const backdrop).cast(),
                std::mem::size_of::<u32>() as u32,
            )
        };
        if hr < 0 {
            gestiarh_core::diag_log::log_diag("window_material", "apply_failed");
            return Err(ErrorPayload {
                code: "WINDOW_MATERIAL_UNSUPPORTED",
                message: "Este Windows no admite ese cristal (hace falta Windows 11);                           se mantiene el fondo sólido."
                    .into(),
            });
        }
        let margin = if solid { 0 } else { -1 };
        let margins = DwmMargins {
            cx_left_width: margin,
            cx_right_width: margin,
            cy_top_height: margin,
            cy_bottom_height: margin,
        };
        // SAFETY: márgenes válidos durante la llamada.
        let extend_hr = unsafe { DwmExtendFrameIntoClientArea(hwnd_ptr, &margins) };
        if extend_hr < 0 && !solid {
            gestiarh_core::diag_log::log_diag("window_material", "extend_failed");
            return Err(ErrorPayload {
                code: "WINDOW_MATERIAL_UNSUPPORTED",
                message: "Windows no dejó extender el cristal a toda la ventana;                           se mantiene el fondo sólido."
                    .into(),
            });
        }
        Ok(label.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = (window, backdrop);
        if solid {
            Ok(label.to_string())
        } else {
            Err(ErrorPayload {
                code: "WINDOW_MATERIAL_UNSUPPORTED",
                message: "El cristal de ventana solo está disponible en Windows.".into(),
            })
        }
    }
}

#[tauri::command]
fn cmd_cancel_excel_task(
    state: State<'_, AppState>,
    job_id: Option<String>,
    token: Option<String>,
) -> Result<(), ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    if let Ok(map) = state.excel_jobs.lock() {
        match job_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            // Cancelar solo el trabajo indicado.
            Some(id) => {
                if let Some(flag) = map.get(id) {
                    flag.store(true, Ordering::Relaxed);
                }
            }
            // Sin id (frontend anterior): cancelar todo lo que esté en curso.
            None => {
                for flag in map.values() {
                    flag.store(true, Ordering::Relaxed);
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn cmd_preview_excel(
    state: State<'_, AppState>,
    file_path: String,
    token: Option<String>,
) -> Result<Vec<SheetPreview>, ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        require_admin(&actor).map_err(map_err)?;
        drop(conn);
        let path = validate_file_path(&file_path, true, &["xlsx", "xlsm"])?;
        preview_xlsx(&path).map_err(map_err)
    })
    .await
    .map_err(join_err)?
}

#[tauri::command]
async fn cmd_analyze_excel(
    state: State<'_, AppState>,
    file_path: String,
    overrides_by_sheet: Option<BTreeMap<String, BTreeMap<String, String>>>,
    target_periods_by_sheet: Option<BTreeMap<String, String>>,
    job_id: Option<String>,
    token: Option<String>,
) -> Result<Vec<ExcelSheetAnalysis>, ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    let jobs = Arc::clone(&state.excel_jobs);
    let (job_id, cancel) = register_excel_job(&jobs, job_id);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        require_admin(&actor).map_err(map_err)?;
        let path = validate_file_path(&file_path, true, &["xlsx", "xlsm"])?;
        analyze_xlsx_with_db_cancelable(
            &conn,
            &path,
            overrides_by_sheet.as_ref(),
            target_periods_by_sheet.as_ref(),
            Some(&cancel),
        )
        .map_err(map_err)
    })
    .await
    .map_err(join_err)?;
    finish_excel_job(&jobs, &job_id);
    result
}

#[tauri::command]
async fn cmd_import_excel(
    state: State<'_, AppState>,
    file_path: String,
    mappings: Vec<ImportSheetMapping>,
    token: Option<String>,
) -> Result<Vec<ImportSummary>, ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        let path = validate_file_path(&file_path, true, &["xlsx", "xlsm"])?;
        import_sheets_from_xlsx(&mut conn, &db_path, &actor, &path, mappings).map_err(map_err)
    })
    .await
    .map_err(join_err)?
}

#[tauri::command]
async fn cmd_import_excel_with_options(
    state: State<'_, AppState>,
    file_path: String,
    mappings: Vec<ImportSheetMapping>,
    options: ImportExecutionOptions,
    job_id: Option<String>,
    token: Option<String>,
) -> Result<Vec<ImportSummary>, ErrorPayload> {
    let sha = options
        .expected_file_sha256
        .as_deref()
        .map(str::trim)
        .unwrap_or("");
    if sha.is_empty() {
        return Err(ErrorPayload {
            code: "VALIDATION",
            message: "Falta la huella de verificación del archivo Excel. \
                      Vuelva a analizar el libro antes de importar."
                .into(),
        });
    }
    let conn_arc = Arc::clone(&state.conn);
    let db_path = state.db_path.clone();
    let jobs = Arc::clone(&state.excel_jobs);
    let (job_id, cancel) = register_excel_job(&jobs, job_id);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        let path = validate_file_path(&file_path, true, &["xlsx", "xlsm"])?;
        import_workbook_with_options_cancelable(
            &mut conn,
            &db_path,
            &actor,
            &path,
            mappings,
            options,
            Some(&cancel),
        )
        .map_err(map_err)
    })
    .await
    .map_err(join_err)?;
    finish_excel_job(&jobs, &job_id);
    result
}

#[tauri::command]
fn cmd_resequence_card_ids(
    state: State<'_, AppState>,
    year: i32,
    token: Option<String>,
) -> Result<usize, ErrorPayload> {
    let mut conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    resequence_card_ids_for_year(&mut conn, &actor, year).map_err(map_err)
}

#[tauri::command]
fn cmd_list_approved_positions(
    state: State<'_, AppState>,
    year: i32,
    token: Option<String>,
) -> Result<Vec<ApprovedPosition>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    list_approved_positions(&conn, year).map_err(map_err)
}

#[tauri::command]
fn cmd_save_approved_position(
    state: State<'_, AppState>,
    item: ApprovedPosition,
    token: Option<String>,
) -> Result<Vec<ApprovedPosition>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_approved_position(&conn, &actor, item).map_err(map_err)
}

#[tauri::command]
fn cmd_delete_approved_position(
    state: State<'_, AppState>,
    id: String,
    year: i32,
    token: Option<String>,
) -> Result<Vec<ApprovedPosition>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    delete_approved_position(&conn, &actor, &id, year).map_err(map_err)
}

#[tauri::command]
fn cmd_get_approved_positions_overview(
    state: State<'_, AppState>,
    year: i32,
    month_id: Option<String>,
    token: Option<String>,
) -> Result<ApprovedPositionsOverview, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    get_approved_positions_overview(&conn, year, month_id.as_deref()).map_err(map_err)
}

#[tauri::command]
fn cmd_get_window_state(
    state: State<'_, AppState>,
) -> Result<Option<WindowStateConfig>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    get_window_state(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_save_window_state(
    state: State<'_, AppState>,
    window_state: WindowStateConfig,
) -> Result<(), ErrorPayload> {
    let conn = lock_conn(&state)?;
    if let Ok(mut guard) = state.window_bounds.lock() {
        *guard = window_state.clone();
    }
    save_window_state(&conn, &window_state).map_err(map_err)
}

#[tauri::command]
async fn cmd_export_excel(
    state: State<'_, AppState>,
    output_path: String,
    scope: ExportScope,
    column_formats: Option<BTreeMap<String, ColumnTextFormat>>,
    token: Option<String>,
) -> Result<usize, ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        let path = validate_file_path(&output_path, false, &["xlsx"])?;
        export_workbook_from_db(
            &conn,
            &actor,
            &path,
            scope,
            &column_formats.unwrap_or_default(),
        )
        .map_err(map_err)
    })
    .await
    .map_err(join_err)?
}

const MAX_EXPORT_PNG_BYTES: usize = 10 * 1024 * 1024;

#[tauri::command]
async fn cmd_save_worker_card_png(
    state: State<'_, AppState>,
    output_path: String,
    bytes: Vec<u8>,
    token: Option<String>,
) -> Result<(), ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock_conn_arc(&conn_arc)?;
        let _actor = require_session(&conn, token)?;
        drop(conn);
        let path = validate_file_path(&output_path, false, &["png"])?;
        if bytes.is_empty() || bytes.len() > MAX_EXPORT_PNG_BYTES {
            return Err(ErrorPayload {
                code: "VALIDATION",
                message: "La imagen PNG del carnet está vacía o supera el límite de 10 MB.".into(),
            });
        }
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err(ErrorPayload {
                code: "VALIDATION",
                message: "El contenido generado no corresponde a una imagen PNG válida.".into(),
            });
        }
        let tmp = path.with_extension(format!("png.{}.tmp", Uuid::new_v4()));
        fs::write(&tmp, &bytes).map_err(|e| ErrorPayload {
            code: "IO_ERROR",
            message: format!("No se pudo escribir el carnet PNG: {e}"),
        })?;
        fs::rename(&tmp, &path).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            ErrorPayload {
                code: "IO_ERROR",
                message: format!("No se pudo guardar el carnet PNG en destino: {e}"),
            }
        })
    })
    .await
    .map_err(join_err)?
}

// El generador PDF con codificación WinAnsi vive en `gestiarh_core::pdf::build_report_pdf`.

/// Petición de informe PDF: agrupa los datos del informe en un solo
/// parámetro del comando (el token de sesión viaja aparte).
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReportPdfRequest {
    output_path: String,
    institution: String,
    title: String,
    subtitle: String,
    lines: Vec<String>,
    orientation: Option<String>,
}

#[tauri::command]
async fn cmd_generate_report_pdf(
    state: State<'_, AppState>,
    request: ReportPdfRequest,
    token: Option<String>,
) -> Result<(), ErrorPayload> {
    let ReportPdfRequest {
        output_path,
        institution,
        title,
        subtitle,
        lines,
        orientation,
    } = request;
    let conn_arc = Arc::clone(&state.conn);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        if actor.role != Role::Admin && !actor.can_export {
            return Err(ErrorPayload {
                code: "FORBIDDEN",
                message:
                    "No tiene permiso para exportar informes. Pida al administrador que lo active."
                        .into(),
            });
        }
        drop(conn);
        let path = validate_file_path(&output_path, false, &["pdf"])?;
        let bytes = build_report_pdf(
            &institution,
            &title,
            &subtitle,
            &lines,
            PdfOrientation::from_frontend(orientation.as_deref()),
        );
        let tmp = path.with_extension(format!("pdf.{}.tmp", Uuid::new_v4()));
        fs::write(&tmp, &bytes).map_err(|e| ErrorPayload {
            code: "IO_ERROR",
            message: format!("No se pudo escribir el informe PDF: {e}"),
        })?;
        fs::rename(&tmp, &path).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            ErrorPayload {
                code: "IO_ERROR",
                message: format!("No se pudo guardar el informe PDF: {e}"),
            }
        })
    })
    .await
    .map_err(join_err)?
}

#[tauri::command]
fn cmd_list_notifications(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<UserNotification>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    list_user_notifications(&conn, &actor).map_err(map_err)
}

#[tauri::command]
fn cmd_push_notification(
    state: State<'_, AppState>,
    intent: String,
    title: String,
    body: String,
    token: Option<String>,
) -> Result<Vec<UserNotification>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    push_user_notification(&conn, &actor, &intent, &title, &body).map_err(map_err)
}

#[tauri::command]
fn cmd_mark_notification_read(
    state: State<'_, AppState>,
    notification_id: String,
    token: Option<String>,
) -> Result<Vec<UserNotification>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    mark_user_notification_read(&conn, &actor, &notification_id).map_err(map_err)
}

#[tauri::command]
fn cmd_mark_all_notifications_read(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<UserNotification>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    mark_all_user_notifications_read(&conn, &actor).map_err(map_err)
}

#[tauri::command]
fn cmd_clear_notifications(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<UserNotification>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    clear_user_notifications(&conn, &actor).map_err(map_err)
}

#[tauri::command]
fn cmd_list_vacaciones(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<VacationRecord>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    list_vacaciones(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_save_vacacion(
    state: State<'_, AppState>,
    item: VacationRecord,
    token: Option<String>,
) -> Result<Vec<VacationRecord>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_vacacion(&conn, &actor, item).map_err(map_err)
}

#[tauri::command]
fn cmd_delete_vacacion(
    state: State<'_, AppState>,
    id: String,
    token: Option<String>,
) -> Result<Vec<VacationRecord>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    delete_vacacion(&conn, &actor, &id).map_err(map_err)
}

#[tauri::command]
fn cmd_list_vacacion_planes(
    state: State<'_, AppState>,
    year: Option<i64>,
    token: Option<String>,
) -> Result<Vec<VacationPlan>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    list_vacacion_planes(&conn, year).map_err(map_err)
}

#[tauri::command]
fn cmd_save_vacacion_plan(
    state: State<'_, AppState>,
    plan: VacationPlan,
    token: Option<String>,
) -> Result<Vec<VacationPlan>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_vacacion_plan(&conn, &actor, plan).map_err(map_err)
}

#[tauri::command]
fn cmd_delete_vacacion_plan(
    state: State<'_, AppState>,
    id: String,
    year: Option<i64>,
    token: Option<String>,
) -> Result<Vec<VacationPlan>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    delete_vacacion_plan(&conn, &actor, &id, year).map_err(map_err)
}

#[tauri::command]
fn cmd_get_catalog_usage(
    state: State<'_, AppState>,
    id: String,
    token: Option<String>,
) -> Result<CatalogUsage, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    get_catalog_usage(&conn, &id).map_err(map_err)
}

#[tauri::command]
fn cmd_list_worker_extra_profiles(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<WorkerExtraProfile>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    list_worker_extra_profiles(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_save_worker_extra_profile(
    state: State<'_, AppState>,
    profile: WorkerExtraProfile,
    token: Option<String>,
) -> Result<Vec<WorkerExtraProfile>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_worker_extra_profile(&conn, &actor, profile).map_err(map_err)
}

#[tauri::command]
fn cmd_list_report_templates(
    state: State<'_, AppState>,
    token: Option<String>,
) -> Result<Vec<ReportTemplate>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let _actor = require_session(&conn, token)?;
    list_report_templates(&conn).map_err(map_err)
}

#[tauri::command]
fn cmd_save_report_template(
    state: State<'_, AppState>,
    item: ReportTemplate,
    token: Option<String>,
) -> Result<Vec<ReportTemplate>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    save_report_template(&conn, &actor, item).map_err(map_err)
}

#[tauri::command]
fn cmd_delete_report_template(
    state: State<'_, AppState>,
    id: String,
    token: Option<String>,
) -> Result<Vec<ReportTemplate>, ErrorPayload> {
    let conn = lock_conn(&state)?;
    let actor = require_session(&conn, token)?;
    delete_report_template(&conn, &actor, &id).map_err(map_err)
}

#[tauri::command]
async fn cmd_restore_backup(
    state: State<'_, AppState>,
    backup_path: String,
    expected_sha256: Option<String>,
    typed_confirmation: String,
    admin_password: String,
    token: Option<String>,
) -> Result<RestoreBackupResult, ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        require_admin(&actor).map_err(map_err)?;
        if typed_confirmation.trim() != "RESTAURAR RESPALDO" {
            return Err(ErrorPayload {
                code: "VALIDATION",
                message: "Escriba exactamente 'RESTAURAR RESPALDO' para confirmar.".into(),
            });
        }
        verify_admin_password(&conn, &actor, &admin_password, "RESTAURAR RESPALDO")
            .map_err(map_err)?;
        let path = validate_file_path(&backup_path, true, &["sqlite", "db"])?;
        let expected = expected_sha256.as_deref();
        let res = restore_verified_backup(&mut conn, &db_path, &path, expected).map_err(map_err)?;
        let detail = format!(
            "Restaurado respaldo '{}' (previo: '{}', {} sesiones revocadas).",
            res.restored_from_path, res.safety_backup.path, res.revoked_sessions
        );
        record_auth_audit_best_effort(
            &conn,
            "backup_restore",
            &actor.username,
            Some(&actor.id),
            true,
            &detail,
        );
        Ok(res)
    })
    .await
    .map_err(join_err)?
}

#[tauri::command]
async fn cmd_danger_reset_database(
    state: State<'_, AppState>,
    typed_confirmation: String,
    admin_password: String,
    token: Option<String>,
) -> Result<BackupInfo, ErrorPayload> {
    let conn_arc = Arc::clone(&state.conn);
    let db_path = state.db_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut conn = lock_conn_arc(&conn_arc)?;
        let actor = require_session(&conn, token)?;
        reset_database_with_backup(
            &mut conn,
            &db_path,
            &actor,
            &typed_confirmation,
            &admin_password,
        )
        .map_err(map_err)
    })
    .await
    .map_err(join_err)?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let db_path = default_db_path().expect("No se pudo inicializar ruta en %LOCALAPPDATA%");
    let conn = open_database(&db_path).expect("No se pudo abrir base SQLite");
    let initial_bounds = get_window_state(&conn)
        .ok()
        .flatten()
        .unwrap_or(WindowStateConfig {
            width: 1366,
            height: 768,
            x: None,
            y: None,
            maximized: true,
        });

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            db_path,
            conn: Arc::new(Mutex::new(conn)),
            window_bounds: Mutex::new(initial_bounds),
            excel_jobs: Arc::new(Mutex::new(HashMap::new())),
        })
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                let state = app.state::<AppState>();
                let mut bounds_opt = None;
                if let Ok(b) = state.window_bounds.lock() {
                    bounds_opt = Some(b.clone());
                }
                if let Some(bounds) = bounds_opt {
                    if bounds.maximized {
                        let _ = win.maximize();
                    } else {
                        let _ = win.unmaximize();
                        let w = bounds.width.max(1024);
                        let h = bounds.height.max(640);
                        let _ = win.set_size(Size::Physical(PhysicalSize {
                            width: w,
                            height: h,
                        }));
                        if let (Some(x), Some(y)) = (bounds.x, bounds.y) {
                            let _ = win.set_position(Position::Physical(PhysicalPosition { x, y }));
                        }
                    }
                }
                let _ = win.show();
                let _ = win.set_focus();
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            let state = window.state::<AppState>();
            match event {
                WindowEvent::Resized(size) => {
                    let is_max = window.is_maximized().unwrap_or(false);
                    if let Ok(mut bounds) = state.window_bounds.lock() {
                        bounds.maximized = is_max;
                        if !is_max && size.width >= 600 && size.height >= 400 {
                            bounds.width = size.width;
                            bounds.height = size.height;
                        }
                    }
                }
                WindowEvent::Moved(pos) => {
                    if window.is_maximized().unwrap_or(false) {
                        return;
                    }
                    if let Ok(mut bounds) = state.window_bounds.lock() {
                        bounds.x = Some(pos.x);
                        bounds.y = Some(pos.y);
                    }
                }
                WindowEvent::CloseRequested { .. } => {
                    let is_max = window.is_maximized().unwrap_or(false);
                    let snapshot = state.window_bounds.lock().ok().map(|mut b| {
                        b.maximized = is_max;
                        b.clone()
                    });
                    if let (Some(cfg), Ok(conn)) = (snapshot, state.conn.lock()) {
                        if let Err(err) = save_window_state(&conn, &cfg) {
                            gestiarh_core::diag_log::log_diag("window_state_save", err.code());
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            check_first_run,
            cmd_bootstrap_admin,
            cmd_login,
            cmd_validate_session,
            cmd_logout,
            cmd_change_password,
            cmd_recover_password,
            cmd_list_users,
            cmd_save_user,
            cmd_admin_reset_user_password,
            cmd_delete_user,
            cmd_list_login_profiles,
            cmd_update_own_avatar,
            cmd_get_system_ui_settings,
            cmd_save_system_ui_settings,
            cmd_list_auth_audit,
            cmd_list_months,
            cmd_create_month,
            cmd_copy_month,
            cmd_set_month_closed,
            cmd_delete_month,
            cmd_clear_month,
            cmd_list_workers,
            cmd_save_worker,
            cmd_delete_workers,
            cmd_bulk_reclassify_workers,
            cmd_resequence_card_ids,
            cmd_get_schema,
            cmd_save_schema_column,
            cmd_delete_schema_column,
            cmd_get_catalogs,
            cmd_save_catalog_item,
            cmd_delete_catalog_item,
            cmd_get_catalog_usage,
            cmd_list_approved_positions,
            cmd_save_approved_position,
            cmd_delete_approved_position,
            cmd_get_approved_positions_overview,
            cmd_get_salary_scales,
            cmd_save_salary_scale,
            cmd_recalculate_open_scales,
            cmd_get_audit_items,
            cmd_update_audit_status,
            cmd_get_dashboard_widgets,
            cmd_save_dashboard_widgets,
            cmd_get_dashboard_summary,
            cmd_compare_months,
            cmd_list_backups,
            cmd_create_backup,
            cmd_create_backup_to,
            cmd_set_window_material,
            cmd_restore_backup,
            cmd_preview_excel,
            cmd_analyze_excel,
            cmd_import_excel,
            cmd_import_excel_with_options,
            cmd_cancel_excel_task,
            cmd_export_excel,
            cmd_save_worker_card_png,
            cmd_generate_report_pdf,
            cmd_list_notifications,
            cmd_push_notification,
            cmd_mark_notification_read,
            cmd_mark_all_notifications_read,
            cmd_clear_notifications,
            cmd_list_vacaciones,
            cmd_save_vacacion,
            cmd_delete_vacacion,
            cmd_list_vacacion_planes,
            cmd_save_vacacion_plan,
            cmd_delete_vacacion_plan,
            cmd_list_worker_extra_profiles,
            cmd_save_worker_extra_profile,
            cmd_get_work_history_summary,
            cmd_save_work_history_period,
            cmd_delete_work_history_period,
            cmd_list_report_templates,
            cmd_save_report_template,
            cmd_delete_report_template,
            cmd_get_window_state,
            cmd_save_window_state,
            cmd_danger_reset_database
        ])
        .run(tauri::generate_context!())
        .expect("Error ejecutando GestiaRH");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_file_path_canonicalizes_existing_and_new_files() {
        let dir = std::env::temp_dir().join(format!("gestiarh-validate-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("libro.xlsx");
        fs::write(&file, b"x").unwrap();
        let got = validate_file_path(&file.to_string_lossy(), true, &["xlsx"]).unwrap();
        assert_eq!(got, fs::canonicalize(&file).unwrap());
        let new_file = dir.join("salida.xlsx");
        let got = validate_file_path(&new_file.to_string_lossy(), false, &["xlsx"]).unwrap();
        assert_eq!(got, fs::canonicalize(&dir).unwrap().join("salida.xlsx"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validate_file_path_in_rejects_outside_allowed_base() {
        let dir = std::env::temp_dir().join(format!("gestiarh-base-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("libro.xlsx");
        fs::write(&file, b"x").unwrap();
        let inside = validate_file_path_in(&file.to_string_lossy(), true, &["xlsx"], Some(&dir));
        assert!(inside.is_ok());
        let other = std::env::temp_dir();
        let outside = validate_file_path_in(&file.to_string_lossy(), true, &["xlsx"], Some(&other));
        // temp_dir es padre de dir: sigue dentro. Base ajena = la propia carpeta hermana.
        let sibling = dir.with_extension("otra");
        let rejected =
            validate_file_path_in(&file.to_string_lossy(), true, &["xlsx"], Some(&sibling));
        assert!(outside.is_ok());
        assert!(rejected.is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn excel_jobs_are_independent_per_job_id() {
        let jobs: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let (id_a, flag_a) = register_excel_job(&jobs, Some("a".into()));
        let (id_b, flag_b) = register_excel_job(&jobs, Some("b".into()));
        jobs.lock().unwrap()["a"].store(true, Ordering::Relaxed);
        assert!(flag_a.load(Ordering::Relaxed));
        assert!(!flag_b.load(Ordering::Relaxed));
        finish_excel_job(&jobs, &id_a);
        assert!(!jobs.lock().unwrap().contains_key("a"));
        finish_excel_job(&jobs, &id_b);
        assert!(jobs.lock().unwrap().is_empty());
    }
}
