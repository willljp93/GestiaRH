use calamine::Data;
use chrono::NaiveDate;
use rusqlite::{params, Connection};
use std::collections::BTreeMap;
use std::fs;
use uuid::Uuid;

use crate::audit::{
    audit_month_workers, compute_res17_antiguedad_cents, compute_work_history_summary_as_of,
    list_audit_items, save_audit_items, update_audit_status,
};
use crate::auth::{
    admin_reset_user_password, admin_save_user, bootstrap_admin, change_password,
    clear_user_notifications, get_system_ui_settings, list_auth_audit_logs, list_login_profiles,
    list_user_notifications, login_session, logout_session, mark_all_user_notifications_read,
    mark_user_notification_read, needs_first_run_setup, push_user_notification, require_admin,
    require_can_export, require_password_changed, reset_password_with_recovery_code,
    save_system_ui_settings, update_own_avatar, validate_session, verify_admin_password,
};
use crate::ci::{normalize_grupo, validate_period, Ci11};
use crate::db::{
    create_backup_kind, create_verified_backup, gestiarh_backup_file_name, gestiarh_db_path_from,
    list_backups, open_database, restore_verified_backup, run_migrations, sha256_hex,
    verify_backup_file, CURRENT_SCHEMA_VERSION,
};
use crate::error::RhError;
use crate::excel::{
    analyze_xlsx_with_db, classify_separator, export_workbook_from_db, import_sheets_from_xlsx,
    import_workbook_with_options, parse_sheet_rows, parse_sheet_rows_with_overrides, preview_xlsx,
    validate_column_overrides, validate_excel_file_size, validate_excel_sheet_count,
    validate_excel_sheet_dimensions, SeparatorKind, MAX_EXCEL_COLS, MAX_EXCEL_ROWS,
    MAX_EXCEL_SHEETS,
};
use crate::models::{
    AdminUserSaveInput, ApprovedPosition, AuditItem, AuditSeverity, AuditStatus, CatalogItem,
    DashboardFilter, DashboardWidget, ExportScope, FieldType, ImportExecutionOptions,
    ImportSheetMapping, Role, SalaryScale, SchemaColumn, SystemUiSettings, WindowStateConfig,
    WorkHistoryPeriod, WorkerQuery, WorkerRecord, ESTAMENTOS,
};
use crate::money::MoneyCents;
use crate::service::{
    apply_salary_scales_to_open_months, clear_month_with_backup, compare_months,
    compute_dashboard_summary, copy_month, create_empty_month, delete_catalog_item,
    delete_month_with_backup, delete_schema_column, delete_work_history_period, delete_workers,
    get_approved_positions_overview, get_catalogs, get_salary_scales, get_schema, get_window_state,
    get_work_history_summary, list_workers_paginated, load_month_workers, parse_worker_fields_json,
    resequence_card_ids_for_year, reset_database_with_backup, save_approved_position,
    save_catalog_item, save_dashboard_widgets, save_salary_scale, save_schema_column,
    save_window_state, save_work_history_period, save_worker, set_month_closed,
};
use rust_xlsxwriter::Workbook;

/// `plaza` histórico del helper: «Plantilla» = área Médicos sin situación;
/// cualquier otro valor = pluriempleo en otra área (Servicios), como exige
/// la unicidad CI+área. «Plantilla» como situación se normaliza a vacío.
fn sample_worker(id: &str, month_id: &str, ci: &str, plaza: &str, vinculo: &str) -> WorkerRecord {
    let mut fields = BTreeMap::new();
    fields.insert("sal_escala".into(), serde_json::json!(450_000));
    fields.insert("sium".into(), serde_json::json!(35_000));
    WorkerRecord {
        id: id.into(),
        month_id: month_id.into(),
        row_order: 1,
        id_tarjeta: None,
        estamento: if plaza == "Plantilla" {
            "Médicos".into()
        } else {
            "Servicios".into()
        },
        nombre: "Trabajador Prueba Ficticia".into(),
        categoria: "T".into(),
        grupo: "XV".into(),
        ci: ci.into(),
        cargo: "Médico Especialista I Grado".into(),
        vinculo: if vinculo == "Plantilla" {
            String::new()
        } else {
            vinculo.into()
        },
        plaza_ocupada: true,
        en_mision: vinculo == "Misión",
        es_cuadro: false,
        excel_total_cents: Some(MoneyCents(485_000)),
        fields,
        calculated_total_cents: MoneyCents(485_000),
        direccion: String::new(),
        movil_1: String::new(),
        movil_2: String::new(),
        telefono_fijo: String::new(),
        photo_data: None,
        updated_at: String::new(),
    }
}

#[test]
fn cuban_money_parses_thousands_not_decimal() {
    let m = MoneyCents::parse_cuban("4.500").expect("4.500 debe ser cuatro mil quinientos");
    assert_eq!(m.0, 450_000);
    assert_eq!(m.format_cuban(), "4.500,00");

    let m2 = MoneyCents::parse_cuban("4.500,75").unwrap();
    assert_eq!(m2.0, 450_075);

    let m3 = MoneyCents::parse_cuban("1.250.000").unwrap();
    assert_eq!(m3.0, 125_000_000);

    // Inválidos jamás devuelven cero silencioso
    assert!(MoneyCents::parse_cuban("ABC").is_err());
    assert!(MoneyCents::parse_cuban("").is_err());
    assert!(MoneyCents::parse_cuban("12,345").is_err());
}

#[test]
fn ci11_preserves_leading_zeros_and_normalizes_excel_numeric() {
    let ci = Ci11::parse("00120545678").unwrap();
    assert_eq!(ci.as_str(), "00120545678");

    let from_excel = Ci11::from_excel_numeric(1205456789.0).unwrap();
    assert_eq!(from_excel.as_str(), "01205456789");

    assert!(Ci11::parse("12345").is_err());
    assert!(Ci11::parse("8501011234A").is_err());
}

#[test]
fn group_normalizer_flags_x1_and_x() {
    let (norm, warn) = normalize_grupo("X1");
    assert_eq!(norm, "XI");
    assert!(warn.is_some());

    let (norm2, warn2) = normalize_grupo("x");
    assert_eq!(norm2, "X");
    assert!(warn2.is_none());

    let (ok, none) = normalize_grupo("XV");
    assert_eq!(ok, "XV");
    assert!(none.is_none());
}

#[test]
fn separator_rows_never_become_workers() {
    let sep = classify_separator("MEDICOS (42)", "", "", "", "");
    assert_eq!(sep, Some(SeparatorKind::Estamento("Médicos".to_string())));

    let sub = classify_separator("PLURIEMPLEO", "", "", "", "");
    assert_eq!(sub, Some(SeparatorKind::Vinculo("Pluriempleo".to_string())));

    let lead = classify_separator("12\u{00a0}Médicos", "", "", "", "");
    assert_eq!(lead, Some(SeparatorKind::Estamento("Médicos".to_string())));

    let cd = classify_separator("3 Contrato  Determinado", "", "", "", "");
    let expected_cd = SeparatorKind::Vinculo("Contrato Determinado".to_string());
    assert_eq!(cd, Some(expected_cd));

    let total = classify_separator("TOTAL MÉDICOS", "", "", "", "");
    assert_eq!(total, Some(SeparatorKind::Ignore));

    let rows = vec![
        vec![Data::String("TITULO".into())],
        vec![Data::String("ENCABEZADO".into())],
        vec![Data::String("MÉDICOS (1)".into())],
        vec![
            Data::String("Ana Pérez Ficticia".into()),
            Data::String("T".into()),
            Data::String("X1".into()),
            Data::Float(90010112345.0),
            Data::String("Médico Especialista".into()),
            Data::Int(5000), // F: Sal Escala
            Data::Int(8),    // G: Antig. años (oculta, no suma)
            Data::Int(400),  // H: Antigüedad
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Int(100), // O: SIUM (oculta, SÍ suma)
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Empty,
            Data::Int(5000), // Z: total Excel intencionalmente descuadrado (calculado = 5500)
        ],
    ];

    let parsed = parse_sheet_rows("m-test", &rows);
    assert_eq!(parsed.separators_skipped, 1);
    assert_eq!(parsed.workers.len(), 1);
    assert_eq!(parsed.workers[0].estamento, "Médicos");
    assert_eq!(parsed.workers[0].calculated_total_cents.0, 550_000);
    assert!(parsed
        .audit_items
        .iter()
        .any(|a| a.kind == "total_mismatch"));
    assert!(parsed
        .audit_items
        .iter()
        .any(|a| a.kind == "group_normalized"));
}

#[test]
fn auth_bootstrap_session_change_recovery_and_rbac() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();

    assert!(needs_first_run_setup(&conn).unwrap());
    let boot =
        bootstrap_admin(&mut conn, "admin_test", "Administrador", "ClaveSegura2025").unwrap();
    assert!(!needs_first_run_setup(&conn).unwrap());

    let admin = boot.session.user.clone();
    assert_eq!(admin.role, Role::Admin);
    assert!(!admin.must_change_password);
    assert_eq!(boot.recovery_code.len(), 23);
    assert_eq!(boot.recovery_code.matches('-').count(), 3);
    assert!(require_admin(&admin).is_ok());

    // Segunda llamada a bootstrap queda bloqueada
    let dup_boot = bootstrap_admin(&mut conn, "otro", "Otro", "ClaveSegura2025");
    assert!(dup_boot.is_err());

    // Dos sesiones activas: cambiar clave debe invalidar la otra sesión y devolver nuevo código
    let s2 = login_session(&conn, "admin_test", "ClaveSegura2025").unwrap();
    assert!(validate_session(&conn, &boot.session.token).is_ok());
    assert!(validate_session(&conn, &s2.token).is_ok());

    let bad_pw = change_password(&mut conn, &s2.token, "ClaveIncorrecta", "NuevaClave2026!");
    assert!(bad_pw.is_err());
    let changed =
        change_password(&mut conn, &s2.token, "ClaveSegura2025", "NuevaClave2026!").unwrap();
    assert!(validate_session(&conn, &s2.token).is_ok());
    assert!(validate_session(&conn, &boot.session.token).is_err());

    // Usar el código regenerado funciona una vez y devuelve uno nuevo
    let rec1 = &changed.new_recovery_code;
    let reset1 =
        reset_password_with_recovery_code(&mut conn, "admin_test", rec1, "FinalClave2027!")
            .unwrap();
    assert_ne!(reset1.new_recovery_code, changed.new_recovery_code);

    // Reutilizar el código anterior falla (un solo uso)
    let reused = reset_password_with_recovery_code(&mut conn, "admin_test", rec1, "OtraClave9999");
    assert!(reused.is_err());

    // El nuevo código regenerado sí funciona en el siguiente uso
    let rec2 = &reset1.new_recovery_code;
    reset_password_with_recovery_code(&mut conn, "admin_test", rec2, "ClaveFinal2028!").unwrap();
    let logged = login_session(&conn, "admin_test", "ClaveFinal2028!").unwrap();

    // Logout invalida el token de inmediato
    logout_session(&conn, &logged.token).unwrap();
    assert!(validate_session(&conn, &logged.token).is_err());

    // Crear usuario deshabilitado impide entrar
    let created_reader = admin_save_user(
        &mut conn,
        &admin,
        AdminUserSaveInput {
            id: None,
            username: "lector_off".into(),
            display_name: "Lector Inactivo".into(),
            role: Role::Reader,
            can_export: false,
            active: false,
            initial_password: Some("LectorClave2025".into()),
            avatar_data: None,
        },
    )
    .unwrap();
    assert!(created_reader.recovery_code.is_some());
    let disabled_login = login_session(&conn, "lector_off", "LectorClave2025");
    assert!(disabled_login.is_err());

    // Auditoría de auth sin secretos en texto plano
    let logs = list_auth_audit_logs(&conn, &admin, 30).unwrap();
    assert!(!logs.is_empty());
    for entry in &logs {
        assert!(!entry.detail.contains("ClaveFinal2028!"));
        assert!(!entry.detail.contains(&reset1.new_recovery_code));
    }

    let mut reader = admin;
    reader.role = Role::Reader;
    reader.can_export = false;
    assert!(require_admin(&reader).is_err());
    assert!(require_can_export(&reader).is_err());
    reader.can_export = true;
    assert!(require_can_export(&reader).is_ok());
}

#[test]
fn pluriempleo_same_ci_distinct_areas_and_duplicate_rejection() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let m = create_empty_month(&conn, &admin, "2025-02", "Febrero 2025").unwrap();

    // Mismo CI en dos áreas distintas (sin situación + Pluriempleo) debe permitirse
    let w1 = sample_worker("", &m.month_id, "00120545678", "Plantilla", "Plantilla");
    let saved1 = save_worker(&mut conn, &admin, w1).unwrap();
    assert_eq!(saved1.vinculo, "");
    assert_eq!(saved1.estamento, "Médicos");

    let w2 = sample_worker("", &m.month_id, "00120545678", "Pluriempleo", "Pluriempleo");
    let saved2 = save_worker(&mut conn, &admin, w2).unwrap();
    assert_eq!(saved2.vinculo, "Pluriempleo");
    assert_eq!(saved2.estamento, "Servicios");

    // Duplicado exacto (mismo CI y misma área en el mismo mes) debe rechazarse
    let dup = sample_worker("", &m.month_id, "00120545678", "Pluriempleo", "Pluriempleo");
    let err = save_worker(&mut conn, &admin, dup).unwrap_err();
    assert!(matches!(err, RhError::Conflict(_)));

    // Consulta paginada y totales reales en SQLite
    let page = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: m.month_id.clone(),
            search: Some("00120545678".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(page.total_count, 2);
    assert_eq!(page.filtered_count, 2);
    assert_eq!(page.grand_total_cents.0, 970_000);

    // Dashboard calculado en Rust refleja exactamente la BD
    let summary = compute_dashboard_summary(&conn, &m.month_id, None).unwrap();
    assert_eq!(summary.worker_count, 2);
    let nomina = summary
        .kpis
        .iter()
        .find(|k| k.widget_id == "kpi-nomina")
        .unwrap();
    assert_eq!(nomina.value, 970_000);
    let pluri = summary
        .kpis
        .iter()
        .find(|k| k.widget_id == "kpi-pluri")
        .unwrap();
    assert_eq!(pluri.value, 1);
}

