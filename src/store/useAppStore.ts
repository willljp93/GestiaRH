import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AccentPreset, ThemeMode } from '../theme/fluentTheme';
import type { IndicatorDisplayMode, IndicatorKey, SessionInfo, UserAccount } from '../api/types';

export const IS_TAURI_WEBVIEW =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export type NavRoute =
  | 'dashboard'
  | 'plantilla'
  | 'comparativo'
  | 'auditoria'
  | 'meses'
  | 'informes'
  | 'cumpleanos'
  | 'administracion'
  | 'settings';

export type CargoDisplayMode = 'column' | 'under-name' | 'hidden';
export type ColumnAlign = 'left' | 'center' | 'right';
export type DashboardColorPreset = 'accent' | 'clinical' | 'ocean' | 'contrast';
export type WindowMaterial = 'mica' | 'acrilico' | 'desenfoque' | 'solido';
/** Formato de texto por columna (N/K/S en «Columnas y alineación»). */
export interface ColumnFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}
export interface BackupPrefs { autoOnOpen: boolean; intervalHours: number; keepCount: number; }
export const DEFAULT_BACKUP_PREFS: BackupPrefs = { autoOnOpen: true, intervalHours: 4, keepCount: 10 };

export const INDICATOR_META: Array<{
  key: IndicatorKey;
  label: string;
  shortLabel: string;
  description: string;
  defaultMode: IndicatorDisplayMode;
}> = [
  { key: 'cuadro', label: 'Cuadro (Dirigente)', shortLabel: 'Cuadro', description: 'Personal dirigente marcado como Cuadro', defaultMode: 'tag' },
  { key: 'mision', label: 'Misión', shortLabel: 'Misión', description: 'Colaboración externa / Misión', defaultMode: 'tag' },
  { key: 'pluriempleo', label: 'Pluriempleo', shortLabel: 'Pluriempleo', description: 'Segunda plaza activa en la institución', defaultMode: 'tag' },
  { key: 'certificado_medico', label: 'Certificado médico', shortLabel: 'Cert. médico', description: 'Trabajador con certificado médico vigente', defaultMode: 'tag' },
  { key: 'licencia_maternidad', label: 'Licencia de maternidad', shortLabel: 'Maternidad', description: 'Trabajadora en licencia de maternidad', defaultMode: 'tag' },
  { key: 'contrato_determinado', label: 'Contrato Determinado', shortLabel: 'Contrato Det.', description: 'Situación laboral temporal o determinada', defaultMode: 'tag' },
  { key: 'vacante', label: 'Vacante', shortLabel: 'Vacante', description: 'Plaza aprobada sin persona ocupándola', defaultMode: 'tag' },
  { key: 'sin_ci', label: 'Sin CI', shortLabel: 'Sin CI', description: 'Persona en plaza cubierta pendiente de Carné de identidad', defaultMode: 'tag' },
  { key: 'auditoria', label: 'Hallazgo de auditoría', shortLabel: 'Auditoría', description: 'Fila con advertencia o descuadre abierto', defaultMode: 'tag' },
];

export const DEFAULT_INDICATOR_DISPLAY: Record<IndicatorKey, IndicatorDisplayMode> = {
  cuadro: 'tag',
  mision: 'tag',
  pluriempleo: 'tag',
  certificado_medico: 'tag',
  licencia_maternidad: 'tag',
  contrato_determinado: 'tag',
  vacante: 'tag',
  sin_ci: 'tag',
  auditoria: 'tag',
};

/** Campos de la tarjeta del trabajador, en el orden en que se muestran.
 *  Las claves sin prefijo son columnas del esquema; las `extra:` son datos
 *  derivados o del perfil (edad, sexo, contacto…). */
export const DEFAULT_WORKER_CARD_FIELDS: string[] = [
  'ci',
  'extra:edad',
  'extra:sexo',
  'estamento',
  'categoria',
  'grupo',
  'vinculo',
];

