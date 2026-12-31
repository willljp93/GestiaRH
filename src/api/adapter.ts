/**
 * Adaptador unificado de datos:
 * - En aplicación de escritorio Windows (Tauri 2): delega 100% vía IPC (`invoke`) en `src-tauri` -> `crates/gestiarh-core` (Rust + SQLite),
 *   sin fallbacks silenciosos ni `localStorage`.
 * - En vista previa web (navegador): utiliza almacén ficticio en `localStorage` exclusivamente para demostración visual.
 */
import { invoke } from '@tauri-apps/api/core';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import {
  buildInitialAuditItems,
  buildInitialWorkersMap,
  computeWorkerTotalCents,
  DEFAULT_APPROVED_POSITIONS,
  DEFAULT_CATALOGS,
  DEFAULT_DASHBOARD_WIDGETS,
  DEFAULT_MONTHS,
  DEFAULT_PREVIEW_USERS,
  DEFAULT_SALARY_SCALES,
  DEFAULT_SCHEMA_COLUMNS,
  DEFAULT_SYSTEM_UI_SETTINGS,
  DEFAULT_WORK_HISTORY,
} from './mockData';
import type {
  AdminUserSaveInput,
  AdminUserSaveResult,
  ApprovedPosition,
  ApprovedPositionSummaryRow,
  ApprovedPositionsOverview,
  AuditBatchOutcome,
  AuditBatchResult,
  AuditItem,
  AuditStatus,
  AuthAuditEntry,
  BackupInfo,
  BootstrapResult,
  CatalogItem,
  CatalogUsage,
  ComparisonEstamentoRow,
  ComparisonMovement,
  ComparisonReport,
  DashboardChartData,
  DashboardFilter,
  DashboardSummaryResponse,
  DashboardWidget,
  ExcelSheetAnalysis,
  ExportScope,
  GroupSummary,
  ReportTemplate,
  VacationPlan,
  VacationRecord,
  WorkerExtraProfile,
  ImportExecutionOptions,
  ImportSheetMapping,
  ImportSheetPreview,
  ImportSummary,
  LoginUserProfile,
  MonthRecord,
  PasswordResetResult,
  RestoreBackupResult,
  SalaryScale,
  SchemaColumn,
  SessionInfo,
  SystemUiSettings,
  UserAccount,
  UserNotification,
  WorkHistoryPeriod,
  WorkHistorySummary,
  WorkerPageResult,
  WorkerQuery,
  WorkerRecord,
} from './types';
import { downloadRealXlsxWorkbook } from '../utils/xlsxWriter';
import { formatPeriodLabel, isValidCi11 } from '../utils/format';
import { sexCodeFromCi } from '../utils/ci';
import { useAppStore } from '../store/useAppStore';

export const IS_TAURI_RUNTIME =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const STORAGE_KEY = 'gestiarh_preview_state_v6';

interface PreviewDatabase {
  users: UserAccount[];
  months: MonthRecord[];
  workersByMonth: Record<string, WorkerRecord[]>;
  schema: SchemaColumn[];
  catalogs: CatalogItem[];
  scales: SalaryScale[];
  approvedPositions: ApprovedPosition[];
  systemUiSettings: SystemUiSettings;
  auditItems: AuditItem[];
  dashboardWidgets: DashboardWidget[];
  backups: BackupInfo[];
  workHistory: WorkHistoryPeriod[];
}

interface TauriErrorShape {
  code?: string;
  message?: string;
}

function parseTauriError(err: unknown): Error {
  if (err && typeof err === 'object') {
    const shaped = err as TauriErrorShape;
    if (typeof shaped.message === 'string' && shaped.message.trim()) {
      const error = new Error(shaped.message);
      (error as Error & { code?: string }).code = shaped.code;
      return error;
    }
  }
  if (typeof err === 'string' && err.trim()) {
    try {
      const parsed = JSON.parse(err) as TauriErrorShape;
      if (parsed.message) {
        const error = new Error(parsed.message);
        (error as Error & { code?: string }).code = parsed.code;
        return error;
      }
    } catch {
      return new Error(err);
    }
  }
  if (err instanceof Error) return err;
  return new Error('Ocurrió un problema inesperado. Intente nuevamente.');
}

async function tauriInvoke<T>(
  cmd: string,
  args: Record<string, unknown> = {},
  includeToken = true
): Promise<T> {
  const token = useAppStore.getState().sessionToken;
  const payload = includeToken ? { ...args, token } : args;
  try {
    return await invoke<T>(cmd, payload);
  } catch (rawErr) {
    const parsed = parseTauriError(rawErr);
    const code = (parsed as Error & { code?: string }).code;
    if (includeToken && token && code === 'UNAUTHORIZED') {
      useAppStore.getState().setSession(null);
    }
    throw parsed;
  }
}

// Trabajo Excel en curso (análisis o importación): su id permite cancelar
// solo ese trabajo en el backend, sin afectar a otros.
let currentExcelJobId: string | null = null;

