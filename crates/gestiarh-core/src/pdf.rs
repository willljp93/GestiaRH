//! Generador PDF autónomo para GestiaRH con codificación WinAnsi (cp1252),
//! encabezado institucional, tablas con filas alternas, paginación y bloque de firmas.

/// Convierte un carácter Unicode a su byte WinAnsi (cp1252) si existe representación directa.
pub fn char_to_winansi_byte(ch: char) -> Option<u8> {
    let code = ch as u32;
    if (0x20..=0x7E).contains(&code) {
        return Some(code as u8);
    }
    if (0xA0..=0xFF).contains(&code) {
        return Some(code as u8);
    }
    match ch {
        '€' => Some(0x80),
        '‚' => Some(0x82),
        '„' => Some(0x84),
        '…' => Some(0x85),
        '†' => Some(0x86),
        '‡' => Some(0x87),
        '‰' => Some(0x89),
        '‹' => Some(0x8B),
        '‘' => Some(0x91),
        '’' => Some(0x92),
        '“' => Some(0x93),
        '”' => Some(0x94),
        '•' => Some(0x95),
        '–' => Some(0x96),
        '—' => Some(0x97),
        '™' => Some(0x99),
        '›' => Some(0x9B),
        _ => None,
    }
}

/// Codifica texto UTF-8 como cadena literal PDF compatible con `/Encoding /WinAnsiEncoding`.
/// Los caracteres no ASCII con byte WinAnsi se emiten como escapes octales `\ooo`,
/// conservando intactas la `ñ`, las vocales acentuadas, `ü`, `¿`, `¡`, `·`, `—`, etc.
pub fn pdf_escape_winansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            '\\' => out.push_str("\\\\"),
            '\r' | '\n' | '\t' => out.push(' '),
            c => match char_to_winansi_byte(c) {
                Some(b) if (0x20..=0x7E).contains(&b) => out.push(b as char),
                Some(b) => out.push_str(&format!("\\{b:03o}")),
                None => out.push('?'),
            },
        }
    }
    out
}

/// Decodifica una cadena literal PDF con escapes octales WinAnsi (útil en pruebas).
pub fn pdf_decode_winansi_literal(escaped: &str) -> String {
    let bytes = escaped.as_bytes();
    let mut out = String::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 1 < bytes.len() {
            let next = bytes[i + 1];
            if next == b'(' || next == b')' || next == b'\\' {
                out.push(next as char);
                i += 2;
                continue;
            }
            if i + 3 < bytes.len()
                && (b'0'..=b'3').contains(&bytes[i + 1])
                && (b'0'..=b'7').contains(&bytes[i + 2])
                && (b'0'..=b'7').contains(&bytes[i + 3])
            {
                let d0 = (bytes[i + 1] - b'0') as u32;
                let d1 = (bytes[i + 2] - b'0') as u32;
                let d2 = (bytes[i + 3] - b'0') as u32;
                let val = d0 * 64 + d1 * 8 + d2;
                if let Some(ch) = winansi_byte_to_char(val as u8) {
                    out.push(ch);
                }
                i += 4;
                continue;
            }
        }
        out.push(bytes[i] as char);
        i += 1;
    }
    out
}

fn winansi_byte_to_char(b: u8) -> Option<char> {
    match b {
        0x80 => Some('€'),
        0x82 => Some('‚'),
        0x84 => Some('„'),
        0x85 => Some('…'),
        0x86 => Some('†'),
        0x87 => Some('‡'),
        0x89 => Some('‰'),
        0x8B => Some('‹'),
        0x91 => Some('‘'),
        0x92 => Some('’'),
        0x93 => Some('“'),
        0x94 => Some('”'),
        0x95 => Some('•'),
        0x96 => Some('–'),
        0x97 => Some('—'),
        0x99 => Some('™'),
        0x9B => Some('›'),
        _ => char::from_u32(b as u32),
    }
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let count = text.chars().count();
    if count <= max_chars {
        return text.to_string();
    }
    if max_chars <= 1 {
        return ".".to_string();
    }
    let mut clipped: String = text.chars().take(max_chars - 1).collect();
    clipped.push('…');
    clipped
}

