//! Datos semilla: columnas base, metadatos y catálogos por defecto.

use std::collections::HashMap;

use rusqlite::{params, Connection};

use crate::error::RhResult;
use crate::models::ESTAMENTOS;

pub(super) fn seed_v4_schema_columns(conn: &Connection) -> RhResult<()> {
    let v4_cols = [
        BaseColumnSeed {
            key: "id_tarjeta",
            label: "ID",
            field_type: "integer",
            note: "Consecutivo numérico anual de tarjeta RRHH",
            sort_order: 5,
            visible: 1,
            sums_to_total: 0,
            excel_col: None,
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 95,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "es_cuadro",
            label: "Cuadro",
            field_type: "boolean",
            note: "Marcador Sí/No de dirigente o cuadro",
            sort_order: 56,
            visible: 0,
            sums_to_total: 0,
            excel_col: None,
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 85,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "certificado_medico",
            label: "Cert. médico",
            field_type: "boolean",
            note: "Incidencia por certificado médico",
            sort_order: 585,
            visible: 0,
            sums_to_total: 0,
            excel_col: None,
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 105,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "licencia_maternidad",
            label: "Lic. maternidad",
            field_type: "boolean",
            note: "Incidencia por licencia de maternidad",
            sort_order: 586,
            visible: 0,
            sums_to_total: 0,
            excel_col: None,
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 115,
            exportable: 1,
            locked_base: 1,
        },
    ];
    for col in v4_cols {
        conn.execute(
            "INSERT OR IGNORE INTO schema_columns (
                key, label, field_type, note, sort_order, visible, sums_to_total,
                excel_col, required, unique_in_month, catalog_key, width, exportable, locked_base
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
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
                col.width,
                col.exportable,
                col.locked_base
            ],
        )?;
    }
    Ok(())
}

pub(super) struct BaseColumnSeed<'a> {
    pub(super) key: &'a str,
    pub(super) label: &'a str,
    pub(super) field_type: &'a str,
    pub(super) note: &'a str,
    pub(super) sort_order: i64,
    pub(super) visible: i64,
    pub(super) sums_to_total: i64,
    pub(super) excel_col: Option<&'a str>,
    pub(super) required: i64,
    pub(super) unique_in_month: i64,
    pub(super) catalog_key: Option<&'a str>,
    pub(super) width: i64,
    pub(super) exportable: i64,
    pub(super) locked_base: i64,
}