export interface TablePreferences {
  hiddenColumns: string[] | null;
  columnWidths: Record<string, number>;
  columnAligns: Record<string, ColumnAlign>;
  columnOrder: string[];
  columnFormats: Record<string, ColumnFormat>;
  /** Solo lectura de preferencias viejas; se migra a columnFormats y se borra. */
  columnBold?: Record<string, boolean>;
  groupBy: string; // 'estamento' | 'estamento_con_cuadros' | 'categoria' | 'grupo' | 'cargo' | 'vinculo' | 'none'
  cargoMode: CargoDisplayMode;
  showVacantes: boolean;
  groupCuadrosAsArea: boolean;
  pinnedColumns: 0 | 1 | 2;
  pinnedColumnIds: string[];
  showAltNamesByColumn: Record<string, boolean>;
  indicatorDisplay: Record<IndicatorKey, IndicatorDisplayMode>;
}

export interface TableStylePrefs {
  headerBackground: string;
  headerFontSize: number;
  headerBold: boolean;
  headerItalic: boolean;
  footerBackground: string;
  footerFontSize: number;
  footerBold: boolean;
  footerItalic: boolean;
  showFooterCount: boolean;
  showFooterTotal: boolean;
}

export const DEFAULT_TABLE_STYLE: TableStylePrefs = {
  headerBackground: '',
  headerFontSize: 12,
  headerBold: true,
  headerItalic: false,
  footerBackground: '',
  footerFontSize: 13,
  footerBold: false,
  footerItalic: false,
  showFooterCount: true,
  showFooterTotal: true,
};

export interface UserVisualPrefs {
  tableStyle: TableStylePrefs;
  themeMode: ThemeMode;
  accentPreset: AccentPreset;
  windowMaterial: WindowMaterial;
  materialIntensity: number;
  backupPrefs: BackupPrefs;
  zebraRows: boolean;
  notificationTimeoutMs: number;
  dashboardColorPreset: DashboardColorPreset;
  sidebarCollapsed: boolean;
  tablePrefs: Record<string, TablePreferences>;
  workerCardFields: string[];
}

export interface BannerNotice {
  id: string;
  intent: 'info' | 'warning' | 'success' | 'error';
  title: string;
  body: string;
  persistent?: boolean;
}

export interface AppNotification {
  id: string;
  intent: 'info' | 'warning' | 'success' | 'error';
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
}

interface AppStoreState {
  sessionUser: UserAccount | null;
  sessionToken: string | null;
  sessionExpiresAt: string | null;
  setSessionUser: (user: UserAccount | null) => void;
  setSession: (session: SessionInfo | null) => void;

  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  accentPreset: AccentPreset;
  setAccentPreset: (accent: AccentPreset) => void;
  windowMaterial: WindowMaterial;
  setWindowMaterial: (val: WindowMaterial) => void;
  materialIntensity: number;
  setMaterialIntensity: (val: number) => void;
  backupPrefs: BackupPrefs;
  setBackupPrefs: (patch: Partial<BackupPrefs>) => void;
  zebraRows: boolean;
  setZebraRows: (val: boolean) => void;
  notificationTimeoutMs: number;
  setNotificationTimeoutMs: (ms: number) => void;
  dashboardColorPreset: DashboardColorPreset;
  setDashboardColorPreset: (preset: DashboardColorPreset) => void;
  tableStyle: TableStylePrefs;
  setTableStyle: (patch: Partial<TableStylePrefs>) => void;

  activeRoute: NavRoute;
  setActiveRoute: (route: NavRoute) => void;
  adminSection: string;
  setAdminSection: (section: string) => void;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;

  activeMonthId: string;
  setActiveMonthId: (id: string) => void;
  dashboardMonthId: string;
  setDashboardMonthId: (id: string) => void;

  plantillaQuickFilter: { key: string; value: string; label: string } | null;
  setPlantillaQuickFilter: (f: { key: string; value: string; label: string } | null) => void;

