import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SortingState } from '@tanstack/react-table';
import { useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  makeStyles,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  Option,
  Switch,
  Text,
  tokens,
  Tooltip,
} from '@fluentui/react-components';
import {
  AddRegular,
  ChevronLeftRegular,
  ChevronRightRegular,
  DeleteRegular,
  DismissRegular,
  FullScreenMaximizeRegular,
  FullScreenMinimizeRegular,
} from '@fluentui/react-icons';
import { DataTable, type DataColumnDef, type DataTableColumnMeta } from '../components/DataTable/DataTable';
import { SegmentedControl } from '../components/SegmentedControl';
import { WorkerCardModal } from '../components/WorkerCardModal';
import { WorkerModal } from '../components/WorkerModal';
import { dataAdapter } from '../api/adapter';
import {
  useAuditQuery,
  useCatalogsQuery,
  useDeleteWorkersMutation,
  useMonthsQuery,
  useSalaryScalesQuery,
  useSaveCatalogMutation,
  useSaveWorkerMutation,
  useSchemaQuery,
  useSystemUiSettingsQuery,
  useWorkersPageQuery,
  useWorkersQuery,
} from '../api/hooks';
import type {
  CatalogItem,
  IndicatorDisplayMode,
  IndicatorKey,
  WorkerQuery,
  WorkerRecord,
} from '../api/types';
import {
  DEFAULT_INDICATOR_DISPLAY,
  DEFAULT_TABLE_PREFS,
  INDICATOR_META,
  useAppStore,
} from '../store/useAppStore';
import { ageFromCi, sexCodeFromCi, sexFromCi, sexNameFromCode } from '../utils/ci';
import { formatCubanCents, formatIntegerLocale } from '../utils/format';
import { normalizeGrupoLabel, romanToInt } from '../utils/roman';

const useStyles = makeStyles({
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    height: '100%',
    minHeight: 0,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '14px',
    flexWrap: 'wrap',
    paddingBottom: '4px',
  },
  periodPair: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '4px 6px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  indicatorRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    padding: '2px 0',
  },
  inlineFilters: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexWrap: 'nowrap',
  },
  activeFilter: {
    display: 'inline-flex',
    alignItems: 'center',
    position: 'relative',
    borderRadius: '6px',
    backgroundColor: tokens.colorBrandBackground2,
    flexShrink: 0,
    '& .fui-Dropdown': { backgroundColor: 'transparent', border: 'none', boxShadow: 'none' },
    '& .fui-Dropdown__expandIcon': { display: 'none' },
    '& .fui-Dropdown__button': { paddingRight: '26px' },
  },
  inactiveFilter: {
    display: 'inline-flex',
    alignItems: 'center',
    flexShrink: 0,
  },
});

/** Filtro activo (estilo C): fondo suave de acento y × para limpiar sin abrir el desplegable. */
function FilterShell({
  active,
  clearLabel,
  onClear,
  children,
}: {
  active: boolean;
  clearLabel: string;
  onClear: () => void;
  children: ReactNode;
}) {
  const styles = useStyles();
  return (
    <span className={active ? styles.activeFilter : styles.inactiveFilter}>
      {children}
      {active && (
        <Tooltip content={clearLabel} relationship="label">
          <Button
            size="small"
            appearance="subtle"
            icon={<DismissRegular fontSize={14} />}
            aria-label={clearLabel}
            onClick={onClear}
            style={{ position: 'absolute', right: '2px', top: '50%', transform: 'translateY(-50%)', minWidth: '22px', width: '22px', height: '24px', padding: 0, flexShrink: 0, zIndex: 1 }}
          />
        </Tooltip>
      )}
    </span>
  );
}

const GROUP_BY_OPTIONS = [
  { value: 'estamento', label: 'Agrupar: Área' },
  { value: 'categoria', label: 'Agrupar: Categoría' },
  { value: 'grupo', label: 'Agrupar: Escala salarial' },
  { value: 'cargo', label: 'Agrupar: Cargo' },
  { value: 'vinculo', label: 'Agrupar: Situación laboral' },
  { value: 'none', label: 'Sin agrupar' },
];

const HEADER_TOOLTIPS: Record<string, string> = {
  id_tarjeta: 'Identificador numérico anual asignado al trabajador',
  ci: 'Carné de identidad (11 dígitos)',
  edad: 'Calculada desde el carné',
  sexo: 'Calculado desde el carné',
  categoria: 'Categoría ocupacional (pase el cursor por cada fila para ver el código)',
  grupo: 'Grupo de escala salarial (pase el cursor por cada fila para ver el otro formato y el salario)',
  estamento: 'Área o departamento al que pertenece la plaza',
  vinculo: 'Situación laboral del trabajador; puede quedar vacía (Pluriempleo, Contrato Determinado, Misión, Prestaciones, Subsidio, Peritaje, Licencia sin Sueldo, Cert. médico o Lic. maternidad)',
  sal_escala: 'Salario escala básico mensual en pesos cubanos (CUP)',
  sal_cargo: 'Salario por el cargo desempeñado (CUP)',
  antig_anios: 'Antigüedad acumulada del historial laboral en formato años.meses',
  antiguedad: 'Bonificación por años de servicio (CUP)',
  cond_lab: 'Pago por condiciones laborales especiales (CUP)',
  pac_hosp: 'Pago por atención directa a pacientes hospitalizados (CUP)',
  nocturnidad: 'Pago adicional por trabajo en horario nocturno (CUP)',
  docencia: 'Pago adicional por labor docente (CUP)',
  cat_docente: 'Categoría docente A (CUP)',
  cat_docente_b: 'Categoría docente B (CUP)',
  cat_docente_c: 'Categoría docente C (CUP)',
  maestria: 'Pago adicional por grado de maestría (CUP)',
  doctorado: 'Pago adicional por grado científico de doctorado (CUP)',
  cat_esp: 'Pago por categoría de especialista o investigador (CUP)',
  vac_acumuladas: 'Días acumulados de vacaciones (número entero)',
  otros: 'Otros pagos y complementos salariales (CUP)',
  total_calculado: 'Suma total de todos los conceptos salariales del mes (CUP)',
};

// true = forma legible (nombre / número), false = código corto (código / romano).
const ALT_NAME_COLUMNS = [
  { key: 'categoria', label: 'Categorías', trueLabel: 'Nombre', falseLabel: 'Código', trueFirst: false },
  { key: 'grupo', label: 'Grupo', trueLabel: 'Número', falseLabel: 'Romano', trueFirst: true },
  { key: 'sexo', label: 'Sexo', trueLabel: 'Nombre', falseLabel: 'F/M', trueFirst: false },
  { key: 'vinculo', label: 'Situación laboral', trueLabel: 'Nombre', falseLabel: 'Código', trueFirst: false },
  { key: 'cargo', label: 'Cargos', trueLabel: 'Nombre', falseLabel: 'Código', trueFirst: false },
];

/** «Nombre (código)» en una línea; sin paréntesis si el código repite el nombre. */
function formatNameCode(name: string, code?: string | null): string {
  const cleanName = (name ?? '').trim();
  const cleanCode = (code ?? '').trim();
  if (!cleanName) return cleanCode;
  if (!cleanCode || cleanCode.toLowerCase() === cleanName.toLowerCase()) return cleanName;
  // Etiquetas tipo «C — Cuadros»: el nombre útil es lo que va tras el código.
  const stripped = cleanName.startsWith(`${cleanCode} — `)
    ? cleanName.slice(cleanCode.length + 3).trim()
    : cleanName;
  return `${stripped} (${cleanCode})`;
}

/** Ancho ajustado al texto visible del filtro (con tope para no empujar la barra). */
function filterWidth(text: string, active: boolean, max = 230): number {
  const base = Math.round(text.length * 6.6) + 40; void active;
  return Math.min(max, Math.max(84, base));
}

const BUILTIN_SITUACIONES = [
  'Pluriempleo',
  'Contrato Determinado',
  'Misión',
  'Prestación Económica',
  'Prestación Social',
  'Subsidio',
  'Peritaje',
  'Licencia sin Sueldo',
  'Cert. médico',
  'Lic. maternidad',
];

function formatAntigAniosTooltip(raw: unknown): string {
  const txt = String(raw ?? '').trim();
  if (!txt || txt === '0' || txt === '0.00') {
    return '0 años y 0 meses acumulados';
  }
  const match = /^(\d+)\.(\d{1,2})$/.exec(txt);
  if (match) {
    const years = Number.parseInt(match[1], 10);
    const months = Number.parseInt(match[2], 10);
    const yearTxt = years === 1 ? '1 año' : `${years} años`;
    const monthTxt = months === 1 ? '1 mes' : `${months} meses`;
    return `${yearTxt} y ${monthTxt} acumulados`;
  }
  if (/^\d+$/.test(txt)) {
    const years = Number.parseInt(txt, 10);
    return `${years === 1 ? '1 año' : `${years} años`} acumulados`;
  }
  return `Antigüedad registrada: ${txt}`;
}

const INDICATOR_COLOR: Record<
  IndicatorKey,
  'brand' | 'informative' | 'warning' | 'danger' | 'important' | 'subtle' | 'severe'
> = {
  cuadro: 'brand',
  mision: 'informative',
  pluriempleo: 'important',
  certificado_medico: 'warning',
  licencia_maternidad: 'severe',
  contrato_determinado: 'informative',
  vacante: 'subtle',
  sin_ci: 'danger',
  auditoria: 'danger',
};