function newExcelJobId(): string {
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `excel-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  currentExcelJobId = id;
  return id;
}

function clearExcelJobId(id: string): void {
  if (currentExcelJobId === id) currentExcelJobId = null;
}

function createFreshPreviewDb(): PreviewDatabase {
  const schema = structuredClone(DEFAULT_SCHEMA_COLUMNS);
  const workersByMonth = buildInitialWorkersMap(schema);
  return {
    users: structuredClone(DEFAULT_PREVIEW_USERS),
    months: structuredClone(DEFAULT_MONTHS),
    workersByMonth,
    schema,
    catalogs: structuredClone(DEFAULT_CATALOGS),
    scales: structuredClone(DEFAULT_SALARY_SCALES),
    approvedPositions: structuredClone(DEFAULT_APPROVED_POSITIONS),
    systemUiSettings: structuredClone(DEFAULT_SYSTEM_UI_SETTINGS),
    auditItems: buildInitialAuditItems(workersByMonth),
    dashboardWidgets: structuredClone(DEFAULT_DASHBOARD_WIDGETS),
    backups: [],
    workHistory: structuredClone(DEFAULT_WORK_HISTORY),
  };
}

function loadPreviewDb(): PreviewDatabase {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const fresh = createFreshPreviewDb();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
      return fresh;
    }
    const parsed = JSON.parse(raw) as Partial<PreviewDatabase>;
    const db = { ...createFreshPreviewDb(), ...parsed };
    normalizePreviewDb(db);
    return db;
  } catch {
    return createFreshPreviewDb();
  }
}

/** CI #132: quita Plaza/Cert./Lic. de datos guardados y «Plantilla» de la
 *  situación laboral (queda vacía); Sexo se deriva del carné si falta. */
function normalizePreviewDb(db: PreviewDatabase): void {
  const removed = new Set(['plaza', 'certificado_medico', 'licencia_maternidad']);
  db.schema = (db.schema ?? []).filter((c) => !removed.has(c.key));
  if (!db.schema.some((c) => c.key === 'sexo')) {
    const sexo = DEFAULT_SCHEMA_COLUMNS.find((c) => c.key === 'sexo');
    if (sexo) db.schema.push(structuredClone(sexo));
  }
  db.schema.sort((a, b) => a.sortOrder - b.sortOrder);
  db.catalogs = (db.catalogs ?? []).filter(
    (c) => !(c.catalogKey === 'vinculos' && c.label.trim().toLowerCase() === 'plantilla')
  );
  for (const rows of Object.values(db.workersByMonth ?? {})) {
    for (const w of rows as Array<WorkerRecord & Record<string, unknown>>) {
      delete w.plaza;
      delete w.certificadoMedico;
      delete w.licenciaMaternidad;
      if (typeof w.vinculo === 'string' && w.vinculo.trim().toLowerCase() === 'plantilla') {
        w.vinculo = '';
      }
      w.fields = w.fields ?? {};
      delete w.fields.plaza;
      delete w.fields.certificado_medico;
      delete w.fields.licencia_maternidad;
      if (!w.fields.sexo) w.fields.sexo = w.plazaOcupada ? sexCodeFromCi(w.ci ?? '') : '';
    }
  }
}

function savePreviewDb(db: PreviewDatabase): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function createMockBackup(reason: string): BackupInfo {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const hashSeed = `${reason}-${ts}`;
  let h = 2166136261;
  for (let i = 0; i < hashSeed.length; i++) {
    h ^= hashSeed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hex = (h >>> 0).toString(16).padStart(8, '0').repeat(8);
  return {
    id: uid('bkp'),
    path: `%LOCALAPPDATA%\\GestiaRH\\backups\\gestiarh_copia_${reason === 'manual' ? 'rapida' : reason}_${ts}.sqlite`,
    kind: reason === 'manual' ? 'rapida' : reason,
    sha256: hex,
    bytes: 284160,
    integrityOk: true,
    verifiedTables: 'months:3, workers:404',
    createdAt: new Date().toISOString(),
  };
}

/** Cert./Lic. ya no son columnas: se derivan de la situación laboral. */
export function isCertMedico(w: Pick<WorkerRecord, 'vinculo'>): boolean {
  const v = (w.vinculo ?? '').trim().toLowerCase();
  return v === 'cert. médico' || v === 'certificado médico' || v === 'certificado medico';
}
export function isLicMaternidad(w: Pick<WorkerRecord, 'vinculo'>): boolean {
  const v = (w.vinculo ?? '').trim().toLowerCase();
  return v === 'lic. maternidad' || v === 'licencia de maternidad';
}

function computePreviewMetric(widget: DashboardWidget, workers: WorkerRecord[]): number {
  const scoped =
    widget.filterKey && widget.filterValue !== undefined && widget.filterValue !== ''
      ? workers.filter((w) => {
          const fk = widget.filterKey!;
          const want = widget.filterValue!.trim().toLowerCase();
          const wantBool = want === 'si' || want === 'sí' || want === 'true' || want === '1';
          if (fk === 'estamento' || fk === 'area') return w.estamento.toLowerCase() === want;
          if (fk === 'vinculo') return w.vinculo.toLowerCase() === want;
          if (fk === 'grupo') return w.grupo.toLowerCase() === want;
          if (fk === 'categoria') return w.categoria.toLowerCase() === want;
          if (fk === 'cargo') return w.cargo.toLowerCase() === want;
          if (fk === 'plazaOcupada' || fk === 'plaza_ocupada') return w.plazaOcupada === wantBool;
          if (fk === 'esCuadro' || fk === 'es_cuadro') return w.esCuadro === wantBool;
          if (fk === 'enMision' || fk === 'en_mision') return (w.enMision || w.vinculo === 'Misión') === wantBool;
          if (fk === 'certificado_medico' || fk === 'certificadoMedico') return isCertMedico(w) === wantBool;
          if (fk === 'licencia_maternidad' || fk === 'licenciaMaternidad') return isLicMaternidad(w) === wantBool;
          return String(w.fields[fk] ?? '').toLowerCase() === want;
        })
      : workers;

  if (widget.metric === 'count') return scoped.filter((w) => w.plazaOcupada).length;
  if (widget.metric === 'vacantes') return scoped.filter((w) => !w.plazaOcupada).length;
  if (widget.metric === 'cuadros') return scoped.filter((w) => w.esCuadro).length;
  if (widget.metric === 'pluriempleo') {
    return scoped.filter((w) => w.plazaOcupada && w.vinculo === 'Pluriempleo').length;
  }
  if (widget.metric === 'mision') {
    return scoped.filter((w) => w.plazaOcupada && (w.enMision || w.vinculo === 'Misión')).length;
  }

  const getVal = (w: WorkerRecord) =>
    widget.columnKey === 'total_calculado'
      ? w.calculatedTotalCents
      : typeof w.fields[widget.columnKey] === 'number'
        ? (w.fields[widget.columnKey] as number)
        : 0;

  if (widget.metric === 'sum') return scoped.reduce((acc, w) => acc + getVal(w), 0);
  if (widget.metric === 'avg') {
    const occupied = scoped.filter((w) => w.plazaOcupada);
    return occupied.length === 0
      ? 0
      : Math.round(occupied.reduce((acc, w) => acc + getVal(w), 0) / occupied.length);
  }
  return 0;
}

function previewWorkerMatches(
  w: WorkerRecord,
  filter?: DashboardFilter | WorkerQuery,
  auditWorkerIds?: Set<string>
): boolean {
  if (!filter) return true;
  if ('includeVacantes' in filter && filter.includeVacantes === false && !w.plazaOcupada) {
    return false;
  }
  if ('soloCuadros' in filter && filter.soloCuadros && !w.esCuadro) {
    return false;
  }
  if ('auditOnly' in filter && filter.auditOnly && auditWorkerIds && !auditWorkerIds.has(w.id)) {
    return false;
  }
  if (filter.plazaOcupada !== undefined && w.plazaOcupada !== filter.plazaOcupada) return false;
  if (filter.estamentos && filter.estamentos.length > 0 && !filter.estamentos.includes(w.estamento)) return false;
  if (filter.vinculos && filter.vinculos.length > 0 && !filter.vinculos.includes(w.vinculo)) return false;
  if (filter.grupos && filter.grupos.length > 0 && !filter.grupos.includes(w.grupo)) return false;
  if ('categorias' in filter && filter.categorias && filter.categorias.length > 0 && !filter.categorias.includes(w.categoria)) return false;
  if ('cargos' in filter && filter.cargos && filter.cargos.length > 0 && !filter.cargos.includes(w.cargo)) return false;
  const q = ('search' in filter ? filter.search ?? '' : '').trim().toLowerCase();
  if (q) {
    const base = `${w.idTarjeta ?? ''} ${w.nombre} ${w.ci} ${w.cargo} ${w.estamento} ${w.grupo} ${w.vinculo} ${w.categoria}`.toLowerCase();
    if (base.includes(q)) return true;
    return Object.values(w.fields).some((val) => {
      if (val === null || val === undefined) return false;
      if (typeof val === 'boolean') return (val ? 'si sí true' : 'no false').includes(q);
      return String(val).toLowerCase().includes(q);
    });
  }
  return true;
}

function previewGroupKeyForWorker(w: WorkerRecord, groupBy: string): string {
  if (groupBy === 'estamento_con_cuadros') {
    return w.esCuadro ? 'Cuadros' : w.estamento?.trim() || 'Sin clasificar';
  }
  const rawKey =
    groupBy === 'categoria'
      ? w.categoria
      : groupBy === 'grupo'
        ? w.grupo
        : groupBy === 'cargo'
          ? w.cargo
          : groupBy === 'vinculo'
            ? w.vinculo
            : w.estamento;
  return rawKey && rawKey.trim() ? rawKey : 'Sin clasificar';
}

function computePreviewGroupSummaries(workers: WorkerRecord[], groupBy: string): GroupSummary[] {
  if (groupBy === 'none') return [];
  const map = new Map<string, GroupSummary>();
  for (const w of workers) {
    const key = previewGroupKeyForWorker(w, groupBy);
    const cur = map.get(key) ?? {
      groupKey: key,
      label: key,
      count: 0,
      occupiedCount: 0,
      vacantCount: 0,
      misionCount: 0,
      pluriempleoCount: 0,
      cuadroCount: 0,
      totalCents: 0,
    };
    cur.count += 1;
    if (w.plazaOcupada) cur.occupiedCount += 1;
    else cur.vacantCount += 1;
    if (w.enMision || w.vinculo === 'Misión') cur.misionCount += 1;
    if (w.vinculo === 'Pluriempleo') cur.pluriempleoCount += 1;
    if (w.esCuadro) cur.cuadroCount = (cur.cuadroCount ?? 0) + 1;
    cur.totalCents += w.calculatedTotalCents;
    map.set(key, cur);
  }
  return Array.from(map.values()).sort((a, b) => {
    if (groupBy === 'estamento_con_cuadros') {
      if (a.groupKey === 'Cuadros') return -1;
      if (b.groupKey === 'Cuadros') return 1;
    }
    return a.label.localeCompare(b.label, 'es');
  });
}

function parseIsoDateUtc(raw: string | null | undefined): number | null {
  const s = (raw ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt.getTime();
}

function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computePreviewWorkHistorySummary(
  ci: string,
  periods: WorkHistoryPeriod[],
  asOfIso = todayIsoDate()
): WorkHistorySummary {
  const cleanCi = ci.trim();
  const scoped = periods
    .filter((p) => p.ci === cleanCi)
    .sort((a, b) => a.fechaInicio.localeCompare(b.fechaInicio));
  const asOfMs = parseIsoDateUtc(asOfIso) ?? Date.now();
  const intervals: Array<[number, number]> = [];
  for (const p of scoped) {
    const startMs = parseIsoDateUtc(p.fechaInicio);
    const endMs = p.fechaFin?.trim() ? parseIsoDateUtc(p.fechaFin) : asOfMs;
    if (startMs === null || endMs === null || endMs < startMs) continue;
    intervals.push([startMs, Math.min(endMs, asOfMs)]);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [s, e] of intervals) {
    if (merged.length === 0) {
      merged.push([s, e]);
    } else {
      const last = merged[merged.length - 1];
      if (s <= last[1] + 86400000) {
        last[1] = Math.max(last[1], e);
      } else {
        merged.push([s, e]);
      }
    }
  }
  let totalMonthsSum = 0;
  for (const [sMs, eMs] of merged) {
    const s = new Date(sMs);
    const eInclusive = new Date(eMs + 86400000);
    let m =
      (eInclusive.getUTCFullYear() - s.getUTCFullYear()) * 12 +
      (eInclusive.getUTCMonth() - s.getUTCMonth());
    if (eInclusive.getUTCDate() < s.getUTCDate()) {
      m = Math.max(0, m - 1);
    }
    const anchor = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + m, s.getUTCDate()));
    const remDays = Math.max(0, Math.round((eInclusive.getTime() - anchor.getTime()) / 86400000));
    totalMonthsSum += m + Math.floor(remDays / 30);
  }
  const totalYears = Math.floor(totalMonthsSum / 12);
  const totalMonths = totalMonthsSum % 12;
  const formattedYearsMonths = `${totalYears}.${String(totalMonths).padStart(2, '0')}`;
  const yearTxt = totalYears === 1 ? '1 año' : `${totalYears} años`;
  const monthTxt = totalMonths === 1 ? '1 mes' : `${totalMonths} meses`;
  const tooltip =
    scoped.length === 0
      ? 'Sin períodos laborales registrados'
      : `${yearTxt} y ${monthTxt} acumulados (${scoped.length} período(s) en historial)`;
  return {
    ci: cleanCi,
    periods: scoped,
    totalYears,
    totalMonths,
    formattedYearsMonths,
    tooltip,
  };
}

export function computePreviewRes17BonusCents(worker: WorkerRecord, years: number): number {
  if (!worker.plazaOcupada) return 0;
  const vinc = worker.vinculo.trim().toLowerCase();
  const isPropio =
    vinc === '' ||
    vinc === 'misión' ||
    vinc === 'mision' ||
    vinc.includes('prestación') ||
    vinc.includes('prestacion') ||
    vinc === 'subsidio' ||
    vinc === 'peritaje' ||
    vinc.includes('licencia sin sueldo') ||
    vinc.includes('cert');
  if (!isPropio) return 0;
  const cat = worker.categoria.trim().toUpperCase();
  const area = worker.estamento.trim().toLowerCase();
  if (cat === 'A' || area.includes('administrativ') || area.includes('oficina')) {
    return 0;
  }
  const isOpServ =
    cat === 'O' || cat === 'S' || area.includes('operario') || area.includes('servicio');
  if (years < 5) return 0;
  const step = Math.min(5, Math.floor((years - 5) / 5));
  const extraSteps = years >= 30 ? Math.floor((years - 30) / 2) : 0;
  if (isOpServ) {
    const baseCup = [500, 700, 900, 1100, 1300, 1500][step] ?? 1500;
    return (baseCup + extraSteps * 200) * 100;
  }
  const baseCup = [1000, 1400, 1800, 2200, 2600, 3000][step] ?? 3000;
  return (baseCup + extraSteps * 400) * 100;
}

function syncPreviewAntigAuditForWorker(
  db: PreviewDatabase,
  worker: WorkerRecord
): void {
  db.auditItems = db.auditItems.filter(
    (a) => !(a.workerId === worker.id && a.kind === 'antiguedad_mismatch')
  );
  if (!worker.plazaOcupada || !worker.ci.trim()) return;
  const summary = computePreviewWorkHistorySummary(worker.ci, db.workHistory);
  worker.fields.antig_anios = summary.formattedYearsMonths;
  if (summary.periods.length === 0) return;
  const expectedCents = computePreviewRes17BonusCents(worker, summary.totalYears);
  const actualCents =
    typeof worker.fields.antiguedad === 'number' ? Math.round(worker.fields.antiguedad) : 0;
  if (expectedCents !== actualCents) {
    db.auditItems.unshift({
      id: `aud-antig-${worker.id}`,
      monthId: worker.monthId,
      workerId: worker.id,
      workerName: worker.nombre,
      ci: worker.ci,
      kind: 'antiguedad_mismatch',
      severity: 'warning',
      message: `Antigüedad manual (${(actualCents / 100).toFixed(2)} CUP) difiere de la bonificación por años de servicio que corresponde (${(expectedCents / 100).toFixed(2)} CUP para ${summary.formattedYearsMonths} años).`,
      fieldKey: 'antiguedad',
      currentValue: `${(actualCents / 100).toFixed(2)}`,
      suggestedValue: `${(expectedCents / 100).toFixed(2)}`,
      status: 'open',
      createdAt: new Date().toISOString(),
    });
  }
}

export const dataAdapter = {
  isTauri: IS_TAURI_RUNTIME,

  // --- Autenticación, Perfiles y Ajustes Visuales ---
  async checkFirstRun(): Promise<boolean> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<boolean>('check_first_run', {}, false);
    }
    return false;
  },

  async listLoginProfiles(): Promise<LoginUserProfile[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<LoginUserProfile[]>('cmd_list_login_profiles', {}, false);
    }
    return loadPreviewDb()
      .users.filter((u) => u.active)
      .map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        avatarData: u.avatarData ?? null,
      }));
  },

  async updateOwnAvatar(avatarData: string | null): Promise<UserAccount> {
    if (IS_TAURI_RUNTIME) {
      const updated = await tauriInvoke<UserAccount>('cmd_update_own_avatar', { avatarData });
      useAppStore.getState().setSessionUser(updated);
      return updated;
    }
    const current = useAppStore.getState().sessionUser;
    if (!current) throw new Error('Debe iniciar sesión primero.');
    const db = loadPreviewDb();
    const target = db.users.find((u) => u.id === current.id);
    const updatedUser: UserAccount = { ...current, avatarData };
    if (target) {
      target.avatarData = avatarData;
      savePreviewDb(db);
    }
    useAppStore.getState().setSessionUser(updatedUser);
    return updatedUser;
  },

  async getSystemUiSettings(): Promise<SystemUiSettings> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<SystemUiSettings>('cmd_get_system_ui_settings', {}, false);
    }
    return loadPreviewDb().systemUiSettings;
  },

  async saveSystemUiSettings(settings: SystemUiSettings): Promise<SystemUiSettings> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<SystemUiSettings>('cmd_save_system_ui_settings', { settings });
    }
    const db = loadPreviewDb();
    db.systemUiSettings = settings;
    savePreviewDb(db);
    return settings;
  },

  async bootstrapAdmin(
    username: string,
    displayName: string,
    password: string
  ): Promise<BootstrapResult> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<BootstrapResult>(
        'cmd_bootstrap_admin',
        { username, displayName, password },
        false
      );
    }
    throw new Error('La creación inicial de administrador solo aplica en el entorno de escritorio SQLite.');
  },

  async login(username: string, password: string): Promise<SessionInfo> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<SessionInfo>('cmd_login', { username, password }, false);
    }
    throw new Error(
      'En la vista previa web no se validan contraseñas reales. Seleccione una tarjeta o use el acceso de vista previa.'
    );
  },

  async validateSession(): Promise<UserAccount> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<UserAccount>('cmd_validate_session');
    }
    const user = useAppStore.getState().sessionUser;
    if (!user) throw new Error('Sin sesión activa.');
    return user;
  },

  async logout(): Promise<void> {
    if (IS_TAURI_RUNTIME) {
      try {
        await tauriInvoke<void>('cmd_logout');
      } finally {
        useAppStore.getState().setSession(null);
      }
      return;
    }
    useAppStore.getState().setSession(null);
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<PasswordResetResult> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<PasswordResetResult>('cmd_change_password', {
        currentPassword,
        newPassword,
      });
    }
    throw new Error('El cambio real de contraseña requiere almacenamiento SQLite + Argon2id en Tauri.');
  },

  async recoverPassword(
    username: string,
    recoveryCode: string,
    newPassword: string
  ): Promise<PasswordResetResult> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<PasswordResetResult>(
        'cmd_recover_password',
        { username, recoveryCode, newPassword },
        false
      );
    }
    throw new Error('La recuperación por código de un solo uso requiere SQLite local en Tauri.');
  },

  async getUsers(): Promise<UserAccount[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<UserAccount[]>('cmd_list_users');
    }
    return loadPreviewDb().users;
  },

  async previewLoginByRole(role: 'admin' | 'reader', canExport = true): Promise<UserAccount> {
    if (IS_TAURI_RUNTIME) {
      throw new Error('El acceso de vista previa está deshabilitado en escritorio.');
    }
    const db = loadPreviewDb();
    const match =
      db.users.find((u) => u.role === role && u.canExport === canExport && u.active) ??
      db.users.find((u) => u.role === role && u.active);
    if (!match) {
      throw new Error('No hay usuario ficticio activo para ese rol.');
    }
    return match;
  },

  async previewLoginByUsername(username: string): Promise<UserAccount> {
    if (IS_TAURI_RUNTIME) {
      throw new Error('El acceso de vista previa está deshabilitado en escritorio.');
    }
    const db = loadPreviewDb();
    const match = db.users.find((u) => u.username === username && u.active);
    if (!match) {
      throw new Error('Perfil ficticio no encontrado.');
    }
    return match;
  },

  async saveUser(input: AdminUserSaveInput): Promise<AdminUserSaveResult> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<AdminUserSaveResult>('cmd_save_user', { input });
    }
    const db = loadPreviewDb();
    const idx = input.id ? db.users.findIndex((u) => u.id === input.id) : -1;
    const prevAvatar = idx >= 0 ? db.users[idx].avatarData ?? null : null;
    const saved: UserAccount = {
      id: idx >= 0 ? db.users[idx].id : uid('u'),
      username: input.username.trim(),
      displayName: input.displayName.trim(),
      role: input.role,
      canExport: input.role === 'admin' ? true : input.canExport,
      mustChangePassword: idx >= 0 ? db.users[idx].mustChangePassword : true,
      active: input.active,
      createdAt: idx >= 0 ? db.users[idx].createdAt : new Date().toISOString(),
      avatarData: input.avatarData !== undefined ? input.avatarData : prevAvatar,
    };
    if (idx >= 0) db.users[idx] = saved;
    else db.users.push(saved);
    savePreviewDb(db);
    return {
      users: db.users,
      recoveryCode: idx < 0 ? 'REC-VISTA-PREVIA' : null,
      temporaryPassword: idx < 0 ? input.initialPassword || 'Preview#2026' : null,
    };
  },

  async adminResetUserPassword(
    userId: string,
    customTempPassword?: string | null
  ): Promise<AdminUserSaveResult> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<AdminUserSaveResult>('cmd_admin_reset_user_password', {
        userId,
        customTempPassword: customTempPassword?.trim() || null,
      });
    }
    const db = loadPreviewDb();
    const target = db.users.find((u) => u.id === userId);
    if (target) target.mustChangePassword = true;
    savePreviewDb(db);
    return {
      users: db.users,
      temporaryPassword: customTempPassword?.trim() || 'Temp#Preview99',
      recoveryCode: 'REC-PREVIEW-NUEVO',
    };
  },

  async deleteUser(userId: string): Promise<UserAccount[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<UserAccount[]>('cmd_delete_user', { userId });
    }
    const db = loadPreviewDb();
    db.users = db.users.filter((u) => u.id !== userId);
    savePreviewDb(db);
    return db.users;
  },

  async listAuthAudit(limit = 50): Promise<AuthAuditEntry[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<AuthAuditEntry[]>('cmd_list_auth_audit', { limit });
    }
    return [];
  },

  // --- Meses ---
  async listMonths(): Promise<MonthRecord[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<MonthRecord[]>('cmd_list_months');
    }
    return [...loadPreviewDb().months].sort((a, b) => b.period.localeCompare(a.period));
  },

  async createEmptyMonth(period: string, label?: string): Promise<MonthRecord> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<MonthRecord>('cmd_create_month', {
        period,
        label: label ?? formatPeriodLabel(period),
      });
    }
    const db = loadPreviewDb();
    if (db.months.some((m) => m.period === period)) {
      throw new Error(`Ya existe un mes para el periodo ${period}.`);
    }
    const now = new Date().toISOString();
    const record: MonthRecord = {
      monthId: uid('m'),
      period,
      label: label?.trim() || formatPeriodLabel(period),
      closed: false,
      sourceNote: 'Creado vacío manualmente',
      createdAt: now,
      updatedAt: now,
    };
    db.months.push(record);
    db.workersByMonth[record.monthId] = [];
    savePreviewDb(db);
    return record;
  },

  async copyMonth(sourceMonthId: string, targetPeriod: string, targetLabel?: string): Promise<MonthRecord> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<MonthRecord>('cmd_copy_month', {
        sourceMonthId,
        targetPeriod,
        targetLabel: targetLabel ?? formatPeriodLabel(targetPeriod),
      });
    }
    const db = loadPreviewDb();
    if (db.months.some((m) => m.period === targetPeriod)) {
      throw new Error(`El periodo ${targetPeriod} ya existe.`);
    }
    const now = new Date().toISOString();
    const newId = uid('m');
    const source = db.months.find((m) => m.monthId === sourceMonthId);
    const sameYear = source && source.period.slice(0, 4) === targetPeriod.slice(0, 4);
    const record: MonthRecord = {
      monthId: newId,
      period: targetPeriod,
      label: targetLabel?.trim() || formatPeriodLabel(targetPeriod),
      closed: false,
      sourceNote: `Copiado desde ${source?.label ?? sourceMonthId}`,
      createdAt: now,
      updatedAt: now,
    };
    const srcWorkers = db.workersByMonth[sourceMonthId] ?? [];
    let cardSeq = 1;
    db.workersByMonth[newId] = srcWorkers.map((w) => ({
      ...structuredClone(w),
      id: uid('w'),
      monthId: newId,
      idTarjeta: !w.plazaOcupada ? null : sameYear ? w.idTarjeta ?? cardSeq++ : cardSeq++,
      excelTotalCents: null,
      updatedAt: now,
    }));
    db.months.push(record);
    savePreviewDb(db);
    return record;
  },

  async setMonthClosed(monthId: string, closed: boolean): Promise<MonthRecord[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<MonthRecord[]>('cmd_set_month_closed', { monthId, closed });
    }
    const db = loadPreviewDb();
    const m = db.months.find((x) => x.monthId === monthId);
    if (m) {
      m.closed = closed;
      m.updatedAt = new Date().toISOString();
    }
    savePreviewDb(db);
    return [...db.months].sort((a, b) => b.period.localeCompare(a.period));
  },

  async deleteMonth(
    monthId: string,
    typedConfirmation: string,
    adminPassword: string
  ): Promise<BackupInfo> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<BackupInfo>('cmd_delete_month', {
        monthId,
        typedConfirmation,
        adminPassword,
      });
    }
    if (typedConfirmation.trim() !== 'ELIMINAR MES') {
      throw new Error('Debe escribir exactamente: ELIMINAR MES');
    }
    if (!adminPassword) {
      throw new Error('Debe ingresar su contraseña actual de administrador.');
    }
    const db = loadPreviewDb();
    const target = db.months.find((m) => m.monthId === monthId);
    if (!target) throw new Error('Mes no encontrado.');
    if (target.closed) {
      throw new Error(`El mes "${target.label}" está cerrado. Reábralo antes de eliminarlo.`);
    }
    const backup = createMockBackup(`delete-month-${monthId}`);
    db.backups.unshift(backup);
    db.months = db.months.filter((m) => m.monthId !== monthId);
    delete db.workersByMonth[monthId];
    db.auditItems = db.auditItems.filter((a) => a.monthId !== monthId);
    savePreviewDb(db);
    return backup;
  },

  async clearMonth(
    monthId: string,
    typedConfirmation: string,
    adminPassword: string
  ): Promise<BackupInfo> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<BackupInfo>('cmd_clear_month', {
        monthId,
        typedConfirmation,
        adminPassword,
      });
    }
    if (typedConfirmation.trim() !== 'VACIAR MES') {
      throw new Error('Debe escribir exactamente: VACIAR MES');
    }
    if (!adminPassword) {
      throw new Error('Debe ingresar su contraseña actual de administrador.');
    }
    const db = loadPreviewDb();
    const backup = createMockBackup(`clear-month-${monthId}`);
    db.backups.unshift(backup);
    db.workersByMonth[monthId] = [];
    db.auditItems = db.auditItems.filter((a) => a.monthId !== monthId);
    savePreviewDb(db);
    return backup;
  },

  async resetEntireDatabase(
    typedConfirmation: string,
    adminPassword: string
  ): Promise<BackupInfo> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<BackupInfo>('cmd_danger_reset_database', {
        typedConfirmation,
        adminPassword,
      });
    }
    if (typedConfirmation.trim() !== 'RESTABLECER BASE') {
      throw new Error('Debe escribir exactamente: RESTABLECER BASE');
    }
    if (!adminPassword) {
      throw new Error('Debe ingresar su contraseña actual de administrador.');
    }
    const backup = createMockBackup('full-reset');
    const fresh = createFreshPreviewDb();
    fresh.backups = [backup];
    savePreviewDb(fresh);
    return backup;
  },

  // --- Trabajadores ---
  async listWorkersPage(query: WorkerQuery): Promise<WorkerPageResult> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<WorkerPageResult>('cmd_list_workers', { query });
    }
    const db = loadPreviewDb();
    const all = db.workersByMonth[query.monthId] ?? [];
    const auditWorkerIds = query.auditOnly
      ? new Set(
          db.auditItems
            .filter((a) => a.monthId === query.monthId && a.status === 'open' && a.workerId)
            .map((a) => a.workerId as string)
        )
      : undefined;
    const filtered = all.filter((w) => previewWorkerMatches(w, query, auditWorkerIds));
    if (query.sortBy) {
      const dir = query.sortDir === 'desc' ? -1 : 1;
      const key = query.sortBy;
      filtered.sort((a, b) => {
        let cmp = 0;
        if (key === 'id_tarjeta') {
          cmp = (a.idTarjeta ?? Number.MAX_SAFE_INTEGER) - (b.idTarjeta ?? Number.MAX_SAFE_INTEGER);
        } else if (key === 'total_calculado' || key === 'calculatedTotalCents') {
          cmp = a.calculatedTotalCents - b.calculatedTotalCents;
        } else if (key === 'nombre') {
          cmp = (a.plazaOcupada ? a.nombre : 'Vacante').localeCompare(
            b.plazaOcupada ? b.nombre : 'Vacante',
            'es'
          );
        } else if (
          key === 'categoria' ||
          key === 'grupo' ||
          key === 'ci' ||
          key === 'cargo' ||
          key === 'estamento' ||
          key === 'vinculo'
        ) {
          cmp = String(a[key]).localeCompare(String(b[key]), 'es');
        } else {
          const av = a.fields[key];
          const bv = b.fields[key];
          if (typeof av === 'number' || typeof bv === 'number') {
            cmp = (typeof av === 'number' ? av : 0) - (typeof bv === 'number' ? bv : 0);
          } else {
            cmp = String(av ?? '').localeCompare(String(bv ?? ''), 'es');
          }
        }
        return cmp !== 0 ? cmp * dir : a.rowOrder - b.rowOrder;
      });
    }
    const grandTotalCents = filtered.reduce((acc, w) => acc + w.calculatedTotalCents, 0);
    const groupSummaries = computePreviewGroupSummaries(filtered, query.groupBy ?? 'estamento');
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.max(1, query.pageSize ?? 500);
    const start = (page - 1) * pageSize;
    return {
      items: filtered.slice(start, start + pageSize),
      filteredIds: filtered.map((w) => w.id),
      totalCount: all.length,
      filteredCount: filtered.length,
      grandTotalCents,
      groupSummaries,
      page,
      pageSize,
    };
  },

  async listWorkers(monthId: string): Promise<WorkerRecord[]> {
    const res = await this.listWorkersPage({ monthId, page: 1, pageSize: 5000 });
    return res.items;
  },

  async saveWorker(worker: WorkerRecord): Promise<WorkerRecord> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<WorkerRecord>('cmd_save_worker', { worker });
    }
    const db = loadPreviewDb();
    const month = db.months.find((m) => m.monthId === worker.monthId);
    if (!month) {
      throw new Error('Mes destino no encontrado.');
    }
    if (month.closed) {
      throw new Error(`El mes "${month.label}" está cerrado y no admite ediciones.`);
    }
    if (worker.id) {
      for (const [mId, list] of Object.entries(db.workersByMonth)) {
        if (mId !== worker.monthId && list.some((w) => w.id === worker.id)) {
          throw new Error('El ID del registro pertenece a otro mes.');
        }
      }
    }
    const cleanCi = worker.plazaOcupada ? worker.ci.trim() : '';
    if (cleanCi && !isValidCi11(cleanCi)) {
      throw new Error('El CI debe contener exactamente 11 dígitos o dejarse vacío si está pendiente.');
    }
    if (worker.estamento.trim().toLowerCase() === 'cuadros') {
      throw new Error('«Cuadro» ya no es un Área; seleccione un Área real y marque «Es Cuadro».');
    }

    const cleanArea = worker.estamento.trim().toLowerCase();
    const list = db.workersByMonth[worker.monthId] ?? [];
    if (cleanCi) {
      // Duplicado = mismo carné en la misma área; en otra área es pluriempleo.
      const duplicate = list.find(
        (w) =>
          w.ci === cleanCi &&
          w.estamento.trim().toLowerCase() === cleanArea &&
          w.id !== worker.id
      );
      if (duplicate) {
        throw new Error(
          `Ya existe el CI ${cleanCi} en el área "${worker.estamento}" (${duplicate.nombre}). Si es pluriempleo, regístrelo en la otra área.`
        );
      }
    }

    let nextCardId = worker.idTarjeta ?? null;
    if (!worker.plazaOcupada) {
      nextCardId = null;
    } else if (nextCardId != null) {
      const cidDup = list.find((w) => w.idTarjeta === nextCardId && w.id !== worker.id);
      if (cidDup) {
        throw new Error(`El ID de tarjeta #${nextCardId} ya está asignado a ${cidDup.nombre}.`);
      }
    } else {
      const maxCid = list.reduce((acc, w) => Math.max(acc, w.idTarjeta ?? 0), 0);
      nextCardId = maxCid + 1;
    }

    const cleanFields = { ...worker.fields };
    delete cleanFields.g_elec;
    delete cleanFields.plaza;
    delete cleanFields.certificado_medico;
    delete cleanFields.licencia_maternidad;
    cleanFields.sexo = worker.plazaOcupada ? sexCodeFromCi(cleanCi) : '';
    const saved: WorkerRecord = {
      ...worker,
      ci: cleanCi,
      idTarjeta: nextCardId,
      nombre: worker.plazaOcupada ? worker.nombre.trim() : worker.nombre.trim() || 'Vacante',
      vinculo: worker.vinculo.trim().toLowerCase() === 'plantilla' ? '' : worker.vinculo.trim(),
      fields: cleanFields,
      id: worker.id || uid('w'),
      calculatedTotalCents: 0,
      updatedAt: new Date().toISOString(),
    };
    if (cleanCi && saved.plazaOcupada) {
      const summary = computePreviewWorkHistorySummary(cleanCi, db.workHistory);
      saved.fields.antig_anios = summary.formattedYearsMonths;
    } else if (!saved.plazaOcupada) {
      saved.fields.antig_anios = '0.00';
    }
    saved.calculatedTotalCents = computeWorkerTotalCents(saved.fields, db.schema);

    const idx = list.findIndex((w) => w.id === saved.id);
    if (idx >= 0) {
      list[idx] = saved;
    } else {
      saved.rowOrder = list.length + 1;
      list.push(saved);
    }
    db.workersByMonth[worker.monthId] = list;
    syncPreviewAntigAuditForWorker(db, saved);
    // En vista previa, sincroniza foto y contacto entre meses para el mismo carné.
    if (cleanCi && (saved.plazaOcupada || saved.vinculo === 'Pluriempleo')) {
      for (const rows of Object.values(db.workersByMonth)) {
        for (const r of rows) {
          if (r.ci === cleanCi) {
            r.photoData = saved.photoData ?? null;
            r.direccion = saved.direccion ?? '';
            r.movil1 = saved.movil1 ?? '';
            r.movil2 = saved.movil2 ?? '';
            r.telefonoFijo = saved.telefonoFijo ?? '';
          }
        }
      }
    }
    savePreviewDb(db);
    return saved;
  },

  async deleteWorkers(monthId: string, ids: string[]): Promise<number> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<number>('cmd_delete_workers', { monthId, ids });
    }
    const db = loadPreviewDb();
    const month = db.months.find((m) => m.monthId === monthId);
    if (month?.closed) {
      throw new Error(`El mes "${month.label}" está cerrado.`);
    }
    const idSet = new Set(ids);
    const prev = db.workersByMonth[monthId] ?? [];
    db.workersByMonth[monthId] = prev.filter((w) => !idSet.has(w.id));
    db.auditItems = db.auditItems.filter((a) => !a.workerId || !idSet.has(a.workerId));
    savePreviewDb(db);
    return prev.length - db.workersByMonth[monthId].length;
  },

  async bulkReclassifyWorkers(
    monthId: string,
    ids: string[],
    newArea?: string,
    newVinculo?: string,
  ): Promise<number> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<number>('cmd_bulk_reclassify_workers', {
        monthId,
        ids,
        newArea: newArea || null,
        newVinculo: newVinculo || null,
      });
    }
    const db = loadPreviewDb();
    const month = db.months.find((m) => m.monthId === monthId);
    if (month?.closed) {
      throw new Error(`El mes "${month.label}" está cerrado.`);
    }
    const idSet = new Set(ids);
    const list = db.workersByMonth[monthId] ?? [];
    let count = 0;
    const now = new Date().toISOString();
    for (const w of list) {
      if (idSet.has(w.id)) {
        if (newArea?.trim()) {
          w.estamento = newArea.trim();
        }
        if (newVinculo?.trim()) {
          w.vinculo = newVinculo.trim() as any;
          if (w.vinculo === 'Misión') {
            w.enMision = true;
          }
        }
        w.updatedAt = now;
        count++;
      }
    }
    savePreviewDb(db);
    return count;
  },

  async resequenceCardIds(year: number): Promise<number> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<number>('cmd_resequence_card_ids', { year });
    }
    const db = loadPreviewDb();
    const reservedIds = new Set<number>();
    const assigned = new Map<string, number>();

    const closedYearMonths = db.months
      .filter((m) => m.closed && m.period.startsWith(`${year}-`))
      .sort((a, b) => a.period.localeCompare(b.period));
    for (const m of closedYearMonths) {
      for (const w of db.workersByMonth[m.monthId] ?? []) {
        if (w.plazaOcupada && w.idTarjeta != null && w.idTarjeta > 0) {
          reservedIds.add(w.idTarjeta);
          if (w.ci.trim()) {
            const key = `${w.ci.trim()}::${w.estamento.trim().toLowerCase()}`;
            if (!assigned.has(key)) assigned.set(key, w.idTarjeta);
          }
        }
      }
    }

    const openYearMonths = db.months
      .filter((m) => !m.closed && m.period.startsWith(`${year}-`))
      .sort((a, b) => a.period.localeCompare(b.period));
    let seq = 1;
    let updated = 0;
    for (const m of openYearMonths) {
      for (const w of db.workersByMonth[m.monthId] ?? []) {
        if (!w.plazaOcupada) {
          w.idTarjeta = null;
          continue;
        }
        const key = w.ci.trim() ? `${w.ci.trim()}::${w.estamento.trim().toLowerCase()}` : w.id;
        let cid = assigned.get(key);
        if (!cid) {
          while (reservedIds.has(seq)) seq++;
          cid = seq++;
          reservedIds.add(cid);
          assigned.set(key, cid);
        }
        w.idTarjeta = cid;
        updated++;
      }
    }
    savePreviewDb(db);
    return updated;
  },

  // --- Plazas aprobadas por Área y Cargo (vigencia anual) ---
  async listApprovedPositions(year: number): Promise<ApprovedPosition[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<ApprovedPosition[]>('cmd_list_approved_positions', { year });
    }
    return loadPreviewDb().approvedPositions.filter((a) => a.year === year);
  },

  async saveApprovedPosition(item: ApprovedPosition): Promise<ApprovedPosition[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<ApprovedPosition[]>('cmd_save_approved_position', { item });
    }
    const db = loadPreviewDb();
    const clean: ApprovedPosition = {
      ...item,
      id: item.id || uid('apr'),
      areaLabel: item.areaLabel.trim(),
      cargoLabel: item.cargoLabel.trim(),
      note: item.note.trim(),
      updatedAt: new Date().toISOString(),
    };
    const idx = db.approvedPositions.findIndex(
      (x) =>
        x.id === clean.id ||
        (x.year === clean.year &&
          x.areaLabel === clean.areaLabel &&
          x.cargoLabel === clean.cargoLabel)
    );
    if (idx >= 0) db.approvedPositions[idx] = clean;
    else db.approvedPositions.push(clean);
    savePreviewDb(db);
    return db.approvedPositions.filter((a) => a.year === clean.year);
  },

  async deleteApprovedPosition(id: string, year: number): Promise<ApprovedPosition[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<ApprovedPosition[]>('cmd_delete_approved_position', { id, year });
    }
    const db = loadPreviewDb();
    db.approvedPositions = db.approvedPositions.filter((a) => a.id !== id);
    savePreviewDb(db);
    return db.approvedPositions.filter((a) => a.year === year);
  },

  async getApprovedPositionsOverview(year: number, monthId?: string | null): Promise<ApprovedPositionsOverview> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<ApprovedPositionsOverview>('cmd_get_approved_positions_overview', {
        year,
        monthId: monthId || null,
      });
    }
    const db = loadPreviewDb();
    const resolvedMonth =
      monthId ||
      [...db.months]
        .filter((m) => m.period.startsWith(`${year}-`))
        .sort((a, b) => b.period.localeCompare(a.period))[0]?.monthId ||
      null;
    const workers = resolvedMonth ? db.workersByMonth[resolvedMonth] ?? [] : [];
    const approved = db.approvedPositions.filter((a) => a.year === year);

    const counts = new Map<string, { area: string; cargo: string; occ: number; vac: number }>();
    for (const w of workers) {
      const k = `${w.estamento}::${w.cargo}`;
      const cur = counts.get(k) ?? { area: w.estamento, cargo: w.cargo, occ: 0, vac: 0 };
      if (w.plazaOcupada) cur.occ++;
      else cur.vac++;
      counts.set(k, cur);
    }

    const consumed = new Set<string>();
    const rows: ApprovedPositionSummaryRow[] = [];

    for (const ap of approved.filter((a) => a.cargoLabel.trim() !== '')) {
      const k = `${ap.areaLabel}::${ap.cargoLabel}`;
      consumed.add(k);
      const match = counts.get(k);
      const occ = match?.occ ?? 0;
      const vac = match?.vac ?? 0;
      rows.push({
        id: ap.id,
        year,
        areaLabel: ap.areaLabel,
        cargoLabel: ap.cargoLabel,
        approvedCount: ap.approvedCount,
        occupiedCount: occ,
        vacantCount: vac,
        missingCount: ap.approvedCount - occ,
        registeredGap: ap.approvedCount - (occ + vac),
        note: ap.note,
      });
    }

    for (const ap of approved.filter((a) => a.cargoLabel.trim() === '')) {
      let occ = 0;
      let vac = 0;
      for (const [k, v] of counts.entries()) {
        if (consumed.has(k)) continue;
        if (v.area.toLowerCase() === ap.areaLabel.toLowerCase()) {
          occ += v.occ;
          vac += v.vac;
          consumed.add(k);
        }
      }
      rows.push({
        id: ap.id,
        year,
        areaLabel: ap.areaLabel,
        cargoLabel: ap.cargoLabel,
        approvedCount: ap.approvedCount,
        occupiedCount: occ,
        vacantCount: vac,
        missingCount: ap.approvedCount - occ,
        registeredGap: ap.approvedCount - (occ + vac),
        note: ap.note,
      });
    }

    for (const [k, v] of counts.entries()) {
      if (consumed.has(k)) continue;
      rows.push({
        id: null,
        year,
        areaLabel: v.area,
        cargoLabel: v.cargo,
        approvedCount: 0,
        occupiedCount: v.occ,
        vacantCount: v.vac,
        missingCount: -v.occ,
        registeredGap: -(v.occ + v.vac),
        note: 'Sin cuota aprobada definida',
      });
    }

    rows.sort((a, b) => a.areaLabel.localeCompare(b.areaLabel, 'es') || a.cargoLabel.localeCompare(b.cargoLabel, 'es'));
    const totalApproved = rows.reduce((s, r) => s + r.approvedCount, 0);
    const totalOccupied = rows.reduce((s, r) => s + r.occupiedCount, 0);
    const totalVacantRegistered = rows.reduce((s, r) => s + r.vacantCount, 0);
    return {
      year,
      monthId: resolvedMonth,
      totalApproved,
      totalOccupied,
      totalVacantRegistered,
      totalMissing: totalApproved - totalOccupied,
      rows,
    };
  },

  // --- Esquema / Catálogos / Escalas ---
  async getSchema(): Promise<SchemaColumn[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<SchemaColumn[]>('cmd_get_schema');
    }
    return [...loadPreviewDb().schema].sort((a, b) => a.sortOrder - b.sortOrder);
  },

  async saveSchemaColumn(col: SchemaColumn): Promise<SchemaColumn[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<SchemaColumn[]>('cmd_save_schema_column', { col });
    }
    const db = loadPreviewDb();
    const idx = db.schema.findIndex((c) => c.key === col.key);
    if (idx >= 0) db.schema[idx] = col;
    else {
      db.schema.push(col);
      // Columna nueva: cada trabajador parte de su valor por defecto.
      const initial =
        col.fieldType === 'money' || col.fieldType === 'integer'
          ? Number(col.defaultValue ?? 0) || 0
          : col.fieldType === 'boolean'
            ? /^(s[ií]|true|1)$/i.test(col.defaultValue ?? '')
            : col.defaultValue ?? '';
      for (const rows of Object.values(db.workersByMonth)) {
        for (const w of rows) {
          if (w.fields[col.key] === undefined) w.fields[col.key] = initial;
        }
      }
    }
    for (const m of db.months) {
      if (!m.closed) {
        for (const w of db.workersByMonth[m.monthId] ?? []) {
          w.calculatedTotalCents = computeWorkerTotalCents(w.fields, db.schema);
        }
      }
    }
    savePreviewDb(db);
    return [...db.schema].sort((a, b) => a.sortOrder - b.sortOrder);
  },

  async deleteSchemaColumn(key: string): Promise<SchemaColumn[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<SchemaColumn[]>('cmd_delete_schema_column', { key });
    }
    const db = loadPreviewDb();
    const target = db.schema.find((c) => c.key === key);
    if (target?.lockedBase) {
      throw new Error('Las columnas base protegidas no pueden eliminarse.');
    }
    db.schema = db.schema.filter((c) => c.key !== key);
    savePreviewDb(db);
    return [...db.schema].sort((a, b) => a.sortOrder - b.sortOrder);
  },

  async getCatalogs(): Promise<CatalogItem[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<CatalogItem[]>('cmd_get_catalogs');
    }
    return loadPreviewDb().catalogs;
  },

  async saveCatalogItem(item: CatalogItem): Promise<CatalogItem[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<CatalogItem[]>('cmd_save_catalog_item', { item });
    }
    const db = loadPreviewDb();
    if (item.catalogKey === 'vinculos' && item.label.trim().toLowerCase() === 'plantilla') {
      throw new Error('«Plantilla» ya no es una situación laboral: todos los trabajadores forman parte de la plantilla y el campo puede quedar vacío.');
    }
    if (item.catalogKey === 'estamentos' && item.label.trim().toLowerCase() === 'cuadros') {
      throw new Error('«Cuadros» ya no es un Área; se registra con el indicador Sí/No en cada trabajador.');
    }
    const idx = db.catalogs.findIndex((c) => c.id === item.id);
    const cleanCatalogItem: CatalogItem =
      item.catalogKey === 'cargos' ? { ...item, active: true } : item;
    if (idx >= 0) {
      const prev = db.catalogs[idx];
      const nextLabel = cleanCatalogItem.label.trim();
      const nextCode = cleanCatalogItem.code.trim();
      const labelChanged = prev.label !== nextLabel;
      const codeChanged = prev.code !== nextCode;
      if (labelChanged || codeChanged) {
        const colField =
          prev.catalogKey === 'estamentos'
            ? 'estamento'
            : prev.catalogKey === 'categorias'
              ? 'categoria'
              : prev.catalogKey === 'grupos'
                ? 'grupo'
                : prev.catalogKey === 'vinculos'
                  ? 'vinculo'
                  : 'cargo';
        const usedClosed = db.months
          .filter((m) => m.closed)
          .some((m) =>
            (db.workersByMonth[m.monthId] ?? []).some(
              (w) => w[colField] === prev.label || (prev.code && w[colField] === prev.code)
            )
          );
        if (usedClosed) {
          throw new Error(
            `No se puede renombrar '${prev.label}' porque existen meses cerrados que referencian este valor.`
          );
        }
        for (const m of db.months.filter((m) => !m.closed)) {
          for (const w of db.workersByMonth[m.monthId] ?? []) {
            if (prev.catalogKey === 'categorias' && w.categoria === prev.code && codeChanged) {
              w.categoria = nextCode;
            } else if (w[colField] === prev.label && labelChanged) {
              (w[colField] as string) = nextLabel;
            }
          }
        }
        if (labelChanged && prev.catalogKey === 'estamentos') {
          for (const ap of db.approvedPositions) {
            if (ap.areaLabel === prev.label) ap.areaLabel = nextLabel;
          }
        } else if (labelChanged && prev.catalogKey === 'cargos') {
          for (const ap of db.approvedPositions) {
            if (ap.cargoLabel === prev.label) ap.cargoLabel = nextLabel;
          }
        }
      }
      db.catalogs[idx] = { ...cleanCatalogItem, code: nextCode, label: nextLabel };
    } else {
      db.catalogs.push({
        ...cleanCatalogItem,
        id: uid('cat'),
        code: cleanCatalogItem.code.trim(),
        label: cleanCatalogItem.label.trim(),
      });
    }
    savePreviewDb(db);
    return db.catalogs;
  },

  async getCatalogUsage(id: string): Promise<CatalogUsage> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<CatalogUsage>('cmd_get_catalog_usage', { id });
    }
    const db = loadPreviewDb();
    const target = db.catalogs.find((c) => c.id === id);
    if (!target) {
      throw new Error(`Elemento de catálogo '${id}' no encontrado.`);
    }
    const colField =
      target.catalogKey === 'estamentos'
        ? 'estamento'
        : target.catalogKey === 'categorias'
          ? 'categoria'
          : target.catalogKey === 'grupos'
            ? 'grupo'
            : target.catalogKey === 'vinculos'
              ? 'vinculo'
              : 'cargo';
    const workersCount = Object.values(db.workersByMonth)
      .flat()
      .filter((w) => w[colField] === target.label || (target.code && w[colField] === target.code)).length;
    const approvedCount =
      target.catalogKey === 'estamentos'
        ? db.approvedPositions.filter((a) => a.areaLabel === target.label).length
        : target.catalogKey === 'cargos'
          ? db.approvedPositions.filter((a) => a.cargoLabel === target.label).length
          : 0;
    return { id: target.id, label: target.label, workersCount, approvedCount };
  },

  async deleteCatalogItem(id: string): Promise<CatalogItem[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<CatalogItem[]>('cmd_delete_catalog_item', { id });
    }
    const usage = await this.getCatalogUsage(id);
    if (usage.workersCount > 0 || usage.approvedCount > 0) {
      throw new Error(
        `No se puede eliminar '${usage.label}' porque está en uso por ${usage.workersCount} registro(s) y ${usage.approvedCount} cuota(s) aprobada(s). Desactívelo en lugar de eliminarlo.`
      );
    }
    const db = loadPreviewDb();
    db.catalogs = db.catalogs.filter((c) => c.id !== id);
    savePreviewDb(db);
    return db.catalogs;
  },

  async getSalaryScales(): Promise<SalaryScale[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<SalaryScale[]>('cmd_get_salary_scales');
    }
    return [...loadPreviewDb().scales].sort((a, b) => a.sortOrder - b.sortOrder);
  },

  async saveSalaryScale(scale: SalaryScale): Promise<SalaryScale[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<SalaryScale[]>('cmd_save_salary_scale', { scale });
    }
    const db = loadPreviewDb();
    const idx = db.scales.findIndex((s) => s.grupo === scale.grupo);
    if (idx >= 0) db.scales[idx] = scale;
    else db.scales.push(scale);
    savePreviewDb(db);
    return [...db.scales].sort((a, b) => a.sortOrder - b.sortOrder);
  },

  async recalculateOpenMonthsFromScales(): Promise<number> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<number>('cmd_recalculate_open_scales');
    }
    const db = loadPreviewDb();
    const scaleMap = new Map(db.scales.map((s) => [s.grupo, s]));
    let updated = 0;
    for (const m of db.months) {
      if (m.closed) continue;
      for (const w of db.workersByMonth[m.monthId] ?? []) {
        const sc = scaleMap.get(w.grupo);
        if (sc !== undefined) {
          if (sc.effectiveFrom && m.period < sc.effectiveFrom) continue;
          w.fields.sal_escala = sc.salarioEscalaCents;
          w.calculatedTotalCents = computeWorkerTotalCents(w.fields, db.schema);
          updated++;
        }
      }
    }
    savePreviewDb(db);
    return updated;
  },

  // --- Auditoría ---
  async getAuditItems(monthId?: string): Promise<AuditItem[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<AuditItem[]>('cmd_get_audit_items', { monthId: monthId || null });
    }
    const items = loadPreviewDb().auditItems;
    return monthId ? items.filter((a) => a.monthId === monthId) : items;
  },

  async updateAuditStatus(ids: string[], status: AuditStatus): Promise<AuditBatchResult> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<AuditBatchResult>('cmd_update_audit_status', { ids, status });
    }
    const db = loadPreviewDb();
    const outcomes: AuditBatchOutcome[] = [];
    let appliedCount = 0;
    let ignoredCount = 0;
    let reopenedCount = 0;
    let notAppliedCount = 0;
    let errorCount = 0;

    for (const id of ids) {
      const item = db.auditItems.find((a) => a.id === id);
      if (!item) {
        errorCount++;
        outcomes.push({ id, status: 'error', reason: 'Hallazgo no encontrado.' });
        continue;
      }
      const month = db.months.find((m) => m.monthId === item.monthId);
      if (month?.closed) {
        notAppliedCount++;
        outcomes.push({ id, status: 'not_applied', reason: 'El mes está cerrado.' });
        continue;
      }
      if (status === 'open') {
        item.status = 'open';
        reopenedCount++;
        outcomes.push({ id, status: 'reopened', reason: 'Reabierto para revisión.' });
        continue;
      }
      if (status === 'ignored') {
        item.status = 'ignored';
        ignoredCount++;
        outcomes.push({ id, status: 'ignored', reason: 'Marcado como ignorado.' });
        continue;
      }
      if (item.status === 'applied' || item.status === 'ignored') {
        notAppliedCount++;
        outcomes.push({
          id,
          status: 'not_applied',
          reason: `Ya está '${item.status}'; reábralo antes de volver a aplicar.`,
        });
        continue;
      }
      const list = db.workersByMonth[item.monthId] ?? [];
      const w = item.workerId ? list.find((x) => x.id === item.workerId) : undefined;
      if (!w) {
        notAppliedCount++;
        outcomes.push({ id, status: 'not_applied', reason: 'No se encontró trabajador vinculado.' });
        continue;
      }
      if (item.fieldKey === 'grupo' && item.suggestedValue && item.suggestedValue.trim()) {
        w.grupo = item.suggestedValue.trim();
        item.status = 'applied';
        appliedCount++;
        outcomes.push({ id, status: 'applied', reason: 'Grupo actualizado.' });
      } else if (item.fieldKey === 'antiguedad' && item.suggestedValue && item.suggestedValue.trim()) {
        const parsedCup = Number.parseFloat(item.suggestedValue.trim().replace(',', '.'));
        if (Number.isFinite(parsedCup) && parsedCup >= 0) {
          w.fields.antiguedad = Math.round(parsedCup * 100);
          w.calculatedTotalCents = computeWorkerTotalCents(w.fields, db.schema);
          item.status = 'applied';
          appliedCount++;
          outcomes.push({ id, status: 'applied', reason: 'Bonificación de antigüedad aplicada.' });
        } else {
          notAppliedCount++;
          outcomes.push({ id, status: 'not_applied', reason: 'Valor sugerido inválido.' });
        }
      } else if (item.fieldKey === 'total_calculado') {
        w.excelTotalCents = w.calculatedTotalCents;
        item.status = 'applied';
        appliedCount++;
        outcomes.push({ id, status: 'applied', reason: 'Total conciliado con el cálculo.' });
      } else {
        notAppliedCount++;
        outcomes.push({
          id,
          status: 'not_applied',
          reason: `Tipo '${item.kind}' requiere corrección manual en el formulario.`,
        });
      }
    }
    savePreviewDb(db);
    return {
      items: db.auditItems,
      appliedCount,
      ignoredCount,
      reopenedCount,
      notAppliedCount,
      errorCount,
      outcomes,
    };
  },

  // --- Dashboard ---
  async getDashboardWidgets(): Promise<DashboardWidget[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<DashboardWidget[]>('cmd_get_dashboard_widgets');
    }
    return [...loadPreviewDb().dashboardWidgets].sort((a, b) => a.sortOrder - b.sortOrder);
  },

  async saveDashboardWidgets(widgets: DashboardWidget[]): Promise<DashboardWidget[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<DashboardWidget[]>('cmd_save_dashboard_widgets', { widgets });
    }
    const db = loadPreviewDb();
    db.dashboardWidgets = widgets.map((w, idx) => ({ ...w, sortOrder: (idx + 1) * 10 }));
    savePreviewDb(db);
    return db.dashboardWidgets;
  },

  async getDashboardSummary(
    monthId: string,
    filter?: DashboardFilter
  ): Promise<DashboardSummaryResponse> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<DashboardSummaryResponse>('cmd_get_dashboard_summary', {
        monthId,
        filter: filter ?? null,
      });
    }
    const db = loadPreviewDb();
    const allWorkers = db.workersByMonth[monthId] ?? [];
    const workers = allWorkers.filter((w) => previewWorkerMatches(w, filter));
    const widgets = [...db.dashboardWidgets].sort((a, b) => a.sortOrder - b.sortOrder);
    const kpis = widgets
      .filter((w) => w.kind === 'kpi')
      .map((w) => ({ widgetId: w.id, value: computePreviewMetric(w, workers) }));
    const charts: DashboardChartData[] = widgets
      .filter((w) => w.kind === 'chart')
      .map((w) => {
        const groupKey = w.groupBy ?? 'estamento';
        const buckets = new Map<string, WorkerRecord[]>();
        for (const worker of workers) {
          const k =
            groupKey === 'estamento_con_cuadros'
              ? worker.esCuadro
                ? 'Cuadros'
                : worker.estamento || 'Sin clasificar'
              : String(worker[groupKey] || (groupKey === 'vinculo' ? 'Sin situación' : 'Sin clasificar'));
          const arr = buckets.get(k) ?? [];
          arr.push(worker);
          buckets.set(k, arr);
        }
        const isMoney = w.metric === 'sum' || w.metric === 'avg';
        return {
          widgetId: w.id,
          points: Array.from(buckets.entries()).map(([label, items]) => {
            const raw = computePreviewMetric(w, items);
            return {
              label,
              value: isMoney ? Number((raw / 100).toFixed(2)) : raw,
              rawValue: raw,
            };
          }),
        };
      });
    return {
      monthId,
      totalWorkerCount: allWorkers.length,
      workerCount: workers.length,
      kpis,
      charts,
    };
  },

  // --- Comparativo ---
  async compareMonths(baseMonthId: string, targetMonthId: string): Promise<ComparisonReport> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<ComparisonReport>('cmd_compare_months', {
        baseMonthId,
        targetMonthId,
      });
    }
    const db = loadPreviewDb();
    const baseWorkers = db.workersByMonth[baseMonthId] ?? [];
    const targetWorkers = db.workersByMonth[targetMonthId] ?? [];

    const estMap = new Map<string, ComparisonEstamentoRow>();
    const baseByKey = new Map<string, WorkerRecord>();
    const targetByKey = new Map<string, WorkerRecord>();
    let baseTotalCents = 0;
    let targetTotalCents = 0;
    let baseOccupied = 0;
    let targetOccupied = 0;

    for (const w of baseWorkers) {
      baseTotalCents += w.calculatedTotalCents;
      if (w.plazaOcupada) {
        baseOccupied++;
        if (w.ci.trim()) baseByKey.set(`${w.ci}::${w.estamento.trim().toLowerCase()}`, w);
      }
      const cur = estMap.get(w.estamento) ?? {
        estamento: w.estamento,
        baseCount: 0,
        targetCount: 0,
        deltaCount: 0,
        baseTotalCents: 0,
        targetTotalCents: 0,
        deltaTotalCents: 0,
      };
      if (w.plazaOcupada) cur.baseCount += 1;
      cur.baseTotalCents += w.calculatedTotalCents;
      estMap.set(w.estamento, cur);
    }

    for (const w of targetWorkers) {
      targetTotalCents += w.calculatedTotalCents;
      if (w.plazaOcupada) {
        targetOccupied++;
        if (w.ci.trim()) targetByKey.set(`${w.ci}::${w.estamento.trim().toLowerCase()}`, w);
      }
      const cur = estMap.get(w.estamento) ?? {
        estamento: w.estamento,
        baseCount: 0,
        targetCount: 0,
        deltaCount: 0,
        baseTotalCents: 0,
        targetTotalCents: 0,
        deltaTotalCents: 0,
      };
      if (w.plazaOcupada) cur.targetCount += 1;
      cur.targetTotalCents += w.calculatedTotalCents;
      estMap.set(w.estamento, cur);
    }

    const estamentos = Array.from(estMap.values()).map((e) => ({
      ...e,
      deltaCount: e.targetCount - e.baseCount,
      deltaTotalCents: e.targetTotalCents - e.baseTotalCents,
    }));

    const movements: ComparisonMovement[] = [];
    for (const [slotKey, tw] of targetByKey.entries()) {
      const bw = baseByKey.get(slotKey);
      if (!bw) {
        movements.push({
          id: `mov-alta-${slotKey}`,
          ci: tw.ci,
          nombre: tw.nombre,
          estamento: tw.estamento,
          kind: 'alta',
          detail: `Ingreso en ${tw.cargo} (${tw.estamento})`,
          baseTotalCents: 0,
          targetTotalCents: tw.calculatedTotalCents,
          deltaCents: tw.calculatedTotalCents,
        });
      } else if (
        bw.calculatedTotalCents !== tw.calculatedTotalCents ||
        bw.cargo !== tw.cargo ||
        bw.estamento !== tw.estamento
      ) {
        movements.push({
          id: `mov-chg-${slotKey}`,
          ci: tw.ci,
          nombre: tw.nombre,
          estamento: tw.estamento,
          kind: 'cambio',
          detail: `${bw.cargo} → ${tw.cargo}`,
          baseTotalCents: bw.calculatedTotalCents,
          targetTotalCents: tw.calculatedTotalCents,
          deltaCents: tw.calculatedTotalCents - bw.calculatedTotalCents,
        });
      }
    }

    for (const [slotKey, bw] of baseByKey.entries()) {
      if (!targetByKey.has(slotKey)) {
        movements.push({
          id: `mov-baja-${slotKey}`,
          ci: bw.ci,
          nombre: bw.nombre,
          estamento: bw.estamento,
          kind: 'baja',
          detail: `Baja desde ${bw.cargo} (${bw.estamento})`,
          baseTotalCents: bw.calculatedTotalCents,
          targetTotalCents: 0,
          deltaCents: -bw.calculatedTotalCents,
        });
      }
    }

    return {
      baseMonthId,
      targetMonthId,
      baseCount: baseOccupied,
      targetCount: targetOccupied,
      baseTotalCents,
      targetTotalCents,
      estamentos,
      movements,
    };
  },

  // --- Excel real y Asistente 5 pasos ---
  async pickAndAnalyzeExcel(
    targetPeriodsBySheet?: Record<string, string>
  ): Promise<{ filePath: string; analyses: ExcelSheetAnalysis[] } | null> {
    if (!IS_TAURI_RUNTIME) {
      return null;
    }
    const chosen = await openDialog({
      multiple: false,
      directory: false,
      filters: [{ name: 'Libros de Excel', extensions: ['xlsx', 'xlsm', 'xls'] }],
    });
    if (!chosen || typeof chosen !== 'string') {
      return null;
    }
    const jobId = newExcelJobId();
    try {
      const analyses = await tauriInvoke<ExcelSheetAnalysis[]>('cmd_analyze_excel', {
        filePath: chosen,
        overridesBySheet: null,
        targetPeriodsBySheet: targetPeriodsBySheet ?? null,
        jobId,
      });
      return { filePath: chosen, analyses };
    } finally {
      clearExcelJobId(jobId);
    }
  },

  async analyzeExcel(
    filePath: string,
    overridesBySheet?: Record<string, Record<string, string>>,
    targetPeriodsBySheet?: Record<string, string>
  ): Promise<ExcelSheetAnalysis[]> {
    if (IS_TAURI_RUNTIME) {
      const jobId = newExcelJobId();
      try {
        return await tauriInvoke<ExcelSheetAnalysis[]>('cmd_analyze_excel', {
          filePath,
          overridesBySheet: overridesBySheet ?? null,
          targetPeriodsBySheet: targetPeriodsBySheet ?? null,
          jobId,
        });
      } finally {
        clearExcelJobId(jobId);
      }
    }
    return (await this.buildPreviewMockAnalysis(overridesBySheet, targetPeriodsBySheet)).analyses;
  },

  async buildPreviewMockAnalysis(
    _overridesBySheet?: Record<string, Record<string, string>>,
    targetPeriodsBySheet?: Record<string, string>
  ): Promise<{ filePath: string; analyses: ExcelSheetAnalysis[] }> {
    const db = loadPreviewDb();
    const feb = db.workersByMonth['m-2025-02'] ?? [];
    const totalCalc = feb.reduce((s, w) => s + w.calculatedTotalCents, 0);
    const chosenPeriod = targetPeriodsBySheet?.['FEBRERO 2025'] ?? '2025-02';
    const existing = db.months.find((m) => m.period === chosenPeriod);
    return {
      filePath: 'C:\\Plantillas\\FEBRERO_2025_EJEMPLO.xlsx',
      analyses: [
        {
          sheetName: 'FEBRERO 2025',
          fileSha256: 'preview-sha256-ficticio',
          detectedPeriod: '2025-02',
          detectedMonth: '02',
          estimatedWorkers: feb.length,
          vacantCount: feb.filter((w) => !w.plazaOcupada).length,
          cuadrosCount: feb.filter((w) => w.esCuadro).length,
          legacyCuadroRows: 0,
          separatorsSkipped: 11,
          detectedSeparators: ['MÉDICOS (24)', 'ESTOMATÓLOGOS (8)', 'ENFERMERÍA SUPERIOR (18)', 'PLURIEMPLEO'],
          detectedColumns: [
            { index: 0, letter: 'A', headerText: 'Nombre y apellidos', mappedKey: 'nombre', inferredType: 'text' },
            { index: 1, letter: 'B', headerText: 'Cat.', mappedKey: 'categoria', inferredType: 'catalog' },
            { index: 2, letter: 'C', headerText: 'Grupo', mappedKey: 'grupo', inferredType: 'catalog' },
            { index: 3, letter: 'D', headerText: 'CI', mappedKey: 'ci', inferredType: 'ci11' },
            { index: 4, letter: 'E', headerText: 'Cargo actual', mappedKey: 'cargo', inferredType: 'catalog' },
            { index: 5, letter: 'F', headerText: 'Sal. Escala', mappedKey: 'sal_escala', inferredType: 'money' },
            { index: 14, letter: 'O', headerText: 'SIUM', mappedKey: 'sium', inferredType: 'money' },
            { index: 25, letter: 'Z', headerText: 'Total a cobrar', mappedKey: 'total_calculado', inferredType: 'calculated' },
          ],
          totalCalculatedCents: totalCalc,
          totalExcelCents: totalCalc,
          reconciliationDiffCents: 0,
          auditWarnings: 3,
          rowErrors: [],
          scaleDiffs: [
            {
              grupo: 'XV',
              currentCents: 441000,
              detectedCents: 441000,
              conflictValuesCents: [441000, 421000],
              valueCounts: [
                { cents: 441000, count: 16 },
                { cents: 421000, count: 2 },
              ],
              workerCount: 18,
            },
            {
              grupo: 'XIX',
              currentCents: 531000,
              detectedCents: 531000,
              conflictValuesCents: [531000],
              valueCounts: [{ cents: 531000, count: 24 }],
              workerCount: 24,
            },
          ],
          diffVsDb: {
            period: chosenPeriod,
            existingMonthId: existing?.monthId ?? null,
            existingMonthLabel: existing?.label ?? null,
            existingClosed: existing?.closed ?? false,
            newWorkersCount: existing ? 2 : feb.length,
            updatedWorkersCount: existing ? 4 : 0,
            unchangedWorkersCount: existing ? Math.max(0, feb.length - 6) : 0,
            removedWorkersCount: 0,
            vacantCount: feb.filter((w) => !w.plazaOcupada).length,
            cuadrosCount: feb.filter((w) => w.esCuadro).length,
            legacyCuadroRows: 0,
            newAreas: [],
            newCargos: ['Coordinador de Guardia'],
            newGrupos: [],
            newCategorias: [],
            sampleDiffs: existing
              ? [
                  `Comparado contra ${existing.label} (${existing.period})`,
                  'Alta simulada: Dr. Mateo Ejemplo Nuevo',
                  'Cambio salarial en 4 plazas médicas',
                ]
              : [`Periodo nuevo ${chosenPeriod}: todas las filas ingresarán como altas.`],
          },
          previewWorkers: feb.slice(0, 60).map((w, i) => ({
            rowNumber: i + 3,
            idTarjeta: w.idTarjeta ?? null,
            estamento: w.estamento,
            nombre: w.nombre,
            ci: w.ci,
            cargo: w.cargo,
            vinculo: w.vinculo,
            esCuadro: w.esCuadro,
            plazaOcupada: w.plazaOcupada,
            enMision: w.enMision,
            calculatedTotalCents: w.calculatedTotalCents,
          })),
        },
      ],
    };
  },

  async importExcelWithOptions(
    filePath: string,
    mappings: ImportSheetMapping[],
    options: ImportExecutionOptions
  ): Promise<ImportSummary[]> {
    if (IS_TAURI_RUNTIME) {
      const jobId = newExcelJobId();
      try {
        return await tauriInvoke<ImportSummary[]>('cmd_import_excel_with_options', {
          filePath,
          mappings,
          options,
          jobId,
        });
      } finally {
        clearExcelJobId(jobId);
      }
    }
    // Simulación honesta en vista previa web
    const db = loadPreviewDb();
    const out: ImportSummary[] = [];
    for (const m of mappings.filter((x) => x.selected)) {
      db.backups.unshift(createMockBackup(`import-${m.targetPeriod}`));
      let targetMonth = db.months.find((x) => x.period === m.targetPeriod);
      if (options.importMonth) {
        if (!targetMonth) {
          targetMonth = {
            monthId: uid('m'),
            period: m.targetPeriod,
            label: formatPeriodLabel(m.targetPeriod),
            closed: false,
            sourceNote: `Importado (vista previa) · ${m.sheetName}`,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          db.months.push(targetMonth);
          db.workersByMonth[targetMonth.monthId] = structuredClone(
            db.workersByMonth['m-2025-02'] ?? []
          ).map((w) => ({ ...w, id: uid('imp'), monthId: targetMonth!.monthId }));
        }
      }
      out.push({
        monthId: targetMonth?.monthId ?? 'preview',
        period: m.targetPeriod,
        importedWorkers: options.importMonth ? (db.workersByMonth[targetMonth?.monthId ?? 'm-2025-02'] ?? []).length : 0,
        catalogsAdded: options.importCatalogs ? 1 : 0,
        scalesUpdated: options.importScales ? 1 : 0,
        schemaAdded: options.importSchema ? 0 : 0,
        separatorsSkipped: 11,
        auditItemsCreated: 0,
        backupPath: db.backups[0]?.path ?? null,
        rowErrors: [],
      });
    }
    savePreviewDb(db);
    return out;
  },

  async pickAndPreviewExcel(): Promise<{ filePath: string; sheets: ImportSheetPreview[] } | null> {
    if (!IS_TAURI_RUNTIME) {
      throw new Error('El selector de archivos Excel nativo está disponible en la aplicación Windows Tauri.');
    }
    const chosen = await openDialog({
      multiple: false,
      directory: false,
      filters: [{ name: 'Libros de Excel', extensions: ['xlsx', 'xlsm', 'xls'] }],
    });
    if (!chosen || typeof chosen !== 'string') {
      return null;
    }
    const rawSheets = await tauriInvoke<Array<Omit<ImportSheetPreview, 'selected' | 'yearOverride' | 'monthOverride' | 'replaceExisting' | 'columnOverrides'>>>(
      'cmd_preview_excel',
      { filePath: chosen }
    );
    const defaultYear = String(new Date().getFullYear());
    const sheets: ImportSheetPreview[] = rawSheets.map((s) => {
      const [detYear, detMonth] = (s.detectedPeriod ?? '').split('-');
      return {
        ...s,
        selected: s.estimatedWorkers > 0,
        yearOverride: detYear && /^\d{4}$/.test(detYear) ? detYear : defaultYear,
        monthOverride: detMonth && /^\d{2}$/.test(detMonth) ? detMonth : '',
        replaceExisting: false,
        columnOverrides: {},
      };
    });
    return { filePath: chosen, sheets };
  },

  async importExcel(filePath: string, mappings: ImportSheetMapping[]): Promise<ImportSummary[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<ImportSummary[]>('cmd_import_excel', { filePath, mappings });
    }
    throw new Error('Para importar un archivo real de su equipo, utilice la aplicación instalada.');
  },

  async generateReportPdf(
    institution: string,
    title: string,
    subtitle: string,
    lines: string[],
    defaultFilename: string,
    orientation: 'vertical' | 'horizontal' = 'vertical'
  ): Promise<{ cancelled: boolean }> {
    if (IS_TAURI_RUNTIME) {
      const outputPath = await saveDialog({ defaultPath: defaultFilename, filters: [{ name: 'Informe PDF (.pdf)', extensions: ['pdf'] }] });
      if (!outputPath) return { cancelled: true };
      await tauriInvoke<void>('cmd_generate_report_pdf', { request: { outputPath, institution, title, subtitle, lines, orientation } });
      return { cancelled: false };
    }
    const landscape = orientation === 'horizontal';
    const pageW = landscape ? 842 : 595;
    const pageH = landscape ? 595 : 842;
    const winAnsiMap: Record<string, number> = {
      '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87,
      '‰': 0x89, '‹': 0x8b, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94,
      '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99, '›': 0x9b,
    };
    const esc = (s: string) => {
      let out = '';
      for (const ch of s) {
        if (ch === '(' || ch === ')' || ch === '\\') out += `\\${ch}`;
        else if (ch === '\r' || ch === '\n' || ch === '\t') out += ' ';
        else {
          const cp = ch.codePointAt(0) ?? 0x3f;
          const b = cp >= 0x20 && cp <= 0x7e ? cp : cp >= 0xa0 && cp <= 0xff ? cp : winAnsiMap[ch];
          if (b === undefined) out += '?';
          else if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
          else out += `\\${b.toString(8).padStart(3, '0')}`;
        }
      }
      return out;
    };
    const maxRows = landscape ? 30 : 44;
    const rows = [institution, title, subtitle, '', ...lines].slice(0, maxRows);
    const maxChars = landscape ? 150 : 105;
    const cmds = [
      `0.043 0.310 0.424 rg 0 ${pageH - 72} ${pageW} 72 re f`,
      `0.075 0.560 0.670 rg 0 ${pageH - 75} ${pageW} 3 re f`,
      `1 1 1 rg BT /F2 11 Tf 36 ${pageH - 22} Td (${esc(institution.slice(0, 80))}) Tj ET`,
      `BT /F2 15 Tf 36 ${pageH - 46} Td (${esc(title.slice(0, 65))}) Tj ET`,
      `BT /F1 9 Tf 36 ${pageH - 63} Td (${esc(subtitle.slice(0, 100))}) Tj ET`,
      '0.12 0.16 0.20 rg',
      ...rows.slice(4).map((l, i) => {
        const clean = l.startsWith('TH| ') ? l.slice(4) : l;
        const font = l.startsWith('## ') || l.startsWith('TH| ') ? '/F2' : '/F1';
        return `BT ${font} 9 Tf 36 ${pageH - 102 - i * 16} Td (${esc(clean.replace(/^## /, '').slice(0, maxChars))}) Tj ET`;
      }),
    ].join('\n');
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [5 0 R] /Count 1 >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>`,
      `<< /Length ${cmds.length} >>\nstream\n${cmds}\nendstream`,
    ];
    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [];
    objs.forEach((o, i) => {
      offsets.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    offsets.forEach((off) => { pdf += `${String(off).padStart(10, '0')} 00000 n \n`; });
    pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
    const a = document.createElement('a'); a.href = url; a.download = defaultFilename; a.click(); URL.revokeObjectURL(url);
    return { cancelled: false };
  },

  async exportWorkbook(
    scope: ExportScope,
    defaultFilename: string
  ): Promise<{ cancelled: boolean; exportedCount: number; outputPath?: string }> {
    if (IS_TAURI_RUNTIME) {
      const outputPath = await saveDialog({
        defaultPath: defaultFilename,
        filters: [{ name: 'Libro Excel (.xlsx)', extensions: ['xlsx'] }],
      });
      if (!outputPath) {
        return { cancelled: true, exportedCount: 0 };
      }
      const columnFormats =
        useAppStore.getState().tablePrefs.plantilla?.columnFormats ?? {};
      const exportedCount = await tauriInvoke<number>('cmd_export_excel', {
        outputPath,
        scope,
        columnFormats,
      });
      return { cancelled: false, exportedCount, outputPath };
    }

    const db = loadPreviewDb();
    const columnFormats =
      useAppStore.getState().tablePrefs.plantilla?.columnFormats ?? {};
    if (scope.kind === 'clean_template') {
      downloadRealXlsxWorkbook(defaultFilename, [], db.schema, columnFormats);
      return { cancelled: false, exportedCount: 0 };
    }
    let selectedMonths: MonthRecord[] = [];
    if (scope.kind === 'single_month') {
      selectedMonths = db.months.filter((m) => m.monthId === scope.monthId);
    } else if (scope.kind === 'range') {
      selectedMonths = db.months
        .filter((m) => m.period >= scope.fromPeriod && m.period <= scope.toPeriod)
        .sort((a, b) => a.period.localeCompare(b.period));
    } else if (scope.kind === 'full_year') {
      const prefix = `${scope.year}-`;
      selectedMonths = db.months
        .filter((m) => m.period.startsWith(prefix))
        .sort((a, b) => a.period.localeCompare(b.period));
    }
    const sheets = selectedMonths.map((month) => ({
      month,
      workers: db.workersByMonth[month.monthId] ?? [],
    }));
    downloadRealXlsxWorkbook(defaultFilename, sheets, db.schema, columnFormats);
    return {
      cancelled: false,
      exportedCount: sheets.reduce((acc, s) => acc + s.workers.length, 0),
    };
  },

  async listBackups(): Promise<BackupInfo[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<BackupInfo[]>('cmd_list_backups');
    }
    return loadPreviewDb().backups;
  },

  async createVerifiedBackupNow(kind: 'rapida' | 'automatica' = 'rapida', keep = 0): Promise<BackupInfo> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<BackupInfo>('cmd_create_backup', { kind, keep });
    }
    const db = loadPreviewDb();
    const backup = createMockBackup(kind);
    db.backups = [backup, ...db.backups.filter((b) => (b.kind ?? 'previa') !== kind || keep <= 0)].slice(0, 50);
    if (keep > 0) {
      let seen = 0;
      db.backups = db.backups.filter((b) => (b.kind ?? 'previa') !== kind || ++seen <= keep);
    }
    savePreviewDb(db);
    return backup;
  },

  /** Copia en la carpeta que elija el usuario. Devuelve null si cancela. */
  async createBackupWhereChosen(): Promise<BackupInfo | null> {
    if (!IS_TAURI_RUNTIME) throw new Error('Guardar la copia donde usted elija está disponible en la aplicación instalada.');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const chosen = await saveDialog({
      defaultPath: `GestiaRH-copia-${stamp}.sqlite`,
      filters: [{ name: 'Copia de seguridad de GestiaRH', extensions: ['sqlite'] }],
    });
    if (!chosen) return null;
    return tauriInvoke<BackupInfo>('cmd_create_backup_to', { outputPath: chosen });
  },

  async setWindowMaterial(material: string): Promise<void> {
    if (IS_TAURI_RUNTIME) await tauriInvoke<void>('cmd_set_window_material', { material });
  },

  async pickBackupFile(): Promise<string | null> {
    if (!IS_TAURI_RUNTIME) {
      throw new Error('Para seleccionar un archivo de respaldo, utilice la aplicación instalada.');
    }
    const chosen = await openDialog({
      multiple: false,
      directory: false,
      filters: [{ name: 'Archivo de respaldo', extensions: ['sqlite', 'db'] }],
    });
    return typeof chosen === 'string' ? chosen : null;
  },

  async restoreBackup(
    backupPath: string,
    expectedSha256: string | null,
    typedConfirmation: string,
    adminPassword: string
  ): Promise<RestoreBackupResult> {
    if (IS_TAURI_RUNTIME) {
      const res = await tauriInvoke<RestoreBackupResult>('cmd_restore_backup', {
        backupPath,
        expectedSha256: expectedSha256 && expectedSha256.trim() ? expectedSha256.trim() : null,
        typedConfirmation,
        adminPassword,
      });
      useAppStore.getState().setSession(null);
      return res;
    }
    throw new Error(
      'La restauración de copias de seguridad está disponible únicamente en la aplicación instalada.'
    );
  },

  async cancelExcelTask(): Promise<void> {
    if (IS_TAURI_RUNTIME) {
      await tauriInvoke<void>('cmd_cancel_excel_task', { jobId: currentExcelJobId });
    }
  },

  async saveWorkerCardPng(defaultFileName: string, bytes: Uint8Array): Promise<boolean> {
    if (IS_TAURI_RUNTIME) {
      const chosen = await saveDialog({
        defaultPath: defaultFileName,
        filters: [{ name: 'Imagen PNG', extensions: ['png'] }],
      });
      if (!chosen) return false;
      await tauriInvoke<void>('cmd_save_worker_card_png', {
        outputPath: chosen,
        bytes: Array.from(bytes),
      });
      return true;
    }
    const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: 'image/png' }));
    const a = document.createElement('a'); a.href = url; a.download = defaultFileName; a.click();
    URL.revokeObjectURL(url);
    return true;
  },

  // --- Notificaciones por usuario (SQLite en Tauri, aisladas por userId en vista web) ---
  async listNotifications(): Promise<UserNotification[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<UserNotification[]>('cmd_list_notifications');
    }
    const uidKey = useAppStore.getState().sessionUser?.id;
    if (!uidKey) return [];
    try {
      const raw = localStorage.getItem(`gestiarh_preview_notifs_${uidKey}`);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as UserNotification[]) : [];
    } catch {
      return [];
    }
  },

  async pushNotification(
    intent: 'info' | 'success' | 'warning' | 'error',
    title: string,
    body: string
  ): Promise<UserNotification[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<UserNotification[]>('cmd_push_notification', {
        intent,
        title,
        body,
      });
    }
    const uidKey = useAppStore.getState().sessionUser?.id;
    if (!uidKey) return [];
    const current = await this.listNotifications();
    const next: UserNotification[] = [
      {
        id: uid('ntf'),
        userId: uidKey,
        intent,
        title,
        body,
        createdAt: new Date().toISOString(),
        readAt: null,
      },
      ...current,
    ].slice(0, 60);
    try {
      localStorage.setItem(`gestiarh_preview_notifs_${uidKey}`, JSON.stringify(next));
    } catch {
      // Ignorar cuota de almacenamiento en vista previa web
    }
    return next;
  },

  async markNotificationRead(notificationId: string): Promise<UserNotification[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<UserNotification[]>('cmd_mark_notification_read', {
        notificationId,
      });
    }
    const uidKey = useAppStore.getState().sessionUser?.id;
    if (!uidKey) return [];
    const current = await this.listNotifications();
    const now = new Date().toISOString();
    const next = current.map((n) =>
      n.id === notificationId ? { ...n, readAt: n.readAt ?? now } : n
    );
    try {
      localStorage.setItem(`gestiarh_preview_notifs_${uidKey}`, JSON.stringify(next));
    } catch {
      // Ignorar cuota en vista previa web
    }
    return next;
  },

  async markAllNotificationsRead(): Promise<UserNotification[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<UserNotification[]>('cmd_mark_all_notifications_read');
    }
    const uidKey = useAppStore.getState().sessionUser?.id;
    if (!uidKey) return [];
    const current = await this.listNotifications();
    const now = new Date().toISOString();
    const next = current.map((n) => ({ ...n, readAt: n.readAt ?? now }));
    try {
      localStorage.setItem(`gestiarh_preview_notifs_${uidKey}`, JSON.stringify(next));
    } catch {
      // Ignorar cuota en vista previa web
    }
    return next;
  },

  async clearNotifications(): Promise<UserNotification[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<UserNotification[]>('cmd_clear_notifications');
    }
    const uidKey = useAppStore.getState().sessionUser?.id;
    if (!uidKey) return [];
    try {
      localStorage.removeItem(`gestiarh_preview_notifs_${uidKey}`);
    } catch {
      // Ignorar
    }
    return [];
  },

  // --- Vacaciones, fechas extra de trabajador y plantillas de informes ---
  async listVacaciones(): Promise<VacationRecord[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<VacationRecord[]>('cmd_list_vacaciones');
    }
    try {
      const raw = localStorage.getItem('gestiarh_preview_vacaciones');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as VacationRecord[]) : [];
    } catch {
      return [];
    }
  },

  async saveVacacion(item: VacationRecord): Promise<VacationRecord[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<VacationRecord[]>('cmd_save_vacacion', { item });
    }
    const list = await this.listVacaciones();
    const id = item.id.trim() || uid('vac');
    const nextRecord: VacationRecord = { ...item, id, updatedAt: new Date().toISOString() };
    const idx = list.findIndex((x) => x.id === id);
    const next = idx >= 0 ? list.map((x, i) => (i === idx ? nextRecord : x)) : [...list, nextRecord];
    next.sort((a, b) => a.fechaInicio.localeCompare(b.fechaInicio));
    localStorage.setItem('gestiarh_preview_vacaciones', JSON.stringify(next));
    return next;
  },

  async deleteVacacion(id: string): Promise<VacationRecord[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<VacationRecord[]>('cmd_delete_vacacion', { id });
    }
    const next = (await this.listVacaciones()).filter((x) => x.id !== id);
    localStorage.setItem('gestiarh_preview_vacaciones', JSON.stringify(next));
    return next;
  },

  async listVacacionPlanes(year?: number): Promise<VacationPlan[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<VacationPlan[]>('cmd_list_vacacion_planes', { year: year ?? null });
    }
    try {
      const raw = localStorage.getItem('gestiarh_preview_vacaciones_planes');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? (parsed as VacationPlan[]) : [];
      return year ? list.filter((p) => p.year === year) : list;
    } catch {
      return [];
    }
  },

  async saveVacacionPlan(plan: VacationPlan): Promise<VacationPlan[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<VacationPlan[]>('cmd_save_vacacion_plan', { plan });
    }
    const m1 = plan.mes1 <= plan.mes2 ? plan.mes1 : plan.mes2;
    const q1 = plan.mes1 <= plan.mes2 ? plan.quincena1 : plan.quincena2;
    const m2 = plan.mes1 <= plan.mes2 ? plan.mes2 : plan.mes1;
    const q2 = plan.mes1 <= plan.mes2 ? plan.quincena2 : plan.quincena1;
    const gap = m2 - m1;
    if (gap < 5 || gap > 7) {
      throw new Error(`Los dos periodos deben tener entre 5 y 7 meses de diferencia (actualmente ${gap} mes(es)).`);
    }
    const all = await this.listVacacionPlanes();
    const id = plan.id.trim() || uid('vplan');
    const clean: VacationPlan = {
      ...plan,
      id,
      mes1: m1,
      quincena1: q1,
      mes2: m2,
      quincena2: q2,
      updatedAt: new Date().toISOString(),
    };
    const idx = all.findIndex((p) => p.id === id || (p.year === clean.year && p.ci === clean.ci));
    const next = idx >= 0 ? all.map((p, i) => (i === idx ? clean : p)) : [...all, clean];
    localStorage.setItem('gestiarh_preview_vacaciones_planes', JSON.stringify(next));
    return next.filter((p) => p.year === clean.year);
  },

  async deleteVacacionPlan(id: string, year?: number): Promise<VacationPlan[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<VacationPlan[]>('cmd_delete_vacacion_plan', { id, year: year ?? null });
    }
    const next = (await this.listVacacionPlanes()).filter((p) => p.id !== id);
    localStorage.setItem('gestiarh_preview_vacaciones_planes', JSON.stringify(next));
    return year ? next.filter((p) => p.year === year) : next;
  },

  async listWorkerExtraProfiles(): Promise<WorkerExtraProfile[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<WorkerExtraProfile[]>('cmd_list_worker_extra_profiles');
    }
    try {
      const raw = localStorage.getItem('gestiarh_preview_worker_extras');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as WorkerExtraProfile[]) : [];
    } catch {
      return [];
    }
  },

  async saveWorkerExtraProfile(profile: WorkerExtraProfile): Promise<WorkerExtraProfile[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<WorkerExtraProfile[]>('cmd_save_worker_extra_profile', { profile });
    }
    const list = await this.listWorkerExtraProfiles();
    const idx = list.findIndex((x) => x.ci === profile.ci);
    const merged: WorkerExtraProfile =
      idx >= 0
        ? {
            ci: profile.ci,
            fechaNacimiento: profile.fechaNacimiento || list[idx].fechaNacimiento,
            fechaIngreso: profile.fechaIngreso || list[idx].fechaIngreso,
          }
        : profile;
    const next = idx >= 0 ? list.map((x, i) => (i === idx ? merged : x)) : [...list, merged];
    localStorage.setItem('gestiarh_preview_worker_extras', JSON.stringify(next));
    return next;
  },

  async listReportTemplates(): Promise<ReportTemplate[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<ReportTemplate[]>('cmd_list_report_templates');
    }
    try {
      const raw = localStorage.getItem('gestiarh_preview_report_templates');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as ReportTemplate[]) : [];
    } catch {
      return [];
    }
  },

  async saveReportTemplate(item: ReportTemplate): Promise<ReportTemplate[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<ReportTemplate[]>('cmd_save_report_template', { item });
    }
    const list = await this.listReportTemplates();
    const id = item.id.trim() || uid('tpl');
    const nextItem: ReportTemplate = { ...item, id, updatedAt: new Date().toISOString() };
    const idx = list.findIndex((x) => x.id === id);
    const next = idx >= 0 ? list.map((x, i) => (i === idx ? nextItem : x)) : [...list, nextItem];
    localStorage.setItem('gestiarh_preview_report_templates', JSON.stringify(next));
    return next;
  },

  async deleteReportTemplate(id: string): Promise<ReportTemplate[]> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<ReportTemplate[]>('cmd_delete_report_template', { id });
    }
    const next = (await this.listReportTemplates()).filter((x) => x.id !== id);
    localStorage.setItem('gestiarh_preview_report_templates', JSON.stringify(next));
    return next;
  },

  // --- Historial laboral por persona ---
  async getWorkHistorySummary(ci: string): Promise<WorkHistorySummary> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<WorkHistorySummary>('cmd_get_work_history_summary', { ci });
    }
    const db = loadPreviewDb();
    return computePreviewWorkHistorySummary(ci, db.workHistory);
  },

  async saveWorkHistoryPeriod(period: WorkHistoryPeriod): Promise<WorkHistorySummary> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<WorkHistorySummary>('cmd_save_work_history_period', { period });
    }
    const cleanCi = period.ci.trim();
    if (!isValidCi11(cleanCi)) {
      throw new Error('Debe indicar un CI válido de 11 dígitos para guardar historial laboral.');
    }
    const startMs = parseIsoDateUtc(period.fechaInicio);
    if (startMs === null) {
      throw new Error('La fecha de inicio debe tener un formato válido (AAAA-MM-DD).');
    }
    const cleanFin = period.fechaFin?.trim() || null;
    if (cleanFin) {
      const endMs = parseIsoDateUtc(cleanFin);
      if (endMs === null || endMs < startMs) {
        throw new Error('La fecha de fin debe ser válida y posterior o igual a la de inicio.');
      }
    }
    const db = loadPreviewDb();
    const now = new Date().toISOString();
    const saved: WorkHistoryPeriod = {
      ...period,
      id: period.id.trim() || uid('wh'),
      ci: cleanCi,
      fechaInicio: period.fechaInicio.trim(),
      fechaFin: cleanFin,
      entidad: period.entidad.trim(),
      cargo: period.cargo.trim(),
      createdAt: period.createdAt ?? now,
      updatedAt: now,
    };
    const idx = db.workHistory.findIndex((p) => p.id === saved.id);
    if (idx >= 0) db.workHistory[idx] = saved;
    else db.workHistory.push(saved);

    for (const m of db.months.filter((m) => !m.closed)) {
      for (const w of db.workersByMonth[m.monthId] ?? []) {
        if (w.ci === cleanCi && w.plazaOcupada) {
          syncPreviewAntigAuditForWorker(db, w);
        }
      }
    }
    savePreviewDb(db);
    return computePreviewWorkHistorySummary(cleanCi, db.workHistory);
  },

  async deleteWorkHistoryPeriod(id: string, ci: string): Promise<WorkHistorySummary> {
    if (IS_TAURI_RUNTIME) {
      return tauriInvoke<WorkHistorySummary>('cmd_delete_work_history_period', { id, ci });
    }
    const db = loadPreviewDb();
    db.workHistory = db.workHistory.filter((p) => p.id !== id);
    const cleanCi = ci.trim();
    for (const m of db.months.filter((m) => !m.closed)) {
      for (const w of db.workersByMonth[m.monthId] ?? []) {
        if (w.ci === cleanCi && w.plazaOcupada) {
          syncPreviewAntigAuditForWorker(db, w);
        }
      }
    }
    savePreviewDb(db);
    return computePreviewWorkHistorySummary(cleanCi, db.workHistory);
  },
};