  tablePrefs: Record<string, TablePreferences>;
  updateTablePrefs: (tableId: string, patch: Partial<TablePreferences>) => void;
  workerCardFields: string[];
  setWorkerCardFields: (fields: string[]) => void;
  visualPrefsByUser: Record<string, UserVisualPrefs>;

  plantillaFullscreen: boolean;
  setPlantillaFullscreen: (val: boolean) => void;

  banners: BannerNotice[];
  dismissBanner: (id: string) => void;
  pushBanner: (notice: Omit<BannerNotice, 'id'>) => void;

  notifications: AppNotification[];
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  clearNotifications: () => void;
}

export const DEFAULT_TABLE_PREFS: TablePreferences = {
  hiddenColumns: null,
  columnWidths: {},
  columnAligns: {},
  columnOrder: [],
  columnFormats: {},
  groupBy: 'estamento',
  cargoMode: 'column',
  showVacantes: true,
  groupCuadrosAsArea: false,
  pinnedColumns: 2,
  pinnedColumnIds: ['id_tarjeta', 'nombre'],
  showAltNamesByColumn: { categoria: true, grupo: true, sexo: false } as Record<string, boolean>,
  indicatorDisplay: { ...DEFAULT_INDICATOR_DISPLAY },
};

const DEFAULT_USER_VISUAL_PREFS: UserVisualPrefs = {
  themeMode: 'system',
  accentPreset: 'system',
  windowMaterial: 'mica',
  materialIntensity: 60,
  backupPrefs: { ...DEFAULT_BACKUP_PREFS },
  zebraRows: true,
  notificationTimeoutMs: 5000,
  dashboardColorPreset: 'accent',
  tableStyle: { ...DEFAULT_TABLE_STYLE },
  sidebarCollapsed: false,
  tablePrefs: {
    plantilla: { ...DEFAULT_TABLE_PREFS },
  },
  workerCardFields: [...DEFAULT_WORKER_CARD_FIELDS],
};

function getUserPrefsKey(user: UserAccount | null): string {
  return user?.id || 'guest';
}

const REMOVED_COLUMN_KEYS = new Set(['plaza', 'certificado_medico', 'licencia_maternidad']);

/** Migra preferencias de tabla viejas: columnBold -> columnFormats y fuera
 *  las columnas eliminadas (Plaza, Cert. médico, Lic. maternidad). */
export function normalizeTablePrefs(
  prefs: Record<string, TablePreferences> | undefined
): Record<string, TablePreferences> {
  const out: Record<string, TablePreferences> = {};
  for (const [id, raw] of Object.entries(prefs ?? {})) {
    const merged: TablePreferences = { ...DEFAULT_TABLE_PREFS, ...(raw ?? {}) };
    const formats: Record<string, ColumnFormat> = { ...(merged.columnFormats ?? {}) };
    for (const [col, bold] of Object.entries(merged.columnBold ?? {})) {
      if (bold && !formats[col]) formats[col] = { bold: true };
    }
    for (const key of REMOVED_COLUMN_KEYS) delete formats[key];
    const strip = <T,>(rec: Record<string, T> | undefined): Record<string, T> =>
      Object.fromEntries(Object.entries(rec ?? {}).filter(([k]) => !REMOVED_COLUMN_KEYS.has(k)));
    out[id] = {
      ...merged,
      columnFormats: formats,
      columnBold: undefined,
      columnAligns: strip(merged.columnAligns),
      columnWidths: strip(merged.columnWidths),
      hiddenColumns: Array.isArray(merged.hiddenColumns)
        ? merged.hiddenColumns.filter((c) => !REMOVED_COLUMN_KEYS.has(c))
        : merged.hiddenColumns,
      columnOrder: (merged.columnOrder ?? []).filter((c) => !REMOVED_COLUMN_KEYS.has(c)),
      pinnedColumnIds: (merged.pinnedColumnIds ?? []).filter((c) => !REMOVED_COLUMN_KEYS.has(c)),
      groupBy: merged.groupBy === 'plaza' ? 'estamento' : merged.groupBy,
    };
  }
  if (!out.plantilla) out.plantilla = { ...DEFAULT_TABLE_PREFS };
  return out;
}