function isIndicatorActive(
  key: IndicatorKey,
  w: WorkerRecord,
  openAuditWorkerIds: Set<string>
): boolean {
  switch (key) {
    case 'cuadro':
      return w.esCuadro;
    case 'mision':
      return w.enMision || w.vinculo === 'Misión';
    case 'pluriempleo':
      return w.vinculo === 'Pluriempleo';
    case 'certificado_medico':
      return (
        w.vinculo.trim() === 'Cert. médico' ||
        w.vinculo.trim() === 'Certificado médico'
      );
    case 'licencia_maternidad':
      return (
        w.vinculo.trim() === 'Lic. maternidad' ||
        w.vinculo.trim() === 'Licencia de maternidad'
      );
    case 'contrato_determinado':
      return w.vinculo === 'Contrato Determinado';
    case 'vacante':
      return !w.plazaOcupada;
    case 'sin_ci':
      return w.plazaOcupada && !w.ci.trim();
    case 'auditoria':
      return openAuditWorkerIds.has(w.id);
    default:
      return false;
  }
}

const INDICATOR_GOVERNED_SCHEMA_KEYS = new Set(['es_cuadro']);
/** Columnas eliminadas en CI #132: no salen aunque un esquema viejo las traiga. */
const REMOVED_SCHEMA_KEYS = new Set(['plaza', 'certificado_medico', 'licencia_maternidad']);

const MONTH_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function getMonthShortName(period: string): string {
  const m = Number(period.split('-')[1] ?? 0);
  return m >= 1 && m <= 12 ? MONTH_NAMES[m - 1] : period;
}

const PAGE_SIZE = 200;

/** Columnas calculadas desde el carné; no existen en el esquema ni en el servidor. */
/** Solo Edad es derivada local; Sexo es columna del esquema (fields.sexo). */
const DERIVED_CI_COLUMN_IDS = new Set(['edad']);

function edadDe(w: WorkerRecord): number | null {
  return w.plazaOcupada ? ageFromCi(w.ci) : null;
}

function sexoDe(w: WorkerRecord): 'Masculino' | 'Femenino' | null {
  if (!w.plazaOcupada) return null;
  return sexNameFromCode(w.fields.sexo) ?? sexFromCi(w.ci);
}

function sexoCodigoDe(w: WorkerRecord): 'F' | 'M' | '' {
  if (!w.plazaOcupada) return '';
  const stored = String(w.fields.sexo ?? '').trim().toUpperCase();
  return stored === 'F' || stored === 'M' ? stored : sexCodeFromCi(w.ci);
}

