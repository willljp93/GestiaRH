const ROMAN_MAP: Record<string, number> = {
  I: 1,
  V: 5,
  X: 10,
  L: 50,
  C: 100,
  D: 500,
  M: 1000,
};

export const ROMAN_GROUPS_1_TO_32: readonly string[] = [
  'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X',
  'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX',
  'XXI', 'XXII', 'XXIII', 'XXIV', 'XXV', 'XXVI', 'XXVII', 'XXVIII', 'XXIX', 'XXX',
  'XXXI', 'XXXII',
];

export function romanForGroupNumber(n: number): string | null {
  if (!Number.isInteger(n) || n < 1 || n > ROMAN_GROUPS_1_TO_32.length) {
    return null;
  }
  return ROMAN_GROUPS_1_TO_32[n - 1];
}

export function normalizeGrupoLabel(raw: string | null | undefined): string {
  const s = (raw ?? '').trim().toUpperCase();
  if (!s) return '';
  if (s === 'X1') return 'XI';
  const stripped = s.startsWith('GRUPO ') ? s.slice(6).trim() : s;
  if (/^\d+$/.test(stripped)) {
    const num = Number.parseInt(stripped, 10);
    return romanForGroupNumber(num) ?? stripped;
  }
  return s;
}

/**
 * Convierte un número romano (ej. "XI", "XXII") a entero decimal (ej. 11, 22).
 * Devuelve null si el texto no es un número romano válido.
 */
export function romanToInt(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim().toUpperCase();
  if (!s || !/^[IVXLCDM]+$/.test(s)) return null;
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const val = ROMAN_MAP[s[i]];
    const next = i + 1 < s.length ? ROMAN_MAP[s[i + 1]] : 0;
    if (val < next) total -= val;
    else total += val;
  }
  return total > 0 ? total : null;
}