pub(super) fn seed_v2_metadata(conn: &Connection) -> RhResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO schema_columns (
            key, label, field_type, note, sort_order, visible, sums_to_total,
            excel_col, required, unique_in_month, catalog_key, width, exportable, locked_base
        ) VALUES (
            'plaza', 'Plaza', 'text',
            'Identificador de plaza (permite pluriempleo con mismo CI)',
            59, 1, 0, NULL, 1, 0, NULL, 135, 1, 1
        )",
        [],
    )?;

    // Escalas salariales de referencia estructural (grupos 1 al 32 editables por Admin;
    // nunca incluye datos personales).
    let mut presets: HashMap<&str, (i64, &str)> = HashMap::new();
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
        presets.insert(g, (cents, desc));
    }
    for (idx, grupo) in crate::ci::ROMAN_GROUPS_1_TO_32.iter().enumerate() {
        let num = idx + 1;
        let ord = (num as i64) * 10;
        let (cents, desc) = presets.get(grupo).copied().unwrap_or((0_i64, ""));
        let desc_final = if desc.is_empty() {
            format!("Grupo salarial {num}")
        } else {
            desc.to_string()
        };
        conn.execute(
            "INSERT OR IGNORE INTO salary_scales (
                grupo, salario_escala_cents, description, sort_order
             ) VALUES (?1, ?2, ?3, ?4)",
            params![grupo, cents, desc_final, ord],
        )?;
    }

    // Widgets iniciales de dashboard únicamente si la tabla está vacía.
    let w_sql = "SELECT COUNT(*) FROM dashboard_widgets";
    let w_count: i64 = conn.query_row(w_sql, [], |r| r.get(0))?;
    if w_count == 0 {
        let widgets = [
            (
                "kpi-nomina",
                "kpi",
                "Nómina total",
                "Total del mes, incluidas columnas ocultas",
                "sum",
                "total_calculado",
                None::<&str>,
                None::<&str>,
                10_i64,
                None::<&str>,
                None::<&str>,
            ),
            (
                "kpi-plazas",
                "kpi",
                "Trabajadores activos",
                "Registros del periodo",
                "count",
                "ci",
                None,
                None,
                20,
                None,
                None,
            ),
            (
                "kpi-mision",
                "kpi",
                "En misión",
                "Personal en colaboración externa",
                "mision",
                "vinculo",
                None,
                None,
                30,
                Some("vinculo"),
                Some("Misión"),
            ),
            (
                "kpi-pluri",
                "kpi",
                "Pluriempleo",
                "Plazas secundarias activas",
                "pluriempleo",
                "vinculo",
                None,
                None,
                40,
                Some("vinculo"),
                Some("Pluriempleo"),
            ),
            (
                "kpi-vac",
                "kpi",
                "Plazas vacantes",
                "Sin ocupación registrada",
                "vacantes",
                "plazaOcupada",
                None,
                None,
                50,
                None,
                None,
            ),
            (
                "chart-est",
                "chart",
                "Nómina por área",
                "Distribución en CUP calculada",
                "sum",
                "total_calculado",
                Some("estamento"),
                Some("bar"),
                60,
                None,
                None,
            ),
            (
                "chart-vin",
                "chart",
                "Composición por situación laboral",
                "Cantidad de plazas",
                "count",
                "ci",
                Some("vinculo"),
                Some("pie"),
                70,
                None,
                None,
            ),
            (
                "chart-grp",
                "chart",
                "Masa salarial por escala salarial",
                "Grupo 1 al 32",
                "sum",
                "total_calculado",
                Some("grupo"),
                Some("bar"),
                80,
                None,
                None,
            ),
        ];
        for (id, k, t, sub, m, col, grp, ct, ord, fk, fv) in widgets {
            conn.execute(
                "INSERT INTO dashboard_widgets (
                    id, kind, title, subtitle, metric, column_key,
                    group_by, chart_type, sort_order, filter_key, filter_value
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                params![id, k, t, sub, m, col, grp, ct, ord, fk, fv],
            )?;
        }
    }

    Ok(())
}