export function PlantillaPage() {
  const styles = useStyles();
  const qc = useQueryClient();
  const {
    sessionUser,
    activeMonthId,
    setActiveMonthId,
    tablePrefs,
    updateTablePrefs,
    zebraRows,
    setZebraRows,
    plantillaQuickFilter,
    setPlantillaQuickFilter,
    plantillaFullscreen,
    setPlantillaFullscreen,
    pushBanner,
  } = useAppStore();

  const isAdmin = sessionUser?.role === 'admin';
  const canExport = isAdmin || Boolean(sessionUser?.canExport);
  const rawPrefs = tablePrefs.plantilla;
  const prefs = useMemo(
    () => ({
      ...DEFAULT_TABLE_PREFS,
      ...rawPrefs,
      pinnedColumns: (rawPrefs?.pinnedColumns ?? 2) as 0 | 1 | 2,
      showAltNamesByColumn: {
        categoria: true,
        grupo: true,
        vinculo: true,
        cargo: true,
        sexo: false,
        ...(rawPrefs?.showAltNamesByColumn ?? {}),
      },
      indicatorDisplay: {
        ...DEFAULT_INDICATOR_DISPLAY,
        ...(rawPrefs?.indicatorDisplay ?? {}),
      },
    }),
    [rawPrefs]
  );

  const { data: months = [] } = useMonthsQuery();
  const { data: systemUi } = useSystemUiSettingsQuery();
  const currentMonthId = months.some((m) => m.monthId === activeMonthId)
    ? activeMonthId
    : months[0]?.monthId ?? '';
  const activeMonth = months.find((m) => m.monthId === currentMonthId);
  const activeYear = (activeMonth?.period ?? '').split('-')[0] || '';

  const yearsAvailable = useMemo(() => {
    const set = new Set<string>();
    for (const m of months) {
      const y = m.period.split('-')[0];
      if (y) set.add(y);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [months]);

  const monthsInActiveYear = useMemo(
    () =>
      months
        .filter((m) => m.period.startsWith(`${activeYear}-`))
        .sort((a, b) => b.period.localeCompare(a.period)),
    [months, activeYear]
  );

  // Filtros en barra superior
  const [searchText, setSearchText] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [filterGrupo, setFilterGrupo] = useState('');
  const [filterCategoria, setFilterCategoria] = useState('');
  const [filterArea, setFilterArea] = useState('');
  const [filterVinculo, setFilterVinculo] = useState('');
  const [filterVacante, setFilterVacante] = useState<'all' | 'vacante' | 'cubierta'>('all');
  const [filterAuditOnly, setFilterAuditOnly] = useState(false);
  const [reclassifyOpen, setReclassifyOpen] = useState(false);
  const [reclassifyArea, setReclassifyArea] = useState('');
  const [reclassifyBusy, setReclassifyBusy] = useState(false);
  const [dismissedUnclassifiedMonths, setDismissedUnclassifiedMonths] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('gestiarh_dismissed_unclassified_months');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as string[]) : [];
    } catch {
      return [];
    }
  });

  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  useEffect(() => {
    const trimmed = searchText.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    setSelectedIds([]);
  }, [
    currentMonthId,
    debouncedSearch,
    filterGrupo,
    filterCategoria,
    filterArea,
    filterVinculo,
    filterVacante,
    filterAuditOnly,
    plantillaQuickFilter,
    prefs.showVacantes,
  ]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingWorker, setEditingWorker] = useState<WorkerRecord | null>(null);
  const [viewingWorker, setViewingWorker] = useState<WorkerRecord | null>(null);
  const [deleteTargetIds, setDeleteTargetIds] = useState<string[] | null>(null);
  const [deleteTargetSummary, setDeleteTargetSummary] = useState<string>('');

  const effectiveGroupBy =
    prefs.groupBy === 'estamento' && prefs.groupCuadrosAsArea
      ? 'estamento_con_cuadros'
      : prefs.groupBy;

  const queryParams = useMemo<WorkerQuery>(() => {
    const vinculos: string[] = [];
    if (filterVinculo) vinculos.push(filterVinculo);
    if (plantillaQuickFilter?.key === 'vinculo' && !vinculos.includes(plantillaQuickFilter.value)) {
      vinculos.push(plantillaQuickFilter.value);
    }
    const plazaOcupada =
      plantillaQuickFilter?.key === 'plazaOcupada'
        ? false
        : filterVacante === 'vacante'
          ? false
          : filterVacante === 'cubierta'
            ? true
            : undefined;
    const primarySort = sorting[0];
    // Edad se calcula desde el carné y el servidor no la conoce:
    // se trae todo el conjunto filtrado y se ordena y pagina aquí abajo.
    const derivedSort =
      primarySort && DERIVED_CI_COLUMN_IDS.has(primarySort.id) ? primarySort : undefined;
    return {
      monthId: currentMonthId,
      search: debouncedSearch || undefined,
      estamentos: filterArea ? [filterArea] : undefined,
      categorias: filterCategoria ? [filterCategoria] : undefined,
      grupos: filterGrupo ? [filterGrupo] : undefined,
      vinculos: vinculos.length > 0 ? vinculos : undefined,
      plazaOcupada,
      includeVacantes: prefs.showVacantes || filterVacante === 'vacante',
      auditOnly: filterAuditOnly || undefined,
      groupBy: effectiveGroupBy,
      sortBy: derivedSort ? undefined : primarySort?.id || undefined,
      sortDir:
        !derivedSort && primarySort ? (primarySort.desc ? 'desc' : 'asc') : undefined,
      page: derivedSort ? 1 : page,
      pageSize: derivedSort ? 10000 : PAGE_SIZE,
    };
  }, [
    currentMonthId,
    debouncedSearch,
    filterArea,
    filterCategoria,
    filterGrupo,
    filterVinculo,
    filterVacante,
    filterAuditOnly,
    plantillaQuickFilter,
    prefs.showVacantes,
    effectiveGroupBy,
    sorting,
    page,
  ]);

  const { data: pageResult, error: workersError } = useWorkersPageQuery(queryParams);
  const { data: allMonthWorkers = [] } = useWorkersQuery(currentMonthId);
  const unclassifiedWorkers = useMemo(
    () =>
      allMonthWorkers.filter(
        (w) => !w.estamento.trim() || w.estamento.trim().toLowerCase() === 'sin clasificar'
      ),
    [allMonthWorkers]
  );
  const workers = pageResult?.items ?? [];
  const totalCount = pageResult?.totalCount ?? 0;
  const filteredCount = pageResult?.filteredCount ?? 0;
  const filteredIds = useMemo(() => {
    const serverIds = pageResult?.filteredIds;
    if (Array.isArray(serverIds) && serverIds.length > 0) {
      return serverIds;
    }
    if (filteredCount <= workers.length) {
      return workers.map((w) => w.id);
    }
    return [];
  }, [pageResult?.filteredIds, filteredCount, workers]);
  const hasCompleteFilteredIds =
    filteredIds.length > 0 && filteredIds.length >= filteredCount;
  const grandTotalCents = pageResult?.grandTotalCents ?? 0;
  const groupSummaryMap = useMemo(() => {
    const map = new Map<string, NonNullable<typeof pageResult>['groupSummaries'][number]>();
    for (const s of pageResult?.groupSummaries ?? []) {
      map.set(s.groupKey, s);
    }
    return map;
  }, [pageResult?.groupSummaries]);
  const totalPages = Math.max(1, Math.ceil(filteredCount / PAGE_SIZE));

  // Filas a mostrar: con orden por Edad, `workers` trae todo el
  // conjunto filtrado (ver queryParams) y aquí se ordena y se pagina.
  // Vacante o sin carné (—) queda siempre al final, en ambos sentidos.
  const displayWorkers = useMemo(() => {
    const primarySort = sorting[0];
    if (!primarySort || !DERIVED_CI_COLUMN_IDS.has(primarySort.id)) return workers;
    const dir = primarySort.desc ? -1 : 1;
    const sorted = [...workers].sort((a, b) => {
      const av = primarySort.id === 'edad' ? edadDe(a) : sexoDe(a);
      const bv = primarySort.id === 'edad' ? edadDe(b) : sexoDe(b);
      if (av == null && bv == null) return a.rowOrder - b.rowOrder;
      if (av == null) return 1;
      if (bv == null) return -1;
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv), 'es');
      return cmp !== 0 ? cmp * dir : a.rowOrder - b.rowOrder;
    });
    const start = (page - 1) * PAGE_SIZE;
    return sorted.slice(start, start + PAGE_SIZE);
  }, [workers, sorting, page]);

  const { data: schema = [] } = useSchemaQuery();
  const { data: catalogs = [] } = useCatalogsQuery();
  const { data: scales = [] } = useSalaryScalesQuery();
  const { data: auditItems = [] } = useAuditQuery(currentMonthId || undefined);

  const openAuditWorkerIds = useMemo(() => {
    const set = new Set<string>();
    for (const a of auditItems) {
      if (a.status === 'open' && a.workerId) set.add(a.workerId);
    }
    return set;
  }, [auditItems]);

  const saveWorker = useSaveWorkerMutation(currentMonthId);
  const deleteWorkers = useDeleteWorkersMutation(currentMonthId);
  const saveCatalog = useSaveCatalogMutation();

  const areaCatalogOpts = useMemo(
    () =>
      catalogs
        .filter((c) => c.catalogKey === 'estamentos' && c.active && c.label.toLowerCase() !== 'cuadros')
        .map((c) => c.label),
    [catalogs]
  );
  const areaCatalogItems = useMemo(
    () =>
      catalogs.filter(
        (c) => c.catalogKey === 'estamentos' && c.active && c.label.toLowerCase() !== 'cuadros'
      ),
    [catalogs]
  );
  const categoriaCatalogOpts = useMemo(
    () => catalogs.filter((c) => c.catalogKey === 'categorias' && c.active),
    [catalogs]
  );
  const grupoCatalogOpts = useMemo(
    () => catalogs.filter((c) => c.catalogKey === 'grupos' && c.active),
    [catalogs]
  );
  const vinculoCatalogOpts = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const s of BUILTIN_SITUACIONES) {
      if (!seen.has(s.toLowerCase())) {
        seen.add(s.toLowerCase());
        list.push(s);
      }
    }
    for (const c of catalogs.filter((x) => x.catalogKey === 'vinculos' && x.active)) {
      const lbl = c.label.trim();
      if (lbl.toLowerCase() === 'plantilla') continue;
      if (lbl && !seen.has(lbl.toLowerCase())) {
        seen.add(lbl.toLowerCase());
        list.push(lbl);
      }
    }
    return list;
  }, [catalogs]);

  const vinculoCatalogItemByLabel = useMemo(() => {
    const map = new Map<string, CatalogItem>();
    for (const c of catalogs.filter((x) => x.catalogKey === 'vinculos' && x.active)) {
      map.set(c.label.trim().toLowerCase(), c);
    }
    return map;
  }, [catalogs]);

  // Búsqueda rápida de catálogos para tooltips y nombres alternativos
  const catalogLookup = useMemo(() => {
    const byKeyAndCode = new Map<string, CatalogItem>();
    for (const item of catalogs) {
      byKeyAndCode.set(`${item.catalogKey}:${item.code.trim().toUpperCase()}`, item);
      byKeyAndCode.set(`${item.catalogKey}:${item.label.trim().toUpperCase()}`, item);
    }
    return byKeyAndCode;
  }, [catalogs]);

  const scaleByGrupo = useMemo(() => {
    const map = new Map<string, number>();
    for (const sc of scales) {
      const key = normalizeGrupoLabel(sc.grupo);
      if (key) map.set(key, sc.salarioEscalaCents);
    }
    return map;
  }, [scales]);

  const columns = useMemo<DataColumnDef<WorkerRecord>[]>(() => {
    const baseCols: DataColumnDef<WorkerRecord>[] = [];
    const sortedSchema = [...schema].sort((a, b) => a.sortOrder - b.sortOrder);

    for (const col of sortedSchema) {
      if (INDICATOR_GOVERNED_SCHEMA_KEYS.has(col.key) || REMOVED_SCHEMA_KEYS.has(col.key)) continue;

      if (col.key === 'id_tarjeta') {
        baseCols.push({
          id: 'id_tarjeta',
          accessorFn: (w) => w.idTarjeta ?? 999999999,
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: 56,
            minWidth: 42,
            align: 'center',
            tooltip: HEADER_TOOLTIPS.id_tarjeta,
          } satisfies DataTableColumnMeta,
          cell: ({ row }) => (
            <span className="mono-num">
              {row.original.idTarjeta != null ? row.original.idTarjeta : '—'}
            </span>
          ),
        });
      } else if (col.key === 'nombre') {
        baseCols.push({
          id: 'nombre',
          accessorKey: 'nombre',
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: 215,
            minWidth: 120,
            isName: true,
          } satisfies DataTableColumnMeta,
          cell: ({ row }) => {
            const w = row.original;
            const activeTags = INDICATOR_META.filter(
              (m) =>
                prefs.indicatorDisplay[m.key] === 'tag' &&
                isIndicatorActive(m.key, w, openAuditWorkerIds)
            );
            return (
              <div style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', lineHeight: 1.2, width: '100%' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden' }}>
                  {w.photoData && (
                    <img src={w.photoData} alt="" style={{ width: '26px', height: '26px', borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} />
                  )}
                  <span
                    style={{
                      fontWeight: 'inherit',
                      fontStyle: w.plazaOcupada ? 'normal' : 'italic',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {w.plazaOcupada ? w.nombre : 'Vacante'}
                  </span>
                  {activeTags.map((tag) => (
                    <Badge
                      key={tag.key}
                      size="small"
                      appearance="tint"
                      color={INDICATOR_COLOR[tag.key]}
                      style={{ flexShrink: 0 }}
                    >
                      {tag.shortLabel}
                    </Badge>
                  ))}
                </span>
                {prefs.cargoMode === 'under-name' && (
                  <span
                    style={{
                      fontSize: '11px',
                      color: tokens.colorNeutralForeground3,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {w.cargo}
                  </span>
                )}
              </div>
            );
          },
        });
      } else if (col.key === 'cargo') {
        const useName = prefs.showAltNamesByColumn.cargo !== false;
        baseCols.push({
          id: 'cargo',
          accessorKey: 'cargo',
          header: col.label,
          meta: { label: col.label, defaultWidth: 220, minWidth: 140, isCargo: true } satisfies DataTableColumnMeta,
          cell: ({ row }) => {
            const raw = row.original.cargo || '';
            const item = catalogLookup.get(`cargos:${raw.trim().toUpperCase()}`);
            const display = useName
              ? item?.altName?.trim() || item?.label?.trim() || raw
              : item?.code?.trim() || raw;
            const tip = item ? `${item.code ? `${item.code} — ` : ''}${item.label}` : raw;
            return (
              <Tooltip content={tip || 'Sin cargo'} relationship="description">
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {display || '—'}
                </span>
              </Tooltip>
            );
          },
        });
      } else if (col.key === 'ci') {
        baseCols.push({
          id: 'ci',
          accessorKey: 'ci',
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: 114,
            minWidth: 92,
            align: 'center',
            tooltip: HEADER_TOOLTIPS.ci,
          } satisfies DataTableColumnMeta,
          cell: ({ row }) => {
            const w = row.original;
            if (!w.plazaOcupada) {
              return <span style={{ color: tokens.colorNeutralForeground4 }}>—</span>;
            }
            if (!w.ci.trim()) {
              return (
                <Badge size="small" appearance="tint" color="danger">
                  Sin CI
                </Badge>
              );
            }
            return <span className="mono-num">{w.ci}</span>;
          },
        });
      } else if (col.key === 'categoria') {
        const useName = prefs.showAltNamesByColumn.categoria !== false;
        baseCols.push({
          id: 'categoria',
          accessorKey: 'categoria',
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: 96,
            minWidth: 58,
            align: 'left',
            tooltip: HEADER_TOOLTIPS.categoria,
          } satisfies DataTableColumnMeta,
          cell: ({ row }) => {
            const code = row.original.categoria || '';
            const item = catalogLookup.get(`categorias:${code.trim().toUpperCase()}`);
            const fullName = item?.altName?.trim() || item?.label?.trim() || code;
            const display = useName ? fullName : item?.code?.trim() || code;
            const tooltip = item
              ? `${code} — ${fullName}${item.description ? ` (${item.description})` : ''}`
              : code || 'Sin categoría';
            return (
              <Tooltip content={tooltip} relationship="description">
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {display || '—'}
                </span>
              </Tooltip>
            );
          },
        });
      } else if (col.key === 'grupo') {
        const salarioTooltip = (w: WorkerRecord, code: string): string => {
          const escalaCents = scaleByGrupo.get(normalizeGrupoLabel(code));
          const plantillaCents =
            typeof w.fields.sal_escala === 'number' ? w.fields.sal_escala : 0;
          const parts: string[] = [];
          if (escalaCents != null && escalaCents > 0) {
            parts.push(`Salario escala: ${formatCubanCents(escalaCents, true)}`);
          }
          if (plantillaCents > 0 && plantillaCents !== escalaCents) {
            parts.push(`Salario en plantilla: ${formatCubanCents(plantillaCents, true)}`);
          }
          return parts.join(' · ');
        };
        const showNumber = prefs.showAltNamesByColumn.grupo !== false;
        baseCols.push({
          id: 'grupo',
          accessorFn: (w) => romanToInt(w.grupo || '') ?? 0,
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: 108,
            minWidth: 92,
            align: 'center',
            tooltip: HEADER_TOOLTIPS.grupo,
          } satisfies DataTableColumnMeta,
          cell: ({ row }) => {
            const code = row.original.grupo || '';
            const num = romanToInt(code);
            const item = catalogLookup.get(`grupos:${code.trim().toUpperCase()}`);
            const salario = salarioTooltip(row.original, code);
            const tooltip =
              [
                code
                  ? showNumber
                    ? `Romano: ${code}`
                    : num != null
                      ? `Número: ${num}`
                      : code
                  : 'Sin escala asignada',
                item?.description || '',
                salario,
              ]
                .filter(Boolean)
                .join(' — ') || 'Sin escala asignada';
            return (
              <Tooltip content={tooltip} relationship="description">
                <span className="mono-num">
                  {showNumber ? (num ?? (code || '—')) : code || '—'}
                </span>
              </Tooltip>
            );
          },
        });
      } else if (col.key === 'estamento' || col.key === 'vinculo') {
        const catalogKey = col.key === 'estamento' ? 'estamentos' : 'vinculos';
        const useName = prefs.showAltNamesByColumn[col.key] !== false;
        baseCols.push({
          id: col.key,
          accessorKey: col.key,
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: col.key === 'vinculo' ? 155 : 135,
            minWidth: 84,
            align: 'left',
            tooltip: HEADER_TOOLTIPS[col.key],
          } satisfies DataTableColumnMeta,
          cell: ({ row }) => {
            const raw = String(row.original[col.key as 'estamento' | 'vinculo'] ?? '');
            const item = catalogLookup.get(`${catalogKey}:${raw.trim().toUpperCase()}`);
            const alt = item?.altName?.trim();
            const display = useName ? alt || item?.label?.trim() || raw || '—' : item?.code?.trim() || raw || '—';
            if (item?.description || alt || item?.code) {
              const tip = item?.description
                ? `${raw}${alt ? ` (${alt})` : ''} — ${item.description}`
                : `${item?.code ? `${item.code} — ` : ''}${alt || raw}`;
              return (
                <Tooltip content={tip} relationship="description">
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {display}
                  </span>
                </Tooltip>
              );
            }
            return (
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {display}
              </span>
            );
          },
        });
      } else if (col.key === 'sexo') {
        const showName = prefs.showAltNamesByColumn.sexo === true;
        baseCols.push({
          id: 'sexo',
          accessorFn: (w) => sexoCodigoDe(w),
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: showName ? 96 : 58,
            minWidth: 48,
            align: 'center',
            tooltip: HEADER_TOOLTIPS.sexo,
          } satisfies DataTableColumnMeta,
          cell: ({ row }) => {
            const code = sexoCodigoDe(row.original);
            if (!code) return <span style={{ color: tokens.colorNeutralForeground4 }}>—</span>;
            const full = code === 'F' ? 'Femenino' : 'Masculino';
            return (
              <Tooltip content={full} relationship="description">
                <span>{showName ? full : code}</span>
              </Tooltip>
            );
          },
        });
      } else if (col.key === 'antig_anios') {
        baseCols.push({
          id: 'antig_anios',
          accessorFn: (w) => String(w.fields.antig_anios ?? '0.00'),
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: col.width,
            minWidth: 56,
            align: 'center',
            tooltip: HEADER_TOOLTIPS.antig_anios,
          } satisfies DataTableColumnMeta,
          cell: ({ getValue }) => {
            const raw = String(getValue() ?? '').trim() || '0.00';
            return (
              <Tooltip content={formatAntigAniosTooltip(raw)} relationship="description">
                <span className="mono-num">{raw}</span>
              </Tooltip>
            );
          },
        });
      } else if (col.key === 'vac_acumuladas') {
        baseCols.push({
          id: 'vac_acumuladas',
          accessorFn: (w) => Number(w.fields.vac_acumuladas ?? 0),
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: col.width,
            minWidth: 64,
            align: 'center',
            tooltip: HEADER_TOOLTIPS.vac_acumuladas,
          } satisfies DataTableColumnMeta,
          cell: ({ getValue }) => {
            const n = Number(getValue() ?? 0);
            const clean = Number.isFinite(n) ? Math.trunc(n) : 0;
            return <span className="mono-num">{clean}</span>;
          },
        });
      } else if (col.key === 'total_calculado') {
        baseCols.push({
          id: 'total_calculado',
          accessorKey: 'calculatedTotalCents',
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: col.width,
            minWidth: 76,
            align: 'right',
            tooltip: HEADER_TOOLTIPS.total_calculado,
          } satisfies DataTableColumnMeta,
          cell: ({ row }) => (
            <strong className="mono-num">{formatCubanCents(row.original.calculatedTotalCents)}</strong>
          ),
        });
      } else if (col.fieldType === 'money') {
        baseCols.push({
          id: col.key,
          accessorFn: (w) => (typeof w.fields[col.key] === 'number' ? (w.fields[col.key] as number) : 0),
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: col.width,
            minWidth: 64,
            align: 'right',
            tooltip: HEADER_TOOLTIPS[col.key] ?? `Monto en pesos cubanos (CUP) de ${col.label}`,
          } satisfies DataTableColumnMeta,
          cell: ({ getValue }) => {
            const cents = Number(getValue() ?? 0);
            return (
              <span
                className="mono-num"
                style={{ color: cents === 0 ? tokens.colorNeutralForeground4 : undefined }}
              >
                {cents === 0 ? '—' : formatCubanCents(cents)}
              </span>
            );
          },
        });
      } else {
        baseCols.push({
          id: col.key,
          accessorFn: (w) => w.fields[col.key] ?? '',
          header: col.label,
          meta: {
            label: col.label,
            defaultWidth: col.width,
            minWidth: 48,
            align: col.fieldType === 'integer' ? 'center' : 'left',
            tooltip: HEADER_TOOLTIPS[col.key],
          } satisfies DataTableColumnMeta,
          cell: ({ row }) => {
            const raw = row.original.fields[col.key];
            if (raw == null || raw === '') {
              return <span style={{ color: tokens.colorNeutralForeground4 }}>—</span>;
            }
            if (col.fieldType === 'boolean') {
              const yes =
                typeof raw === 'boolean' ? raw : /^(s[ií]|true|1)$/i.test(String(raw));
              return <span>{yes ? 'Sí' : 'No'}</span>;
            }
            if (col.fieldType === 'integer') {
              const n = typeof raw === 'number' ? Math.trunc(raw) : Number.parseInt(String(raw), 10);
              return <span className="mono-num">{Number.isFinite(n) ? n : String(raw)}</span>;
            }
            return (
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {String(raw)}
              </span>
            );
          },
        });
      }
    }

    // Edad calculada desde el carné, junto a Sexo (columna del esquema).
    // Visible por defecto y ocultable desde «Columnas y alineación».
    const derivedCiCols: DataColumnDef<WorkerRecord>[] = [
      {
        id: 'edad',
        accessorFn: (w) => edadDe(w),
        header: 'Edad',
        meta: {
          label: 'Edad',
          defaultWidth: 58,
          minWidth: 48,
          align: 'center',
          tooltip: HEADER_TOOLTIPS.edad,
        } satisfies DataTableColumnMeta,
        cell: ({ row }) => {
          const edad = edadDe(row.original);
          return edad == null ? (
            <span style={{ color: tokens.colorNeutralForeground4 }}>—</span>
          ) : (
            <span className="mono-num">{edad}</span>
          );
        },
      },
    ];
    const sexoIndex = baseCols.findIndex((c) => c.id === 'sexo');
    const ciIndex = baseCols.findIndex((c) => c.id === 'ci');
    const anchor = sexoIndex >= 0 ? sexoIndex : ciIndex;
    if (anchor >= 0) baseCols.splice(anchor + 1, 0, ...derivedCiCols);
    else baseCols.push(...derivedCiCols);

    // Columnas dinámicas para indicadores configurados como 'column'
    for (const ind of INDICATOR_META) {
      if (prefs.indicatorDisplay[ind.key] !== 'column') continue;
      baseCols.push({
        id: `ind_${ind.key}`,
        accessorFn: (w) => (isIndicatorActive(ind.key, w, openAuditWorkerIds) ? 1 : 0),
        header: ind.shortLabel,
        meta: {
          label: `Indicador: ${ind.label}`,
          defaultWidth: 105,
          minWidth: 64,
          align: 'center',
          tooltip: ind.description,
        } satisfies DataTableColumnMeta,
        cell: ({ row }) => {
          const active = isIndicatorActive(ind.key, row.original, openAuditWorkerIds);
          return active ? (
            <Badge size="small" appearance="tint" color={INDICATOR_COLOR[ind.key]}>
              Sí
            </Badge>
          ) : (
            <span style={{ color: tokens.colorNeutralForeground4 }}>—</span>
          );
        },
      });
    }

    return baseCols;
  }, [schema, prefs.cargoMode, prefs.indicatorDisplay, prefs.showAltNamesByColumn, openAuditWorkerIds, catalogLookup, scaleByGrupo]);

  // Antig. años visible por defecto: se quita una sola vez de preferencias
  // guardadas que la traían oculta; después manda la elección del usuario.
  useEffect(() => {
    try {
      if (localStorage.getItem('gestiarh_antig_anios_visible_v1')) return;
      localStorage.setItem('gestiarh_antig_anios_visible_v1', '1');
      const hidden = rawPrefs?.hiddenColumns;
      if (Array.isArray(hidden) && hidden.includes('antig_anios')) {
        updateTablePrefs('plantilla', {
          hiddenColumns: hidden.filter((c) => c !== 'antig_anios'),
        });
      }
    } catch {
      // Sin almacenamiento local, el defecto del esquema ya la muestra.
    }
    // Solo al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const effectiveHiddenColumns = useMemo(() => {
    const schemaDefaultHidden = schema
      .filter(
        (c) =>
          !c.visible &&
          c.key !== 'antig_anios' &&
          !INDICATOR_GOVERNED_SCHEMA_KEYS.has(c.key)
      )
      .map((c) => c.key);
    if (prefs.hiddenColumns === null || prefs.hiddenColumns === undefined) {
      return schemaDefaultHidden;
    }
    // La antigua columna «Romano» ya no existe: se descarta de preferencias guardadas.
    return prefs.hiddenColumns.filter((c) => c !== 'grupo_romano' && !REMOVED_SCHEMA_KEYS.has(c));
  }, [schema, prefs.hiddenColumns]);

  const toggleColumn = (colId: string) => {
    const current = new Set(effectiveHiddenColumns);
    if (current.has(colId)) current.delete(colId);
    else current.add(colId);
    updateTablePrefs('plantilla', { hiddenColumns: Array.from(current) });
  };

  const setIndicatorMode = (key: IndicatorKey, mode: IndicatorDisplayMode) => {
    updateTablePrefs('plantilla', {
      indicatorDisplay: {
        ...prefs.indicatorDisplay,
        [key]: mode,
      },
    });
  };

  const clearAllFilters = () => {
    setSearchText('');
    setFilterGrupo('');
    setFilterCategoria('');
    setFilterArea('');
    setFilterVinculo('');
    setFilterVacante('all');
    setFilterAuditOnly(false);
    setPlantillaQuickFilter(null);
    setPage(1);
  };

  const handleExport = async () => {
    if (!canExport || !currentMonthId) return;
    try {
      const res = await dataAdapter.exportWorkbook(
        { kind: 'single_month', monthId: currentMonthId },
        `GestiaRH_${activeMonth?.period ?? 'mes'}.xlsx`
      );
      if (res.cancelled) return;
      pushBanner({
        intent: 'success',
        title: 'Archivo Excel exportado',
        body: `Se guardaron ${res.exportedCount} registros organizados por Área.`,
      });
    } catch (err) {
      pushBanner({
        intent: 'error',
        title: 'No se pudo exportar el archivo Excel',
        body: err instanceof Error ? err.message : 'Intente elegir otra carpeta de destino.',
      });
    }
  };

  const handleCreateCatalogOption = async (catalogKey: CatalogItem['catalogKey'], label: string) => {
    try {
      await saveCatalog.mutateAsync({
        id: '',
        catalogKey,
        code: label.slice(0, 4).toUpperCase(),
        label,
        sortOrder: catalogs.length * 10 + 10,
        active: true,
      });
    } catch (err) {
      pushBanner({
        intent: 'error',
        title: 'No se pudo guardar en el catálogo',
        body: err instanceof Error ? err.message : 'Intente nuevamente.',
      });
    }
  };

  const canMutate = isAdmin && Boolean(activeMonth) && !activeMonth?.closed;
  const activeFilterCount =
    (filterGrupo ? 1 : 0) +
    (filterCategoria ? 1 : 0) +
    (filterArea ? 1 : 0) +
    (filterVinculo ? 1 : 0) +
    (filterVacante !== 'all' ? 1 : 0) +
    (filterAuditOnly ? 1 : 0) +
    (plantillaQuickFilter ? 1 : 0);

  // Textos visibles de filtros: «Nombre (código)» en una línea.
  const grupoFilterItem = grupoCatalogOpts.find((g) => g.code === filterGrupo);
  const grupoFilterText = filterGrupo
    ? romanToInt(filterGrupo) != null
      ? `Grupo ${romanToInt(filterGrupo)} (${filterGrupo})`
      : formatNameCode(grupoFilterItem?.label ?? filterGrupo, filterGrupo)
    : 'Escala salarial';
  const categoriaFilterItem = categoriaCatalogOpts.find((c) => c.code === filterCategoria);
  const categoriaFilterText = filterCategoria
    ? formatNameCode(
        categoriaFilterItem?.altName?.trim() || categoriaFilterItem?.label || filterCategoria,
        filterCategoria
      )
    : 'Categoría';
  const areaFilterItem = areaCatalogItems.find((a) => a.label === filterArea);
  const areaFilterText = filterArea
    ? formatNameCode(filterArea, areaFilterItem?.code)
    : 'Área';
  const vinculoFilterItem = filterVinculo
    ? vinculoCatalogItemByLabel.get(filterVinculo.trim().toLowerCase())
    : undefined;
  const vinculoFilterText = filterVinculo
    ? formatNameCode(filterVinculo, vinculoFilterItem?.code)
    : 'Situación laboral';
  const plazaFilterText =
    filterVacante === 'vacante'
      ? 'Solo vacantes'
      : filterVacante === 'cubierta'
        ? 'Solo cubiertas'
        : 'Cubiertas/Vacantes';

  const indicatorHalf = Math.ceil(INDICATOR_META.length / 2);
  const indicatorColumns = [
    INDICATOR_META.slice(0, indicatorHalf),
    INDICATOR_META.slice(indicatorHalf),
  ];

  // Acciones de fila estables: permiten memorizar filas en DataTable.
  const handleViewRow = useCallback((w: WorkerRecord) => setViewingWorker(w), []);
  const handleEditRow = useCallback((w: WorkerRecord) => {
    setEditingWorker(w);
    setModalOpen(true);
  }, []);
  const handleCopyRow = useCallback((w: WorkerRecord) => {
    setEditingWorker({
      ...w,
      id: '',
      idTarjeta: null,
      ci: '',
      fields: { ...w.fields, sexo: '' },
      nombre: `${w.nombre} (Copia)`,
    });
    setModalOpen(true);
  }, []);
  const activeMonthLabel = activeMonth?.label ?? '';
  const handleDeleteRow = useCallback(
    (w: WorkerRecord) => {
      setDeleteTargetIds([w.id]);
      setDeleteTargetSummary(
        `¿Eliminar a "${w.nombre}" (${w.ci || 'Sin carné'} · ${w.estamento}) del mes ${activeMonthLabel}?`
      );
    },
    [activeMonthLabel]
  );
  const handleTogglePinColumn = useCallback(
    (colId: string) => {
      const cur = prefs.pinnedColumnIds ?? [];
      updateTablePrefs('plantilla', {
        pinnedColumnIds: cur.includes(colId) ? cur.filter((c) => c !== colId) : [...cur, colId],
      });
    },
    [prefs.pinnedColumnIds, updateTablePrefs]
  );
  const handleResizeColumn = useCallback(
    (colId: string, width: number) =>
      updateTablePrefs('plantilla', {
        columnWidths: { ...prefs.columnWidths, [colId]: width },
      }),
    [prefs.columnWidths, updateTablePrefs]
  );
  const handleChangeColumnAlign = useCallback(
    (colId: string, align: 'left' | 'center' | 'right') =>
      updateTablePrefs('plantilla', {
        columnAligns: { ...prefs.columnAligns, [colId]: align },
      }),
    [prefs.columnAligns, updateTablePrefs]
  );
  const handleGetGroupValue = useCallback(
    (w: WorkerRecord) => {
      if (effectiveGroupBy === 'estamento_con_cuadros') {
        return w.esCuadro ? 'Cuadros' : w.estamento;
      }
      if (prefs.groupBy === 'categoria') return w.categoria;
      if (prefs.groupBy === 'grupo') return w.grupo;
      if (prefs.groupBy === 'cargo') return w.cargo;
      if (prefs.groupBy === 'vinculo') return w.vinculo;
      return w.estamento;
    },
    [effectiveGroupBy, prefs.groupBy]
  );
  const handleSummarizeGroup = useCallback(
    (groupKey: string, items: WorkerRecord[]) => {
      const serverSum = groupSummaryMap.get(groupKey);
      if (serverSum) {
        const pageNote = serverSum.count > items.length ? ` (mostrando ${items.length})` : '';
        const cuadrosNote = serverSum.cuadroCount ? ` · ${serverSum.cuadroCount} cuadros` : '';
        return {
          groupKey,
          label: groupKey,
          count: serverSum.count,
          detailText: `${serverSum.count} plazas${pageNote} · ${serverSum.occupiedCount} cubiertas · ${serverSum.vacantCount} vacantes${cuadrosNote}`,
          totalText: formatCubanCents(serverSum.totalCents, true),
        };
      }
      const cubiertas = items.filter((i) => i.plazaOcupada).length;
      const vacantes = items.length - cubiertas;
      const cuadros = items.filter((i) => i.esCuadro).length;
      const sum = items.reduce((a, i) => a + i.calculatedTotalCents, 0);
      return {
        groupKey,
        label: groupKey,
        count: items.length,
        detailText: `${items.length} plazas · ${cubiertas} cubiertas · ${vacantes} vacantes${cuadros ? ` · ${cuadros} cuadros` : ''}`,
        totalText: formatCubanCents(sum, true),
      };
    },
    [groupSummaryMap]
  );

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <Text size={300} weight="semibold">
          {activeMonth?.label ?? 'Sin meses'}
          <span style={{ color: tokens.colorNeutralForeground3, fontWeight: 400 }}>
            {' '}· {activeMonth ? (activeMonth.closed ? 'Mes cerrado (solo lectura)' : 'Mes abierto') : 'Sin periodo activo'}
          </span>
        </Text>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {/* Selector conjunto de Año y Mes */}
          {months.length > 0 && (
            <div className={styles.periodPair} aria-label="Selector de año y mes">
              <Dropdown
                size="small"
                aria-label="Año"
                value={activeYear || 'Año'}
                selectedOptions={activeYear ? [activeYear] : []}
                onOptionSelect={(_, d) => {
                  const nextYear = d.optionValue;
                  if (!nextYear) return;
                  const match = months.find((m) => m.period.startsWith(`${nextYear}-`));
                  if (match) {
                    setActiveMonthId(match.monthId);
                    setPage(1);
                    setSelectedIds([]);
                  }
                }}
                style={{ minWidth: '88px', width: '88px' }}
              >
                {yearsAvailable.map((yr) => (
                  <Option key={yr} value={yr}>
                    {yr}
                  </Option>
                ))}
              </Dropdown>

              <Dropdown
                size="small"
                aria-label="Mes"
                value={activeMonth ? getMonthShortName(activeMonth.period) : 'Mes'}
                selectedOptions={currentMonthId ? [currentMonthId] : []}
                onOptionSelect={(_, d) => {
                  if (d.optionValue) {
                    setActiveMonthId(d.optionValue);
                    setPage(1);
                    setSelectedIds([]);
                  }
                }}
                style={{ minWidth: '132px' }}
              >
                {monthsInActiveYear.map((m) => (
                  <Option key={m.monthId} value={m.monthId} text={getMonthShortName(m.period)}>
                    {getMonthShortName(m.period)}{m.closed ? ' · Cerrado' : ''}
                  </Option>
                ))}
              </Dropdown>
            </div>
          )}

          <Tooltip
            content={
              plantillaFullscreen
                ? 'Salir de pantalla completa'
                : 'Ampliar tabla a pantalla completa'
            }
            relationship="label"
          >
            <Button
              size="small"
              appearance={plantillaFullscreen ? 'primary' : 'outline'}
              icon={plantillaFullscreen ? <FullScreenMinimizeRegular /> : <FullScreenMaximizeRegular />}
              onClick={() => setPlantillaFullscreen(!plantillaFullscreen)}
            >
              {plantillaFullscreen ? 'Salir' : 'Pantalla completa'}
            </Button>
          </Tooltip>
        </div>
      </div>

      {workersError && (
        <MessageBar intent="error">
          <MessageBarBody>
            {workersError instanceof Error
              ? workersError.message
              : 'No se pudieron cargar los trabajadores del mes.'}
          </MessageBarBody>
        </MessageBar>
      )}

      {unclassifiedWorkers.length > 0 && !dismissedUnclassifiedMonths.includes(currentMonthId) && (
        <MessageBar intent="warning">
          <MessageBarBody>
            Quedan <strong>{unclassifiedWorkers.length}</strong>{' '}
            {unclassifiedWorkers.length === 1 ? 'plaza sin área asignada («Sin clasificar»)' : 'plazas sin área asignada («Sin clasificar»)'}.
            {canMutate
              ? ' Puede moverlas en grupo a un área real o volver a importar su libro en modo Fusionar.'
              : ' Pida al administrador que las reubique en un área real.'}
          </MessageBarBody>
          <MessageBarActions
            containerAction={
              <Button
                size="small"
                appearance="subtle"
                aria-label="Ocultar aviso en este mes"
                onClick={() => {
                  const next = Array.from(new Set([...dismissedUnclassifiedMonths, currentMonthId]));
                  setDismissedUnclassifiedMonths(next);
                  try {
                    localStorage.setItem('gestiarh_dismissed_unclassified_months', JSON.stringify(next));
                  } catch {
                    // Ignorar si el almacenamiento local no está disponible.
                  }
                }}
              >
                Ocultar
              </Button>
            }
          >
            {canMutate && (
              <Button
                size="small"
                appearance="primary"
                onClick={() => {
                  setReclassifyArea(areaCatalogOpts[0] ?? '');
                  setReclassifyOpen(true);
                }}
              >
                Reclasificar en grupo
              </Button>
            )}
          </MessageBarActions>
        </MessageBar>
      )}

      <DataTable
        tableId="plantilla"
        rows={displayWorkers}
        columns={columns}
        rowHeight={prefs.cargoMode === 'under-name' ? 44 : 35}
        isRowMuted={(w) => !w.plazaOcupada}
        zebraRows={zebraRows}
        pinnedColumnIds={prefs.pinnedColumnIds ?? ['id_tarjeta','nombre']}
        onTogglePinColumn={handleTogglePinColumn}
        searchPlaceholder="Buscar por tarjeta, nombre, carné o cargo…"
        searchValue={searchText}
        onSearchChange={(val) => {
          setSearchText(val);
          setPage(1);
        }}
        getSearchText={(w) => `${w.idTarjeta ?? ''} ${w.nombre} ${w.ci} ${w.cargo}`}
        disableClientSearchFilter
        manualSorting
        sorting={sorting}
        onSortingChange={(next) => {
          setSorting(next);
          setPage(1);
        }}
        groupByOptions={GROUP_BY_OPTIONS}
        groupBy={prefs.groupBy}
        onGroupByChange={(g) => updateTablePrefs('plantilla', { groupBy: g })}
        getGroupValue={handleGetGroupValue}
        summarizeGroup={handleSummarizeGroup}
        singleRowToolbar
        inlineFilterControls={
          <div className={styles.inlineFilters}>
            <FilterShell
              active={Boolean(filterGrupo)}
              clearLabel="Limpiar filtro de escala salarial"
              onClear={() => { setFilterGrupo(''); setPage(1); }}
            >
              <Dropdown
                size="small"
                aria-label="Filtrar por escala salarial"
                value={grupoFilterText}
                selectedOptions={[filterGrupo || '__all']}
                onOptionSelect={(_, d) => {
                  setFilterGrupo(d.optionValue === '__all' ? '' : String(d.optionValue ?? ''));
                  setPage(1);
                }}
                style={{ width: `${filterWidth(grupoFilterText, Boolean(filterGrupo))}px`, minWidth: `${filterWidth(grupoFilterText, Boolean(filterGrupo))}px`, flexShrink: 0 }}
              >
                <Option value="__all">Todas las escalas</Option>
                {grupoCatalogOpts.map((g) => {
                  const text =
                    romanToInt(g.code) != null
                      ? `Grupo ${romanToInt(g.code)} (${g.code})`
                      : formatNameCode(g.label, g.code);
                  return (
                    <Option key={g.id} value={g.code} text={text}>
                      {text}
                    </Option>
                  );
                })}
              </Dropdown>
            </FilterShell>

            <FilterShell
              active={Boolean(filterCategoria)}
              clearLabel="Limpiar filtro de categoría"
              onClear={() => { setFilterCategoria(''); setPage(1); }}
            >
              <Dropdown
                size="small"
                aria-label="Filtrar por categoría"
                value={categoriaFilterText}
                selectedOptions={[filterCategoria || '__all']}
                onOptionSelect={(_, d) => {
                  setFilterCategoria(d.optionValue === '__all' ? '' : String(d.optionValue ?? ''));
                  setPage(1);
                }}
                style={{ width: `${filterWidth(categoriaFilterText, Boolean(filterCategoria))}px`, minWidth: `${filterWidth(categoriaFilterText, Boolean(filterCategoria))}px`, flexShrink: 0 }}
              >
                <Option value="__all">Todas las categorías</Option>
                {categoriaCatalogOpts.map((c) => {
                  const text = formatNameCode(c.altName?.trim() || c.label, c.code);
                  return (
                    <Option key={c.id} value={c.code} text={text}>
                      {text}
                    </Option>
                  );
                })}
              </Dropdown>
            </FilterShell>

            <FilterShell
              active={Boolean(filterArea)}
              clearLabel="Limpiar filtro de área"
              onClear={() => { setFilterArea(''); setPage(1); }}
            >
              <Dropdown
                size="small"
                aria-label="Filtrar por área"
                value={areaFilterText}
                selectedOptions={[filterArea || '__all']}
                onOptionSelect={(_, d) => {
                  setFilterArea(d.optionValue === '__all' ? '' : String(d.optionValue ?? ''));
                  setPage(1);
                }}
                style={{ width: `${filterWidth(areaFilterText, Boolean(filterArea))}px`, minWidth: `${filterWidth(areaFilterText, Boolean(filterArea))}px`, flexShrink: 0 }}
              >
                <Option value="__all">Todas las áreas</Option>
                {areaCatalogItems.map((a) => {
                  const text = formatNameCode(a.label, a.code);
                  return (
                    <Option key={a.id} value={a.label} text={text}>
                      {text}
                    </Option>
                  );
                })}
              </Dropdown>
            </FilterShell>

            <FilterShell
              active={Boolean(filterVinculo)}
              clearLabel="Limpiar filtro de situación laboral"
              onClear={() => { setFilterVinculo(''); setPage(1); }}
            >
              <Dropdown
                size="small"
                aria-label="Filtrar por situación laboral"
                value={vinculoFilterText}
                selectedOptions={[filterVinculo || '__all']}
                onOptionSelect={(_, d) => {
                  setFilterVinculo(d.optionValue === '__all' ? '' : String(d.optionValue ?? ''));
                  setPage(1);
                }}
                style={{ width: `${filterWidth(vinculoFilterText, Boolean(filterVinculo))}px`, minWidth: `${filterWidth(vinculoFilterText, Boolean(filterVinculo))}px`, flexShrink: 0 }}
              >
                <Option value="__all">Todas las situaciones</Option>
                {vinculoCatalogOpts.map((v) => {
                  const item = vinculoCatalogItemByLabel.get(v.trim().toLowerCase());
                  const text = formatNameCode(v, item?.code);
                  return (
                    <Option key={v} value={v} text={text}>
                      {text}
                    </Option>
                  );
                })}
              </Dropdown>
            </FilterShell>

            <FilterShell
              active={filterVacante !== 'all'}
              clearLabel="Limpiar filtro de cubiertas y vacantes"
              onClear={() => { setFilterVacante('all'); setPage(1); }}
            >
              <Dropdown
                size="small"
                aria-label="Filtrar por cubiertas o vacantes"
                value={plazaFilterText}
                selectedOptions={[filterVacante]}
                onOptionSelect={(_, d) => {
                  setFilterVacante((d.optionValue as 'all' | 'vacante' | 'cubierta') || 'all');
                  setPage(1);
                }}
                style={{ width: `${filterWidth(plazaFilterText, filterVacante !== 'all')}px`, minWidth: `${filterWidth(plazaFilterText, filterVacante !== 'all')}px`, flexShrink: 0 }}
              >
                <Option value="all">Cubiertas y vacantes</Option>
                <Option value="cubierta">Solo cubiertas</Option>
                <Option value="vacante">Solo vacantes</Option>
              </Dropdown>
            </FilterShell>

            <span>
              <Button
                size="small"
                appearance={filterAuditOnly ? 'subtle' : 'outline'}
                aria-pressed={filterAuditOnly}
                style={{ height: '24px', minHeight: '24px' }}
                onClick={() => {
                  setFilterAuditOnly((v) => !v);
                  setPage(1);
                }}
              >
                Auditoría
              </Button>
            </span>
          </div>
        }
        hiddenColumns={effectiveHiddenColumns}
        onToggleColumn={toggleColumn}
        columnAligns={prefs.columnAligns}
        onChangeColumnAlign={handleChangeColumnAlign}
        columnWidths={prefs.columnWidths}
        onResizeColumn={handleResizeColumn}
        cargoMode={prefs.cargoMode}
        onCargoModeChange={(mode) => updateTablePrefs('plantilla', { cargoMode: mode })}
        settingsPopoverExtra={
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div
              style={{
                padding: '12px',
                borderRadius: '8px',
                backgroundColor: tokens.colorNeutralBackground2,
                border: `1px solid ${tokens.colorNeutralStroke2}`,
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <Text weight="semibold" size={300}>
                Visualización general
              </Text>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '20px',
                  flexWrap: 'nowrap',
                  overflowX: 'auto',
                  whiteSpace: 'nowrap',
                  paddingBottom: '2px',
                }}
              >
                <Switch
                  checked={prefs.showVacantes}
                  label="Plazas vacantes"
                  onChange={(_, d) => {
                    setPage(1);
                    updateTablePrefs('plantilla', { showVacantes: d.checked });
                  }}
                />
                <Switch
                  checked={prefs.groupCuadrosAsArea}
                  label="Cuadros aparte"
                  onChange={(_, d) => {
                    setPage(1);
                    updateTablePrefs('plantilla', { groupCuadrosAsArea: d.checked });
                  }}
                />
                <Switch
                  checked={zebraRows}
                  label="Filas alternadas"
                  onChange={(_, d) => setZebraRows(d.checked)}
                />
              </div>
              <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                Consejo: para inmovilizar columnas al desplazarse, use la tachuela en «Columnas y alineación».
              </Text>
            </div>

            <div
              style={{
                padding: '12px',
                borderRadius: '8px',
                backgroundColor: tokens.colorNeutralBackground2,
                border: `1px solid ${tokens.colorNeutralStroke2}`,
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div>
                <Text weight="semibold" size={300} style={{ display: 'block' }}>
                  Alternar código / nombre
                </Text>
                <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                  Elija si cada columna muestra el nombre completo o el código corto. En Grupo, el número o el romano.
                </Text>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px 16px' }}>
                {ALT_NAME_COLUMNS.map((ac) => {
                  const showName = prefs.showAltNamesByColumn[ac.key] !== false;
                  const options = [
                    { value: 'nombre', label: ac.trueLabel },
                    { value: 'codigo', label: ac.falseLabel },
                  ];
                  if (!ac.trueFirst) options.reverse();
                  return (
                    <div
                      key={ac.key}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        padding: '4px 8px',
                        borderRadius: '6px',
                        backgroundColor: tokens.colorNeutralBackground1,
                        border: `1px solid ${tokens.colorNeutralStroke2}`,
                        minWidth: 0,
                      }}
                    >
                      <Text
                        size={200}
                        weight="medium"
                        style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      >
                        {ac.label}
                      </Text>
                      <SegmentedControl
                        ariaLabel={`Mostrar ${ac.label} como ${ac.trueLabel} o ${ac.falseLabel}`}
                        options={options}
                        value={showName ? 'nombre' : 'codigo'}
                        onChange={(v) =>
                          updateTablePrefs('plantilla', {
                            showAltNamesByColumn: {
                              ...prefs.showAltNamesByColumn,
                              [ac.key]: v === 'nombre',
                            },
                          })
                        }
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <div
              style={{
                padding: '12px',
                borderRadius: '8px',
                backgroundColor: tokens.colorNeutralBackground2,
                border: `1px solid ${tokens.colorNeutralStroke2}`,
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
              }}
            >
              <div>
                <Text weight="semibold" size={300} style={{ display: 'block' }}>
                  Indicadores
                </Text>
                <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                  Etiqueta junto al nombre, columna propia u oculto.
                </Text>
              </div>
              <div style={{ display: 'flex', alignItems: 'stretch', gap: '16px' }}>
                {indicatorColumns.map((half, halfIdx) => (
                  <Fragment key={halfIdx}>
                    {halfIdx > 0 && (
                      <div
                        aria-hidden="true"
                        style={{
                          width: '2px',
                          borderRadius: '2px',
                          backgroundColor: tokens.colorNeutralStroke1,
                          flexShrink: 0,
                        }}
                      />
                    )}
                    <div
                      style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}
                    >
                      {half.map((ind) => {
                        const mode = prefs.indicatorDisplay[ind.key];
                        return (
                          <div key={ind.key} className={styles.indicatorRow}>
                            <Text
                              size={200}
                              title={ind.description}
                              style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}
                            >
                              {ind.shortLabel}
                            </Text>
                            <SegmentedControl
                              ariaLabel={`Indicador ${ind.label}`}
                              options={[
                                { value: 'tag', label: 'Etiqueta' },
                                { value: 'column', label: 'Columna' },
                                { value: 'hidden', label: 'Oculto' },
                              ]}
                              value={mode}
                              onChange={(v) => setIndicatorMode(ind.key, v as IndicatorDisplayMode)}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </Fragment>
                ))}
              </div>
            </div>
          </div>
        }
        enableSelection={canMutate}
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
        allFilteredIds={hasCompleteFilteredIds ? filteredIds : undefined}
        allFilteredCount={filteredCount}
        canEdit={canMutate}
        onViewRow={handleViewRow}
        onEditRow={handleEditRow}
        onCopyRow={handleCopyRow}
        onDeleteRow={handleDeleteRow}
        quickFilterTags={
          searchText.trim() || plantillaQuickFilter || activeFilterCount > 0 ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
              {plantillaQuickFilter && (
                <Button
                  size="small"
                  appearance="subtle"
                  icon={<DismissRegular />}
                  iconPosition="after"
                  onClick={() => {
                    setPage(1);
                    setPlantillaQuickFilter(null);
                  }}
                >
                  Filtro: {plantillaQuickFilter.label}
                </Button>
              )}
              {searchText.trim() && (
                <Button
                  size="small"
                  appearance="subtle"
                  icon={<DismissRegular />}
                  iconPosition="after"
                  onClick={() => {
                    setSearchText('');
                    setPage(1);
                  }}
                >
                  Búsqueda: "{searchText.trim()}"
                </Button>
              )}
              {(activeFilterCount > 0 || searchText.trim()) && (
                <Button size="small" appearance="subtle" onClick={clearAllFilters}>
                  Limpiar filtros
                </Button>
              )}
            </span>
          ) : null
        }
        topActions={
          <>
            {canMutate && selectedIds.length > 0 && filteredCount > displayWorkers.length && hasCompleteFilteredIds && (
              <Button
                size="small"
                appearance="subtle"
                onClick={() => {
                  const allFilteredSelected =
                    filteredIds.length > 0 && filteredIds.every((id) => selectedIds.includes(id));
                  setSelectedIds(allFilteredSelected ? [] : filteredIds);
                }}
              >
                {filteredIds.length > 0 && filteredIds.every((id) => selectedIds.includes(id))
                  ? 'Deseleccionar filtrados'
                  : `Seleccionar ${formatIntegerLocale(filteredCount)} filtrados`}
              </Button>
            )}
            {selectedIds.length > 0 && canMutate && (
              <Button
                size="small"
                appearance="outline"
                icon={<DeleteRegular />}
                onClick={() => {
                  if (selectedIds.length === 1) {
                    const one = workers.find((w) => w.id === selectedIds[0]);
                    setDeleteTargetSummary(
                      one
                        ? `¿Eliminar a "${one.nombre}" (${one.ci || 'Sin carné'} · ${one.estamento}) del mes ${activeMonth?.label ?? ''}?`
                        : `¿Eliminar el registro seleccionado del mes ${activeMonth?.label ?? ''}?`
                    );
                  } else {
                    setDeleteTargetSummary(
                      `¿Eliminar los ${selectedIds.length} registros seleccionados del mes ${activeMonth?.label ?? ''}?`
                    );
                  }
                  setDeleteTargetIds([...selectedIds]);
                }}
              >
                Eliminar ({selectedIds.length})
              </Button>
            )}
            {canMutate && (
              <Button
                size="small"
                appearance="primary"
                icon={<AddRegular />}
                onClick={() => {
                  setEditingWorker(null);
                  setModalOpen(true);
                }}
              >
                Nuevo trabajador
              </Button>
            )}
          </>
        }
        footerLeftExtra={
          filteredCount > PAGE_SIZE || page > 1 ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <span>· Total del mes: {formatIntegerLocale(totalCount)}</span>
              <Button
                size="small"
                appearance="subtle"
                icon={<ChevronLeftRegular />}
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Página anterior"
              />
              <span className="tabular-nums">
                Pág. {page}/{totalPages}
              </span>
              <Button
                size="small"
                appearance="subtle"
                icon={<ChevronRightRegular />}
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Página siguiente"
              />
            </span>
          ) : totalCount !== displayWorkers.length ? (
            <span>· Total del mes: {formatIntegerLocale(totalCount)}</span>
          ) : null
        }
        footerTotalLabel="Nómina filtrada"
        footerTotalValue={formatCubanCents(grandTotalCents, true)}
        emptyTitle={
          months.length === 0
            ? 'No hay meses creados todavía'
            : searchText.trim() || activeFilterCount > 0
              ? 'Sin resultados para la búsqueda o filtros activos'
              : 'Sin trabajadores registrados en este mes'
        }
        emptyDescription={
          months.length === 0
            ? 'Cree un mes desde la sección Meses o importe un archivo Excel desde Administración.'
            : searchText.trim() || activeFilterCount > 0
              ? 'Ningún registro coincide con el criterio actual. Pulse "Limpiar filtros" para ver la nómina completa.'
              : canMutate
                ? 'Agregue un trabajador manualmente o importe un archivo Excel desde Administración.'
                : 'Seleccione otro mes o ajuste los filtros.'
        }
      />

      <WorkerCardModal
        open={Boolean(viewingWorker)}
        worker={viewingWorker}
        institutionName={systemUi?.institutionName || 'Gestión Integral de Recursos Humanos'}
        monthLabel={activeMonth ? `${getMonthShortName(activeMonth.period)} · Año ${activeYear}` : undefined}
        catalogs={catalogs}
        schema={schema}
        onClose={() => setViewingWorker(null)}
      />

      <WorkerModal
        open={modalOpen}
        monthId={currentMonthId}
        initialWorker={editingWorker}
        existingWorkers={workers}
        schema={schema}
        catalogs={catalogs}
        scales={scales}
        isAdmin={isAdmin}
        onCreateCatalogOption={handleCreateCatalogOption}
        onClose={() => setModalOpen(false)}
        onSave={async (w) => {
          const saved = await saveWorker.mutateAsync(w);
          pushBanner({
            intent: 'success',
            title: editingWorker?.id ? 'Registro actualizado' : 'Registro guardado',
            body: `${saved.plazaOcupada ? saved.nombre : 'Vacante'} · Tarjeta ${
              saved.idTarjeta != null ? `#${saved.idTarjeta}` : '—'
            } · Total: ${formatCubanCents(saved.calculatedTotalCents, true)}.`,
          });
        }}
      />

      <Dialog open={Boolean(deleteTargetIds)} onOpenChange={(_, d) => !d.open && setDeleteTargetIds(null)}>
        <DialogSurface style={{ maxWidth: '420px' }}>
          <DialogBody>
            <DialogTitle>Confirmar eliminación</DialogTitle>
            <DialogContent>{deleteTargetSummary}</DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setDeleteTargetIds(null)}>
                Cancelar
              </Button>
              <Button
                appearance="primary"
                style={{ backgroundColor: tokens.colorPaletteRedBackground3 }}
                onClick={async () => {
                  if (!deleteTargetIds || deleteTargetIds.length === 0) return;
                  try {
                    await deleteWorkers.mutateAsync(deleteTargetIds);
                    setSelectedIds([]);
                    setDeleteTargetIds(null);
                  } catch (err) {
                    pushBanner({
                      intent: 'error',
                      title: 'No se pudo eliminar',
                      body: err instanceof Error ? err.message : 'Intente nuevamente.',
                    });
                  }
                }}
              >
                Eliminar definitivamente
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={reclassifyOpen} onOpenChange={(_, d) => !d.open && !reclassifyBusy && setReclassifyOpen(false)}>
        <DialogSurface style={{ maxWidth: '460px' }}>
          <DialogBody>
            <DialogTitle>Reclasificar plazas sin área</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
                Se moverán <strong>{unclassifiedWorkers.length}</strong> plazas actualmente en «Sin clasificar» al área que elija. No se perderá ningún otro dato.
              </Text>
              <Field label="Área de destino">
                <Dropdown
                  value={reclassifyArea || 'Seleccione un área…'}
                  selectedOptions={reclassifyArea ? [reclassifyArea] : []}
                  onOptionSelect={(_, d) => d.optionValue && setReclassifyArea(d.optionValue)}
                >
                  {areaCatalogOpts.map((a) => (
                    <Option key={a} value={a}>
                      {a}
                    </Option>
                  ))}
                </Dropdown>
              </Field>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" disabled={reclassifyBusy} onClick={() => setReclassifyOpen(false)}>
                Cancelar
              </Button>
              <Button
                appearance="primary"
                disabled={reclassifyBusy || !reclassifyArea.trim()}
                onClick={async () => {
                  if (!reclassifyArea.trim() || !currentMonthId) return;
                  setReclassifyBusy(true);
                  try {
                    const ids = unclassifiedWorkers.map((w) => w.id);
                    const moved = await dataAdapter.bulkReclassifyWorkers(
                      currentMonthId,
                      ids,
                      reclassifyArea.trim(),
                      undefined
                    );
                    await qc.invalidateQueries({ queryKey: ['workers'] });
                    await qc.invalidateQueries({ queryKey: ['audit'] });
                    await qc.invalidateQueries({ queryKey: ['dashboard'] });
                    setReclassifyOpen(false);
                    pushBanner({
                      intent: 'success',
                      title: 'Plazas reclasificadas',
                      body: `Se asignó el área «${reclassifyArea.trim()}» a ${moved} plazas.`,
                    });
                  } catch (err) {
                    pushBanner({
                      intent: 'error',
                      title: 'No se pudo reclasificar',
                      body: err instanceof Error ? err.message : 'Intente nuevamente.',
                    });
                  } finally {
                    setReclassifyBusy(false);
                  }
                }}
              >
                {reclassifyBusy ? 'Moviendo…' : 'Mover plazas'}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