#[test]
fn months_copy_close_scales_and_delete_cascade() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_test_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("test.sqlite");
    let mut conn = open_database(&db_path).unwrap();

    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    assert!(validate_period("2025-02").is_ok());
    assert!(validate_period("2025-13").is_err());

    let m1 = create_empty_month(&conn, &admin, "2025-01", "Enero 2025").unwrap();
    let w = sample_worker("", &m1.month_id, "90010112345", "Plantilla", "Plantilla");
    let saved_w = save_worker(&mut conn, &admin, w).unwrap();

    let m2 = copy_month(&mut conn, &admin, &m1.month_id, "2025-02", "Febrero 2025").unwrap();
    assert_ne!(m1.month_id, m2.month_id);

    // Cerrar enero protege ediciones, deletes y recálculo de escalas
    set_month_closed(&conn, &admin, &m1.month_id, true).unwrap();
    let del_closed = delete_workers(&mut conn, &admin, &m1.month_id, &[saved_w.id]);
    assert!(del_closed.is_err());

    save_salary_scale(
        &conn,
        &admin,
        SalaryScale {
            grupo: "XV".into(),
            salario_escala_cents: MoneyCents(580_000),
            description: "Actualizado".into(),
            sort_order: 80,
            effective_from: Some("2025-02".into()),
        },
    )
    .unwrap();
    let updated = apply_salary_scales_to_open_months(&mut conn, &admin).unwrap();
    // Solo m2 (abierto y >= 2025-02) debe recalcularse
    assert_eq!(updated, 1);

    // Eliminar m2 crea respaldo verificado y limpia trabajadores sin huérfanos
    let backup = delete_month_with_backup(
        &mut conn,
        &db_path,
        &admin,
        &m2.month_id,
        "ELIMINAR MES",
        "ClaveSegura2025",
    )
    .unwrap();
    assert!(backup.integrity_ok);
    let remaining_m2: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM workers WHERE month_id = ?1",
            [&m2.month_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(remaining_m2, 0);

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn verified_backup_blocks_tampered_copy_and_excel_roundtrip_works() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_x_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("test.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let m = create_empty_month(&conn, &admin, "2025-02", "Febrero 2025").unwrap();
    let w1 = sample_worker("", &m.month_id, "00120545678", "Plantilla", "Plantilla");
    let w2 = sample_worker("", &m.month_id, "00120545678", "Pluriempleo", "Pluriempleo");
    save_worker(&mut conn, &admin, w1).unwrap();
    save_worker(&mut conn, &admin, w2).unwrap();

    // Respaldo verificado real
    let bkp = create_verified_backup(&conn, &db_path).unwrap();
    assert!(bkp.integrity_ok);
    assert!(!list_backups(&conn).unwrap().is_empty());

    // Archivo vacío o corrupto debe fallar verificación de respaldo
    let bad_file = tmp_dir.join("corrupt.sqlite");
    fs::write(&bad_file, b"not a sqlite file").unwrap();
    assert!(matches!(
        verify_backup_file(&conn, &bad_file),
        Err(RhError::BackupFailed(_))
    ));

    // Exportación real .xlsx desde SQLite -> preview_xlsx -> import_sheets_from_xlsx
    let xlsx_path = tmp_dir.join("export_feb.xlsx");
    let exported = export_workbook_from_db(
        &conn,
        &admin,
        &xlsx_path,
        ExportScope::SingleMonth {
            month_id: m.month_id.clone(),
        },
        &std::collections::BTreeMap::new(),
    )
    .unwrap();
    assert_eq!(exported, 2);

    let previews = preview_xlsx(&xlsx_path).unwrap();
    assert_eq!(previews.len(), 1);
    assert_eq!(previews[0].estimated_workers, 2);

    let imported = import_sheets_from_xlsx(
        &mut conn,
        &db_path,
        &admin,
        &xlsx_path,
        vec![ImportSheetMapping {
            sheet_name: previews[0].sheet_name.clone(),
            target_period: "2025-03".into(),
            selected: true,
            replace_existing: false,
            column_overrides: BTreeMap::new(),
        }],
    )
    .unwrap();
    assert_eq!(imported.len(), 1);
    assert_eq!(imported[0].imported_workers, 2);

    let mar_workers = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: imported[0].month_id.clone(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(mar_workers.total_count, 2);
    assert!(mar_workers.items.iter().all(|w| w.ci == "00120545678"));

    // Importar sobre un mes cerrado debe bloquearse
    set_month_closed(&conn, &admin, &imported[0].month_id, true).unwrap();
    let closed_err = import_sheets_from_xlsx(
        &mut conn,
        &db_path,
        &admin,
        &xlsx_path,
        vec![ImportSheetMapping {
            sheet_name: previews[0].sheet_name.clone(),
            target_period: "2025-03".into(),
            selected: true,
            replace_existing: true,
            column_overrides: BTreeMap::new(),
        }],
    )
    .unwrap_err();
    assert!(matches!(closed_err, RhError::MonthClosed(_)));

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn audit_and_comparison_respect_pluriempleo_slots() {
    let w1 = sample_worker("1", "m1", "90010112345", "Plantilla", "Plantilla");
    let w_pluri = sample_worker("2", "m1", "90010112345", "Pluriempleo", "Pluriempleo");

    // Pluriempleo con plaza distinta NO debe disparar duplicate_ci
    let audit_ok = audit_month_workers("m1", &[w1.clone(), w_pluri]);
    assert!(!audit_ok.iter().any(|a| a.kind == "duplicate_ci"));

    // Duplicado en la misma plaza SÍ dispara duplicate_ci
    let mut w_dup = sample_worker("3", "m1", "90010112345", "Plantilla", "Plantilla");
    w_dup.calculated_total_cents = MoneyCents(500_000);
    let audit_bad = audit_month_workers("m1", &[w1.clone(), w_dup.clone()]);
    assert!(audit_bad.iter().any(|a| a.kind == "duplicate_ci"));

    let report = compare_months("m1", "m2", &[w1], &[w_dup]);
    assert_eq!(report.movements.len(), 1);
    assert_eq!(report.movements[0].kind, "cambio");
    assert_eq!(report.movements[0].delta_cents.0, 15_000);
}

#[test]
fn excel_full_roundtrip_all_types_and_pluriempleo() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_rt_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("rt.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let extra_cols = [
        ("f_txt", "Obs Corta", FieldType::Text, 300),
        ("f_long", "Nota Larga", FieldType::LongText, 310),
        ("f_int", "Horas Extra", FieldType::Integer, 320),
        ("f_dec", "Porciento Ajuste", FieldType::DecimalPercent, 330),
        ("f_date", "Fecha Alta", FieldType::Date, 340),
        ("f_bool", "Guardia Activa", FieldType::Boolean, 350),
        ("f_ci2", "CI Tutor", FieldType::Ci11, 360),
        ("f_mon", "Bono Especial", FieldType::Money, 370),
    ];
    for (k, lbl, ft, ord) in extra_cols {
        let mut col = SchemaColumn {
            key: k.into(),
            label: lbl.into(),
            field_type: ft,
            note: String::new(),
            sort_order: ord,
            visible: true,
            sums_to_total: ft == FieldType::Money,
            excel_col: None,
            required: false,
            unique_in_month: false,
            default_value: None,
            catalog_key: None,
            formula: None,
            format: None,
            width: 120,
            editable_by_role: "admin".into(),
            exportable: true,
            locked_base: false,
        };
        if k == "f_date" {
            col.note = "Fecha ingreso".into();
        }
        save_schema_column(&mut conn, &admin, col).unwrap();
    }

    let m = create_empty_month(&conn, &admin, "2025-04", "Abril 2025").unwrap();
    let mut w1 = sample_worker("", &m.month_id, "00120545678", "Plantilla", "Plantilla");
    w1.nombre = "María Ñúñez García".into();
    w1.fields
        .insert("f_txt".into(), serde_json::json!("Área Clínico-Quirúrgica"));
    w1.fields.insert(
        "f_long".into(),
        serde_json::json!("Con guardia de sábado y domingo"),
    );
    w1.fields.insert("f_int".into(), serde_json::json!(14));
    w1.fields.insert("f_dec".into(), serde_json::json!(12.5));
    w1.fields
        .insert("f_date".into(), serde_json::json!("2024-09-15"));
    w1.fields.insert("f_bool".into(), serde_json::json!(true));
    w1.fields
        .insert("f_ci2".into(), serde_json::json!("01020304056"));
    w1.fields.insert("f_mon".into(), serde_json::json!(25_050));
    save_worker(&mut conn, &admin, w1).unwrap();

    let mut w2 = sample_worker(
        "",
        &m.month_id,
        "00120545678",
        "Pluriempleo Noct.",
        "Pluriempleo",
    );
    w2.nombre = "María Ñúñez García".into();
    w2.plaza_ocupada = false;
    w2.en_mision = true;
    w2.fields.insert("f_bool".into(), serde_json::json!(false));
    save_worker(&mut conn, &admin, w2).unwrap();

    let xlsx_path = tmp_dir.join("abril_full.xlsx");
    export_workbook_from_db(
        &conn,
        &admin,
        &xlsx_path,
        ExportScope::SingleMonth {
            month_id: m.month_id.clone(),
        },
        &std::collections::BTreeMap::new(),
    )
    .unwrap();

    let previews = preview_xlsx(&xlsx_path).unwrap();
    let imported = import_sheets_from_xlsx(
        &mut conn,
        &db_path,
        &admin,
        &xlsx_path,
        vec![ImportSheetMapping {
            sheet_name: previews[0].sheet_name.clone(),
            target_period: "2025-05".into(),
            selected: true,
            replace_existing: false,
            column_overrides: BTreeMap::new(),
        }],
    )
    .unwrap();

    let may = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: imported[0].month_id.clone(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(may.total_count, 2);

    let p1 = may.items.iter().find(|w| w.vinculo.is_empty()).unwrap();
    assert_eq!(p1.nombre, "María Ñúñez García");
    assert_eq!(p1.ci, "00120545678");
    assert!(p1.plaza_ocupada);
    assert!(!p1.en_mision);
    assert_eq!(
        p1.fields.get("f_txt").and_then(|v| v.as_str()),
        Some("Área Clínico-Quirúrgica")
    );
    assert_eq!(p1.fields.get("f_int").and_then(|v| v.as_i64()), Some(14));
    assert_eq!(p1.fields.get("f_dec").and_then(|v| v.as_f64()), Some(12.5));
    assert_eq!(
        p1.fields.get("f_date").and_then(|v| v.as_str()),
        Some("2024-09-15")
    );
    assert_eq!(
        p1.fields.get("f_bool").and_then(|v| v.as_bool()),
        Some(true)
    );
    assert_eq!(
        p1.fields.get("f_ci2").and_then(|v| v.as_str()),
        Some("01020304056")
    );
    assert_eq!(
        p1.fields.get("f_mon").and_then(|v| v.as_i64()),
        Some(25_050)
    );
    assert_eq!(p1.calculated_total_cents.0, 510_050);

    let p2 = may
        .items
        .iter()
        .find(|w| w.vinculo == "Pluriempleo")
        .unwrap();
    assert_eq!(p2.ci, "00120545678");
    assert!(!p2.plaza_ocupada);
    assert!(p2.en_mision);
    assert_eq!(
        p2.fields.get("f_bool").and_then(|v| v.as_bool()),
        Some(false)
    );
    assert!(!p2.fields.contains_key("f_date"));

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn must_change_password_blocks_protected_commands_and_revokes_others() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let created = admin_save_user(
        &mut conn,
        &admin,
        AdminUserSaveInput {
            id: None,
            username: "nuevo_adm".into(),
            display_name: "Admin Nuevo".into(),
            role: Role::Admin,
            can_export: true,
            active: true,
            initial_password: None,
            avatar_data: None,
        },
    )
    .unwrap();
    let temp_pwd = created.temporary_password.unwrap();
    let s1 = login_session(&conn, "nuevo_adm", &temp_pwd).unwrap();
    let s2 = login_session(&conn, "nuevo_adm", &temp_pwd).unwrap();
    assert!(s1.user.must_change_password);
    assert!(matches!(
        require_password_changed(&s1.user),
        Err(RhError::MustChangePassword(_))
    ));
    let res = require_admin(&s1.user);
    assert!(matches!(res, Err(RhError::MustChangePassword(_))));

    change_password(&mut conn, &s1.token, &temp_pwd, "NuevaClave2029!").unwrap();
    let refreshed = validate_session(&conn, &s1.token).unwrap();
    assert!(!refreshed.must_change_password);
    assert!(require_admin(&refreshed).is_ok());
    assert!(validate_session(&conn, &s2.token).is_err());

    // Reset admin vuelve a activar must_change_password
    let reset = admin_reset_user_password(&mut conn, &admin, &refreshed.id, None).unwrap();
    let temp2 = reset.temporary_password.unwrap();
    let s3 = login_session(&conn, "nuevo_adm", &temp2).unwrap();
    assert!(s3.user.must_change_password);
}

#[test]
fn full_month_subtotals_and_dashboard_filter_consistency() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let m = create_empty_month(&conn, &admin, "2025-06", "Junio 2025").unwrap();

    for i in 0..12_usize {
        let ci = format!("900101{:05}", i);
        let mut w = sample_worker("", &m.month_id, &ci, "Plantilla", "Plantilla");
        w.nombre = format!("Persona Ficticia {i}");
        w.grupo = if i < 7 { "XV".into() } else { "XII".into() };
        w.estamento = if i < 7 {
            "Médicos".into()
        } else {
            "Técnicos".into()
        };
        save_worker(&mut conn, &admin, w).unwrap();
    }

    let page = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: m.month_id.clone(),
            group_by: Some("grupo".into()),
            page: Some(1),
            page_size: Some(4),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(page.items.len(), 4);
    assert_eq!(page.total_count, 12);
    let xv = page
        .group_summaries
        .iter()
        .find(|g| g.group_key == "XV")
        .unwrap();
    assert_eq!(xv.count, 7);
    assert_eq!(xv.total_cents.0, 7 * 485_000);

    let filter = DashboardFilter {
        grupos: Some(vec!["XV".into()]),
        ..Default::default()
    };
    let dash = compute_dashboard_summary(&conn, &m.month_id, Some(filter)).unwrap();
    assert_eq!(dash.total_worker_count, 12);
    assert_eq!(dash.worker_count, 7);
    let nomina = dash
        .kpis
        .iter()
        .find(|k| k.widget_id == "kpi-nomina")
        .unwrap();
    assert_eq!(nomina.value, 7 * 485_000);
}

#[test]
fn worker_edit_preserves_untouched_fields_and_validates_types() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    save_schema_column(
        &mut conn,
        &admin,
        SchemaColumn {
            key: "f_fecha_eval".into(),
            label: "Fecha Eval".into(),
            field_type: FieldType::Date,
            note: String::new(),
            sort_order: 350,
            visible: true,
            sums_to_total: false,
            excel_col: None,
            required: false,
            unique_in_month: false,
            default_value: None,
            catalog_key: None,
            formula: None,
            format: None,
            width: 120,
            editable_by_role: "admin".into(),
            exportable: true,
            locked_base: false,
        },
    )
    .unwrap();

    let m = create_empty_month(&conn, &admin, "2025-07", "Julio 2025").unwrap();
    let mut w = sample_worker("", &m.month_id, "88020212345", "Plantilla", "Plantilla");
    w.fields
        .insert("f_fecha_eval".into(), serde_json::json!("2025-01-20"));
    w.fields
        .insert("antig_anios".into(), serde_json::json!("11"));
    let saved = save_worker(&mut conn, &admin, w).unwrap();

    // Editar omitiendo f_fecha_eval y antig_anios debe preservarlos
    let mut edited = saved.clone();
    edited.nombre = "Nombre Actualizado".into();
    edited.fields.remove("f_fecha_eval");
    edited.fields.remove("antig_anios");
    let res = save_worker(&mut conn, &admin, edited).unwrap();
    assert_eq!(
        res.fields.get("f_fecha_eval").and_then(|v| v.as_str()),
        Some("2025-01-20")
    );
    assert_eq!(
        res.fields.get("antig_anios").and_then(|v| v.as_str()),
        Some("11")
    );

    // Fecha inválida debe rechazarse
    let mut bad = res.clone();
    bad.fields
        .insert("f_fecha_eval".into(), serde_json::json!("32-13-2025"));
    assert!(matches!(
        save_worker(&mut conn, &admin, bad),
        Err(RhError::Validation(_))
    ));
}

#[test]
fn catalog_delete_in_use_conflicts_and_honest_audit_batch() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let m = create_empty_month(&conn, &admin, "2025-08", "Agosto 2025").unwrap();
    let w = sample_worker("", &m.month_id, "91010112345", "Plantilla", "Plantilla");
    let saved = save_worker(&mut conn, &admin, w).unwrap();

    let cats = get_catalogs(&conn).unwrap();
    let med_cat = cats
        .iter()
        .find(|c| c.catalog_key == "estamentos" && c.label == "Médicos")
        .unwrap();
    assert!(matches!(
        delete_catalog_item(&conn, &admin, &med_cat.id),
        Err(RhError::Conflict(_))
    ));

    // Auditoría honesta: duplicate_ci no se aplica automáticamente; group_normalized sí
    let a_dup = AuditItem {
        id: "aud-dup".into(),
        month_id: m.month_id.clone(),
        worker_id: Some(saved.id.clone()),
        worker_name: saved.nombre.clone(),
        ci: saved.ci.clone(),
        kind: "duplicate_ci".into(),
        severity: AuditSeverity::Error,
        message: "Duplicado".into(),
        field_key: Some("ci".into()),
        current_value: saved.ci.clone(),
        suggested_value: None,
        status: AuditStatus::Open,
        created_at: String::new(),
    };
    let a_grp = AuditItem {
        id: "aud-grp".into(),
        month_id: m.month_id.clone(),
        worker_id: Some(saved.id.clone()),
        worker_name: saved.nombre.clone(),
        ci: saved.ci.clone(),
        kind: "group_normalized".into(),
        severity: AuditSeverity::Warning,
        message: "X1 -> XI".into(),
        field_key: Some("grupo".into()),
        current_value: "X1".into(),
        suggested_value: Some("XI".into()),
        status: AuditStatus::Open,
        created_at: String::new(),
    };
    let tx = conn.transaction().unwrap();
    save_audit_items(&tx, &[a_dup, a_grp]).unwrap();
    tx.commit().unwrap();

    let batch = update_audit_status(
        &mut conn,
        &admin,
        &["aud-dup".into(), "aud-grp".into()],
        AuditStatus::Applied,
    )
    .unwrap();
    assert_eq!(batch.applied_count, 1);
    assert_eq!(batch.not_applied_count, 1);

    // Reaplicar aud-grp ya aplicado debe negarse
    let batch2 =
        update_audit_status(&mut conn, &admin, &["aud-grp".into()], AuditStatus::Applied).unwrap();
    assert_eq!(batch2.applied_count, 0);
    assert_eq!(batch2.not_applied_count, 1);
}

#[test]
fn backup_restore_roundtrip_and_corrupt_rejection() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_rst_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("live.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let boot = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025").unwrap();
    let admin = boot.session.user;

    let m1 = create_empty_month(&conn, &admin, "2025-01", "Enero 2025").unwrap();
    let w1 = sample_worker("", &m1.month_id, "90010112345", "Plantilla", "Plantilla");
    save_worker(&mut conn, &admin, w1).unwrap();
    let bkp = create_verified_backup(&conn, &db_path).unwrap();

    // Añadir un segundo mes después del respaldo
    create_empty_month(&conn, &admin, "2025-02", "Febrero 2025").unwrap();

    // Respaldo corrupto o hash incorrecto debe fallar sin alterar la base viva
    let corrupt = tmp_dir.join("bad.sqlite");
    fs::write(&corrupt, b"corrupto").unwrap();
    assert!(restore_verified_backup(&mut conn, &db_path, &corrupt, None).is_err());
    assert!(restore_verified_backup(
        &mut conn,
        &db_path,
        std::path::Path::new(&bkp.path),
        Some("0000")
    )
    .is_err());
    let count_before: i64 = conn
        .query_row("SELECT COUNT(*) FROM months", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count_before, 2);

    // Restauración válida revierte al estado del respaldo y revoca sesiones
    let res = restore_verified_backup(
        &mut conn,
        &db_path,
        std::path::Path::new(&bkp.path),
        Some(&bkp.sha256),
    )
    .unwrap();
    assert!(res.revoked_sessions >= 1);
    let count_after: i64 = conn
        .query_row("SELECT COUNT(*) FROM months", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count_after, 1);
    assert!(validate_session(&conn, &boot.session.token).is_err());

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn hashed_session_tokens_and_progressive_rate_limit() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let boot = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025").unwrap();
    let stored_hash: String = conn
        .query_row("SELECT token_hash FROM sessions LIMIT 1", [], |r| r.get(0))
        .unwrap();
    assert_ne!(stored_hash, boot.session.token);
    assert_eq!(stored_hash, sha256_hex(boot.session.token.as_bytes()));

    // 5 fallos seguidos activan bloqueo temporal (RATE_LIMITED), nunca permanente
    for _ in 0..5 {
        let _ = login_session(&conn, "root", "ClaveMala!");
    }
    let blocked = login_session(&conn, "root", "ClaveSegura2025").unwrap_err();
    assert!(matches!(blocked, RhError::RateLimited(_)));

    // Expirar bloqueo temporal manualmente y comprobar que la clave correcta vuelve a entrar
    conn.execute(
        "UPDATE auth_rate_limits
         SET locked_until = '2020-01-01T00:00:00+00:00', locked_until_epoch = 1577836800",
        [],
    )
    .unwrap();
    assert!(login_session(&conn, "root", "ClaveSegura2025").is_ok());
}

#[test]
fn auth_sin_enumeracion_epoch_y_rate_limit_fail_closed() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let boot = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025").unwrap();

    // Cuenta inexistente y clave incorrecta: mismo mensaje exacto.
    let no_existe = login_session(&conn, "fantasma", "ClaveMala!").unwrap_err();
    let clave_mala = login_session(&conn, "root", "ClaveMala!").unwrap_err();
    assert_eq!(no_existe.to_string(), clave_mala.to_string());

    // La sesión guarda epoch numérico y expira por él aunque el texto diga
    // otra cosa.
    let epoch: i64 = conn
        .query_row("SELECT expires_at_epoch FROM sessions LIMIT 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert!(epoch > chrono::Utc::now().timestamp());
    conn.execute(
        "UPDATE sessions SET expires_at_epoch = 1577836800,
                             expires_at = '2999-01-01T00:00:00+00:00'",
        [],
    )
    .unwrap();
    assert!(validate_session(&conn, &boot.session.token).is_err());

    // Fail-closed: sin tabla de bloqueos, el acceso se deniega con el
    // error real en vez de dejar pasar el intento.
    conn.execute_batch("DROP TABLE auth_rate_limits;").unwrap();
    let err = login_session(&conn, "root", "ClaveSegura2025").unwrap_err();
    assert!(matches!(err, RhError::Database(_)), "fue: {err}");
}

