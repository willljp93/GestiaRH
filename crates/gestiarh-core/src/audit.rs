use chrono::{Datelike, NaiveDate, Utc};
use rusqlite::{params, Connection};
use std::collections::HashMap;
use uuid::Uuid;

use crate::auth::require_admin;
use crate::ci::{normalize_grupo, Ci11};
use crate::error::{RhError, RhResult};
use crate::models::{
    AuditBatchOutcome, AuditBatchResult, AuditItem, AuditSeverity, AuditStatus, UserAccount,
    WorkHistoryPeriod, WorkHistorySummary, WorkerRecord,
};
use crate::money::MoneyCents;

pub fn parse_iso_date_strict(s: &str) -> RhResult<NaiveDate> {
    let trimmed = s.trim();
    NaiveDate::parse_from_str(trimmed, "%Y-%m-%d").map_err(|_| {
        RhError::Validation(format!(
            "Fecha inválida '{trimmed}'. Usa formato AAAA-MM-DD."
        ))
    })
}

fn add_calendar_months(date: NaiveDate, months: u32) -> NaiveDate {
    let total_m = (date.year() as i64) * 12 + (date.month0() as i64) + (months as i64);
    let y = total_m.div_euclid(12) as i32;
    let m = (total_m.rem_euclid(12) + 1) as u32;
    let mut d = date.day();
    while d > 28 {
        if let Some(valid) = NaiveDate::from_ymd_opt(y, m, d) {
            return valid;
        }
        d -= 1;
    }
    NaiveDate::from_ymd_opt(y, m, d).unwrap_or(date)
}

fn interval_full_months_and_rem_days(start: NaiveDate, end_excl: NaiveDate) -> (u32, i64) {
    if end_excl <= start {
        return (0, 0);
    }
    let approx = ((end_excl.year() - start.year()) * 12
        + (end_excl.month0() as i32 - start.month0() as i32))
        .max(0) as u32;
    let mut months = approx;
    while add_calendar_months(start, months) > end_excl && months > 0 {
        months -= 1;
    }
    while add_calendar_months(start, months + 1) <= end_excl {
        months += 1;
    }
    let reached = add_calendar_months(start, months);
    let rem_days = (end_excl - reached).num_days().max(0);
    (months, rem_days)
}

pub fn compute_work_history_summary_as_of(
    ci: &str,
    periods: &[WorkHistoryPeriod],
    as_of: NaiveDate,
) -> RhResult<WorkHistorySummary> {
    if periods.is_empty() {
        return Ok(WorkHistorySummary {
            ci: ci.to_string(),
            periods: Vec::new(),
            total_years: 0,
            total_months: 0,
            formatted_years_months: "0.00".to_string(),
            tooltip: "Sin períodos en historial laboral".to_string(),
        });
    }

    let mut intervals: Vec<(NaiveDate, NaiveDate)> = Vec::with_capacity(periods.len());
    for p in periods {
        let start = parse_iso_date_strict(&p.fecha_inicio)?;
        let fin_str = p.fecha_fin.as_deref().map(str::trim).unwrap_or("");
        let end_inc = if fin_str.is_empty() {
            as_of
        } else {
            let parsed = parse_iso_date_strict(fin_str)?;
            if parsed < start {
                return Err(RhError::Validation(format!(
                    "La fecha de fin ({fin_str}) no puede ser anterior al inicio ({}).",
                    p.fecha_inicio
                )));
            }
            parsed
        };
        if end_inc >= start {
            if let Some(end_excl) = end_inc.succ_opt() {
                intervals.push((start, end_excl));
            }
        }
    }

    intervals.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)));
    let mut merged: Vec<(NaiveDate, NaiveDate)> = Vec::new();
    for (s, e) in intervals {
        if let Some(last) = merged.last_mut() {
            if s <= last.1 {
                if e > last.1 {
                    last.1 = e;
                }
                continue;
            }
        }
        merged.push((s, e));
    }

    let mut total_months_acc = 0_u32;
    let mut rem_days_acc = 0_i64;
    for (s, e) in merged {
        let (m, d) = interval_full_months_and_rem_days(s, e);
        total_months_acc += m;
        rem_days_acc += d;
    }
    total_months_acc += (rem_days_acc / 30) as u32;
    let total_years = total_months_acc / 12;
    let total_months = total_months_acc % 12;
    let formatted_years_months = format!("{total_years}.{total_months:02}");
    let n_periods = periods.len();
    let tooltip = format!(
        "{total_years} año(s) y {total_months} mes(es) · {n_periods} periodo(s) en historial"
    );

    Ok(WorkHistorySummary {
        ci: ci.to_string(),
        periods: periods.to_vec(),
        total_years,
        total_months,
        formatted_years_months,
        tooltip,
    })
}