fn compute_col_widths(cols: &[&str], total_width: f32) -> Vec<f32> {
    let n = cols.len();
    if n == 0 {
        return Vec::new();
    }
    if n == 4 {
        let first = cols[0].trim().to_lowercase();
        if first == "día" || first == "dia" {
            // Tabla de cumpleaños: Día | Nombre | Área | Cumple
            return vec![
                total_width * 0.10,
                total_width * 0.44,
                total_width * 0.30,
                total_width * 0.16,
            ];
        }
    }
    if n == 3 {
        let first = cols[0].trim().to_lowercase();
        if first == "elaborado" || first == "revisado" {
            return vec![total_width / 3.0; 3];
        }
        return vec![total_width * 0.46, total_width * 0.30, total_width * 0.24];
    }
    if n == 5 {
        return vec![
            total_width * 0.30,
            total_width * 0.22,
            total_width * 0.19,
            total_width * 0.13,
            total_width * 0.16,
        ];
    }
    if n == 4 {
        return vec![
            total_width * 0.34,
            total_width * 0.28,
            total_width * 0.22,
            total_width * 0.16,
        ];
    }
    vec![total_width / (n as f32); n]
}

fn is_header_row_text(line: &str) -> bool {
    line.starts_with("TH| ")
}

fn is_signature_line(line: &str) -> bool {
    line.contains("Elaborado:") && line.contains("Revisado:")
}

/// Orientación del papel A4 del informe.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PdfOrientation {
    #[default]
    Portrait,
    Landscape,
}

impl PdfOrientation {
    /// Acepta los valores del frontend («vertical»/«horizontal») y los
    /// habituales en inglés; cualquier otro valor es vertical.
    pub fn from_frontend(raw: Option<&str>) -> Self {
        match raw.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
            Some("horizontal" | "landscape" | "apaisado") => Self::Landscape,
            _ => Self::Portrait,
        }
    }

    fn page_size(self) -> (f32, f32) {
        match self {
            Self::Portrait => (595.0, 842.0),
            Self::Landscape => (842.0, 595.0),
        }
    }
}