/** Migra el antiguo interruptor «Fondo sólido»: si estaba activo, material sólido. */
function normalizeVisualPrefs(prefs: UserVisualPrefs): UserVisualPrefs {
  const legacy = prefs as UserVisualPrefs & { reduceTransparency?: boolean };
  const next: UserVisualPrefs = {
    ...prefs,
    windowMaterial: legacy.reduceTransparency ? 'solido' : prefs.windowMaterial ?? 'mica',
    materialIntensity: prefs.materialIntensity ?? 60,
    tablePrefs: normalizeTablePrefs(prefs.tablePrefs),
    workerCardFields: Array.isArray(prefs.workerCardFields)
      ? prefs.workerCardFields.filter((f) => f !== 'plaza')
      : [...DEFAULT_WORKER_CARD_FIELDS],
  };
  delete (next as { reduceTransparency?: boolean }).reduceTransparency;
  return next;
}

function snapshotVisualPrefs(s: AppStoreState): UserVisualPrefs {
  return {
    themeMode: s.themeMode,
    accentPreset: s.accentPreset,
    windowMaterial: s.windowMaterial ?? 'mica',
    materialIntensity: s.materialIntensity ?? 60,
    backupPrefs: s.backupPrefs ?? { ...DEFAULT_BACKUP_PREFS },
    zebraRows: s.zebraRows,
    notificationTimeoutMs: s.notificationTimeoutMs,
    dashboardColorPreset: s.dashboardColorPreset,
    tableStyle: s.tableStyle ?? { ...DEFAULT_TABLE_STYLE },
    sidebarCollapsed: s.sidebarCollapsed,
    tablePrefs: s.tablePrefs,
    workerCardFields: Array.isArray(s.workerCardFields)
      ? [...s.workerCardFields]
      : [...DEFAULT_WORKER_CARD_FIELDS],
  };
}

function applyVisualPatch(
  s: AppStoreState,
  patch: Partial<UserVisualPrefs>
): Partial<AppStoreState> {
  const key = getUserPrefsKey(s.sessionUser);
  const nextVisual: UserVisualPrefs = {
    ...snapshotVisualPrefs(s),
    ...patch,
  };
  return {
    ...patch,
    visualPrefsByUser: {
      ...s.visualPrefsByUser,
      [key]: nextVisual,
    },
  };
}

type BannerListener = (notice: Omit<BannerNotice, 'id'>) => void;
let activeBannerListener: BannerListener | null = null;

export function setBannerListener(listener: BannerListener | null): void {
  activeBannerListener = listener;
}

