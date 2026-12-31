use serde::{Deserialize, Serialize};

use crate::error::{RhError, RhResult};

/// Carnet de Identidad (CI) cubano almacenado estrictamente como texto de 11 dígitos.
/// Preserva ceros a la izquierda (p.ej. `00120545678`).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Ci11(String);

impl Ci11 {
    pub fn parse(raw: &str) -> RhResult<Self> {
        let digits: String = raw
            .trim()
            .chars()
            .filter(|c| !c.is_whitespace() && *c != '-')
            .collect();

        if digits.len() != 11 || !digits.chars().all(|c| c.is_ascii_digit()) {
            return Err(RhError::Validation(format!(
                "CI inválido: '{raw}' (debe contener exactamente 11 dígitos)."
            )));
        }
        Ok(Self(digits))
    }

    /// Normaliza una celda numérica de Excel (p.ej. `85010112345.0` o `1205456789.0`
    /// con cero inicial perdido).
    pub fn from_excel_numeric(num: f64) -> RhResult<Self> {
        if !num.is_finite() || num < 0.0 || num.fract() != 0.0 {
            let msg = format!("CI numérico inválido en Excel: {num}");
            return Err(RhError::Validation(msg));
        }
        let formatted = format!("{num:.0}");
        if formatted.len() > 11 {
            let msg = format!("CI numérico excede 11 dígitos: {formatted}");
            return Err(RhError::Validation(msg));
        }
        let padded = format!("{formatted:0>11}");
        Ok(Self(padded))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn into_inner(self) -> String {
        self.0
    }
}

/// Sexo derivado del carné: dígito 10 par = «M», impar = «F».
/// Sin carné válido de 11 dígitos devuelve cadena vacía. Nunca se guarda:
/// se calcula al leer/exportar y viaja en `fields["sexo"]`.
pub fn sexo_from_ci(ci: &str) -> &'static str {
    let digits: Vec<char> = ci.trim().chars().collect();
    if digits.len() != 11 || !digits.iter().all(|c| c.is_ascii_digit()) {
        return "";
    }
    match digits[9].to_digit(10) {
        Some(d) if d % 2 == 0 => "M",
        Some(_) => "F",
        None => "",
    }
}

/// Grupos oficiales de escala salarial 1 al 32 en numeración romana.
pub const ROMAN_GROUPS_1_TO_32: [&str; 32] = [
    "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV",
    "XVI", "XVII", "XVIII", "XIX", "XX", "XXI", "XXII", "XXIII", "XXIV", "XXV", "XXVI", "XXVII",
    "XXVIII", "XXIX", "XXX", "XXXI", "XXXII",
];

pub fn roman_for_group_number(n: u32) -> Option<&'static str> {
    if (1..=32).contains(&n) {
        Some(ROMAN_GROUPS_1_TO_32[(n - 1) as usize])
    } else {
        None
    }
}

/// Normaliza un grupo de escala salarial (1 al 32 / I–XXXII) detectando variantes históricas `X1`.
pub fn normalize_grupo(raw: &str) -> (String, Option<String>) {
    let trimmed = raw.trim().to_uppercase();
    if trimmed == "X1" {
        return (
            "XI".to_string(),
            Some(format!(
                "Grupo '{raw}' normalizado automáticamente a 'XI'. Verifique escala."
            )),
        );
    }
    let stripped = trimmed
        .strip_prefix("GRUPO")
        .map(str::trim)
        .unwrap_or(&trimmed);
    if let Ok(num) = stripped.parse::<u32>() {
        if let Some(roman) = roman_for_group_number(num) {
            return (roman.to_string(), None);
        }
    }
    (trimmed, None)
}

/// Valida un identificador de periodo `YYYY-MM`.
pub fn validate_period(period: &str) -> RhResult<(i32, u32)> {
    let bytes = period.as_bytes();
    if bytes.len() != 7 || bytes[4] != b'-' {
        return Err(RhError::Validation(format!(
            "Periodo inválido '{period}'. Formato requerido: YYYY-MM."
        )));
    }
    let year: i32 = period[0..4]
        .parse()
        .map_err(|_| RhError::Validation(format!("Año inválido en periodo '{period}'.")))?;
    let month: u32 = period[5..7]
        .parse()
        .map_err(|_| RhError::Validation(format!("Mes inválido en periodo '{period}'.")))?;
    if !(2000..=2100).contains(&year) || !(1..=12).contains(&month) {
        let msg = format!("Rango de periodo inválido '{period}'.");
        return Err(RhError::Validation(msg));
    }
    Ok((year, month))
}