/// Calcula la bonificación mensual por antigüedad según Resolución 17/2026 del MTSS (en centavos):
/// - Vacantes y personal no propio (Pluriempleo, Contrato Determinado, Misión, Prestaciones,
///   Subsidio, Peritaje, Licencia sin Sueldo): 0.
/// - Personal propio de oficina / administrativos: 0.
/// - Operarios y servicios vitales propios: 500/700/900/1100/1300/1500 CUP a 5/10/15/20/25/30 años
///   y +200 CUP cada 2 años adicionales desde 30.
/// - Personal propio de salud: 1000/1400/1800/2200/2600/3000 CUP a 5/10/15/20/25/30 años
///   y +400 CUP cada 2 años adicionales desde 30.
pub fn compute_res17_antiguedad_cents(w: &WorkerRecord, completed_years: u32) -> i64 {
    // Personal propio: situación vacía (antes «Plantilla») o en Cert. médico /
    // Lic. maternidad. Pluriempleo/contrato/misión/prestaciones no bonifican.
    let vin = w.vinculo.trim().to_lowercase();
    let propio = vin.is_empty()
        || vin == "plantilla"
        || vin.starts_with("cert")
        || vin.contains("maternidad");
    if !w.plaza_ocupada || !propio {
        return 0;
    }
    let cat = w.categoria.trim().to_ascii_lowercase();
    let is_oficina = matches!(
        cat.as_str(),
        "a" | "admin" | "administrativo" | "administrativos" | "oficina"
    ) || cat.contains("oficina")
        || cat.starts_with("administrativ");
    if is_oficina {
        return 0;
    }
    if completed_years < 5 {
        return 0;
    }

    let is_op_serv = matches!(
        cat.as_str(),
        "o" | "s" | "operario" | "operarios" | "servicio" | "servicios" | "servicios vitales"
    ) || cat.starts_with("operari")
        || cat.starts_with("servicio");

    let cup: i64 = if is_op_serv {
        match completed_years {
            0..=4 => 0,
            5..=9 => 500,
            10..=14 => 700,
            15..=19 => 900,
            20..=24 => 1_100,
            25..=29 => 1_300,
            _ => 1_500 + 200 * ((completed_years - 30) / 2) as i64,
        }
    } else {
        match completed_years {
            0..=4 => 0,
            5..=9 => 1_000,
            10..=14 => 1_400,
            15..=19 => 1_800,
            20..=24 => 2_200,
            25..=29 => 2_600,
            _ => 3_000 + 400 * ((completed_years - 30) / 2) as i64,
        }
    };
    cup * 100
}

pub fn evaluate_worker_antiguedad_audit(
    month_id: &str,
    w: &WorkerRecord,
    periods: &[WorkHistoryPeriod],
    as_of: NaiveDate,
) -> Option<AuditItem> {
    if periods.is_empty() {
        return None;
    }
    let summary = compute_work_history_summary_as_of(&w.ci, periods, as_of).ok()?;
    let expected_cents = compute_res17_antiguedad_cents(w, summary.total_years);
    let current_cents = w
        .fields
        .get("antiguedad")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    if current_cents == expected_cents {
        return None;
    }
    let expected_fmt = MoneyCents(expected_cents).format_cuban();
    let current_fmt = MoneyCents(current_cents).format_cuban();
    Some(AuditItem {
        id: Uuid::new_v4().to_string(),
        month_id: month_id.to_string(),
        worker_id: Some(w.id.clone()),
        worker_name: w.nombre.clone(),
        ci: w.ci.clone(),
        kind: "antiguedad_mismatch".to_string(),
        severity: AuditSeverity::Warning,
        message: format!(
            "Antigüedad registrada ({current_fmt}) difiere de la bonificación según historial ({}, {expected_fmt}).",
            summary.formatted_years_months
        ),
        field_key: Some("antiguedad".to_string()),
        current_value: current_fmt,
        suggested_value: Some(expected_fmt),
        status: AuditStatus::Open,
        created_at: Utc::now().to_rfc3339(),
    })
}