/// Siembra únicamente metadatos estructurales (esquema fijo y catálogos base).
/// Nunca siembra trabajadores demo ni usuarios ni contraseñas prellenadas.
pub(super) fn seed_default_schema_and_catalogs(conn: &Connection) -> RhResult<()> {
    let base_cols = [
        BaseColumnSeed {
            key: "nombre",
            label: "Nombre y apellidos",
            field_type: "text",
            note: "Columna A Excel",
            sort_order: 10,
            visible: 1,
            sums_to_total: 0,
            excel_col: Some("A"),
            required: 1,
            unique_in_month: 0,
            catalog_key: None,
            width: 220,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "categoria",
            label: "Categoría",
            field_type: "catalog",
            note: "Categoría ocupacional (C,T,S,O,A)",
            sort_order: 20,
            visible: 1,
            sums_to_total: 0,
            excel_col: Some("B"),
            required: 1,
            unique_in_month: 0,
            catalog_key: Some("categorias"),
            width: 90,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "grupo",
            label: "Grupo Salarial",
            field_type: "catalog",
            note: "Grupo escala salarial I–XXXII",
            sort_order: 30,
            visible: 1,
            sums_to_total: 0,
            excel_col: Some("C"),
            required: 1,
            unique_in_month: 0,
            catalog_key: Some("grupos"),
            width: 110,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "ci",
            label: "CI",
            field_type: "ci11",
            note: "Carnet de identidad (11 dígitos)",
            sort_order: 40,
            visible: 1,
            sums_to_total: 0,
            excel_col: Some("D"),
            required: 1,
            unique_in_month: 0,
            catalog_key: None,
            width: 130,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "cargo",
            label: "Cargo actual",
            field_type: "catalog",
            note: "Columna E Excel",
            sort_order: 50,
            visible: 1,
            sums_to_total: 0,
            excel_col: Some("E"),
            required: 1,
            unique_in_month: 0,
            catalog_key: Some("cargos"),
            width: 200,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "estamento",
            label: "Área",
            field_type: "catalog",
            note: "Definido por separador de sección",
            sort_order: 55,
            visible: 1,
            sums_to_total: 0,
            excel_col: None,
            required: 1,
            unique_in_month: 0,
            catalog_key: Some("estamentos"),
            width: 155,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "vinculo",
            label: "Situación laboral",
            field_type: "catalog",
            note: "Plantilla, Pluriempleo, Contrato Determinado, Misión y prestaciones",
            sort_order: 58,
            visible: 1,
            sums_to_total: 0,
            excel_col: None,
            required: 1,
            unique_in_month: 0,
            catalog_key: Some("vinculos"),
            width: 155,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "sal_escala",
            label: "Sal. Escala",
            field_type: "money",
            note: "Columna F Excel (desde escala salarial)",
            sort_order: 60,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("F"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 120,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "antig_anios",
            label: "Antig. años",
            field_type: "text",
            note: "Antigüedad calculada desde historial laboral (años.meses)",
            sort_order: 70,
            visible: 0,
            sums_to_total: 0,
            excel_col: Some("G"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 100,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "antiguedad",
            label: "Antigüedad",
            field_type: "money",
            note: "Columna H Excel",
            sort_order: 80,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("H"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 115,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "antig_1",
            label: "Cond. esp. 1",
            field_type: "money",
            note: "Condición especial 1 (columna I)",
            sort_order: 90,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("I"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 115,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "antig_2",
            label: "Cond. esp. 2",
            field_type: "money",
            note: "Condición especial 2 (columna J)",
            sort_order: 100,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("J"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 115,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "antig_3",
            label: "Cond. esp. GB",
            field_type: "money",
            note: "Condición especial GB (columna K)",
            sort_order: 110,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("K"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 120,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "antig_4",
            label: "Cond. esp. 3",
            field_type: "money",
            note: "Condición especial 3 (columna L)",
            sort_order: 120,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("L"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 115,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "cond_laborables",
            label: "Cond. Lab",
            field_type: "money",
            note: "Columna M Excel",
            sort_order: 130,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("M"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 115,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "cond_especiales",
            label: "Cond. Esp",
            field_type: "money",
            note: "Columna N Excel",
            sort_order: 140,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("N"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 115,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "sium",
            label: "SIUM",
            field_type: "money",
            note: "Columna O Excel (oculta, suma al total)",
            sort_order: 150,
            visible: 0,
            sums_to_total: 1,
            excel_col: Some("O"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 105,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "maestria",
            label: "Maestría",
            field_type: "money",
            note: "Columna P Excel",
            sort_order: 160,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("P"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 105,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "cat_docente",
            label: "Cat. Docente A",
            field_type: "money",
            note: "Columna Q Excel",
            sort_order: 170,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("Q"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 120,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "prov_r",
            label: "Provisional R",
            field_type: "money",
            note: "Columna R sin encabezado fijo",
            sort_order: 180,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("R"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 110,
            exportable: 1,
            locked_base: 0,
        },
        BaseColumnSeed {
            key: "prov_s",
            label: "Provisional S",
            field_type: "money",
            note: "Columna S sin encabezado fijo",
            sort_order: 190,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("S"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 110,
            exportable: 1,
            locked_base: 0,
        },
        BaseColumnSeed {
            key: "as_doc",
            label: "A.S. DOC",
            field_type: "money",
            note: "Columna T Excel (oculta, suma al total)",
            sort_order: 200,
            visible: 0,
            sums_to_total: 1,
            excel_col: Some("T"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 105,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "pac_hosp",
            label: "Pac. Hosp.",
            field_type: "money",
            note: "Columna U Excel",
            sort_order: 210,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("U"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 115,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "c_espc",
            label: "C. ESPC",
            field_type: "money",
            note: "Columna V Excel",
            sort_order: 220,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("V"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 105,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "ptes_hosp_x",
            label: "Cond. esp. P. Hosp.",
            field_type: "money",
            note: "Columna X Excel (oculta, suma al total)",
            sort_order: 240,
            visible: 0,
            sums_to_total: 1,
            excel_col: Some("X"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 135,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "guayabo",
            label: "Guayabo",
            field_type: "money",
            note: "Columna Y Excel",
            sort_order: 250,
            visible: 1,
            sums_to_total: 1,
            excel_col: Some("Y"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 105,
            exportable: 1,
            locked_base: 1,
        },
        BaseColumnSeed {
            key: "total_calculado",
            label: "Total a cobrar",
            field_type: "calculated",
            note: "Calculado desde todas las columnas con suma (incluye ocultas). Audita contra Z.",
            sort_order: 260,
            visible: 1,
            sums_to_total: 0,
            excel_col: Some("Z"),
            required: 0,
            unique_in_month: 0,
            catalog_key: None,
            width: 135,
            exportable: 1,
            locked_base: 1,
        },
    ];

    for col in base_cols {
        conn.execute(
            "INSERT OR IGNORE INTO schema_columns (
                key, label, field_type, note, sort_order, visible, sums_to_total,
                excel_col, required, unique_in_month, catalog_key, width, exportable, locked_base
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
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
                col.width,
                col.exportable,
                col.locked_base
            ],
        )?;
    }

    for (idx, est) in ESTAMENTOS.iter().enumerate() {
        let est_id = format!("est-{idx}");
        let est_code = format!("E{}", idx + 1);
        let sort_order = (idx as i64 + 1) * 10;
        let desc = format!("Área organizativa {est}");
        conn.execute(
            "INSERT OR IGNORE INTO catalogs (id, catalog_key, code, label, sort_order, active, description)
             VALUES (?1, 'estamentos', ?2, ?3, ?4, 1, ?5)",
            params![est_id, est_code, est, sort_order, desc],
        )?;
    }

    for (idx, (code, label, alt, desc)) in [
        (
            "C",
            "Cuadros",
            "Cuadro",
            "Personal con funciones de dirección",
        ),
        ("T", "Técnicos", "Técnico", "Personal técnico y profesional"),
        (
            "S",
            "Servicios",
            "Servicio",
            "Personal de servicios de apoyo",
        ),
        ("O", "Operarios", "Operario", "Personal operario"),
        (
            "A",
            "Administrativos",
            "Administrativo",
            "Personal administrativo",
        ),
    ]
    .iter()
    .enumerate()
    {
        let id = format!("cat-{code}");
        let ord = (idx as i64 + 1) * 10;
        conn.execute(
            "INSERT OR IGNORE INTO catalogs (id, catalog_key, code, label, sort_order, active, alt_name, description)
             VALUES (?1, 'categorias', ?2, ?3, ?4, 1, ?5, ?6)",
            params![id, code, label, ord, alt, desc],
        )?;
    }

    for (idx, (code, label, desc)) in [
        ("PL", "Plantilla", "Personal propio en plantilla aprobada"),
        ("PM", "Pluriempleo", "Segunda plaza laboral autorizada"),
        (
            "CD",
            "Contrato Determinado",
            "Personal contratado por tiempo determinado",
        ),
        ("MI", "Misión", "Personal en colaboración internacional"),
        (
            "PE",
            "Prestación Económica",
            "Personal acogido a prestación económica",
        ),
        (
            "PS",
            "Prestación Social",
            "Personal acogido a prestación social",
        ),
        ("SB", "Subsidio", "Personal acogido a subsidio salarial"),
        ("PJ", "Peritaje", "Personal en proceso de peritaje médico"),
        (
            "LS",
            "Licencia sin Sueldo",
            "Personal con licencia sin sueldo",
        ),
        (
            "CM",
            "Cert. médico",
            "Personal con certificado médico vigente",
        ),
        (
            "LM",
            "Lic. maternidad",
            "Personal en licencia de maternidad",
        ),
    ]
    .iter()
    .enumerate()
    {
        let id = format!("vin-{code}");
        let ord = (idx as i64 + 1) * 10;
        conn.execute(
            "INSERT OR IGNORE INTO catalogs (id, catalog_key, code, label, sort_order, active, description)
             VALUES (?1, 'vinculos', ?2, ?3, ?4, 1, ?5)",
            params![id, code, label, ord, desc],
        )?;
    }

    Ok(())
}