#[test]
fn copia_elegida_no_borra_destino_si_falla() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_bkp_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("live.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025").unwrap();

    // Destino ocupado por una carpeta: la activación final debe fallar sin
    // borrarla y sin dejar temporales.
    let dest = tmp_dir.join("copia.sqlite");
    fs::create_dir_all(&dest).unwrap();
    fs::write(dest.join("centinela.txt"), b"intacto").unwrap();
    assert!(create_backup_kind(&conn, &db_path, "elegida", Some(&dest), 0).is_err());
    assert_eq!(
        fs::read(dest.join("centinela.txt")).unwrap(),
        b"intacto".to_vec()
    );
    let leftovers: Vec<_> = fs::read_dir(&tmp_dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().contains(".tmp-"))
        .collect();
    assert!(leftovers.is_empty(), "quedaron temporales: {leftovers:?}");

    // Y una copia elegida válida reemplaza el archivo anterior.
    let dest2 = tmp_dir.join("copia2.sqlite");
    fs::write(&dest2, b"viejo").unwrap();
    let info = create_backup_kind(&conn, &db_path, "elegida", Some(&dest2), 0).unwrap();
    assert!(info.integrity_ok);
    assert_ne!(fs::read(&dest2).unwrap(), b"viejo".to_vec());

    drop(conn);
    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn migration_v2_to_v3_hashes_existing_plaintext_tokens() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE schema_migrations (
             version INTEGER PRIMARY KEY,
             description TEXT NOT NULL DEFAULT '',
             applied_at TEXT NOT NULL
         );
         CREATE TABLE users (
             id TEXT PRIMARY KEY,
             username TEXT NOT NULL UNIQUE,
             display_name TEXT NOT NULL,
             password_hash TEXT NOT NULL,
             recovery_code_hash TEXT,
             role TEXT NOT NULL,
             can_export INTEGER NOT NULL DEFAULT 0,
             must_change_password INTEGER NOT NULL DEFAULT 0,
             active INTEGER NOT NULL DEFAULT 1,
             created_at TEXT NOT NULL
         );
         CREATE TABLE sessions (
             token TEXT PRIMARY KEY,
             user_id TEXT NOT NULL,
             created_at TEXT NOT NULL,
             expires_at TEXT NOT NULL,
             revoked_at TEXT
         );
         INSERT INTO schema_migrations VALUES (1, 'v1', '2025-01-01T00:00:00Z');
         INSERT INTO schema_migrations VALUES (2, 'v2', '2025-01-02T00:00:00Z');
         INSERT INTO users VALUES (
             'u1', 'legacy', 'Legacy', 'h', 'r', 'admin', 1, 0, 1, '2025-01-01T00:00:00Z'
         );
         INSERT INTO sessions VALUES (
             'plain_tok_123', 'u1', '2025-01-01T00:00:00Z', '2099-01-01T00:00:00Z', NULL
         );",
    )
    .unwrap();
    run_migrations(&conn).unwrap();
    let migrated_hash: String = conn
        .query_row("SELECT token_hash FROM sessions LIMIT 1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(migrated_hash, sha256_hex(b"plain_tok_123"));
}

#[test]
fn vacant_plazas_empty_ci_and_missing_ci_audit() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let m = create_empty_month(&conn, &admin, "2026-01", "Enero 2026").unwrap();

    // Dos plazas vacantes con CI vacío deben guardarse sin colisión ni error de CI
    let mut v1 = sample_worker("", &m.month_id, "", "Plantilla", "Plantilla");
    v1.nombre = "Vacante".into();
    v1.plaza_ocupada = false;
    let sv1 = save_worker(&mut conn, &admin, v1).unwrap();
    assert!(sv1.ci.is_empty());
    assert!(sv1.id_tarjeta.is_none());

    let mut v2 = sample_worker("", &m.month_id, "", "Plantilla", "Plantilla");
    v2.nombre = "Vacante".into();
    v2.plaza_ocupada = false;
    let sv2 = save_worker(&mut conn, &admin, v2).unwrap();
    assert!(sv2.ci.is_empty());

    // Plaza cubierta sin CI es válida al guardar pero genera hallazgo missing_ci
    let mut sin_ci = sample_worker("", &m.month_id, "", "Plantilla", "Plantilla");
    sin_ci.nombre = "Persona Sin CI".into();
    sin_ci.plaza_ocupada = true;
    let saved_occ = save_worker(&mut conn, &admin, sin_ci).unwrap();

    let audit = audit_month_workers(&m.month_id, &[sv1, sv2, saved_occ]);
    assert_eq!(audit.iter().filter(|a| a.kind == "missing_ci").count(), 1);
    assert!(!audit.iter().any(|a| a.kind == "invalid_ci"));

    let hidden_vac = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: m.month_id.clone(),
            include_vacantes: Some(false),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(hidden_vac.filtered_count, 1);

    let with_vac = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: m.month_id,
            include_vacantes: Some(true),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(with_vac.filtered_count, 3);
}

#[test]
fn card_ids_assigned_per_year_preserved_on_copy_and_resequenced() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let m1 = create_empty_month(&conn, &admin, "2026-01", "Enero 2026").unwrap();

    let w1 = sample_worker("", &m1.month_id, "88010112345", "Plantilla", "Plantilla");
    let sw1 = save_worker(&mut conn, &admin, w1).unwrap();
    assert_eq!(sw1.id_tarjeta, Some(1));

    let mut w2 = sample_worker("", &m1.month_id, "89020254321", "Plantilla", "Plantilla");
    w2.es_cuadro = true;
    let sw2 = save_worker(&mut conn, &admin, w2).unwrap();
    assert_eq!(sw2.id_tarjeta, Some(2));

    // Colisión manual de ID de tarjeta en el mismo mes debe rechazarse
    let mut dup_cid = sw2.clone();
    dup_cid.id_tarjeta = Some(1);
    assert!(matches!(
        save_worker(&mut conn, &admin, dup_cid),
        Err(RhError::Conflict(_))
    ));

    // Copiar mes en el mismo año conserva los IDs de tarjeta
    let m2 = copy_month(&mut conn, &admin, &m1.month_id, "2026-02", "Febrero 2026").unwrap();
    let feb = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: m2.month_id.clone(),
            ..Default::default()
        },
    )
    .unwrap();
    let feb_w1 = feb.items.iter().find(|w| w.ci == "88010112345").unwrap();
    assert_eq!(feb_w1.id_tarjeta, Some(1));

    // Agrupar Cuadros virtualmente como área sin mutar BD
    let cuadro_grouped = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: m2.month_id,
            group_by: Some("estamento_con_cuadros".into()),
            ..Default::default()
        },
    )
    .unwrap();
    let cuadros_grp = cuadro_grouped
        .group_summaries
        .iter()
        .find(|g| g.group_key == "Cuadros")
        .unwrap();
    assert_eq!(cuadros_grp.count, 1);

    let reseq = resequence_card_ids_for_year(&mut conn, &admin, 2026).unwrap();
    assert_eq!(reseq, 4);
}