pub fn audit_month_workers_with_history(
    month_id: &str,
    workers: &[WorkerRecord],
    history_by_ci: &HashMap<String, Vec<WorkHistoryPeriod>>,
    as_of: NaiveDate,
) -> Vec<AuditItem> {
    let mut items = audit_month_workers(month_id, workers);
    for w in workers {
        let ci = w.ci.trim();
        if ci.is_empty() {
            continue;
        }
        if let Some(periods) = history_by_ci.get(ci) {
            if let Some(item) = evaluate_worker_antiguedad_audit(month_id, w, periods, as_of) {
                items.push(item);
            }
        }
    }
    items
}

/// Ejecuta reglas reales de auditoría sobre un mes:
/// - Total calculado no cuadra contra columna Z de Excel
/// - Plaza ocupada sin CI (`missing_ci`) o CI inválido (`invalid_ci`); las vacantes con CI vacío son válidas
/// - Grupo escala normalizado (`X1` / `x`)
/// - Duplicado exacto de `(CI, área)` en el mismo mes (con CI no vacío); otra área es pluriempleo válido
/// - Duplicado de `id_tarjeta` en el mismo mes
pub fn audit_month_workers(month_id: &str, workers: &[WorkerRecord]) -> Vec<AuditItem> {
    let mut items = Vec::new();
    let mut slot_counts: HashMap<(String, String), usize> = HashMap::new();
    let mut card_counts: HashMap<i64, usize> = HashMap::new();
    let now = Utc::now().to_rfc3339();

    for w in workers {
        let trimmed_ci = w.ci.trim();
        if !trimmed_ci.is_empty() {
            let key = (trimmed_ci.to_string(), w.estamento.trim().to_string());
            *slot_counts.entry(key).or_insert(0) += 1;
        }
        if let Some(cid) = w.id_tarjeta {
            *card_counts.entry(cid).or_insert(0) += 1;
        }

        if trimmed_ci.is_empty() {
            if w.plaza_ocupada {
                items.push(AuditItem {
                    id: Uuid::new_v4().to_string(),
                    month_id: month_id.to_string(),
                    worker_id: Some(w.id.clone()),
                    worker_name: w.nombre.clone(),
                    ci: String::new(),
                    kind: "missing_ci".to_string(),
                    severity: AuditSeverity::Error,
                    message: "Plaza cubierta sin Carnet de Identidad (Sin CI).".to_string(),
                    field_key: Some("ci".to_string()),
                    current_value: String::new(),
                    suggested_value: None,
                    status: AuditStatus::Open,
                    created_at: now.clone(),
                });
            }
        } else if Ci11::parse(trimmed_ci).is_err() {
            items.push(AuditItem {
                id: Uuid::new_v4().to_string(),
                month_id: month_id.to_string(),
                worker_id: Some(w.id.clone()),
                worker_name: w.nombre.clone(),
                ci: w.ci.clone(),
                kind: "invalid_ci".to_string(),
                severity: AuditSeverity::Error,
                message: format!("CI '{}' no cumple formato estricto de 11 dígitos.", w.ci),
                field_key: Some("ci".to_string()),
                current_value: w.ci.clone(),
                suggested_value: None,
                status: AuditStatus::Open,
                created_at: now.clone(),
            });
        }

        let (normalized, note) = normalize_grupo(&w.grupo);
        if let Some(msg) = note {
            items.push(AuditItem {
                id: Uuid::new_v4().to_string(),
                month_id: month_id.to_string(),
                worker_id: Some(w.id.clone()),
                worker_name: w.nombre.clone(),
                ci: w.ci.clone(),
                kind: "group_normalized".to_string(),
                severity: AuditSeverity::Warning,
                message: msg,
                field_key: Some("grupo".to_string()),
                current_value: w.grupo.clone(),
                suggested_value: Some(normalized),
                status: AuditStatus::Open,
                created_at: now.clone(),
            });
        }

        if let Some(excel_total) = w.excel_total_cents {
            if excel_total != w.calculated_total_cents {
                let diff = w.calculated_total_cents - excel_total;
                items.push(AuditItem {
                    id: Uuid::new_v4().to_string(),
                    month_id: month_id.to_string(),
                    worker_id: Some(w.id.clone()),
                    worker_name: w.nombre.clone(),
                    ci: w.ci.clone(),
                    kind: "total_mismatch".to_string(),
                    severity: AuditSeverity::Error,
                    message: format!(
                        "El total calculado ({}) no cuadra con el total escrito en el archivo ({}). Diferencia: {}.",
                        w.calculated_total_cents.format_cuban(),
                        excel_total.format_cuban(),
                        MoneyCents(diff.0).format_cuban()
                    ),
                    field_key: Some("total_calculado".to_string()),
                    current_value: excel_total.format_cuban(),
                    suggested_value: Some(w.calculated_total_cents.format_cuban()),
                    status: AuditStatus::Open,
                    created_at: now.clone(),
                });
            }
        }
    }

    for ((ci, area), count) in slot_counts {
        if count > 1 && !ci.is_empty() {
            let area_lbl = if area.is_empty() {
                "Sin área"
            } else {
                area.as_str()
            };
            items.push(AuditItem {
                id: Uuid::new_v4().to_string(),
                month_id: month_id.to_string(),
                worker_id: None,
                worker_name: format!("{count} registros comparten CI y área ({area_lbl})"),
                ci: ci.clone(),
                kind: "duplicate_ci".to_string(),
                severity: AuditSeverity::Error,
                message: format!(
                    "El CI '{ci}' aparece duplicado {count} veces en la misma área '{area_lbl}'. \
                     La misma persona solo puede repetirse en otra área."
                ),
                field_key: Some("ci".to_string()),
                current_value: ci,
                suggested_value: None,
                status: AuditStatus::Open,
                created_at: now.clone(),
            });
        }
    }

    for (card_id, count) in card_counts {
        if count > 1 {
            items.push(AuditItem {
                id: Uuid::new_v4().to_string(),
                month_id: month_id.to_string(),
                worker_id: None,
                worker_name: format!("{count} registros comparten ID Tarjeta #{card_id}"),
                ci: String::new(),
                kind: "duplicate_card_id".to_string(),
                severity: AuditSeverity::Error,
                message: format!(
                    "El ID de tarjeta #{card_id} aparece {count} veces en el mismo mes."
                ),
                field_key: Some("id_tarjeta".to_string()),
                current_value: card_id.to_string(),
                suggested_value: None,
                status: AuditStatus::Open,
                created_at: now.clone(),
            });
        }
    }

    items
}

