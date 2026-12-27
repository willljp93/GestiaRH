const ROMAN_MAP: Record<string, number> = {
  I: 1,
  V: 5,
  X: 10,
  L: 50,
  C: 100,
  D: 500,
  M: 1000,
};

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