/// Construye un documento PDF A4 con codificación WinAnsi (vertical
/// `595 x 842 pt` u horizontal `842 x 595 pt`), banda institucional, tablas
/// con encabezados y filas alternas, secciones, líneas de firma y
/// paginación `Página X de Y · GestiaRH`.
pub fn build_report_pdf(
    institution: &str,
    title: &str,
    subtitle: &str,
    lines: &[String],
    orientation: PdfOrientation,
) -> Vec<u8> {
    let (page_w, page_h) = orientation.page_size();
    let margin_x = 36.0_f32;
    let content_w = page_w - margin_x * 2.0;

    // Particionar respetando altura útil por página
    let mut pages_lines: Vec<Vec<String>> = Vec::new();
    let mut current_page: Vec<String> = Vec::new();
    let start_y = page_h - 118.0;
    let min_y = 58.0_f32;
    let mut y_cursor = start_y;
    let mut active_table_header: Option<String> = None;

    for raw in lines {
        let trimmed = raw.trim();
        let step = if trimmed.is_empty() {
            10.0
        } else if trimmed.starts_with("## ") {
            22.0
        } else if is_header_row_text(trimmed) {
            20.0
        } else if is_signature_line(trimmed) {
            42.0
        } else if trimmed.contains('|') {
            18.0
        } else {
            16.0
        };

        if y_cursor - step < min_y && !current_page.is_empty() {
            pages_lines.push(std::mem::take(&mut current_page));
            y_cursor = start_y;
            if let Some(ref th) = active_table_header {
                current_page.push(th.clone());
                y_cursor -= 20.0;
            }
        }

        if is_header_row_text(trimmed) {
            active_table_header = Some(trimmed.to_string());
        } else if trimmed.starts_with("## ") {
            active_table_header = None;
        }

        current_page.push(raw.clone());
        y_cursor -= step;
    }

    if !current_page.is_empty() || pages_lines.is_empty() {
        pages_lines.push(current_page);
    }

    let total_pages = pages_lines.len();
    let mut objects: Vec<String> = Vec::new();

    // Objetos base: 1 Catalog, 2 Pages, 3 Font regular (F1), 4 Font bold (F2)
    let mut kids = String::new();
    for i in 0..total_pages {
        kids.push_str(&format!("{} 0 R ", 5 + i * 2));
    }
    objects.push("<< /Type /Catalog /Pages 2 0 R >>".into());
    objects.push(format!(
        "<< /Type /Pages /Kids [{kids}] /Count {total_pages} >>"
    ));
    objects.push(
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".into(),
    );
    objects.push(
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
            .into(),
    );

    for (page_idx, chunk) in pages_lines.iter().enumerate() {
        let content_id = 6 + page_idx * 2;
        objects.push(format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {page_w:.0} {page_h:.0}] \
             /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {content_id} 0 R >>"
        ));

        let mut s = String::new();

        // Banda superior institucional en azul petróleo
        s.push_str("0.043 0.310 0.424 rg\n");
        s.push_str(&format!("0 {:.1} {page_w:.1} 72 re f\n", page_h - 72.0));
        s.push_str("0.075 0.560 0.670 rg\n");
        s.push_str(&format!("0 {:.1} {page_w:.1} 3 re f\n", page_h - 75.0));

        // Nombre del centro y título del informe
        s.push_str("1 1 1 rg\n");
        s.push_str(&format!(
            "BT /F2 11 Tf {margin_x:.1} {:.1} Td ({}) Tj ET\n",
            page_h - 22.0,
            pdf_escape_winansi(&truncate_chars(institution, 80))
        ));
        s.push_str(&format!(
            "BT /F2 16 Tf {margin_x:.1} {:.1} Td ({}) Tj ET\n",
            page_h - 46.0,
            pdf_escape_winansi(&truncate_chars(title, 65))
        ));
        s.push_str(&format!(
            "BT /F1 9 Tf {margin_x:.1} {:.1} Td ({}) Tj ET\n",
            page_h - 63.0,
            pdf_escape_winansi(&truncate_chars(subtitle, 105))
        ));

        // Fondo de área de subtítulo / periodo
        s.push_str("0.935 0.960 0.972 rg\n");
        s.push_str(&format!(
            "{margin_x:.1} {:.1} {content_w:.1} 20 re f\n",
            page_h - 102.0
        ));
        s.push_str("0.200 0.280 0.340 rg\n");
        s.push_str(&format!(
            "BT /F1 8.5 Tf {:.1} {:.1} Td ({}) Tj ET\n",
            margin_x + 8.0,
            page_h - 95.0,
            pdf_escape_winansi(&format!(
                "Periodo / emisión: {}",
                truncate_chars(subtitle, 92)
            ))
        ));

        let mut y = start_y;
        let mut zebra = 0usize;

        for raw in chunk {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                y -= 10.0;
                continue;
            }

            if trimmed.starts_with("## ") {
                let heading = trimmed.trim_start_matches("## ").trim();
                y -= 4.0;
                s.push_str("0.043 0.310 0.424 rg\n");
                s.push_str(&format!(
                    "BT /F2 10.5 Tf {margin_x:.1} {y:.1} Td ({}) Tj ET\n",
                    pdf_escape_winansi(&truncate_chars(heading, (content_w / 5.8) as usize))
                ));
                s.push_str("0.72 0.80 0.85 RG 0.7 w\n");
                s.push_str(&format!(
                    "{margin_x:.1} {:.1} m {:.1} {:.1} l S\n",
                    y - 4.0,
                    margin_x + content_w,
                    y - 4.0
                ));
                y -= 18.0;
                zebra = 0;
                continue;
            }

            if is_signature_line(trimmed) {
                let sig_y = y - 18.0;
                let labels = ["Elaborado por", "Revisado por", "Aprobado por"];
                let seg_w = content_w / 3.0;
                s.push_str("0.28 0.36 0.42 RG 0.6 w\n");
                for (idx, lbl) in labels.iter().enumerate() {
                    let x0 = margin_x + (idx as f32) * seg_w + 8.0;
                    let x1 = margin_x + ((idx + 1) as f32) * seg_w - 14.0;
                    s.push_str(&format!("{x0:.1} {sig_y:.1} m {x1:.1} {sig_y:.1} l S\n"));
                    s.push_str("0.25 0.32 0.38 rg\n");
                    s.push_str(&format!(
                        "BT /F1 8.5 Tf {x0:.1} {:.1} Td ({}) Tj ET\n",
                        sig_y - 11.0,
                        pdf_escape_winansi(lbl)
                    ));
                }
                y -= 42.0;
                continue;
            }

            if is_header_row_text(trimmed) {
                let body = trimmed.trim_start_matches("TH| ").trim();
                let cols: Vec<&str> = body.split('|').map(|c| c.trim()).collect();
                let widths = compute_col_widths(&cols, content_w);
                s.push_str("0.84 0.90 0.93 rg\n");
                s.push_str(&format!(
                    "{margin_x:.1} {:.1} {content_w:.1} 19 re f\n",
                    y - 5.0
                ));
                s.push_str("0.043 0.310 0.424 RG 0.8 w\n");
                s.push_str(&format!(
                    "{margin_x:.1} {:.1} m {:.1} {:.1} l S\n",
                    y - 5.0,
                    margin_x + content_w,
                    y - 5.0
                ));
                s.push_str("0.04 0.18 0.25 rg\n");
                let mut cx = margin_x;
                for (col, col_w) in cols.iter().zip(widths.iter()) {
                    let max_chars = ((*col_w - 8.0) / 4.9).floor().max(4.0) as usize;
                    s.push_str(&format!(
                        "BT /F2 8.5 Tf {:.1} {:.1} Td ({}) Tj ET\n",
                        cx + 5.0,
                        y + 1.0,
                        pdf_escape_winansi(&truncate_chars(col, max_chars))
                    ));
                    cx += *col_w;
                }
                y -= 20.0;
                zebra = 0;
                continue;
            }

            if trimmed.contains('|') {
                let cols: Vec<&str> = trimmed.split('|').map(|c| c.trim()).collect();
                let widths = compute_col_widths(&cols, content_w);
                if zebra % 2 == 1 {
                    s.push_str("0.955 0.973 0.984 rg\n");
                    s.push_str(&format!(
                        "{margin_x:.1} {:.1} {content_w:.1} 17 re f\n",
                        y - 4.5
                    ));
                }
                s.push_str("0.88 0.91 0.93 RG 0.4 w\n");
                s.push_str(&format!(
                    "{margin_x:.1} {:.1} m {:.1} {:.1} l S\n",
                    y - 4.5,
                    margin_x + content_w,
                    y - 4.5
                ));
                s.push_str("0.12 0.16 0.20 rg\n");
                let mut cx = margin_x;
                for (col, col_w) in cols.iter().zip(widths.iter()) {
                    let max_chars = ((*col_w - 8.0) / 4.5).floor().max(4.0) as usize;
                    s.push_str(&format!(
                        "BT /F1 8.5 Tf {:.1} {:.1} Td ({}) Tj ET\n",
                        cx + 5.0,
                        y + 0.5,
                        pdf_escape_winansi(&truncate_chars(col, max_chars))
                    ));
                    cx += *col_w;
                }
                y -= 18.0;
                zebra += 1;
                continue;
            }

            // Línea de texto simple
            s.push_str("0.12 0.16 0.20 rg\n");
            s.push_str(&format!(
                "BT /F1 9 Tf {margin_x:.1} {y:.1} Td ({}) Tj ET\n",
                pdf_escape_winansi(&truncate_chars(trimmed, (content_w / 4.7) as usize))
            ));
            y -= 16.0;
        }

        // Pie de página con línea y paginación acentuada
        s.push_str("0.78 0.84 0.88 RG 0.5 w\n");
        s.push_str(&format!(
            "{margin_x:.1} 44 m {:.1} 44 l S\n",
            margin_x + content_w
        ));
        s.push_str("0.38 0.46 0.52 rg\n");
        let footer = format!("Página {} de {} · GestiaRH", page_idx + 1, total_pages);
        s.push_str(&format!(
            "BT /F1 8.5 Tf {margin_x:.1} 30 Td ({}) Tj ET\n",
            pdf_escape_winansi(&footer)
        ));

        objects.push(format!("<< /Length {} >>\nstream\n{}endstream", s.len(), s));
    }

    let mut pdf = String::from("%PDF-1.4\n");
    let mut offsets = Vec::with_capacity(objects.len());
    for (i, obj) in objects.iter().enumerate() {
        offsets.push(pdf.len());
        pdf.push_str(&format!("{} 0 obj\n{}\nendobj\n", i + 1, obj));
    }
    let xref = pdf.len();
    pdf.push_str(&format!(
        "xref\n0 {}\n0000000000 65535 f \n",
        objects.len() + 1
    ));
    for off in offsets {
        pdf.push_str(&format!("{off:010} 00000 n \n"));
    }
    pdf.push_str(&format!(
        "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF\n",
        objects.len() + 1,
        xref
    ));
    pdf.into_bytes()
}