pub fn save_audit_items(conn: &Connection, items: &[AuditItem]) -> RhResult<()> {
    for item in items {
        let sev = match item.severity {
            AuditSeverity::Error => "error",
            AuditSeverity::Warning => "warning",
            AuditSeverity::Info => "info",
        };
        let status = match item.status {
            AuditStatus::Open => "open",
            AuditStatus::Applied => "applied",
            AuditStatus::Ignored => "ignored",
        };
        conn.execute(
            "INSERT INTO audit_items (
                id, month_id, worker_id, worker_name, ci, kind, severity, message,
                field_key, current_value, suggested_value, status, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                item.id,
                item.month_id,
                item.worker_id,
                item.worker_name,
                item.ci,
                item.kind,
                sev,
                item.message,
                item.field_key,
                item.current_value,
                item.suggested_value,
                status,
                item.created_at
            ],
        )?;
    }
    Ok(())
}

fn parse_severity(s: &str) -> AuditSeverity {
    match s {
        "error" => AuditSeverity::Error,
        "info" => AuditSeverity::Info,
        _ => AuditSeverity::Warning,
    }
}

fn parse_status(s: &str) -> AuditStatus {
    match s {
        "applied" => AuditStatus::Applied,
        "ignored" => AuditStatus::Ignored,
        _ => AuditStatus::Open,
    }
}