function makeBannerId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `bn-${crypto.randomUUID()}`;
  }
  return `bn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const useAppStore = create<AppStoreState>()(
  persist(
    (set) => ({
      sessionUser: null,
      sessionToken: null,
      sessionExpiresAt: null,
      setSessionUser: (user) =>
        set((s) => {
          const prevKey = getUserPrefsKey(s.sessionUser);
          const nextKey = getUserPrefsKey(user);
          const nextByUser: Record<string, UserVisualPrefs> = {
            ...s.visualPrefsByUser,
            [prevKey]: snapshotVisualPrefs(s),
          };
          const loaded =
            prevKey === nextKey
              ? snapshotVisualPrefs(s)
              : nextByUser[nextKey] ?? {
                  ...DEFAULT_USER_VISUAL_PREFS,
                  tablePrefs: { plantilla: { ...DEFAULT_TABLE_PREFS } },
                };
          if (!loaded.tableStyle) loaded.tableStyle = { ...DEFAULT_TABLE_STYLE };
          if (!loaded.backupPrefs) loaded.backupPrefs = { ...DEFAULT_BACKUP_PREFS };
          Object.assign(loaded, normalizeVisualPrefs(loaded));
          return {
            sessionUser: user,
            sessionToken: user ? s.sessionToken : null,
            sessionExpiresAt: user ? s.sessionExpiresAt : null,
            ...loaded,
            visualPrefsByUser: nextByUser,
          };
        }),
      setSession: (session) =>
        set((s) => {
          const nextUser = session?.user ?? null;
          const prevKey = getUserPrefsKey(s.sessionUser);
          const nextKey = getUserPrefsKey(nextUser);
          const nextByUser: Record<string, UserVisualPrefs> = {
            ...s.visualPrefsByUser,
            [prevKey]: snapshotVisualPrefs(s),
          };
          const loaded =
            prevKey === nextKey
              ? snapshotVisualPrefs(s)
              : nextByUser[nextKey] ?? {
                  ...DEFAULT_USER_VISUAL_PREFS,
                  tablePrefs: { plantilla: { ...DEFAULT_TABLE_PREFS } },
                };
          if (!loaded.tableStyle) loaded.tableStyle = { ...DEFAULT_TABLE_STYLE };
          if (!loaded.backupPrefs) loaded.backupPrefs = { ...DEFAULT_BACKUP_PREFS };
          Object.assign(loaded, normalizeVisualPrefs(loaded));
          const changedUser = prevKey !== nextKey;
          return {
            sessionUser: nextUser,
            sessionToken: session?.token ?? null,
            sessionExpiresAt: session?.expiresAt ?? null,
            ...loaded,
            visualPrefsByUser: nextByUser,
            ...(changedUser
              ? {
                  plantillaQuickFilter: null,
                  plantillaFullscreen: false,
                  banners: [],
                  notifications: [],
                }
              : {}),
          };
        }),

      themeMode: 'system',
      setThemeMode: (themeMode) => set((s) => applyVisualPatch(s, { themeMode })),
      accentPreset: 'system',
      setAccentPreset: (accentPreset) => set((s) => applyVisualPatch(s, { accentPreset })),
      windowMaterial: 'mica',
      setWindowMaterial: (windowMaterial) => set((s) => applyVisualPatch(s, { windowMaterial })),
      materialIntensity: 60,
      setMaterialIntensity: (materialIntensity) => set((s) => applyVisualPatch(s, { materialIntensity })),
      backupPrefs: { ...DEFAULT_BACKUP_PREFS },
      setBackupPrefs: (patch) => set((s) => applyVisualPatch(s, { backupPrefs: { ...DEFAULT_BACKUP_PREFS, ...(s.backupPrefs ?? {}), ...patch } })),
      zebraRows: true,
      setZebraRows: (zebraRows) => set((s) => applyVisualPatch(s, { zebraRows })),
      notificationTimeoutMs: 5000,
      setNotificationTimeoutMs: (notificationTimeoutMs) =>
        set((s) => applyVisualPatch(s, { notificationTimeoutMs })),
      dashboardColorPreset: 'accent',
      setDashboardColorPreset: (dashboardColorPreset) =>
        set((s) => applyVisualPatch(s, { dashboardColorPreset })),
      tableStyle: { ...DEFAULT_TABLE_STYLE },
      setTableStyle: (patch) =>
        set((s) =>
          applyVisualPatch(s, {
            tableStyle: { ...DEFAULT_TABLE_STYLE, ...(s.tableStyle ?? {}), ...patch },
          })
        ),

      activeRoute: 'dashboard',
      setActiveRoute: (activeRoute) => set({ activeRoute }),
      adminSection: 'catalogos',
      setAdminSection: (adminSection) => set({ adminSection }),
      sidebarCollapsed: false,
      toggleSidebar: () =>
        set((s) => applyVisualPatch(s, { sidebarCollapsed: !s.sidebarCollapsed })),

      activeMonthId: IS_TAURI_WEBVIEW ? '' : 'm-2025-02',
      setActiveMonthId: (activeMonthId) => set({ activeMonthId }),
      dashboardMonthId: IS_TAURI_WEBVIEW ? '' : 'm-2025-02',
      setDashboardMonthId: (dashboardMonthId) => set({ dashboardMonthId }),

      plantillaQuickFilter: null,
      setPlantillaQuickFilter: (plantillaQuickFilter) => set({ plantillaQuickFilter }),

      tablePrefs: {
        plantilla: { ...DEFAULT_TABLE_PREFS },
      },
      updateTablePrefs: (tableId, patch) =>
        set((s) => {
          const prev = s.tablePrefs[tableId] ?? DEFAULT_TABLE_PREFS;
          const nextTablePrefs = {
            ...s.tablePrefs,
            [tableId]: {
              ...DEFAULT_TABLE_PREFS,
              ...prev,
              ...patch,
              columnFormats: {
                ...(prev.columnFormats ?? {}),
                ...(patch.columnFormats ?? {}),
              },
              showAltNamesByColumn: {
                ...(prev.showAltNamesByColumn ?? {}),
                ...(patch.showAltNamesByColumn ?? {}),
              },
              indicatorDisplay: {
                ...DEFAULT_INDICATOR_DISPLAY,
                ...(prev.indicatorDisplay ?? {}),
                ...(patch.indicatorDisplay ?? {}),
              },
            },
          };
          return applyVisualPatch(s, { tablePrefs: normalizeTablePrefs(nextTablePrefs) });
        }),
      visualPrefsByUser: {},
      workerCardFields: [...DEFAULT_WORKER_CARD_FIELDS],
      setWorkerCardFields: (fields) =>
        set((s) =>
          applyVisualPatch(s, {
            workerCardFields: [...new Set(fields.filter((f) => typeof f === 'string' && f))],
          })
        ),

      plantillaFullscreen: false,
      setPlantillaFullscreen: (plantillaFullscreen) => set({ plantillaFullscreen }),

      banners: IS_TAURI_WEBVIEW
        ? []
        : [
            {
              id: 'preview-mode-banner',
              intent: 'info',
              title: 'Vista de prueba con datos ficticios',
              body: 'Los registros mostrados son de ejemplo para revisión visual. No corresponden a personal real.',
              persistent: true,
            },
          ],
      dismissBanner: (id) => set((s) => ({ banners: s.banners.filter((b) => b.id !== id) })),
      pushBanner: (notice) =>
        set((s) => {
          const id = makeBannerId();
          if (s.sessionUser && activeBannerListener) {
            activeBannerListener(notice);
          }
          const newNotif: AppNotification = {
            id,
            intent: notice.intent,
            title: notice.title,
            body: notice.body,
            createdAt: new Date().toISOString(),
            read: false,
          };
          return {
            banners: [{ ...notice, id }, ...s.banners.slice(0, 3)],
            notifications: [newNotif, ...s.notifications].slice(0, 60),
          };
        }),

      notifications: IS_TAURI_WEBVIEW
        ? []
        : [
            {
              id: 'notif-welcome',
              intent: 'info',
              title: 'Vista de prueba activa',
              body: 'Los datos visibles son ficticios para explorar todas las pantallas.',
              createdAt: new Date().toISOString(),
              read: false,
            },
          ],
      markNotificationRead: (id) =>
        set((s) => ({
          notifications: s.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
        })),
      markAllNotificationsRead: () =>
        set((s) => ({
          notifications: s.notifications.map((n) => ({ ...n, read: true })),
        })),
      clearNotifications: () => set({ notifications: [] }),
    }),
    {
      name: 'gestiarh_ui_prefs_v2',
      version: 11,
      migrate: (persistedState: unknown, fromVersion: number) => {
        const st = (persistedState ?? {}) as Partial<AppStoreState>;
        if (fromVersion < 3 && st.tablePrefs?.plantilla) {
          const hc = st.tablePrefs.plantilla.hiddenColumns;
          if (Array.isArray(hc) && hc.length === 0) {
            st.tablePrefs.plantilla.hiddenColumns = null;
          }
        }
        if (fromVersion < 4 && st.tablePrefs?.plantilla) {
          if (st.tablePrefs.plantilla.pinnedColumns === undefined) {
            st.tablePrefs.plantilla.pinnedColumns = 2;
          }
          if (!st.tablePrefs.plantilla.showAltNamesByColumn) {
            st.tablePrefs.plantilla.showAltNamesByColumn = {};
          }
        }
        if (fromVersion < 5) {
          delete st.notifications;
        }
        if (fromVersion < 6 && !st.tableStyle) {
          st.tableStyle = { ...DEFAULT_TABLE_STYLE };
        }
        if (fromVersion < 8 && st.tablePrefs?.plantilla) {
          // GestiaRH: forzar nombre completo en Categorías y Escala salarial aun con preferencias previas.
          st.tablePrefs.plantilla.showAltNamesByColumn = {
            ...(st.tablePrefs.plantilla.showAltNamesByColumn ?? {}),
            categoria: true,
            grupo: true,
          };
          if (!st.tablePrefs.plantilla.pinnedColumnIds) {
            st.tablePrefs.plantilla.pinnedColumnIds = ['id_tarjeta', 'nombre'];
          }
          // El encabezado sigue el acento salvo color personalizado distinto del azul fijo anterior.
          if (st.tableStyle?.headerBackground?.toLowerCase() === '#0f6cbd') {
            st.tableStyle.headerBackground = '';
          }
        }
        if (fromVersion < 9) {
          // Tarjeta configurable: usuarios actuales parten de la selección por defecto.
          if (!Array.isArray(st.workerCardFields)) {
            st.workerCardFields = [...DEFAULT_WORKER_CARD_FIELDS];
          }
          if (st.visualPrefsByUser) {
            for (const prefs of Object.values(st.visualPrefsByUser)) {
              if (prefs && !Array.isArray(prefs.workerCardFields)) {
                prefs.workerCardFields = [...DEFAULT_WORKER_CARD_FIELDS];
              }
            }
          }
        }
        if (fromVersion < 11) {
          // CI #132: fuera el interruptor «Fondo sólido» (queda el material
          // Sólido) y columnBold pasa a columnFormats N/K/S.
          const legacy = st as Partial<AppStoreState> & { reduceTransparency?: boolean };
          if (legacy.reduceTransparency) st.windowMaterial = 'solido';
          delete legacy.reduceTransparency;
          st.tablePrefs = normalizeTablePrefs(st.tablePrefs);
          if (Array.isArray(st.workerCardFields)) {
            st.workerCardFields = st.workerCardFields.filter((f) => f !== 'plaza');
          }
          if (st.visualPrefsByUser) {
            for (const [key, prefs] of Object.entries(st.visualPrefsByUser)) {
              if (prefs) st.visualPrefsByUser[key] = normalizeVisualPrefs(prefs);
            }
          }
        }
        return st as AppStoreState;
      },
      partialize: (state) => ({
        themeMode: state.themeMode,
        accentPreset: state.accentPreset,
        windowMaterial: state.windowMaterial,
        materialIntensity: state.materialIntensity,
        backupPrefs: state.backupPrefs,
        zebraRows: state.zebraRows,
        notificationTimeoutMs: state.notificationTimeoutMs,
        dashboardColorPreset: state.dashboardColorPreset,
        tableStyle: state.tableStyle,
        sidebarCollapsed: state.sidebarCollapsed,
        tablePrefs: state.tablePrefs,
        workerCardFields: state.workerCardFields,
        visualPrefsByUser: state.visualPrefsByUser,
        activeMonthId: state.activeMonthId,
        dashboardMonthId: state.dashboardMonthId,
      }),
    }
  )
);