#[test]
fn cuadros_separator_sets_flag_and_analyze_import_options_work() {
    assert!(!ESTAMENTOS.contains(&"Cuadros"));
    assert_eq!(
        classify_separator("CUADROS (4)", "", "", "", ""),
        Some(SeparatorKind::CuadroSection)
    );

    let tmp_dir = std::env::temp_dir().join(format!("rh_imp_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("imp.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let mut m_src = create_empty_month(&conn, &admin, "2026-03", "Marzo 2026").unwrap();
    let mut w = sample_worker("", &m_src.month_id, "92030312345", "Plantilla", "Plantilla");
    w.es_cuadro = true;
    w.vinculo = "Cert. médico".into();
    w.cargo = "Jefe de Servicio Prueba".into();
    w.estamento = "Área Experimental".into();
    save_worker(&mut conn, &admin, w).unwrap();

    let xlsx_path = tmp_dir.join("marzo_2026.xlsx");
    export_workbook_from_db(
        &conn,
        &admin,
        &xlsx_path,
        ExportScope::SingleMonth {
            month_id: m_src.month_id.clone(),
        },
        &std::collections::BTreeMap::new(),
    )
    .unwrap();

    // Analizar sobre BD limpia detecta áreas/cargos nuevos y diferencia
    m_src = create_empty_month(&conn, &admin, "2026-04", "Abril 2026").unwrap();
    let analysis = analyze_xlsx_with_db(&conn, &xlsx_path, None, None).unwrap();
    assert_eq!(analysis.len(), 1);
    assert_eq!(analysis[0].cuadros_count, 1);
    assert_eq!(analysis[0].preview_workers[0].vinculo, "Cert. médico");

    let res = import_workbook_with_options(
        &mut conn,
        &db_path,
        &admin,
        &xlsx_path,
        vec![ImportSheetMapping {
            sheet_name: analysis[0].sheet_name.clone(),
            target_period: "2026-05".into(),
            selected: true,
            replace_existing: true,
            column_overrides: BTreeMap::new(),
        }],
        ImportExecutionOptions {
            import_month: true,
            import_catalogs: true,
            import_scales: false,
            import_schema: false,
            strategy: "replace".into(),
            legacy_cuadro_area: Some("Administrativos".into()),
            expected_file_sha256: Some(analysis[0].file_sha256.clone()),
            scale_overrides: BTreeMap::new(),
        },
    )
    .unwrap();
    assert_eq!(res[0].imported_workers, 1);
    assert!(res[0].catalogs_added >= 1);
    let _ = m_src;
    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn approved_positions_crud_and_overview_gap() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let m = create_empty_month(&conn, &admin, "2026-02", "Febrero 2026").unwrap();
    let w = sample_worker("", &m.month_id, "85050512345", "Plantilla", "Plantilla");
    save_worker(&mut conn, &admin, w).unwrap();

    save_approved_position(
        &conn,
        &admin,
        ApprovedPosition {
            id: String::new(),
            year: 2026,
            area_label: "Médicos".into(),
            cargo_label: "Médico Especialista I Grado".into(),
            approved_count: 10,
            note: "Plantilla 2026".into(),
            updated_at: String::new(),
        },
    )
    .unwrap();

    let overview = get_approved_positions_overview(&conn, 2026, Some(&m.month_id)).unwrap();
    assert_eq!(overview.total_approved, 10);
    assert_eq!(overview.total_occupied, 1);
    assert_eq!(overview.total_missing, 9);
}

#[test]
fn login_profiles_avatar_and_settings_roundtrip() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let boot = bootstrap_admin(&mut conn, "root", "Directora RH", "ClaveSegura2025").unwrap();

    let profiles = list_login_profiles(&conn).unwrap();
    assert_eq!(profiles.len(), 1);
    assert_eq!(profiles[0].display_name, "Directora RH");

    let fake_avatar = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
    let updated = update_own_avatar(&conn, &boot.session.token, Some(fake_avatar.into())).unwrap();
    assert_eq!(updated.avatar_data.as_deref(), Some(fake_avatar));

    let saved_ui = save_system_ui_settings(
        &conn,
        &updated,
        SystemUiSettings {
            login_picker_enabled: true,
            show_avatars_in_login: true,
            institution_name: "Hospital Provincial Demo".into(),
        },
    )
    .unwrap();
    assert_eq!(saved_ui.institution_name, "Hospital Provincial Demo");
    let loaded_ui = get_system_ui_settings(&conn).unwrap();
    assert_eq!(loaded_ui.institution_name, "Hospital Provincial Demo");

    let win_cfg = WindowStateConfig {
        width: 1440,
        height: 900,
        x: Some(40),
        y: Some(25),
        maximized: false,
    };
    save_window_state(&conn, &win_cfg).unwrap();
    let loaded_win = get_window_state(&conn).unwrap().unwrap();
    assert_eq!(loaded_win.width, 1440);
    assert!(!loaded_win.maximized);
}

#[test]
fn febrero_a_aa_double_header_hidden_cols_large_sheet_and_sha_check() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_feb_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("feb.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let xlsx_path = tmp_dir.join("febrero_ficticio.xlsx");
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("FEBRERO 2026").unwrap();

    // Encabezado doble estilo FEBRERO A-AA (columnas I-L y R-S sin texto, G/O/T/W/X ocultas)
    ws.write_string(0, 0, "PLANILLA FICTICIA INSTITUCIÓN DEMO")
        .unwrap();
    let hdr_row1 = [
        (0_u16, "Nombre y Apellidos"),
        (1, "Cat."),
        (2, "Grupo"),
        (3, "CI"),
        (4, "Cargo"),
        (5, "Sal. Escala"),
        (7, "Antigüedad"),
        (12, "CLA"),
        (13, "Noct."),
        (15, "Maestría"),
        (16, "Cat. Docente"),
        (20, "Pac. Hosp"),
        (21, "C. Espc"),
        (24, "Guayabo"),
        (25, "Total"),
        (26, "Auxiliar AA"),
        (27, "Bono Guardias"),
    ];
    for (c, lbl) in hdr_row1 {
        ws.write_string(1, c, lbl).unwrap();
    }
    ws.write_string(2, 6, "Años").unwrap();
    ws.write_string(2, 14, "SIUM").unwrap();
    for hidden_col in [6_u16, 14, 19, 22, 23] {
        ws.set_column_hidden(hidden_col).unwrap();
    }

    let mut r = 3_u32;
    ws.write_string(r, 0, "CUADROS (2)").unwrap();
    r += 1;
    for i in 0..2_u32 {
        ws.write_string(r, 0, format!("Dirigente Ficticio {i}"))
            .unwrap();
        ws.write_string(r, 1, "C").unwrap();
        ws.write_string(r, 2, "XIX").unwrap();
        ws.write_string(r, 3, format!("810101000{:02}", i)).unwrap();
        ws.write_string(r, 4, "Director Ficticio").unwrap();
        ws.write_number(r, 5, 5000.0).unwrap();
        ws.write_number(r, 6, 12.0).unwrap(); // G oculta: años, no suma
        ws.write_number(r, 8, 50.0).unwrap(); // I sin texto
        ws.write_number(r, 9, 25.0).unwrap(); // J sin texto
        ws.write_number(r, 10, 15.0).unwrap(); // K sin texto
        ws.write_number(r, 11, 10.0).unwrap(); // L sin texto
        ws.write_number(r, 14, 100.0).unwrap(); // O (SIUM) oculta, suma
        ws.write_number(r, 17, 20.0).unwrap(); // R sin texto
        ws.write_number(r, 18, 30.0).unwrap(); // S sin texto
        ws.write_number(r, 19, 40.0).unwrap(); // T (AS DOC) oculta, suma
        ws.write_number(r, 23, 8.0).unwrap(); // X (Ptes. Hosp X) oculta, suma
        ws.write_number(r, 25, 5298.0).unwrap(); // Total exacto sin G. ELEC (eliminado en fase 4)
        ws.write_string(r, 26, "No importar AA").unwrap();
        ws.write_number(r, 27, 150.5).unwrap(); // AB extra dinero
        r += 1;
    }

    ws.write_string(r, 0, "MÉDICOS (402)").unwrap();
    r += 1;
    for i in 0..402_u32 {
        ws.write_string(r, 0, format!("Médico Ficticio {i}"))
            .unwrap();
        ws.write_string(r, 1, "T").unwrap();
        ws.write_string(r, 2, "X").unwrap();
        ws.write_string(r, 3, format!("850202{:05}", i)).unwrap();
        ws.write_string(r, 4, "Médico Especialista").unwrap();
        ws.write_number(r, 5, 4500.0).unwrap();
        ws.write_number(r, 25, 4500.0).unwrap();
        ws.write_number(r, 27, 80.0).unwrap();
        r += 1;
    }
    for _ in 0..2_u32 {
        ws.write_string(r, 0, "VACANTE").unwrap();
        ws.write_string(r, 1, "T").unwrap();
        ws.write_string(r, 2, "XV").unwrap();
        ws.write_string(r, 4, "Médico Especialista").unwrap();
        ws.write_number(r, 5, 4500.0).unwrap();
        ws.write_number(r, 25, 4500.0).unwrap();
        r += 1;
    }
    ws.write_string(r, 0, "SUBTOTAL MÉDICOS").unwrap();
    r += 1;
    ws.write_string(r, 0, "TOTAL GENERAL").unwrap();
    wb.save(&xlsx_path).unwrap();

    let mut targets = BTreeMap::new();
    targets.insert("FEBRERO 2026".to_string(), "2026-09".to_string());
    let analysis = analyze_xlsx_with_db(&conn, &xlsx_path, None, Some(&targets)).unwrap();
    assert_eq!(analysis.len(), 1);
    let a = &analysis[0];
    assert_eq!(a.estimated_workers, 406);
    assert_eq!(a.vacant_count, 2);
    assert_eq!(a.cuadros_count, 2);
    assert_eq!(a.legacy_cuadro_rows, 2);
    assert_eq!(a.diff_vs_db.as_ref().unwrap().period, "2026-09");
    assert_eq!(a.preview_workers[0].estamento, "Sin clasificar");
    assert_eq!(a.preview_workers[0].calculated_total_cents.0, 529_800);

    // El análisis debe detectar AB como FieldType::Money
    let ab_col = a
        .detected_columns
        .iter()
        .find(|c| c.letter == "AB")
        .unwrap();
    assert_eq!(ab_col.inferred_type, Some(FieldType::Money));

    // SHA-256 obsoleto se rechaza explícitamente
    let stale_err = import_workbook_with_options(
        &mut conn,
        &db_path,
        &admin,
        &xlsx_path,
        vec![ImportSheetMapping {
            sheet_name: "FEBRERO 2026".into(),
            target_period: "2026-09".into(),
            selected: true,
            replace_existing: true,
            column_overrides: BTreeMap::new(),
        }],
        ImportExecutionOptions {
            import_month: true,
            import_catalogs: true,
            import_scales: false,
            import_schema: true,
            strategy: "replace".into(),
            legacy_cuadro_area: None,
            expected_file_sha256: Some("hash_incorrecto".into()),
            scale_overrides: BTreeMap::new(),
        },
    )
    .unwrap_err();
    assert!(matches!(stale_err, RhError::Conflict(_)));

    // Confirmar con SHA-256 vigente y legacy_cuadro_area = None -> "Sin clasificar"
    let summary = import_workbook_with_options(
        &mut conn,
        &db_path,
        &admin,
        &xlsx_path,
        vec![ImportSheetMapping {
            sheet_name: "FEBRERO 2026".into(),
            target_period: "2026-09".into(),
            selected: true,
            replace_existing: true,
            column_overrides: BTreeMap::new(),
        }],
        ImportExecutionOptions {
            import_month: true,
            import_catalogs: true,
            import_scales: false,
            import_schema: true,
            strategy: "replace".into(),
            legacy_cuadro_area: None,
            expected_file_sha256: Some(a.file_sha256.clone()),
            scale_overrides: BTreeMap::new(),
        },
    )
    .unwrap();
    assert_eq!(summary[0].imported_workers, 406);
    assert!(summary[0].backup_path.is_some());

    let schema = get_schema(&conn).unwrap();
    let ab_key = "imp_bono_guardias";
    let ab_schema = schema.iter().find(|c| c.key == ab_key).unwrap();
    assert_eq!(ab_schema.field_type, FieldType::Money);
    assert!(!schema.iter().any(|c| c.excel_col.as_deref() == Some("AA")));

    let page = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: summary[0].month_id.clone(),
            search: Some("Dirigente Ficticio 0".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(page.items[0].estamento, "Sin clasificar");
    assert_eq!(page.items[0].calculated_total_cents.0, 529_800);
    // Grupo "X" en médicos no genera hallazgo de normalización
    let med_x = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: summary[0].month_id.clone(),
            search: Some("Médico Ficticio 0".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(med_x.items[0].grupo, "X");

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn idempotent_double_merge_preserves_vacants_card_ids_and_audit() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_mrg_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("merge.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let xlsx_path = tmp_dir.join("planilla_merge.xlsx");
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("ENERO 2026").unwrap();
    ws.write_string(0, 0, "PLANTILLA FICTICIA").unwrap();
    ws.write_string(1, 0, "Nombre y Apellidos").unwrap();
    ws.write_string(1, 3, "CI").unwrap();
    ws.write_string(1, 5, "Sal. Escala").unwrap();
    ws.write_string(1, 25, "Total").unwrap();
    ws.write_string(2, 0, "MÉDICOS (4)").unwrap();

    // Trabajador 1 con grupo X1 (auditoría corregible)
    ws.write_string(3, 0, "Persona Merge Uno").unwrap();
    ws.write_string(3, 1, "T").unwrap();
    ws.write_string(3, 2, "X1").unwrap();
    ws.write_string(3, 3, "90010112345").unwrap();
    ws.write_string(3, 4, "Médico").unwrap();
    ws.write_number(3, 5, 4500.0).unwrap();
    ws.write_number(3, 25, 4500.0).unwrap();

    // Trabajador 2 con total descuadrado (auditoría para ignorar)
    ws.write_string(4, 0, "Persona Merge Dos").unwrap();
    ws.write_string(4, 1, "T").unwrap();
    ws.write_string(4, 2, "XV").unwrap();
    ws.write_string(4, 3, "91020254321").unwrap();
    ws.write_string(4, 4, "Médico").unwrap();
    ws.write_number(4, 5, 4500.0).unwrap();
    ws.write_number(4, 25, 4900.0).unwrap();

    // Dos plazas vacantes con CI vacío
    for r in [5_u32, 6_u32] {
        ws.write_string(r, 0, "VACANTE").unwrap();
        ws.write_string(r, 1, "T").unwrap();
        ws.write_string(r, 2, "XV").unwrap();
        ws.write_string(r, 4, "Médico").unwrap();
        ws.write_number(r, 5, 4500.0).unwrap();
        ws.write_number(r, 25, 4500.0).unwrap();
    }
    wb.save(&xlsx_path).unwrap();

    let mappings = vec![ImportSheetMapping {
        sheet_name: "ENERO 2026".into(),
        target_period: "2026-01".into(),
        selected: true,
        replace_existing: false,
        column_overrides: BTreeMap::new(),
    }];
    let opts = ImportExecutionOptions {
        import_month: true,
        import_catalogs: false,
        import_scales: false,
        import_schema: false,
        strategy: "merge".into(),
        legacy_cuadro_area: None,
        expected_file_sha256: None,
        scale_overrides: BTreeMap::new(),
    };

    let s1 = import_workbook_with_options(
        &mut conn,
        &db_path,
        &admin,
        &xlsx_path,
        mappings.clone(),
        opts.clone(),
    )
    .unwrap();
    let mid = s1[0].month_id.clone();

    let p1 = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: mid.clone(),
            include_vacantes: Some(true),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(p1.total_count, 4);
    let cid_uno = p1
        .items
        .iter()
        .find(|w| w.ci == "90010112345")
        .unwrap()
        .id_tarjeta;
    assert!(cid_uno.is_some());

    // Aplicar 1 hallazgo e ignorar 1 hallazgo
    let auds = crate::audit::list_audit_items(&conn, Some(&mid)).unwrap();
    let grp_aud = auds
        .iter()
        .find(|a| a.kind == "group_normalized")
        .unwrap()
        .id
        .clone();
    let mis_aud = auds
        .iter()
        .find(|a| a.kind == "total_mismatch")
        .unwrap()
        .id
        .clone();
    let grp_slice = std::slice::from_ref(&grp_aud);
    update_audit_status(&mut conn, &admin, grp_slice, AuditStatus::Applied).unwrap();
    let mis_slice = std::slice::from_ref(&mis_aud);
    update_audit_status(&mut conn, &admin, mis_slice, AuditStatus::Ignored).unwrap();

    // Segundo merge idéntico: NO duplica vacantes, conserva id_tarjeta y estados de auditoría
    import_workbook_with_options(&mut conn, &db_path, &admin, &xlsx_path, mappings, opts).unwrap();
    let p2 = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: mid.clone(),
            include_vacantes: Some(true),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(p2.total_count, 4);
    let uno_card = p2
        .items
        .iter()
        .find(|w| w.ci == "90010112345")
        .unwrap()
        .id_tarjeta;
    assert_eq!(uno_card, cid_uno);
    let auds_after = crate::audit::list_audit_items(&conn, Some(&mid)).unwrap();
    let grp_status = auds_after.iter().find(|a| a.id == grp_aud).unwrap().status;
    assert_eq!(grp_status, AuditStatus::Applied);
    let mis_status = auds_after.iter().find(|a| a.id == mis_aud).unwrap().status;
    assert_eq!(mis_status, AuditStatus::Ignored);

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn column_overrides_validation_and_mode_scale_diffs() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_scl_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("scales.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let xlsx_path = tmp_dir.join("escalas_moda.xlsx");
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("MARZO 2026").unwrap();
    ws.write_string(0, 0, "ESCALAS FICTICIAS").unwrap();
    ws.write_string(1, 0, "Nombre y Apellidos").unwrap();
    ws.write_string(1, 3, "CI").unwrap();
    ws.write_string(1, 5, "Sal. Escala").unwrap();
    ws.write_string(1, 25, "Total").unwrap();
    ws.write_string(2, 0, "MÉDICOS (5)").unwrap();

    // 4 filas con 5200 (moda) y 1 outlier con 9900
    for i in 0..5_u32 {
        let sal = if i < 4 { 5200.0 } else { 9900.0 };
        ws.write_string(3 + i, 0, format!("Doc Moda {i}")).unwrap();
        ws.write_string(3 + i, 1, "T").unwrap();
        ws.write_string(3 + i, 2, "XV").unwrap();
        ws.write_string(3 + i, 3, format!("880101{:05}", i))
            .unwrap();
        ws.write_string(3 + i, 4, "Médico").unwrap();
        ws.write_number(3 + i, 5, sal).unwrap();
        ws.write_number(3 + i, 25, sal).unwrap();
    }
    wb.save(&xlsx_path).unwrap();

    // Override inválido (no letra de columna) debe rechazarse
    let mut bad_ov = BTreeMap::new();
    let mut bad_sheet = BTreeMap::new();
    bad_sheet.insert("nombre".to_string(), "1A".to_string());
    bad_ov.insert("MARZO 2026".to_string(), bad_sheet);
    assert!(matches!(
        analyze_xlsx_with_db(&conn, &xlsx_path, Some(&bad_ov), None),
        Err(RhError::Validation(_))
    ));

    let analysis = analyze_xlsx_with_db(&conn, &xlsx_path, None, None).unwrap();
    let xv_diff = analysis[0]
        .scale_diffs
        .iter()
        .find(|s| s.grupo == "XV")
        .unwrap();
    assert_eq!(xv_diff.detected_cents.0, 520_000);
    assert_eq!(xv_diff.conflict_values_cents.len(), 2);

    import_workbook_with_options(
        &mut conn,
        &db_path,
        &admin,
        &xlsx_path,
        vec![ImportSheetMapping {
            sheet_name: "MARZO 2026".into(),
            target_period: "2026-03".into(),
            selected: true,
            replace_existing: true,
            column_overrides: BTreeMap::new(),
        }],
        ImportExecutionOptions {
            import_month: false,
            import_catalogs: false,
            import_scales: true,
            import_schema: false,
            strategy: "replace".into(),
            legacy_cuadro_area: None,
            expected_file_sha256: Some(analysis[0].file_sha256.clone()),
            scale_overrides: BTreeMap::new(),
        },
    )
    .unwrap();

    let scales = crate::service::get_salary_scales(&conn).unwrap();
    let xv = scales.iter().find(|s| s.grupo == "XV").unwrap();
    assert_eq!(xv.salario_escala_cents.0, 520_000);

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn closed_months_danger_confirmations_and_cross_year_card_isolation() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_cls_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("closed.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let m25 = create_empty_month(&conn, &admin, "2025-12", "Diciembre 2025").unwrap();
    let w_a = save_worker(
        &mut conn,
        &admin,
        sample_worker("", &m25.month_id, "80010112345", "Plantilla", "Plantilla"),
    )
    .unwrap();
    assert_eq!(w_a.id_tarjeta, Some(1));

    // Mes 2026-01 ocupado con otro ID, luego cerrado
    let m26_jan = create_empty_month(&conn, &admin, "2026-01", "Enero 2026").unwrap();
    let jan_mid = &m26_jan.month_id;
    let w_jan_in = sample_worker("", jan_mid, "81010154321", "Plantilla", "Plantilla");
    let w_jan = save_worker(&mut conn, &admin, w_jan_in).unwrap();
    assert_eq!(w_jan.id_tarjeta, Some(1));

    let tx = conn.transaction().unwrap();
    save_audit_items(
        &tx,
        &[AuditItem {
            id: "aud-closed-1".into(),
            month_id: m26_jan.month_id.clone(),
            worker_id: Some(w_jan.id.clone()),
            worker_name: w_jan.nombre.clone(),
            ci: w_jan.ci.clone(),
            kind: "group_normalized".into(),
            severity: AuditSeverity::Warning,
            message: "X1 -> XI".into(),
            field_key: Some("grupo".into()),
            current_value: "X1".into(),
            suggested_value: Some("XI".into()),
            status: AuditStatus::Open,
            created_at: chrono::Utc::now().to_rfc3339(),
        }],
    )
    .unwrap();
    tx.commit().unwrap();
    set_month_closed(&conn, &admin, &m26_jan.month_id, true).unwrap();

    // Auditoría en mes cerrado bloqueada incluso para ignorar o reabrir
    let ig_closed = update_audit_status(
        &mut conn,
        &admin,
        &["aud-closed-1".into()],
        AuditStatus::Ignored,
    )
    .unwrap();
    assert_eq!(ig_closed.error_count, 1);
    assert_eq!(ig_closed.ignored_count, 0);

    // Copiar 2025-12 hacia 2026-02 no debe chocar con ID #1 de 2026-01 (re-asigna #2)
    let m26_feb = copy_month(&mut conn, &admin, &m25.month_id, "2026-02", "Febrero 2026").unwrap();
    let feb_rows = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: m26_feb.month_id.clone(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(feb_rows.items[0].id_tarjeta, Some(2));

    // resequence_card_ids_for_year respeta el ID #1 del mes cerrado 2026-01
    resequence_card_ids_for_year(&mut conn, &admin, 2026).unwrap();
    let feb_reseq = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: m26_feb.month_id.clone(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(feb_reseq.items[0].id_tarjeta, Some(2));

    // save_worker no puede reescribir un ID perteneciente a otro mes
    let mut cross_month = feb_reseq.items[0].clone();
    cross_month.month_id = m25.month_id.clone();
    assert!(matches!(
        save_worker(&mut conn, &admin, cross_month),
        Err(RhError::Conflict(_))
    ));

    // Confirmaciones escritas obligatorias y bloqueo de mes cerrado en Zona Peligrosa
    let jan_id = &m26_jan.month_id;
    let feb_id = &m26_feb.month_id;
    assert!(matches!(
        delete_month_with_backup(
            &mut conn,
            &db_path,
            &admin,
            feb_id,
            "borrar",
            "ClaveSegura2025"
        ),
        Err(RhError::Validation(_))
    ));
    assert!(matches!(
        delete_month_with_backup(
            &mut conn,
            &db_path,
            &admin,
            jan_id,
            "ELIMINAR MES",
            "ClaveSegura2025"
        ),
        Err(RhError::MonthClosed(_))
    ));
    assert!(matches!(
        clear_month_with_backup(
            &mut conn,
            &db_path,
            &admin,
            jan_id,
            "VACIAR MES",
            "ClaveSegura2025"
        ),
        Err(RhError::MonthClosed(_))
    ));
    clear_month_with_backup(
        &mut conn,
        &db_path,
        &admin,
        feb_id,
        "VACIAR MES",
        "ClaveSegura2025",
    )
    .unwrap();

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn catalog_and_schema_protections_with_approved_positions_and_dashboard() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    // Registrar "Cuadros" como área de catálogo debe rechazarse
    assert!(matches!(
        save_catalog_item(
            &mut conn,
            &admin,
            CatalogItem {
                id: String::new(),
                catalog_key: "estamentos".into(),
                code: "CUA".into(),
                label: "Cuadros".into(),
                sort_order: 99,
                active: true,
                description: String::new(),
                alt_name: String::new(),
            }
        ),
        Err(RhError::Validation(_))
    ));

    // Crear área temporal y usarla en mes abierto + plazas aprobadas
    let cats = save_catalog_item(
        &mut conn,
        &admin,
        CatalogItem {
            id: "cat-exp-area".into(),
            catalog_key: "estamentos".into(),
            code: "AEXP".into(),
            label: "Área Temporal".into(),
            sort_order: 90,
            active: true,
            description: String::new(),
            alt_name: String::new(),
        },
    )
    .unwrap();
    assert!(cats.iter().any(|c| c.id == "cat-exp-area"));

    let m_open = create_empty_month(&conn, &admin, "2026-04", "Abril 2026").unwrap();
    let open_mid = &m_open.month_id;
    let mut w_exp = sample_worker("", open_mid, "83030312345", "Plantilla", "Plantilla");
    w_exp.estamento = "Área Temporal".into();
    w_exp.es_cuadro = true;
    save_worker(&mut conn, &admin, w_exp).unwrap();

    save_approved_position(
        &conn,
        &admin,
        ApprovedPosition {
            id: String::new(),
            year: 2026,
            area_label: "Área Temporal".into(),
            cargo_label: "".into(),
            approved_count: 5,
            note: "Cuota de prueba".into(),
            updated_at: String::new(),
        },
    )
    .unwrap();

    // Eliminar área usada en plazas aprobadas falla incluso sin workers? aquí tiene ambos
    assert!(matches!(
        delete_catalog_item(&conn, &admin, "cat-exp-area"),
        Err(RhError::Conflict(_))
    ));

    // Renombrar en mes abierto propaga atómicamente a workers y approved_positions
    save_catalog_item(
        &mut conn,
        &admin,
        CatalogItem {
            id: "cat-exp-area".into(),
            catalog_key: "estamentos".into(),
            code: "AEXP".into(),
            label: "Área Experimental".into(),
            sort_order: 90,
            active: true,
            description: String::new(),
            alt_name: String::new(),
        },
    )
    .unwrap();

    // En mes cerrado el renombre queda bloqueado
    set_month_closed(&conn, &admin, &m_open.month_id, true).unwrap();
    assert!(matches!(
        save_catalog_item(
            &mut conn,
            &admin,
            CatalogItem {
                id: "cat-exp-area".into(),
                catalog_key: "estamentos".into(),
                code: "AEXP".into(),
                label: "Área Bloqueada".into(),
                sort_order: 90,
                active: true,
                description: String::new(),
                alt_name: String::new(),
            }
        ),
        Err(RhError::MonthClosed(_))
    ));

    // Plazas aprobadas: cuota específica + cuota general de área sin doble conteo + exclusión de vacantes
    let m_may = create_empty_month(&conn, &admin, "2026-05", "Mayo 2026").unwrap();
    save_approved_position(
        &conn,
        &admin,
        ApprovedPosition {
            id: String::new(),
            year: 2026,
            area_label: "Médicos".into(),
            cargo_label: "Médico Especialista I Grado".into(),
            approved_count: 4,
            note: "Específica".into(),
            updated_at: String::new(),
        },
    )
    .unwrap();
    save_approved_position(
        &conn,
        &admin,
        ApprovedPosition {
            id: String::new(),
            year: 2026,
            area_label: "Médicos".into(),
            cargo_label: "".into(),
            approved_count: 3,
            note: "Resto Médicos".into(),
            updated_at: String::new(),
        },
    )
    .unwrap();
    for ci in ["84010111111", "84010122222"] {
        let mut w = sample_worker("", &m_may.month_id, ci, "Plantilla", "Plantilla");
        w.es_cuadro = true;
        save_worker(&mut conn, &admin, w).unwrap();
    }
    let mid = &m_may.month_id;
    let mut other_cargo = sample_worker("", mid, "84010133333", "Plantilla", "Plantilla");
    other_cargo.cargo = "Médico General".into();
    save_worker(&mut conn, &admin, other_cargo).unwrap();
    let mut vac = sample_worker("", &m_may.month_id, "", "Plantilla", "Plantilla");
    vac.nombre = "Vacante".into();
    vac.plaza_ocupada = false;
    save_worker(&mut conn, &admin, vac).unwrap();

    let ov = get_approved_positions_overview(&conn, 2026, Some(&m_may.month_id)).unwrap();
    // 5 (Área Experimental) + 4 (específica) + 3 (general Médicos) = 12 aprobadas; 3 ocupadas reales en mayo
    assert_eq!(ov.total_approved, 12);
    assert_eq!(ov.total_occupied, 3);
    assert_eq!(ov.total_vacant_registered, 1);

    // Dashboard excluye vacante de count y agrupa cuadros con estamento_con_cuadros
    let mut widgets = crate::service::get_dashboard_widgets(&conn).unwrap();
    widgets.push(DashboardWidget {
        id: "chart-cuadros-test".into(),
        kind: "chart".into(),
        title: "Con Cuadros".into(),
        subtitle: String::new(),
        metric: "count".into(),
        column_key: "total_calculado".into(),
        group_by: Some("estamento_con_cuadros".into()),
        chart_type: Some("bar".into()),
        sort_order: 99,
        filter_key: None,
        filter_value: None,
    });
    save_dashboard_widgets(&mut conn, &admin, widgets).unwrap();
    let dash = compute_dashboard_summary(&conn, &m_may.month_id, None).unwrap();
    let c_kpi = dash
        .kpis
        .iter()
        .find(|k| k.widget_id == "kpi-plazas")
        .unwrap();
    assert_eq!(c_kpi.value, 3);
    let ch = dash
        .charts
        .iter()
        .find(|c| c.widget_id == "chart-cuadros-test")
        .unwrap();
    let cuadros_pt = ch.points.iter().find(|p| p.label == "Cuadros").unwrap();
    assert_eq!(cuadros_pt.raw_value, 2);

    // Columna custom usada por widget o en mes cerrado no puede eliminarse
    save_schema_column(
        &mut conn,
        &admin,
        SchemaColumn {
            key: "ext_bono_cierre".into(),
            label: "Bono Cierre".into(),
            field_type: FieldType::Integer,
            note: String::new(),
            sort_order: 350,
            visible: true,
            sums_to_total: false,
            excel_col: None,
            required: false,
            unique_in_month: false,
            default_value: None,
            catalog_key: None,
            formula: None,
            format: None,
            width: 120,
            editable_by_role: "admin".into(),
            exportable: true,
            locked_base: false,
        },
    )
    .unwrap();
    let m_closed = create_empty_month(&conn, &admin, "2026-07", "Julio 2026").unwrap();
    let mut wc = sample_worker(
        "",
        &m_closed.month_id,
        "87010112345",
        "Plantilla",
        "Plantilla",
    );
    wc.fields
        .insert("ext_bono_cierre".into(), serde_json::json!(7));
    save_worker(&mut conn, &admin, wc).unwrap();
    set_month_closed(&conn, &admin, &m_closed.month_id, true).unwrap();
    assert!(matches!(
        delete_schema_column(&mut conn, &admin, "ext_bono_cierre"),
        Err(RhError::Conflict(_))
    ));
}

#[test]
fn migration_v5_dedups_card_ids_and_locks_base_schema() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE schema_migrations (
             version INTEGER PRIMARY KEY,
             description TEXT NOT NULL DEFAULT '',
             applied_at TEXT NOT NULL
         );
         CREATE TABLE users (
             id TEXT PRIMARY KEY,
             username TEXT NOT NULL UNIQUE,
             display_name TEXT NOT NULL,
             role TEXT NOT NULL,
             password_hash TEXT NOT NULL,
             recovery_code_hash TEXT,
             can_export INTEGER NOT NULL DEFAULT 0,
             must_change_password INTEGER NOT NULL DEFAULT 0,
             active INTEGER NOT NULL DEFAULT 1,
             created_at TEXT NOT NULL,
             avatar_data TEXT
         );
         CREATE TABLE months (
             month_id TEXT PRIMARY KEY,
             period TEXT NOT NULL UNIQUE,
             label TEXT NOT NULL,
             closed INTEGER NOT NULL DEFAULT 0,
             source_note TEXT NOT NULL DEFAULT '',
             created_at TEXT NOT NULL,
             updated_at TEXT NOT NULL
         );
         CREATE TABLE workers (
             id TEXT PRIMARY KEY,
             month_id TEXT NOT NULL,
             row_order INTEGER NOT NULL DEFAULT 0,
             id_tarjeta INTEGER,
             estamento TEXT NOT NULL,
             nombre TEXT NOT NULL,
             categoria TEXT NOT NULL DEFAULT '',
             grupo TEXT NOT NULL DEFAULT '',
             ci TEXT NOT NULL DEFAULT '',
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
             updated_at TEXT NOT NULL
         );
         CREATE TABLE schema_columns (
             key TEXT PRIMARY KEY,
             label TEXT NOT NULL,
             field_type TEXT NOT NULL,
             note TEXT NOT NULL DEFAULT '',
             sort_order INTEGER NOT NULL DEFAULT 0,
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
         INSERT INTO schema_migrations VALUES (1, 'v1', '2025-01-01T00:00:00Z');
         INSERT INTO schema_migrations VALUES (2, 'v2', '2025-01-02T00:00:00Z');
         INSERT INTO schema_migrations VALUES (3, 'v3', '2025-01-03T00:00:00Z');
         INSERT INTO schema_migrations VALUES (4, 'v4', '2025-01-04T00:00:00Z');
         INSERT INTO months VALUES ('m1', '2026-01', 'Enero', 0, '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
         INSERT INTO workers (id, month_id, row_order, id_tarjeta, estamento, nombre, ci, plaza, updated_at)
         VALUES
             ('w1', 'm1', 1, 7, 'Médicos', 'Primero', '80010112345', 'Plantilla', '2026-01-01T00:00:00Z'),
             ('w2', 'm1', 2, 7, 'Médicos', 'Duplicado', '80020254321', 'Plantilla', '2026-01-01T00:00:00Z');
         INSERT INTO schema_columns (key, label, field_type, excel_col, locked_base)
         VALUES ('sal_escala', 'Sal. Escala', 'money', 'F', 0);",
    )
    .unwrap();

    run_migrations(&conn).unwrap();

    let card1: Option<i64> = conn
        .query_row("SELECT id_tarjeta FROM workers WHERE id = 'w1'", [], |r| {
            r.get(0)
        })
        .unwrap();
    let card2: Option<i64> = conn
        .query_row("SELECT id_tarjeta FROM workers WHERE id = 'w2'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(card1, Some(7));
    assert_eq!(card2, None);

    // Candado solo en ID, Nombre y CI: Sal. Escala queda editable.
    let locked: i64 = conn
        .query_row(
            "SELECT locked_base FROM schema_columns WHERE key = 'sal_escala'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(locked, 0);

    let dup_insert = conn.execute(
        "INSERT INTO workers (id, month_id, row_order, id_tarjeta, estamento, nombre, ci, plaza, updated_at)
         VALUES ('w3', 'm1', 3, 7, 'Médicos', 'Tercero', '80030399999', 'Plantilla', '2026-01-01T00:00:00Z')",
        [],
    );
    assert!(dup_insert.is_err());
}

#[test]
fn export_experimental_area_hidden_col_and_formulas_roundtrip() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_exp_rt_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("export_rt.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let m = create_empty_month(&conn, &admin, "2026-08", "Agosto 2026").unwrap();
    let mut w = sample_worker("", &m.month_id, "86060612345", "Plantilla", "Plantilla");
    w.estamento = "Área Experimental".into();
    w.fields.insert("sium".into(), serde_json::json!(42_500));
    save_worker(&mut conn, &admin, w).unwrap();

    let out_xlsx = tmp_dir.join("experimental_formulas.xlsx");
    let month_id = m.month_id;
    let scope = ExportScope::SingleMonth { month_id };
    let count = export_workbook_from_db(
        &conn,
        &admin,
        &out_xlsx,
        scope,
        &std::collections::BTreeMap::new(),
    )
    .unwrap();
    assert_eq!(count, 1);

    let analysis = analyze_xlsx_with_db(&conn, &out_xlsx, None, None).unwrap();
    assert_eq!(analysis.len(), 1);
    assert_eq!(analysis[0].estimated_workers, 1);
    assert_eq!(analysis[0].total_calculated_cents.0, 492_500);
    assert_eq!(analysis[0].total_excel_cents.0, 492_500);
    assert_eq!(analysis[0].reconciliation_diff_cents.0, 0);
    assert_eq!(
        analysis[0].preview_workers[0].estamento,
        "Área Experimental"
    );

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn parse_worker_fields_json_validates_shape_and_rejects_corruption() {
    assert!(parse_worker_fields_json("").unwrap().is_empty());
    assert!(parse_worker_fields_json("   ").unwrap().is_empty());

    let ok = parse_worker_fields_json(r#"{"sal_escala":450000,"nota":"Ficticia"}"#).unwrap();
    assert_eq!(ok.get("sal_escala"), Some(&serde_json::json!(450_000)));
    assert_eq!(ok.get("nota"), Some(&serde_json::json!("Ficticia")));

    assert!(parse_worker_fields_json("{corrupt").is_err());
    assert!(parse_worker_fields_json("[1,2,3]").is_err());
    assert!(parse_worker_fields_json(r#"{"":123}"#).is_err());
}

#[test]
fn excel_limits_reject_empty_oversized_sheets_rows_and_cols() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_lim_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let empty_xlsx = tmp_dir.join("empty.xlsx");
    fs::write(&empty_xlsx, b"").unwrap();
    assert!(validate_excel_file_size(&empty_xlsx).is_err());

    assert!(validate_excel_sheet_count(0).is_err());
    assert!(validate_excel_sheet_count(MAX_EXCEL_SHEETS).is_ok());
    assert!(validate_excel_sheet_count(MAX_EXCEL_SHEETS + 1).is_err());

    assert!(validate_excel_sheet_dimensions("Hoja1", MAX_EXCEL_ROWS, MAX_EXCEL_COLS).is_ok());
    assert!(validate_excel_sheet_dimensions("Hoja1", MAX_EXCEL_ROWS + 1, 10).is_err());
    assert!(validate_excel_sheet_dimensions("Hoja1", 10, MAX_EXCEL_COLS + 1).is_err());

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn danger_zone_requires_admin_password_and_rate_limits_failures() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_reauth_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("reauth.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "admin_fict", "Admin Ficticio", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    assert!(matches!(
        verify_admin_password(&conn, &admin, "", "PRUEBA"),
        Err(RhError::Auth(_))
    ));
    assert!(matches!(
        verify_admin_password(&conn, &admin, "ClaveIncorrecta", "PRUEBA"),
        Err(RhError::Auth(_))
    ));
    assert!(matches!(
        reset_database_with_backup(&mut conn, &db_path, &admin, "RESTABLECER BASE", "MalaClave"),
        Err(RhError::Auth(_))
    ));
    verify_admin_password(&conn, &admin, "ClaveSegura2025", "PRUEBA").unwrap();

    // Tras 5 fallos consecutivos debe bloquear por límite de intentos
    let mut got_limited = false;
    for _ in 0..8 {
        if matches!(
            verify_admin_password(&conn, &admin, "Incorrecta", "PRUEBA"),
            Err(RhError::RateLimited(_))
        ) {
            got_limited = true;
            break;
        }
    }
    assert!(got_limited);

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn avatar_rejects_svg_and_invalid_magic_bytes_and_accepts_png() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let boot = bootstrap_admin(&mut conn, "admin_av", "Admin Avatar", "ClaveSegura2025").unwrap();
    let token = &boot.session.token;

    let svg_uri = "data:image/svg+xml;base64,PHN2Zy8+".to_string();
    assert!(matches!(
        update_own_avatar(&conn, token, Some(svg_uri)),
        Err(RhError::Validation(_))
    ));

    let fake_png = "data:image/png;base64,bm90LWEtcG5n".to_string();
    assert!(matches!(
        update_own_avatar(&conn, token, Some(fake_png)),
        Err(RhError::Validation(_))
    ));

    // Cabecera PNG válida mínima (89 50 4E 47 0D 0A 1A 0A)
    let valid_png = concat!(
        "data:image/png;base64,",
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ",
        "AAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    )
    .to_string();
    let updated = update_own_avatar(&conn, token, Some(valid_png)).unwrap();
    assert!(updated.avatar_data.is_some());
}

#[test]
fn restore_verified_backup_blocks_self_restore() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_self_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("active.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let _admin = bootstrap_admin(&mut conn, "admin_r", "Admin Restore", "ClaveSegura2025").unwrap();

    assert!(matches!(
        restore_verified_backup(&mut conn, &db_path, &db_path, None),
        Err(RhError::BackupFailed(_))
    ));

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn migration_v7_isolates_user_notifications_and_cascades_on_delete() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    // Ejecutar migraciones dos veces valida idempotencia
    run_migrations(&conn).unwrap();
    let schema_ver: i64 = conn
        .query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(schema_ver, CURRENT_SCHEMA_VERSION);

    let admin = bootstrap_admin(&mut conn, "adm_n", "Admin Notif", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let reader_res = admin_save_user(
        &mut conn,
        &admin,
        AdminUserSaveInput {
            id: None,
            username: "lector_fict".into(),
            display_name: "Lector Ficticio".into(),
            role: Role::Reader,
            can_export: false,
            active: true,
            initial_password: Some("ClaveLector2025".into()),
            avatar_data: None,
        },
    )
    .unwrap();
    assert!(reader_res.users.iter().any(|u| u.username == "lector_fict"));
    let reader_session = login_session(&conn, "lector_fict", "ClaveLector2025").unwrap();
    change_password(
        &mut conn,
        &reader_session.token,
        "ClaveLector2025",
        "NuevaClaveLector2026",
    )
    .unwrap();
    let reader = login_session(&conn, "lector_fict", "NuevaClaveLector2026")
        .unwrap()
        .user;

    let a_list = push_user_notification(&conn, &admin, "success", "Aviso A", "Solo admin").unwrap();
    assert_eq!(a_list.len(), 1);
    let r_list_before = list_user_notifications(&conn, &reader).unwrap();
    assert!(r_list_before.is_empty());

    // El lector no puede marcar como leído ni borrar avisos del administrador
    let r_after_cross = mark_user_notification_read(&conn, &reader, &a_list[0].id).unwrap();
    assert!(r_after_cross.is_empty());
    let a_still_unread = list_user_notifications(&conn, &admin).unwrap();
    assert!(a_still_unread[0].read_at.is_none());

    push_user_notification(&conn, &reader, "info", "Aviso B", "Solo lector").unwrap();
    mark_all_user_notifications_read(&conn, &reader).unwrap();
    let a_check = list_user_notifications(&conn, &admin).unwrap();
    assert!(a_check[0].read_at.is_none());

    clear_user_notifications(&conn, &reader).unwrap();
    assert_eq!(list_user_notifications(&conn, &admin).unwrap().len(), 1);

    // Eliminar usuario admin en SQLite dispara cascada y no deja huérfanos
    conn.execute("DELETE FROM users WHERE id = ?1", [&admin.id])
        .unwrap();
    let orphan_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM user_notifications", [], |r| r.get(0))
        .unwrap();
    assert_eq!(orphan_count, 0);
}

#[test]
fn test_behavioral_phases_2_to_5() {
    use crate::excel::{detect_month_from_sheet_name, detect_month_part_from_sheet_name};

    assert_eq!(
        detect_month_part_from_sheet_name("FEBRERO 2026"),
        Some("02".to_string())
    );
    assert_eq!(
        detect_month_from_sheet_name("FEBRERO 2026"),
        Some("2026-02".to_string())
    );
    assert_eq!(
        detect_month_part_from_sheet_name("M02"),
        Some("02".to_string())
    );

    let sep = classify_separator("Plantilla", "", "", "", "");
    assert_eq!(sep, Some(SeparatorKind::Vinculo(String::new())));

    let sep_area = classify_separator("Médicos", "", "", "", "");
    assert_eq!(
        sep_area,
        Some(SeparatorKind::Estamento("Médicos".to_string()))
    );

    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_test", "Admin Test", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let month_id = "m-2026-02";
    conn.execute(
        "INSERT INTO months (month_id, period, label, closed, source_note, created_at, updated_at)
         VALUES (?1, ?2, ?3, 0, ?4, ?5, ?5)",
        [
            month_id,
            "2026-02",
            "Febrero 2026",
            "Test",
            "2026-02-01T00:00:00Z",
        ],
    )
    .unwrap();

    let mut w = sample_worker("w-1", month_id, "85010112345", "Plantilla", "Plantilla");
    w.direccion = "Calle 23 #456".to_string();
    w.movil_1 = "52345678".to_string();
    w.id_tarjeta = Some(101);

    let saved = save_worker(&mut conn, &admin, w).unwrap();
    assert_eq!(saved.direccion, "Calle 23 #456");

    let mut vacant = saved.clone();
    vacant.plaza_ocupada = false;
    let saved_vacant = save_worker(&mut conn, &admin, vacant).unwrap();
    assert!(saved_vacant.ci.is_empty());
    assert!(saved_vacant.id_tarjeta.is_none());
    assert!(saved_vacant.direccion.is_empty());
}

#[test]
fn test_pdf_winansi_preserves_spanish_accents_and_table_headers() {
    use crate::pdf::{
        build_report_pdf, pdf_decode_winansi_literal, pdf_escape_winansi, PdfOrientation,
    };

    let sample = "Cumpleaños · Estomatólogos · años";
    let encoded = pdf_escape_winansi(sample);
    assert!(
        !encoded.contains('?'),
        "No debe perder caracteres: {encoded}"
    );
    assert_eq!(pdf_decode_winansi_literal(&encoded), sample);

    let mut lines = vec![
        "TH| Día | Nombre | Área | Cumple".to_string(),
        "05 | Ana Núñez | Estomatólogos | 34 años".to_string(),
    ];
    for i in 0..45 {
        lines.push(format!(
            "{:02} | Persona Ficticia {} | Médicos | {} años",
            (i % 28) + 1,
            i + 1,
            25 + (i % 30)
        ));
    }

    let bytes = build_report_pdf(
        "Policlínico Ficticio",
        "Cumpleaños del mes",
        "Febrero 2026 · Emisión de prueba",
        &lines,
        PdfOrientation::Portrait,
    );
    let pdf_text = String::from_utf8(bytes).expect("PDF debe emitirse en ASCII seguro con octales");
    assert!(pdf_text.contains("/Encoding /WinAnsiEncoding"));
    assert!(pdf_text.contains(&pdf_escape_winansi("Cumpleaños del mes")));
    assert!(pdf_text.contains(&pdf_escape_winansi("Estomatólogos")));
    assert!(pdf_text.contains(&pdf_escape_winansi("34 años")));
    assert!(pdf_text.contains(&pdf_escape_winansi("Página 1 de 2 · GestiaRH")));
    assert!(pdf_text.contains(&pdf_escape_winansi("Página 2 de 2 · GestiaRH")));
}

#[test]
fn test_dashboard_salary_group_labels_numeric_and_skip_unclassified() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_grp", "Admin Grupo", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let m = create_empty_month(&conn, &admin, "2026-03", "Marzo 2026").unwrap();

    let mut w10 = sample_worker("w10", &m.month_id, "88010112345", "Plantilla", "Plantilla");
    w10.grupo = "X".to_string();
    save_worker(&mut conn, &admin, w10).unwrap();

    let mut w4 = sample_worker("w4", &m.month_id, "89010112345", "Plantilla", "Plantilla");
    w4.grupo = "IV".to_string();
    save_worker(&mut conn, &admin, w4).unwrap();

    let mut w_none = sample_worker("wn", &m.month_id, "90010112345", "Plantilla", "Plantilla");
    w_none.grupo = "Sin clasificar".to_string();
    save_worker(&mut conn, &admin, w_none).unwrap();

    let summary = compute_dashboard_summary(&conn, &m.month_id, None).unwrap();
    let grp_chart = summary
        .charts
        .iter()
        .find(|c| c.widget_id == "chart-grp")
        .expect("Debe existir gráfico de escala salarial");
    let labels: Vec<&str> = grp_chart.points.iter().map(|p| p.label.as_str()).collect();
    assert_eq!(labels, vec!["Grupo 4", "Grupo 10"]);
}

#[test]
fn test_vacaciones_extra_profiles_and_report_templates_rbac() {
    use crate::models::{ReportTemplate, VacationRecord, WorkerExtraProfile};
    use crate::service::{
        delete_report_template, delete_vacacion, list_report_templates, list_vacaciones,
        list_worker_extra_profiles, save_report_template, save_vacacion, save_worker_extra_profile,
    };

    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_vac", "Admin Vac", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let reader_res = admin_save_user(
        &mut conn,
        &admin,
        AdminUserSaveInput {
            id: None,
            username: "lector_vac".into(),
            display_name: "Lector Vac".into(),
            role: Role::Reader,
            can_export: false,
            active: true,
            initial_password: Some("ClaveSegura2025".into()),
            avatar_data: None,
        },
    )
    .unwrap();
    let reader = reader_res
        .users
        .into_iter()
        .find(|u| u.username == "lector_vac")
        .unwrap();

    let vac = VacationRecord {
        id: String::new(),
        ci: "85010112345".into(),
        nombre: "Laura Ficticia".into(),
        area: "Médicos".into(),
        fecha_inicio: "2026-04-06".into(), // lunes
        fecha_fin: String::new(),
        dias: 15,
        estado: "Aprobado".into(),
        motivo: String::new(),
        plan_id: None,
        periodo_num: None,
        created_at: String::new(),
        updated_at: String::new(),
    };

    // Lector no puede crear vacaciones ni guardar plantillas sin permiso
    assert!(save_vacacion(&conn, &reader, vac.clone()).is_err());
    let tpl = ReportTemplate {
        id: String::new(),
        title: "Mi reporte".into(),
        config_json: "{\"nombre\":true}".into(),
        created_at: String::new(),
        updated_at: String::new(),
    };
    assert!(save_report_template(&conn, &reader, tpl.clone()).is_err());

    // Domingo rechazado por norma cubana (debe iniciar en día laborable)
    let mut sunday = vac.clone();
    sunday.fecha_inicio = "2026-04-05".into(); // domingo
    assert!(save_vacacion(&conn, &admin, sunday).is_err());

    // Duración fuera de 1..=60 días rechazada
    let mut bad_days = vac.clone();
    bad_days.dias = 65;
    assert!(save_vacacion(&conn, &admin, bad_days).is_err());

    // Admin sí persiste y elimina
    let list = save_vacacion(&conn, &admin, vac).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list_vacaciones(&conn).unwrap().len(), 1);
    let after_del = delete_vacacion(&conn, &admin, &list[0].id).unwrap();
    assert!(after_del.is_empty());

    // Fechas extra (nacimiento e ingreso) en worker_profiles sin pisarse entre sí
    save_worker_extra_profile(
        &conn,
        &admin,
        WorkerExtraProfile {
            ci: "85010112345".into(),
            fecha_nacimiento: "1985-01-01".into(),
            fecha_ingreso: String::new(),
        },
    )
    .unwrap();
    save_worker_extra_profile(
        &conn,
        &admin,
        WorkerExtraProfile {
            ci: "85010112345".into(),
            fecha_nacimiento: String::new(),
            fecha_ingreso: "2020-03-10".into(),
        },
    )
    .unwrap();
    let extras = list_worker_extra_profiles(&conn).unwrap();
    assert_eq!(extras.len(), 1);
    assert_eq!(extras[0].fecha_nacimiento, "1985-01-01");
    assert_eq!(extras[0].fecha_ingreso, "2020-03-10");

    // Plantillas de informes persistidas
    let saved_tpls = save_report_template(&conn, &admin, tpl).unwrap();
    assert_eq!(saved_tpls.len(), 1);
    assert_eq!(list_report_templates(&conn).unwrap().len(), 1);
    let rem_tpls = delete_report_template(&conn, &admin, &saved_tpls[0].id).unwrap();
    assert!(rem_tpls.is_empty());
}

#[test]
fn test_merge_import_repairs_unclassified_area_without_duplicating() {
    let dir = std::env::temp_dir().join(format!("gestiarh_merge_{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("test.sqlite");
    let xlsx_path = dir.join("febrero_2026.xlsx");

    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_merge", "Admin Merge", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let m = create_empty_month(&conn, &admin, "2026-02", "Febrero 2026").unwrap();

    // Registro previo con área 'Sin clasificar' e id_tarjeta = 77
    let mut existing = sample_worker(
        "w-old",
        &m.month_id,
        "84020212345",
        "Plantilla",
        "Plantilla",
    );
    existing.estamento = "Sin clasificar".into();
    existing.nombre = "Carlos Ejemplo".into();
    existing.id_tarjeta = Some(77);
    save_worker(&mut conn, &admin, existing).unwrap();

    // Crear Excel real con separador de área 'Médicos' y la misma persona
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("FEBRERO 2026").unwrap();
    ws.write_string(0, 0, "Nómina Febrero 2026").unwrap();
    ws.write_string(2, 0, "Nombre y Apellidos").unwrap();
    ws.write_string(2, 1, "Cat").unwrap();
    ws.write_string(2, 2, "Grupo").unwrap();
    ws.write_string(2, 3, "Carné de Identidad").unwrap();
    ws.write_string(2, 4, "Cargo").unwrap();
    ws.write_string(2, 5, "Salario Escala").unwrap();
    ws.write_string(3, 0, "Médicos").unwrap();
    ws.write_string(4, 0, "Carlos Ejemplo").unwrap();
    ws.write_string(4, 1, "T").unwrap();
    ws.write_string(4, 2, "X").unwrap();
    ws.write_string(4, 3, "84020212345").unwrap();
    ws.write_string(4, 4, "Especialista").unwrap();
    ws.write_number(4, 5, 4500.0).unwrap();
    wb.save(&xlsx_path).unwrap();

    let mappings = vec![ImportSheetMapping {
        sheet_name: "FEBRERO 2026".into(),
        target_period: "2026-02".into(),
        selected: true,
        replace_existing: false,
        column_overrides: BTreeMap::new(),
    }];
    let options = ImportExecutionOptions {
        import_month: true,
        strategy: "merge".into(),
        ..ImportExecutionOptions::default()
    };

    let _ =
        import_workbook_with_options(&mut conn, &db_path, &admin, &xlsx_path, mappings, options)
            .unwrap();
    let page = list_workers_paginated(
        &conn,
        WorkerQuery {
            month_id: m.month_id,
            page: Some(1),
            page_size: Some(50),
            ..WorkerQuery::default()
        },
    )
    .unwrap();
    assert_eq!(page.total_count, 1, "Fusionar no debe duplicar la fila");
    assert_eq!(page.items[0].estamento, "Médicos");
    assert_eq!(page.items[0].id_tarjeta, Some(77));

    drop(conn);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn test_pluriempleo_across_distinct_areas_allowed_and_same_area_blocked() {
    use crate::service::load_month_workers;

    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_pluri", "Admin Pluri", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let m_base = create_empty_month(&conn, &admin, "2026-01", "Enero 2026").unwrap();
    let m_target = create_empty_month(&conn, &admin, "2026-02", "Febrero 2026").unwrap();

    let mut w1 = sample_worker(
        "w-med",
        &m_target.month_id,
        "86030312345",
        "Plantilla",
        "Plantilla",
    );
    w1.estamento = "Médicos".into();
    w1.nombre = "Elena Ficticia".into();
    save_worker(&mut conn, &admin, w1).unwrap();

    // Misma persona y plaza en área distinta (pluriempleo entre áreas)
    let mut w2 = sample_worker(
        "w-est",
        &m_target.month_id,
        "86030312345",
        "Plantilla",
        "Pluriempleo",
    );
    w2.estamento = "Estomatólogos".into();
    w2.nombre = "Elena Ficticia".into();
    w2.plaza_ocupada = true;
    save_worker(&mut conn, &admin, w2).unwrap();

    let loaded = load_month_workers(&conn, &m_target.month_id).unwrap();
    assert_eq!(loaded.len(), 2);

    let findings = audit_month_workers(&m_target.month_id, &loaded);
    assert!(
        !findings.iter().any(|f| f.kind == "duplicate_ci"),
        "No debe marcar duplicado cuando el área es distinta"
    );

    let cmp = compare_months(&m_base.month_id, &m_target.month_id, &[], &loaded);
    assert_eq!(cmp.target_count, 2);
    assert_eq!(cmp.target_total_cents, MoneyCents(970_000));

    // Duplicado exacto en misma área, plaza y CI debe seguir bloqueado
    let mut dup = sample_worker(
        "w-dup",
        &m_target.month_id,
        "86030312345",
        "Plantilla",
        "Plantilla",
    );
    dup.estamento = "Médicos".into();
    let err = save_worker(&mut conn, &admin, dup).unwrap_err();
    assert!(matches!(err, RhError::Conflict(_)));
}

#[test]
fn test_worker_photo_and_contacts_persist_across_months() {
    use crate::service::load_month_workers;

    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_foto", "Admin Foto", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let m1 = create_empty_month(&conn, &admin, "2026-01", "Enero 2026").unwrap();
    let m2 = create_empty_month(&conn, &admin, "2026-02", "Febrero 2026").unwrap();
    let sample_photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";

    let mut w_jan = sample_worker(
        "wf-1",
        &m1.month_id,
        "87040412345",
        "Plantilla",
        "Plantilla",
    );
    w_jan.direccion = "Calle Ficticia #10".into();
    w_jan.movil_1 = "51112233".into();
    w_jan.movil_2 = "52223344".into();
    w_jan.telefono_fijo = "78889900".into();
    w_jan.photo_data = Some(sample_photo.to_string());
    save_worker(&mut conn, &admin, w_jan).unwrap();

    // Mes siguiente sin foto ni contactos en la fila del mes: debe heredar del perfil
    let w_feb = sample_worker(
        "wf-2",
        &m2.month_id,
        "87040412345",
        "Plantilla",
        "Plantilla",
    );
    save_worker(&mut conn, &admin, w_feb).unwrap();

    let feb_rows = load_month_workers(&conn, &m2.month_id).unwrap();
    assert_eq!(feb_rows.len(), 1);
    assert_eq!(feb_rows[0].direccion, "Calle Ficticia #10");
    assert_eq!(feb_rows[0].movil_1, "51112233");
    assert_eq!(feb_rows[0].movil_2, "52223344");
    assert_eq!(feb_rows[0].telefono_fijo, "78889900");
    assert_eq!(feb_rows[0].photo_data.as_deref(), Some(sample_photo));
}

#[test]
fn test_vacation_plan_5_to_7_month_gap_and_flexible_disfrute() {
    use crate::models::{VacationPlan, VacationRecord};
    use crate::service::{
        delete_vacacion_plan, list_vacacion_planes, save_vacacion, save_vacacion_plan,
    };

    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_plan", "Admin Plan", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let make_plan = |m1: i64, q1: i64, m2: i64, q2: i64| VacationPlan {
        id: String::new(),
        year: 2026,
        ci: "85050512345".into(),
        nombre: "Rosa Ficticia".into(),
        area: "Médicos".into(),
        mes_1: m1,
        quincena_1: q1,
        mes_2: m2,
        quincena_2: q2,
        notas: "Plan anual".into(),
        created_at: String::new(),
        updated_at: String::new(),
    };

    // Separación menor a 5 meses o mayor a 7 meses debe fallar
    assert!(save_vacacion_plan(&conn, &admin, make_plan(2, 1, 5, 1)).is_err());
    assert!(save_vacacion_plan(&conn, &admin, make_plan(1, 1, 10, 2)).is_err());

    // Orden invertido con diferencia válida (6 meses): debe aceptarse y normalizar el orden
    let plans = save_vacacion_plan(&conn, &admin, make_plan(9, 2, 3, 1)).unwrap();
    assert_eq!(plans.len(), 1);
    assert_eq!(plans[0].mes_1, 3);
    assert_eq!(plans[0].quincena_1, 1);
    assert_eq!(plans[0].mes_2, 9);
    assert_eq!(plans[0].quincena_2, 2);

    // Registro manual de disfrute real flexible (14 días exactos) enlazado al periodo 1
    let disfrute = VacationRecord {
        id: String::new(),
        ci: "85050512345".into(),
        nombre: "Rosa Ficticia".into(),
        area: "Médicos".into(),
        fecha_inicio: "2026-03-02".into(), // lunes
        fecha_fin: "2026-03-15".into(),    // 14 días naturales
        dias: 0,
        estado: "Disfrutado".into(),
        motivo: "Periodo real".into(),
        plan_id: Some(plans[0].id.clone()),
        periodo_num: Some(1),
        created_at: String::new(),
        updated_at: String::new(),
    };
    let vacs = save_vacacion(&conn, &admin, disfrute).unwrap();
    assert_eq!(vacs.len(), 1);
    assert_eq!(vacs[0].dias, 14);
    assert_eq!(vacs[0].fecha_fin, "2026-03-15");
    assert_eq!(vacs[0].plan_id.as_deref(), Some(plans[0].id.as_str()));
    assert_eq!(vacs[0].periodo_num, Some(1));

    let after_del = delete_vacacion_plan(&conn, &admin, &plans[0].id, Some(2026)).unwrap();
    assert!(after_del.is_empty());
    assert!(list_vacacion_planes(&conn, Some(2026)).unwrap().is_empty());
}

#[test]
fn test_catalog_usage_reports_counts_and_blocks_delete_in_use() {
    use crate::service::get_catalog_usage;

    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_cat", "Admin Cat", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let m = create_empty_month(&conn, &admin, "2026-04", "Abril 2026").unwrap();
    let used_item = CatalogItem {
        id: "cat-area-used".into(),
        catalog_key: "estamentos".into(),
        code: "MED-TST".into(),
        label: "Área En Uso Prueba".into(),
        sort_order: 90,
        active: true,
        description: String::new(),
        alt_name: String::new(),
    };
    let free_item = CatalogItem {
        id: "cat-area-free".into(),
        catalog_key: "estamentos".into(),
        code: "FREE-TST".into(),
        label: "Área Libre Prueba".into(),
        sort_order: 91,
        active: true,
        description: String::new(),
        alt_name: String::new(),
    };
    save_catalog_item(&mut conn, &admin, used_item.clone()).unwrap();
    save_catalog_item(&mut conn, &admin, free_item.clone()).unwrap();

    let mut w = sample_worker("wc-1", &m.month_id, "88060612345", "Plantilla", "Plantilla");
    w.estamento = "Área En Uso Prueba".into();
    save_worker(&mut conn, &admin, w).unwrap();

    let usage_used = get_catalog_usage(&conn, &used_item.id).unwrap();
    assert_eq!(usage_used.workers_count, 1);
    assert_eq!(usage_used.approved_count, 0);
    let err = delete_catalog_item(&conn, &admin, &used_item.id).unwrap_err();
    assert!(matches!(err, RhError::Conflict(_)));

    let usage_free = get_catalog_usage(&conn, &free_item.id).unwrap();
    assert_eq!(usage_free.workers_count, 0);
    assert_eq!(usage_free.approved_count, 0);
    assert!(delete_catalog_item(&conn, &admin, &free_item.id).is_ok());
}

#[test]
fn test_v11_legacy_index_repair_resequence_and_copy_month_contacts() {
    use crate::service::load_month_workers;

    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();

    // Simular una base que conservó el índice antiguo sin área
    conn.execute_batch(
        "DROP INDEX IF EXISTS idx_workers_month_ci_area;
         CREATE UNIQUE INDEX idx_workers_month_ci_plaza
         ON workers(month_id, ci) WHERE trim(ci) <> '';",
    )
    .unwrap();
    run_migrations(&conn).unwrap();

    let admin = bootstrap_admin(&mut conn, "adm_v11", "Admin V11", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let m1 = create_empty_month(&conn, &admin, "2026-01", "Enero 2026").unwrap();

    let mut w1 = sample_worker(
        "v11-1",
        &m1.month_id,
        "87040412345",
        "Plantilla",
        "Plantilla",
    );
    w1.estamento = "Médicos".into();
    w1.direccion = "Calle Real #22".into();
    w1.movil_1 = "51234567".into();
    w1.photo_data = Some("data:image/png;base64,AAAA".into());
    save_worker(&mut conn, &admin, w1).unwrap();

    let mut w2 = sample_worker(
        "v11-2",
        &m1.month_id,
        "87040412345",
        "Plantilla",
        "Pluriempleo",
    );
    w2.estamento = "Estomatólogos".into();
    let saved_w2 = save_worker(&mut conn, &admin, w2).unwrap();
    assert_eq!(saved_w2.direccion, "Calle Real #22");
    assert_eq!(saved_w2.movil_1, "51234567");
    assert_eq!(
        saved_w2.photo_data.as_deref(),
        Some("data:image/png;base64,AAAA")
    );

    let reseq = resequence_card_ids_for_year(&mut conn, &admin, 2026).unwrap();
    assert_eq!(reseq, 2);

    let m2 = copy_month(&mut conn, &admin, &m1.month_id, "2026-02", "Febrero 2026").unwrap();
    let copied = load_month_workers(&conn, &m2.month_id).unwrap();
    assert_eq!(copied.len(), 2);
    assert_eq!(copied[0].direccion, "Calle Real #22");
    assert_eq!(copied[1].direccion, "Calle Real #22");
    assert_ne!(copied[0].id_tarjeta, copied[1].id_tarjeta);
}

#[test]
fn test_v12_migration_optimizations_fks_and_invariants() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_v12_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("v12.sqlite");

    // 1. Inicializar una base, degradarla a esquema tipo v11 con datos heredados
    //    y reabrir mediante open_database para probar respaldo previo + migración v12.
    {
        let mut conn = open_database(&db_path).unwrap();
        let admin = bootstrap_admin(&mut conn, "adm_v12", "Admin V12", "ClaveSegura2025")
            .unwrap()
            .session
            .user;
        save_system_ui_settings(
            &conn,
            &admin,
            SystemUiSettings {
                login_picker_enabled: true,
                show_avatars_in_login: true,
                institution_name: "Plantilla Hospitalaria".into(),
            },
        )
        .unwrap();

        let m = create_empty_month(&conn, &admin, "2026-01", "Enero 2026").unwrap();
        let mut w = sample_worker(
            "w-v12-1",
            &m.month_id,
            "89010112345",
            "Plantilla",
            "Plantilla",
        );
        w.fields
            .insert("sal_escala".into(), serde_json::json!(441_000));
        w.fields.insert("sium".into(), serde_json::json!(0));
        save_worker(&mut conn, &admin, w).unwrap();

        // Simular estado v11 antes de v12: restaurar g_elec, plazas y schema_migrations=11.
        conn.execute_batch(
            "DROP TABLE IF EXISTS worker_amounts;
             DROP TABLE IF EXISTS worker_work_history;
             DELETE FROM schema_migrations WHERE version >= 12;
             INSERT OR IGNORE INTO schema_columns (
                 key, label, field_type, note, sort_order, visible, sums_to_total,
                 excel_col, required, unique_in_month, catalog_key, width,
                 exportable, locked_base
             ) VALUES (
                 'g_elec', 'G. ELEC', 'money', 'Legacy', 230, 0, 1,
                 'W', 0, 0, NULL, 100, 1, 1
             );
             INSERT OR IGNORE INTO catalogs (
                 id, catalog_key, code, label, sort_order, active, description, alt_name
             ) VALUES ('plz-1', 'plazas', 'PLZ', 'Plantilla', 10, 1, '', '');
             CREATE TABLE workers_legacy (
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
                 photo_data TEXT
             );
             INSERT INTO workers_legacy
             SELECT id, month_id, row_order, id_tarjeta, estamento, nombre, categoria, grupo,
                    ci, 'Plantilla', cargo, 'Plantilla', plaza_ocupada, en_mision, es_cuadro,
                    0, 0, excel_total_cents,
                    '{\"sal_escala\":441000,\"g_elec\":10000}',
                    451000, updated_at, direccion, movil_1, movil_2, telefono_fijo, photo_data
             FROM workers;
             DROP TABLE workers;
             ALTER TABLE workers_legacy RENAME TO workers;",
        )
        .unwrap();
    }

    let conn = open_database(&db_path).unwrap();
    let ver: i64 = conn
        .query_row("SELECT MAX(version) FROM schema_migrations", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(ver, CURRENT_SCHEMA_VERSION);
    assert!(!list_backups(&conn).unwrap().is_empty());

    let ui = get_system_ui_settings(&conn).unwrap();
    assert_eq!(ui.institution_name, "Gestión Integral de Recursos Humanos");

    let schema = get_schema(&conn).unwrap();
    assert!(!schema.iter().any(|c| c.key == "g_elec"));
    assert!(schema.iter().any(|c| c.key == "cat_docente_b"));
    assert!(schema.iter().any(|c| c.key == "cat_docente_c"));
    assert!(schema.iter().any(|c| c.key == "vac_acumuladas"));
    let antig_col = schema.iter().find(|c| c.key == "antig_anios").unwrap();
    assert_eq!(antig_col.field_type, FieldType::Text);
    assert_eq!(antig_col.format.as_deref(), Some("años.meses"));

    let catalogs = get_catalogs(&conn).unwrap();
    assert!(!catalogs.iter().any(|c| c.catalog_key == "plazas"));
    for req_vin in [
        "Prestación Económica",
        "Prestación Social",
        "Subsidio",
        "Peritaje",
        "Licencia sin Sueldo",
    ] {
        assert!(
            catalogs
                .iter()
                .any(|c| c.catalog_key == "vinculos" && c.label == req_vin),
            "Falta situación laboral '{req_vin}'"
        );
    }

    let scales = get_salary_scales(&conn).unwrap();
    assert_eq!(scales.len(), 32);
    assert_eq!(scales[0].grupo, "I");
    assert_eq!(scales[31].grupo, "XXXII");

    // Verificar importes fuera de fields_json en worker_amounts, FKs y total descontado G. ELEC.
    let (fields_json, calc_cents, area_fk, grp_fk): (String, i64, Option<String>, Option<String>) =
        conn.query_row(
            "SELECT fields_json, calculated_total_cents, area_catalog_id, grupo_scale_id
             FROM workers WHERE id = 'w-v12-1'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!(calc_cents, 441_000);
    assert!(!fields_json.contains("sal_escala"));
    assert!(!fields_json.contains("g_elec"));
    assert!(area_fk.is_some());
    assert_eq!(grp_fk.as_deref(), Some("XV"));

    let amount_cents: i64 = conn
        .query_row(
            "SELECT amount_cents FROM worker_amounts
             WHERE worker_id = 'w-v12-1' AND column_key = 'sal_escala'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(amount_cents, 441_000);

    for idx_name in [
        "idx_catalogs_key_code",
        "idx_workers_month_estamento",
        "idx_workers_month_vinculo",
        "idx_workers_month_categoria",
        "idx_audit_month_status",
    ] {
        let cnt: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = ?1",
                params![idx_name],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(cnt, 1, "Falta índice '{idx_name}'");
    }

    let mut fk_stmt = conn.prepare("PRAGMA foreign_key_check;").unwrap();
    assert!(fk_stmt.query_map([], |_| Ok(())).unwrap().next().is_none());

    drop(fk_stmt);
    drop(conn);
    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn test_work_history_interval_merging_and_open_month_sync() {
    let as_of = NaiveDate::from_ymd_opt(2026, 6, 1).unwrap();
    let overlapping = vec![
        WorkHistoryPeriod {
            id: "wh-1".into(),
            ci: "85050512345".into(),
            fecha_inicio: "2015-01-01".into(),
            fecha_fin: Some("2020-06-30".into()),
            entidad: "Policlínico Sur".into(),
            cargo: "Médico".into(),
            created_at: String::new(),
            updated_at: String::new(),
        },
        WorkHistoryPeriod {
            id: "wh-2".into(),
            ci: "85050512345".into(),
            fecha_inicio: "2019-07-01".into(),
            fecha_fin: Some("2025-12-31".into()),
            entidad: "Hospital Docente".into(),
            cargo: "Especialista".into(),
            created_at: String::new(),
            updated_at: String::new(),
        },
    ];
    let merged = compute_work_history_summary_as_of("85050512345", &overlapping, as_of).unwrap();
    assert_eq!(merged.total_years, 11);
    assert_eq!(merged.total_months, 0);
    assert_eq!(merged.formatted_years_months, "11.00");

    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_wh", "Admin WH", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let m_closed = create_empty_month(&conn, &admin, "2026-01", "Enero 2026").unwrap();
    let mut w_closed = sample_worker(
        "wh-w1",
        &m_closed.month_id,
        "85050512345",
        "Plantilla",
        "Plantilla",
    );
    w_closed
        .fields
        .insert("antig_anios".into(), serde_json::json!("3.00"));
    save_worker(&mut conn, &admin, w_closed).unwrap();
    set_month_closed(&conn, &admin, &m_closed.month_id, true).unwrap();

    let m_open = create_empty_month(&conn, &admin, "2026-02", "Febrero 2026").unwrap();
    let w_open = sample_worker(
        "wh-w2",
        &m_open.month_id,
        "85050512345",
        "Plantilla",
        "Plantilla",
    );
    save_worker(&mut conn, &admin, w_open).unwrap();

    // Fecha de fin anterior al inicio debe rechazarse.
    let bad_period = WorkHistoryPeriod {
        id: String::new(),
        ci: "85050512345".into(),
        fecha_inicio: "2020-05-10".into(),
        fecha_fin: Some("2020-05-01".into()),
        entidad: "Centro Inválido".into(),
        cargo: String::new(),
        created_at: String::new(),
        updated_at: String::new(),
    };
    assert!(matches!(
        save_work_history_period(&mut conn, &admin, bad_period),
        Err(RhError::Validation(_))
    ));

    // Guardar periodo activo sin fecha_fin actualiza el mes abierto sin alterar el cerrado.
    let active_period = WorkHistoryPeriod {
        id: "wh-live".into(),
        ci: "85050512345".into(),
        fecha_inicio: "2010-01-01".into(),
        fecha_fin: None,
        entidad: "Hospital Provincial".into(),
        cargo: "Médico".into(),
        created_at: String::new(),
        updated_at: String::new(),
    };
    let summary = save_work_history_period(&mut conn, &admin, active_period).unwrap();
    assert!(summary.total_years >= 15);
    assert_eq!(
        get_work_history_summary(&conn, "85050512345")
            .unwrap()
            .periods
            .len(),
        1
    );

    let open_workers = load_month_workers(&conn, &m_open.month_id).unwrap();
    assert_eq!(
        open_workers[0]
            .fields
            .get("antig_anios")
            .and_then(|v| v.as_str()),
        Some(summary.formatted_years_months.as_str())
    );
    let closed_workers = load_month_workers(&conn, &m_closed.month_id).unwrap();
    assert_eq!(
        closed_workers[0]
            .fields
            .get("antig_anios")
            .and_then(|v| v.as_str()),
        Some("3.00")
    );

    let after_del =
        delete_work_history_period(&mut conn, &admin, "wh-live", "85050512345").unwrap();
    assert!(after_del.periods.is_empty());
}

#[test]
fn test_res17_2026_antiguedad_tiers_and_manual_override_audit() {
    let mut salud = sample_worker("r17-1", "m1", "85010112345", "Plantilla", "Plantilla");
    salud.categoria = "T".into();
    assert_eq!(compute_res17_antiguedad_cents(&salud, 4), 0);
    assert_eq!(compute_res17_antiguedad_cents(&salud, 5), 100_000);
    assert_eq!(compute_res17_antiguedad_cents(&salud, 10), 140_000);
    assert_eq!(compute_res17_antiguedad_cents(&salud, 15), 180_000);
    assert_eq!(compute_res17_antiguedad_cents(&salud, 20), 220_000);
    assert_eq!(compute_res17_antiguedad_cents(&salud, 25), 260_000);
    assert_eq!(compute_res17_antiguedad_cents(&salud, 30), 300_000);
    assert_eq!(compute_res17_antiguedad_cents(&salud, 32), 340_000);
    assert_eq!(compute_res17_antiguedad_cents(&salud, 34), 380_000);

    let mut op = salud.clone();
    op.categoria = "O".into();
    assert_eq!(compute_res17_antiguedad_cents(&op, 4), 0);
    assert_eq!(compute_res17_antiguedad_cents(&op, 5), 50_000);
    assert_eq!(compute_res17_antiguedad_cents(&op, 10), 70_000);
    assert_eq!(compute_res17_antiguedad_cents(&op, 15), 90_000);
    assert_eq!(compute_res17_antiguedad_cents(&op, 20), 110_000);
    assert_eq!(compute_res17_antiguedad_cents(&op, 25), 130_000);
    assert_eq!(compute_res17_antiguedad_cents(&op, 30), 150_000);
    assert_eq!(compute_res17_antiguedad_cents(&op, 32), 170_000);

    let mut oficina = salud.clone();
    oficina.categoria = "A".into();
    assert_eq!(compute_res17_antiguedad_cents(&oficina, 20), 0);

    let non_propios = [
        "Pluriempleo",
        "Contrato Determinado",
        "Misión",
        "Prestación Económica",
    ];
    for non_propio in non_propios {
        let mut np = salud.clone();
        np.vinculo = non_propio.into();
        assert_eq!(compute_res17_antiguedad_cents(&np, 20), 0);
    }

    let mut vacante = salud.clone();
    vacante.plaza_ocupada = false;
    assert_eq!(compute_res17_antiguedad_cents(&vacante, 20), 0);

    // Edición manual conservada sin sobrescribir y marcada en auditoría.
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_r17", "Admin R17", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let m = create_empty_month(&conn, &admin, "2026-03", "Marzo 2026").unwrap();

    save_work_history_period(
        &mut conn,
        &admin,
        WorkHistoryPeriod {
            id: "wh-r17".into(),
            ci: "85010112345".into(),
            fecha_inicio: "2010-01-01".into(),
            fecha_fin: Some("2020-06-01".into()),
            entidad: "Policlínico Este".into(),
            cargo: "Médico".into(),
            created_at: String::new(),
            updated_at: String::new(),
        },
    )
    .unwrap();

    let mut w = sample_worker(
        "r17-w",
        &m.month_id,
        "85010112345",
        "Plantilla",
        "Plantilla",
    );
    w.fields
        .insert("antiguedad".into(), serde_json::json!(90_000));
    let saved = save_worker(&mut conn, &admin, w).unwrap();
    assert_eq!(
        saved.fields.get("antiguedad").and_then(|v| v.as_i64()),
        Some(90_000)
    );

    let items = list_audit_items(&conn, Some(&m.month_id)).unwrap();
    let mismatch = items
        .iter()
        .find(|a| a.kind == "antiguedad_mismatch" && a.status == AuditStatus::Open)
        .expect("Debe existir hallazgo antiguedad_mismatch");
    assert_eq!(mismatch.suggested_value.as_deref(), Some("1.400,00"));

    let applied = update_audit_status(
        &mut conn,
        &admin,
        std::slice::from_ref(&mismatch.id),
        AuditStatus::Applied,
    )
    .unwrap();
    assert_eq!(applied.applied_count, 1);

    let refreshed = load_month_workers(&conn, &m.month_id).unwrap();
    assert_eq!(
        refreshed[0]
            .fields
            .get("antiguedad")
            .and_then(|v| v.as_i64()),
        Some(140_000)
    );
}

#[test]
fn febrero_w_sin_g_elec_y_m_cond_lab_dinero_no_carne() {
    // Encabezado heredado: M «Condiciones Laboreables» (dinero), W «G. ELEC»
    // retirado. «Condiciones» contiene «ci»: jamás debe inferirse carné.
    let mut header = vec![Data::Empty; 27];
    for (idx, label) in [
        (0_usize, "Nombre y apellidos"),
        (1, "Cat."),
        (2, "Grupo"),
        (3, "CI"),
        (4, "Cargo"),
        (5, "Sal. Escala"),
        (7, "Antigüedad"),
        (12, "Condiciones Laboreables"),
        (13, "Condiciones / Especiales"),
        (14, "SIUM"),
        (15, "Maestría"),
        (16, "Cat. Docente"),
        (20, "Pac. Hosp."),
        (21, "C. ESPC"),
        (22, "G. ELEC"),
        (24, "Guayabo"),
        (25, "Total"),
    ] {
        header[idx] = Data::String(label.into());
    }
    let mut worker = vec![Data::Empty; 27];
    worker[0] = Data::String("Persona Ficticia Uno".into());
    worker[1] = Data::String("A".into());
    worker[2] = Data::String("XV".into());
    worker[3] = Data::String("90010112345".into());
    worker[4] = Data::String("Administrativo Ficticio".into());
    worker[5] = Data::Int(5000);
    worker[12] = Data::String("250".into()); // M: importe como texto
    worker[13] = Data::Int(100); // N
    worker[22] = Data::Int(999); // W retirado: no suma ni se guarda
    worker[25] = Data::Int(5350);
    let rows = vec![
        header,
        vec![Data::String("ADMINISTRATIVOS (1)".into())],
        worker,
    ];

    let parsed = parse_sheet_rows("m-test", &rows);
    assert_eq!(parsed.workers.len(), 1);
    let w = &parsed.workers[0];
    assert_eq!(w.ci, "90010112345");
    assert_eq!(
        w.fields.get("cond_laborables").and_then(|v| v.as_i64()),
        Some(25_000)
    );
    assert_eq!(
        w.fields.get("cond_especiales").and_then(|v| v.as_i64()),
        Some(10_000)
    );
    assert!(!w.fields.contains_key("g_elec"));
    assert_eq!(w.calculated_total_cents.0, 535_000);
    assert!(!parsed
        .audit_items
        .iter()
        .any(|a| a.kind == "total_mismatch"));

    // El mapeo detectado no ofrece W y M/N son dinero, no carné.
    assert!(!parsed.detected_columns.iter().any(|c| c.letter == "W"));
    let col_m = parsed
        .detected_columns
        .iter()
        .find(|c| c.letter == "M")
        .unwrap();
    assert_eq!(col_m.mapped_key.as_deref(), Some("cond_laborables"));
    assert_eq!(col_m.inferred_type, Some(FieldType::Money));
    let col_n = parsed
        .detected_columns
        .iter()
        .find(|c| c.letter == "N")
        .unwrap();
    assert_eq!(col_n.mapped_key.as_deref(), Some("cond_especiales"));
    assert_eq!(col_n.inferred_type, Some(FieldType::Money));

    // Un mapeo heredado de G. ELEC se rechaza al validar y se ignora al leer.
    let mut overrides = BTreeMap::new();
    overrides.insert("g_elec".to_string(), "W".to_string());
    assert!(matches!(
        validate_column_overrides(&overrides),
        Err(RhError::Validation(_))
    ));
    let parsed_override = parse_sheet_rows_with_overrides("m-test", &rows, &overrides);
    assert!(!parsed_override.workers[0].fields.contains_key("g_elec"));
    assert_eq!(parsed_override.workers[0].calculated_total_cents.0, 535_000);
}

#[test]
fn catalogos_existentes_se_reutilizan_sin_duplicados_a2() {
    let tmp_dir = std::env::temp_dir().join(format!("gestiarh_cat_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("gestiarh.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let xlsx_path = tmp_dir.join("febrero_ficticio.xlsx");
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("FEBRERO 2026").unwrap();
    for (c, label) in [
        (0_u16, "Nombre y apellidos"),
        (1, "Cat."),
        (2, "Grupo"),
        (3, "CI"),
        (4, "Cargo"),
        (5, "Sal. Escala"),
        (12, "Condiciones Laboreables"),
        (22, "G. ELEC"),
        (25, "Total"),
    ] {
        ws.write_string(0, c, label).unwrap();
    }
    ws.write_string(1, 0, "MÉDICOS (2)").unwrap();
    // Categorías por código (A/T), grupo XV y área Médicos ya existen; el
    // cargo es nuevo pero viene en dos variantes de acento/espacios.
    for (row, nombre, cat, ci, cargo) in [
        (
            2_u32,
            "Persona Ficticia Uno",
            "A",
            "90010112345",
            "Médico Especialista Ficticio",
        ),
        (
            3,
            "Persona Ficticia Dos",
            "T",
            "91020254321",
            "Medico  Especialista Ficticio",
        ),
    ] {
        ws.write_string(row, 0, nombre).unwrap();
        ws.write_string(row, 1, cat).unwrap();
        ws.write_string(row, 2, "XV").unwrap();
        ws.write_string(row, 3, ci).unwrap();
        ws.write_string(row, 4, cargo).unwrap();
        ws.write_number(row, 5, 4500.0).unwrap();
        ws.write_number(row, 12, 100.0).unwrap();
        ws.write_number(row, 22, 999.0).unwrap();
        ws.write_number(row, 25, 4600.0).unwrap();
    }
    wb.save(&xlsx_path).unwrap();

    let options = ImportExecutionOptions {
        import_month: true,
        import_catalogs: true,
        import_scales: false,
        import_schema: true,
        strategy: "merge".into(),
        legacy_cuadro_area: None,
        expected_file_sha256: None,
        scale_overrides: BTreeMap::new(),
    };
    let import = |conn: &mut Connection, period: &str| {
        import_workbook_with_options(
            conn,
            &db_path,
            &admin,
            &xlsx_path,
            vec![ImportSheetMapping {
                sheet_name: "FEBRERO 2026".into(),
                target_period: period.into(),
                selected: true,
                replace_existing: false,
                column_overrides: BTreeMap::new(),
            }],
            options.clone(),
        )
        .unwrap()
    };

    // Solo el cargo es nuevo: todo lo demás se reutiliza.
    let first = import(&mut conn, "2026-02");
    assert_eq!(first[0].catalogs_added, 1);
    // Segunda importación: ningún catálogo nuevo.
    let second = import(&mut conn, "2026-03");
    assert_eq!(second[0].catalogs_added, 0);

    let catalogs = get_catalogs(&conn).unwrap();
    assert!(!catalogs.iter().any(|c| c.code.ends_with("-2")));
    let categorias: Vec<_> = catalogs
        .iter()
        .filter(|c| c.catalog_key == "categorias")
        .collect();
    assert_eq!(categorias.len(), 5);
    assert!(categorias
        .iter()
        .any(|c| c.code == "A" && c.label == "Administrativos"));
    assert_eq!(
        catalogs
            .iter()
            .filter(|c| c.catalog_key == "cargos")
            .count(),
        1
    );
    assert_eq!(
        catalogs
            .iter()
            .filter(|c| c.catalog_key == "grupos" && c.code == "XV")
            .count(),
        1
    );

    // Importar esquema no recrea G. ELEC ni duplica Cond. Lab.
    let schema = get_schema(&conn).unwrap();
    assert!(!schema.iter().any(|c| c.key.contains("g_elec")));
    assert_eq!(
        schema.iter().filter(|c| c.key == "cond_laborables").count(),
        1
    );

    // Alta manual duplicada por código, etiqueta o nombre alternativo.
    for (label, code) in [
        ("Administrativo", ""),
        ("A", ""),
        ("Categoría Ficticia Nueva", "A"),
    ] {
        let dup = save_catalog_item(
            &mut conn,
            &admin,
            CatalogItem {
                id: String::new(),
                catalog_key: "categorias".into(),
                code: code.into(),
                label: label.into(),
                sort_order: 99,
                active: true,
                description: String::new(),
                alt_name: String::new(),
            },
        );
        assert!(matches!(dup, Err(RhError::Conflict(_))), "{label}/{code}");
    }

    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn esquema_fijo_candado_solo_base_resto_editable() {
    let mut conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let admin = bootstrap_admin(&mut conn, "root", "Admin", "ClaveSegura2025")
        .unwrap()
        .session
        .user;

    let schema = get_schema(&conn).unwrap();
    assert!(!schema.iter().any(|c| c.key == "g_elec"));
    let cond = schema.iter().find(|c| c.key == "cond_laborables").unwrap();
    assert!(!cond.locked_base);
    assert_eq!(cond.field_type, FieldType::Money);
    assert_eq!(cond.excel_col.as_deref(), Some("M"));
    // Candado solo en ID, Nombre y CI; el resto es editable y eliminable.
    let locked: Vec<&str> = schema
        .iter()
        .filter(|c| c.locked_base)
        .map(|c| c.key.as_str())
        .collect();
    assert_eq!(locked, vec!["id_tarjeta", "nombre", "ci"]);

    // Etiqueta y nota se ajustan siempre, también en una protegida.
    let nombre = schema.iter().find(|c| c.key == "nombre").unwrap().clone();
    let mut nombre_label = nombre.clone();
    nombre_label.label = "Nombre completo".into();
    nombre_label.note = "Nota ajustada".into();
    let saved = save_schema_column(&mut conn, &admin, nombre_label).unwrap();
    let nombre_saved = saved.iter().find(|c| c.key == "nombre").unwrap();
    assert!(nombre_saved.locked_base);
    assert_eq!(nombre_saved.label, "Nombre completo");
    // Pero su estructura no cambia ni se elimina.
    let mut nombre_retyped = nombre.clone();
    nombre_retyped.field_type = FieldType::Money;
    assert!(matches!(
        save_schema_column(&mut conn, &admin, nombre_retyped),
        Err(RhError::Conflict(_))
    ));
    assert!(matches!(
        delete_schema_column(&mut conn, &admin, "nombre"),
        Err(RhError::Conflict(_))
    ));

    // Una no protegida se renombra y ajusta presentación sin candado.
    let mut renamed = cond.clone();
    renamed.label = "Cond. Lab editada".into();
    renamed.visible = !cond.visible;
    renamed.width = cond.width + 10;
    let saved = save_schema_column(&mut conn, &admin, renamed).unwrap();
    let cond_saved = saved.iter().find(|c| c.key == "cond_laborables").unwrap();
    assert!(!cond_saved.locked_base);
    assert_eq!(cond_saved.label, "Cond. Lab editada");
    assert_eq!(cond_saved.width, cond.width + 10);
    // Restaurar la etiqueta para el resto de la prueba.
    let mut restored = cond_saved.clone();
    restored.label = "Cond. Lab".into();
    save_schema_column(&mut conn, &admin, restored).unwrap();

    // Provisional R se edita completo; Provisional S se puede eliminar.
    let mut prov_r = schema.iter().find(|c| c.key == "prov_r").unwrap().clone();
    prov_r.label = "Provisional R editada".into();
    prov_r.note = "Nota propia".into();
    let saved = save_schema_column(&mut conn, &admin, prov_r).unwrap();
    let prov_r_saved = saved.iter().find(|c| c.key == "prov_r").unwrap();
    assert!(!prov_r_saved.locked_base);
    assert_eq!(prov_r_saved.label, "Provisional R editada");
    let saved = delete_schema_column(&mut conn, &admin, "prov_s").unwrap();
    assert!(!saved.iter().any(|c| c.key == "prov_s"));

    // Una columna nueva nunca nace con candado y se puede eliminar.
    let custom = SchemaColumn {
        key: "bono_ficticio".into(),
        label: "Bono Ficticio".into(),
        field_type: FieldType::Money,
        note: String::new(),
        sort_order: 400,
        visible: true,
        sums_to_total: true,
        excel_col: None,
        required: false,
        unique_in_month: false,
        default_value: None,
        catalog_key: None,
        formula: None,
        format: None,
        width: 120,
        editable_by_role: "admin".into(),
        exportable: true,
        locked_base: true,
    };
    let saved = save_schema_column(&mut conn, &admin, custom.clone()).unwrap();
    assert!(
        !saved
            .iter()
            .find(|c| c.key == "bono_ficticio")
            .unwrap()
            .locked_base
    );
    let saved = delete_schema_column(&mut conn, &admin, "bono_ficticio").unwrap();
    assert!(!saved.iter().any(|c| c.key == "bono_ficticio"));

    // G. ELEC no vuelve y un nombre repetido no duplica la columna.
    let mut g_elec = custom.clone();
    g_elec.key = "g_elec".into();
    g_elec.label = "G. ELEC".into();
    g_elec.excel_col = Some("W".into());
    assert!(matches!(
        save_schema_column(&mut conn, &admin, g_elec),
        Err(RhError::Validation(_))
    ));
    let mut dup_label = custom;
    dup_label.key = "cond_lab_2".into();
    dup_label.label = "Cond. Lab".into();
    assert!(matches!(
        save_schema_column(&mut conn, &admin, dup_label),
        Err(RhError::Conflict(_))
    ));
}

#[test]
fn nombres_gestiarh_en_carpeta_archivo_y_respaldo() {
    let path = gestiarh_db_path_from(std::path::Path::new("/base"));
    assert_eq!(
        path,
        std::path::Path::new("/base")
            .join("GestiaRH")
            .join("gestiarh.sqlite")
    );
    assert_eq!(
        gestiarh_backup_file_name("20261228_183000_000"),
        "gestiarh_backup_20261228_183000_000.sqlite"
    );
}

#[test]
fn test_v13_migration_removes_retired_columns_and_preserves_data() {
    let tmp_dir = std::env::temp_dir().join(format!("rh_v13_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("v13.sqlite");
    let month_id;
    {
        let mut conn = open_database(&db_path).unwrap();
        let admin = bootstrap_admin(&mut conn, "adm_v13", "Admin V13", "ClaveSegura2025")
            .unwrap()
            .session
            .user;
        let m = create_empty_month(&conn, &admin, "2026-01", "Enero 2026").unwrap();
        month_id = m.month_id.clone();
        let w1 = sample_worker(
            "w-v13-1",
            &m.month_id,
            "89010112345",
            "Plantilla",
            "Plantilla",
        );
        save_worker(&mut conn, &admin, w1).unwrap();
        let w2 = sample_worker(
            "w-v13-2",
            &m.month_id,
            "90020212346",
            "Plantilla",
            "Plantilla",
        );
        save_worker(&mut conn, &admin, w2).unwrap();

        // Degradar a v12: columnas retiradas, situación «Plantilla», catálogo
        // con Plantilla, columnas de esquema retiradas y una personalizada.
        conn.execute_batch(
            "ALTER TABLE workers ADD COLUMN plaza TEXT NOT NULL DEFAULT 'Plantilla';
             ALTER TABLE workers ADD COLUMN certificado_medico INTEGER NOT NULL DEFAULT 0;
             ALTER TABLE workers ADD COLUMN licencia_maternidad INTEGER NOT NULL DEFAULT 0;
             UPDATE workers SET vinculo = 'Plantilla';
             UPDATE workers SET certificado_medico = 1 WHERE id = 'w-v13-1';
             UPDATE workers SET licencia_maternidad = 1 WHERE id = 'w-v13-2';
             UPDATE workers SET fields_json = '{\"plaza\":\"X\",\"nota_prueba\":\"ok\"}'
              WHERE id = 'w-v13-1';
             INSERT OR IGNORE INTO catalogs
                 (id, catalog_key, code, label, sort_order, active, description, alt_name)
             VALUES ('vin-PL', 'vinculos', 'PL', 'Plantilla', 5, 1, '', '');
             INSERT OR IGNORE INTO schema_columns
                 (key, label, field_type, note, sort_order, visible, sums_to_total,
                  excel_col, required, unique_in_month, catalog_key, width,
                  exportable, locked_base)
             VALUES
                 ('plaza', 'Plaza', 'text', '', 200, 1, 0, NULL, 0, 0, NULL, 100, 1, 0),
                 ('certificado_medico', 'Cert. médico', 'boolean', '', 201, 1, 0, NULL, 0, 0, NULL, 100, 1, 0),
                 ('licencia_maternidad', 'Lic. maternidad', 'boolean', '', 202, 1, 0, NULL, 0, 0, NULL, 100, 1, 0),
                 ('extra_prueba', 'Extra prueba', 'money', 'Mía', 210, 1, 1, NULL, 0, 0, NULL, 100, 1, 0);
             INSERT OR REPLACE INTO worker_amounts (worker_id, column_key, amount_cents)
             VALUES ('w-v13-1', 'extra_prueba', 77700);
             DELETE FROM schema_migrations WHERE version >= 13;",
        )
        .unwrap();
    }

    let conn = open_database(&db_path).unwrap();
    let ver: i64 = conn
        .query_row("SELECT MAX(version) FROM schema_migrations", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(ver, 13);
    assert!(
        !list_backups(&conn).unwrap().is_empty(),
        "copia previa a migrar"
    );

    let mut stmt = conn.prepare("PRAGMA table_info(workers)").unwrap();
    let cols: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    for retired in ["plaza", "certificado_medico", "licencia_maternidad"] {
        assert!(
            !cols.iter().any(|c| c == retired),
            "queda columna {retired}"
        );
    }
    drop(stmt);

    let workers = load_month_workers(&conn, &month_id).unwrap();
    assert_eq!(workers.len(), 2);
    let w1 = workers.iter().find(|w| w.id == "w-v13-1").unwrap();
    assert_eq!(w1.vinculo, "Cert. médico");
    assert_eq!(
        w1.fields.get("nota_prueba").and_then(|v| v.as_str()),
        Some("ok")
    );
    assert!(!w1.fields.contains_key("plaza"));
    let w2 = workers.iter().find(|w| w.id == "w-v13-2").unwrap();
    assert_eq!(w2.vinculo, "Lic. maternidad");

    let amount: i64 = conn
        .query_row(
            "SELECT amount_cents FROM worker_amounts
             WHERE worker_id = 'w-v13-1' AND column_key = 'extra_prueba'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(amount, 77_700);

    let schema = get_schema(&conn).unwrap();
    for retired in ["plaza", "certificado_medico", "licencia_maternidad"] {
        assert!(!schema.iter().any(|c| c.key == retired));
    }
    assert!(
        schema.iter().any(|c| c.key == "extra_prueba"),
        "personalizada intacta"
    );
    assert!(schema.iter().any(|c| c.key == "sexo"));

    let catalogs = get_catalogs(&conn).unwrap();
    assert!(!catalogs
        .iter()
        .any(|c| c.catalog_key == "vinculos" && c.label == "Plantilla"));
    assert!(catalogs
        .iter()
        .any(|c| c.catalog_key == "vinculos" && c.label == "Cert. médico"));
    assert!(catalogs
        .iter()
        .any(|c| c.catalog_key == "vinculos" && c.label == "Lic. maternidad"));

    let mut fk_stmt = conn.prepare("PRAGMA foreign_key_check").unwrap();
    assert!(fk_stmt.query_map([], |_| Ok(())).unwrap().next().is_none());
    drop(fk_stmt);
    drop(conn);
    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn test_default_schema_exact_33_columns_with_sexo() {
    let conn = Connection::open_in_memory().unwrap();
    run_migrations(&conn).unwrap();
    let schema = get_schema(&conn).unwrap();
    let got: Vec<(&str, &str, i64, bool)> = schema
        .iter()
        .map(|c| (c.key.as_str(), c.label.as_str(), c.sort_order, c.visible))
        .collect();
    let expected: Vec<(&str, &str, i64, bool)> = vec![
        ("id_tarjeta", "ID", 5, true),
        ("nombre", "Nombre y apellidos", 10, true),
        ("categoria", "Categoría", 15, true),
        ("grupo", "Grupo Salarial", 20, true),
        ("ci", "CI", 25, true),
        ("sexo", "Sexo", 27, true),
        ("cargo", "Cargo actual", 30, true),
        ("estamento", "Área", 35, true),
        ("es_cuadro", "Cuadro", 40, false),
        ("vac_acumuladas", "Vac. Acumuladas", 43, true),
        ("vinculo", "Situación laboral", 45, true),
        ("sal_escala", "Sal. Escala", 55, true),
        ("antig_anios", "Antig. años", 60, true),
        ("antiguedad", "Antigüedad", 65, true),
        ("antig_1", "Cond. esp. 1", 70, false),
        ("antig_2", "Cond. esp. 2", 75, false),
        ("antig_3", "Cond. esp. GB", 80, false),
        ("antig_4", "Cond. esp. 3", 85, false),
        ("cond_laborables", "Cond. Lab", 90, true),
        ("cond_especiales", "Cond. Esp", 95, true),
        ("sium", "SIUM", 100, false),
        ("maestria", "Maestría", 105, true),
        ("cat_docente", "Cat. Docente A", 110, true),
        ("cat_docente_b", "Cat. Docente B", 115, false),
        ("cat_docente_c", "Cat. Docente C", 120, false),
        ("prov_r", "Provisional R", 125, false),
        ("prov_s", "Provisional S", 130, false),
        ("as_doc", "A.S. DOC", 135, false),
        ("pac_hosp", "Pac. Hosp.", 140, true),
        ("c_espc", "C. ESPC", 145, false),
        ("ptes_hosp_x", "Cond. esp. P. Hosp.", 150, false),
        ("guayabo", "Guayabo", 155, true),
        ("total_calculado", "Total a cobrar", 165, true),
    ];
    assert_eq!(got, expected);
    let sexo = schema.iter().find(|c| c.key == "sexo").unwrap();
    assert!(sexo.exportable);
    assert_eq!(sexo.editable_by_role, "none");
    assert!(!sexo.sums_to_total);

    let catalogs = get_catalogs(&conn).unwrap();
    assert!(!catalogs
        .iter()
        .any(|c| c.catalog_key == "vinculos" && c.label == "Plantilla"));
}

#[test]
fn test_empty_vinculo_custom_columns_sum_and_persist_and_sexo_export() {
    use calamine::{open_workbook, Reader, Xlsx};

    let tmp_dir = std::env::temp_dir().join(format!("rh_v13b_{}", Uuid::new_v4()));
    fs::create_dir_all(&tmp_dir).unwrap();
    let db_path = tmp_dir.join("b.sqlite");
    let mut conn = open_database(&db_path).unwrap();
    let admin = bootstrap_admin(&mut conn, "adm_v13b", "Admin V13B", "ClaveSegura2025")
        .unwrap()
        .session
        .user;
    let m = create_empty_month(&conn, &admin, "2026-02", "Febrero 2026").unwrap();

    let custom = |key: &str, label: &str, ty: FieldType, sums: bool, ord: i64| SchemaColumn {
        key: key.into(),
        label: label.into(),
        field_type: ty,
        note: String::new(),
        sort_order: ord,
        visible: true,
        sums_to_total: sums,
        excel_col: None,
        required: false,
        unique_in_month: false,
        default_value: None,
        catalog_key: None,
        formula: None,
        format: None,
        width: 120,
        editable_by_role: "admin".into(),
        exportable: true,
        locked_base: false,
    };
    save_schema_column(
        &mut conn,
        &admin,
        custom("bono_extra", "Bono extra", FieldType::Money, true, 160),
    )
    .unwrap();
    save_schema_column(
        &mut conn,
        &admin,
        custom("conteo", "Conteo", FieldType::Integer, false, 161),
    )
    .unwrap();
    save_schema_column(
        &mut conn,
        &admin,
        custom("nota_corta", "Nota corta", FieldType::Text, false, 162),
    )
    .unwrap();
    save_schema_column(
        &mut conn,
        &admin,
        custom("marca", "Marca", FieldType::Boolean, false, 163),
    )
    .unwrap();

    // Rechazos: columnas retiradas, Sexo duplicado y suma en tipo no dinero.
    for bad in [
        custom("plaza", "Plaza", FieldType::Text, false, 170),
        custom(
            "certificado_medico",
            "Cert. médico",
            FieldType::Boolean,
            false,
            171,
        ),
        custom(
            "licencia_maternidad",
            "Lic. maternidad",
            FieldType::Boolean,
            false,
            172,
        ),
        custom("sexo_2", "Sexo", FieldType::Text, false, 173),
        custom("conteo_suma", "Conteo suma", FieldType::Integer, true, 174),
    ] {
        assert!(
            save_schema_column(&mut conn, &admin, bad).is_err(),
            "debió rechazar la columna"
        );
    }

    // Situación vacía válida; dígito 10 del CI impar -> F.
    let mut w = sample_worker("", &m.month_id, "00120545678", "Plantilla", "");
    w.fields
        .insert("bono_extra".into(), serde_json::json!(12_345));
    w.fields.insert("conteo".into(), serde_json::json!(7));
    w.fields
        .insert("nota_corta".into(), serde_json::json!("turno noche"));
    w.fields.insert("marca".into(), serde_json::json!(true));
    let saved = save_worker(&mut conn, &admin, w).unwrap();
    assert_eq!(saved.vinculo, "");
    assert_eq!(saved.fields.get("sexo").and_then(|v| v.as_str()), Some("F"));
    // sal_escala 450000 + sium 35000 + bono_extra 12345
    assert_eq!(saved.calculated_total_cents.0, 497_345);
    assert_eq!(saved.fields.get("conteo").and_then(|v| v.as_i64()), Some(7));
    assert_eq!(
        saved.fields.get("nota_corta").and_then(|v| v.as_str()),
        Some("turno noche")
    );
    assert_eq!(
        saved.fields.get("marca").and_then(|v| v.as_bool()),
        Some(true)
    );

    // Dinero en worker_amounts; el resto en fields_json; sexo no se guarda.
    let bono: i64 = conn
        .query_row(
            "SELECT amount_cents FROM worker_amounts WHERE worker_id = ?1 AND column_key = 'bono_extra'",
            params![saved.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(bono, 12_345);
    let fields_json: String = conn
        .query_row(
            "SELECT fields_json FROM workers WHERE id = ?1",
            params![saved.id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(fields_json.contains("conteo"));
    assert!(!fields_json.contains("bono_extra"));
    assert!(!fields_json.contains("\"sexo\""));

    // Dígito 10 par -> M.
    let w2 = sample_worker("", &m.month_id, "00120545688", "Plantilla", "Cert. médico");
    let saved2 = save_worker(&mut conn, &admin, w2).unwrap();
    assert_eq!(
        saved2.fields.get("sexo").and_then(|v| v.as_str()),
        Some("M")
    );

    // Sexo sale en la exportación Excel con su encabezado y valor derivado,
    // y el formato N/K/S elegido por columna llega al archivo.
    let xlsx_path = tmp_dir.join("febrero.xlsx");
    let mut column_formats = std::collections::BTreeMap::new();
    column_formats.insert(
        "nombre".to_string(),
        crate::models::ColumnTextFormat {
            bold: true,
            italic: true,
            underline: true,
        },
    );
    export_workbook_from_db(
        &conn,
        &admin,
        &xlsx_path,
        ExportScope::SingleMonth {
            month_id: m.month_id.clone(),
        },
        &column_formats,
    )
    .unwrap();
    {
        use std::io::Read;
        let file = fs::File::open(&xlsx_path).unwrap();
        let mut zip = zip::ZipArchive::new(file).unwrap();
        let mut styles = String::new();
        zip.by_name("xl/styles.xml")
            .unwrap()
            .read_to_string(&mut styles)
            .unwrap();
        assert!(styles.contains("<b/>"), "negrita en estilos Excel");
        assert!(styles.contains("<i/>"), "cursiva en estilos Excel");
        assert!(styles.contains("<u/>"), "subrayado en estilos Excel");
    }
    let mut wb: Xlsx<_> = open_workbook(&xlsx_path).unwrap();
    let sheet_name = wb.sheet_names()[0].clone();
    let range = wb.worksheet_range(&sheet_name).unwrap();
    let cells: Vec<String> = range.cells().map(|(_, _, c)| c.to_string()).collect();
    assert!(
        cells.iter().any(|c| c == "Sexo"),
        "encabezado Sexo en Excel"
    );
    assert!(cells.iter().any(|c| c == "F"), "valor F derivado en Excel");
    assert!(cells.iter().any(|c| c == "M"), "valor M derivado en Excel");
    assert!(!cells.iter().any(|c| c == "Plaza"), "sin columna Plaza");

    drop(conn);
    let _ = fs::remove_dir_all(&tmp_dir);
}

#[test]
fn test_pdf_landscape_mediabox_842x595() {
    use crate::pdf::{build_report_pdf, PdfOrientation};
    let lines = vec![
        "TH| Nombre | Sexo".to_string(),
        "Ana Ficticia | F".to_string(),
    ];
    let portrait = String::from_utf8(build_report_pdf(
        "Institución Ficticia",
        "Informe",
        "Vertical",
        &lines,
        PdfOrientation::Portrait,
    ))
    .unwrap();
    assert!(portrait.contains("/MediaBox [0 0 595 842]"));
    let landscape = String::from_utf8(build_report_pdf(
        "Institución Ficticia",
        "Informe",
        "Horizontal",
        &lines,
        PdfOrientation::from_frontend(Some("horizontal")),
    ))
    .unwrap();
    assert!(landscape.contains("/MediaBox [0 0 842 595]"));
    assert_eq!(
        PdfOrientation::from_frontend(Some("vertical")),
        PdfOrientation::Portrait
    );
    assert_eq!(
        PdfOrientation::from_frontend(None),
        PdfOrientation::Portrait
    );
}