pub fn list_audit_items(conn: &Connection, month_id: Option<&str>) -> RhResult<Vec<AuditItem>> {
    let mapper = |r: &rusqlite::Row<'_>| {
        let sev_s: String = r.get(6)?;
        let st_s: String = r.get(11)?;
        Ok(AuditItem {
            id: r.get(0)?,
            month_id: r.get(1)?,
            worker_id: r.get(2)?,
            worker_name: r.get(3)?,
            ci: r.get(4)?,
            kind: r.get(5)?,
            severity: parse_severity(&sev_s),
            message: r.get(7)?,
            field_key: r.get(8)?,
            current_value: r.get(9)?,
            suggested_value: r.get(10)?,
            status: parse_status(&st_s),
            created_at: r.get(12)?,
        })
    };

    let items = if let Some(mid) = month_id.filter(|m| !m.trim().is_empty()) {
        let mut stmt = conn.prepare(
            "SELECT id, month_id, worker_id, worker_name, ci, kind, severity, message,
                    field_key, current_value, suggested_value, status, created_at
             FROM audit_items WHERE month_id = ?1 ORDER BY created_at DESC",
        )?;
        let iter = stmt.query_map(params![mid], mapper)?;
        iter.collect::<Result<Vec<_>, _>>()?
    } else {
        let mut stmt = conn.prepare(
            "SELECT id, month_id, worker_id, worker_name, ci, kind, severity, message,
                    field_key, current_value, suggested_value, status, created_at
             FROM audit_items ORDER BY created_at DESC",
        )?;
        let iter = stmt.query_map([], mapper)?;
        iter.collect::<Result<Vec<_>, _>>()?
    };
    Ok(items)
}

type AuditMetaRow = Option<(
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    String,
)>;

