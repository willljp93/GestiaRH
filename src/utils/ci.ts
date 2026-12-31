/** Datos derivados del carné cubano (11 dígitos). Única definición en el frontend. */

export function birthDateFromCi(ci: string, override?: string): Date | null {
  if (override) {
    const d = new Date(`${override}T00:00:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (!/^\d{11}$/.test(ci ?? '')) return null;
  const yy = Number(ci.slice(0, 2));
  const mm = Number(ci.slice(2, 4));
  const dd = Number(ci.slice(4, 6));
  const siglo = Number(ci[6]);
  // Dígito 7: 9 = siglo XIX, 0-5 = siglo XX, 6-8 = siglo XXI.
  const year = siglo === 9 ? 1800 + yy : siglo >= 6 ? 2000 + yy : 1900 + yy;
  const d = new Date(year, mm - 1, dd);
  return d.getMonth() === mm - 1 && d.getDate() === dd ? d : null;
}

export function ageFromCi(ci: string, at: Date = new Date(), override?: string): number | null {
  const birth = birthDateFromCi(ci, override);
  if (!birth) return null;
  let age = at.getFullYear() - birth.getFullYear();
  const m = at.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && at.getDate() < birth.getDate())) age -= 1;
  return age >= 0 && age <= 120 ? age : null;
}

/** Dígito 10 del carné: par = Masculino, impar = Femenino. */
export function sexFromCi(ci: string): 'Masculino' | 'Femenino' | null {
  if (!/^\d{11}$/.test(ci ?? '')) return null;
  return Number(ci[9]) % 2 === 0 ? 'Masculino' : 'Femenino';
}

/** Sexo abreviado para fields.sexo: 'F' / 'M' / '' si el carné no alcanza. */
export function sexCodeFromCi(ci: string): 'F' | 'M' | '' {
  const sexo = sexFromCi(ci);
  return sexo === 'Femenino' ? 'F' : sexo === 'Masculino' ? 'M' : '';
}

/** Nombre completo desde el código guardado en fields.sexo. */
export function sexNameFromCode(code: unknown): 'Femenino' | 'Masculino' | null {
  const clean = String(code ?? '').trim().toUpperCase();
  if (clean === 'F' || clean === 'FEMENINO') return 'Femenino';
  if (clean === 'M' || clean === 'MASCULINO') return 'Masculino';
  return null;
}