pub fn update_audit_status(
    conn: &mut Connection,
    actor: &UserAccount,
    ids: &[String],
    status: AuditStatus,
) -> RhResult<AuditBatchResult> {
    require_admin(actor)?;
    if ids.is_empty() {
        return Ok(AuditBatchResult {
            items: list_audit_items(conn, None)?,
            applied_count: 0,
            ignored_count: 0,
            reopened_count: 0,
            not_applied_count: 0,
            error_count: 0,
            outcomes: Vec::new(),
        });
    }

    let tx = conn.transaction()?;
    let now = Utc::now().to_rfc3339();
    let mut applied_count = 0_usize;
    let mut ignored_count = 0_usize;
    let mut reopened_count = 0_usize;
    let mut not_applied_count = 0_usize;
    let mut error_count = 0_usize;
    let mut outcomes = Vec::new();

    for id in ids {
        let row: AuditMetaRow = tx
            .query_row(
                "SELECT month_id, worker_id, field_key, suggested_value, status
                 FROM audit_items WHERE id = ?1",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .ok();

        let Some((month_id, worker_id, field_key, suggested_value, current_status)) = row else {
            error_count += 1;
            outcomes.push(AuditBatchOutcome {
                id: id.clone(),
                outcome: "error".to_string(),
                reason: format!("Hallazgo '{id}' no encontrado."),
            });
            continue;
        };

        let closed: Option<i64> = tx
            .query_row(
                "SELECT closed FROM months WHERE month_id = ?1",
                params![month_id],
                |r| r.get(0),
            )
            .ok();
        match closed {
            None => {
                error_count += 1;
                outcomes.push(AuditBatchOutcome {
                    id: id.clone(),
                    outcome: "error".to_string(),
                    reason: "El mes asociado al hallazgo ya no existe.".to_string(),
                });
                continue;
            }
            Some(c) if c != 0 => {
                error_count += 1;
                outcomes.push(AuditBatchOutcome {
                    id: id.clone(),
                    outcome: "error".to_string(),
                    reason: "El mes está cerrado y no permite modificar auditoría.".to_string(),
                });
                continue;
            }
            Some(_) => {}
        }

        match status {
            AuditStatus::Ignored => {
                tx.execute(
                    "UPDATE audit_items SET status = 'ignored' WHERE id = ?1",
                    params![id],
                )?;
                ignored_count += 1;
                outcomes.push(AuditBatchOutcome {
                    id: id.clone(),
                    outcome: "ignored".to_string(),
                    reason: "Marcado como ignorado.".to_string(),
                });
            }
            AuditStatus::Open => {
                tx.execute(
                    "UPDATE audit_items SET status = 'open' WHERE id = ?1",
                    params![id],
                )?;
                reopened_count += 1;
                outcomes.push(AuditBatchOutcome {
                    id: id.clone(),
                    outcome: "reopened".to_string(),
                    reason: "Reabierto como pendiente.".to_string(),
                });
            }
            AuditStatus::Applied => {
                if current_status == "applied" {
                    not_applied_count += 1;
                    outcomes.push(AuditBatchOutcome {
                        id: id.clone(),
                        outcome: "not_applied".to_string(),
                        reason: "El hallazgo ya estaba marcado como aplicado.".to_string(),
                    });
                    continue;
                }
                if current_status == "ignored" {
                    not_applied_count += 1;
                    outcomes.push(AuditBatchOutcome {
                        id: id.clone(),
                        outcome: "not_applied".to_string(),
                        reason: "El hallazgo está ignorado; reábralo antes de intentar aplicarlo."
                            .to_string(),
                    });
                    continue;
                }

                let (Some(wid), Some(fkey)) = (worker_id.as_deref(), field_key.as_deref()) else {
                    not_applied_count += 1;
                    outcomes.push(AuditBatchOutcome {
                        id: id.clone(),
                        outcome: "not_applied".to_string(),
                        reason: "Sin corrección automática aplicable; corrija manualmente."
                            .to_string(),
                    });
                    continue;
                };

                let affected_res = if fkey == "grupo" {
                    if let Some(sugg) = suggested_value.as_deref().filter(|s| !s.trim().is_empty())
                    {
                        let scale_fk: Option<String> = tx
                            .query_row(
                                "SELECT grupo FROM salary_scales WHERE grupo = ?1",
                                params![sugg],
                                |r| r.get(0),
                            )
                            .ok();
                        Ok(tx.execute(
                            "UPDATE workers SET grupo = ?1, grupo_scale_id = ?2, updated_at = ?3
                             WHERE id = ?4 AND month_id = ?5",
                            params![sugg, scale_fk, now, wid, month_id],
                        )?)
                    } else {
                        Err("No hay un valor sugerido para corregir el grupo.")
                    }
                } else if fkey == "total_calculado" {
                    Ok(tx.execute(
                        "UPDATE workers
                         SET excel_total_cents = calculated_total_cents, updated_at = ?1
                         WHERE id = ?2 AND month_id = ?3",
                        params![now, wid, month_id],
                    )?)
                } else if fkey == "antiguedad" {
                    if let Some(sugg) = suggested_value.as_deref().filter(|s| !s.trim().is_empty())
                    {
                        if let Ok(parsed) = MoneyCents::parse_cuban(sugg) {
                            tx.execute(
                                "INSERT INTO worker_amounts (worker_id, column_key, amount_cents)
                                 VALUES (?1, 'antiguedad', ?2)
                                 ON CONFLICT(worker_id, column_key)
                                 DO UPDATE SET amount_cents = excluded.amount_cents",
                                params![wid, parsed.0],
                            )?;
                            let new_total: i64 = tx.query_row(
                                "SELECT COALESCE(SUM(wa.amount_cents), 0)
                                 FROM worker_amounts wa
                                 INNER JOIN schema_columns sc ON sc.key = wa.column_key
                                 WHERE wa.worker_id = ?1
                                   AND sc.field_type = 'money'
                                   AND sc.sums_to_total = 1",
                                params![wid],
                                |r| r.get(0),
                            )?;
                            Ok(tx.execute(
                                "UPDATE workers
                                 SET calculated_total_cents = ?1, updated_at = ?2
                                 WHERE id = ?3 AND month_id = ?4",
                                params![new_total, now, wid, month_id],
                            )?)
                        } else {
                            Err("El valor sugerido de antigüedad no tiene un importe válido.")
                        }
                    } else {
                        Err("No hay un importe sugerido para corregir la antigüedad.")
                    }
                } else {
                    Err("Este tipo de hallazgo requiere corrección manual en Plantilla.")
                };

                match affected_res {
                    Ok(affected) if affected > 0 => {
                        tx.execute(
                            "UPDATE audit_items SET status = 'applied' WHERE id = ?1",
                            params![id],
                        )?;
                        applied_count += 1;
                        outcomes.push(AuditBatchOutcome {
                            id: id.clone(),
                            outcome: "applied".to_string(),
                            reason: "Corrección aplicada en SQLite.".to_string(),
                        });
                    }
                    Ok(_) => {
                        not_applied_count += 1;
                        outcomes.push(AuditBatchOutcome {
                            id: id.clone(),
                            outcome: "not_applied".to_string(),
                            reason: "No se modificó ningún trabajador (registro inexistente)."
                                .to_string(),
                        });
                    }
                    Err(reason) => {
                        not_applied_count += 1;
                        outcomes.push(AuditBatchOutcome {
                            id: id.clone(),
                            outcome: "not_applied".to_string(),
                            reason: reason.to_string(),
                        });
                    }
                }
            }
        }
    }

    tx.commit()?;
    Ok(AuditBatchResult {
        items: list_audit_items(conn, None)?,
        applied_count,
        ignored_count,
        reopened_count,
        not_applied_count,
        error_count,
        outcomes,
    })
}
