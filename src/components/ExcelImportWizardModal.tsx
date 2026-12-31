import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Field,
  Input,
  makeStyles,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  Option,
  Radio,
  RadioGroup,
  Text,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowLeftRegular,
  ArrowRightRegular,
  ArrowSyncRegular,
  CheckmarkCircleRegular,
  ChevronDownRegular,
  ChevronRightRegular,
  DocumentTableRegular,
  WarningRegular,
} from '@fluentui/react-icons';
import { dataAdapter, IS_TAURI_RUNTIME } from '../api/adapter';
import { useCatalogsQuery, useSchemaQuery } from '../api/hooks';
import type {
  ExcelPreviewWorker,
  ExcelSheetAnalysis,
  ImportExecutionOptions,
  ImportSheetMapping,
} from '../api/types';
import { useAppStore } from '../store/useAppStore';
import { formatCubanCents } from '../utils/format';

interface ExcelImportWizardModalProps {
  open: boolean;
  onClose: () => void;
  onCompleted?: () => void;
}

interface SheetFormState {
  selected: boolean;
  year: string;
  month: string;
  replaceExisting: boolean;
  columnOverrides: Record<string, string>;
}

const useStyles = makeStyles({
  surface: {
    width: 'min(1180px, 94vw)',
    maxWidth: '1180px',
    height: 'fit-content',
    maxHeight: '88vh',
  },
  body: {
    display: 'flex',
    flexDirection: 'column',
    height: 'auto',
    maxHeight: 'calc(88vh - 48px)',
    minHeight: 0,
  },
  content: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    overflowY: 'auto',
    flex: '0 1 auto',
    minHeight: 0,
    paddingRight: '4px',
  },
  stepper: {
    display: 'grid',
    gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
    gap: '8px',
    padding: '8px',
    borderRadius: '8px',
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  stepBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    padding: '8px 10px',
    borderRadius: '6px',
    border: `1px solid transparent`,
    backgroundColor: 'transparent',
    color: tokens.colorNeutralForeground2,
    cursor: 'pointer',
    textAlign: 'left',
    fontSize: '12px',
  },
  stepBtnActive: {
    backgroundColor: tokens.colorNeutralBackground1,
    borderTopColor: tokens.colorBrandStroke1,
    borderRightColor: tokens.colorBrandStroke1,
    borderBottomColor: tokens.colorBrandStroke1,
    borderLeftColor: tokens.colorBrandStroke1,
    color: tokens.colorBrandForeground1,
    fontWeight: 600,
  },
  kpiRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
    gap: '8px',
  },
  kpiBox: {
    padding: '10px 12px',
    borderRadius: '6px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  optionGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
    gap: '10px',
  },
  optionCard: {
    padding: '14px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  areaGroupHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '7px 10px',
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    borderRadius: '6px',
    cursor: 'pointer',
    fontWeight: 600,
    fontSize: '12.5px',
  },
  previewRow: {
    display: 'grid',
    gridTemplateColumns: '64px 1.6fr 110px 1fr 110px',
    gap: '8px',
    padding: '5px 10px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
    fontSize: '12px',
    alignItems: 'center',
  },
});

const STEPS = [
  { num: 1, label: '1. Archivo y análisis' },
  { num: 2, label: '2. Diferencias y catálogos' },
  { num: 3, label: '3. Qué importar' },
  { num: 4, label: '4. Estrategia y áreas' },
  { num: 5, label: '5. Vista previa y confirmar' },
] as const;

const QUICK_OVERRIDE_KEYS = [
  { key: 'nombre', label: 'Nombre' },
  { key: 'ci', label: 'CI' },
  { key: 'cargo', label: 'Cargo' },
  { key: 'sal_escala', label: 'Sal. Escala' },
  { key: 'total_calculado', label: 'Total (Z)' },
] as const;

const EXTRA_CORE_OVERRIDE_KEYS = [
  { key: 'id_tarjeta', label: 'ID Tarjeta' },
  { key: 'categoria', label: 'Categoría' },
  { key: 'grupo', label: 'Escala salarial' },
  { key: 'estamento', label: 'Área' },
  { key: 'es_cuadro', label: 'Es Cuadro' },
  { key: 'vinculo', label: 'Situación laboral' },
  { key: '__plaza_ocupada', label: 'Plaza cubierta' },
  { key: '__en_mision', label: 'En misión' },
] as const;

/** Columnas eliminadas (y Sexo, que se deriva del carné): no se mapean. */
const REMOVED_MAPPING_KEYS = new Set([
  'plaza',
  'certificado_medico',
  'licencia_maternidad',
  'sexo',
]);

function buildTargetPeriodsMap(forms: Record<string, SheetFormState>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [sheet, form] of Object.entries(forms)) {
    const y = (form.year ?? '').trim();
    const m = (form.month ?? '').trim().padStart(2, '0');
    if (/^\d{4}$/.test(y) && /^(0[1-9]|1[0-2])$/.test(m)) {
      out[sheet] = `${y}-${m}`;
    }
  }
  return out;
}

function buildOverridesMap(
  forms: Record<string, SheetFormState>
): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [sheet, form] of Object.entries(forms)) {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(form.columnOverrides ?? {})) {
      if (REMOVED_MAPPING_KEYS.has(k)) continue;
      const trimmed = v.trim().toUpperCase();
      if (trimmed) clean[k] = trimmed;
    }
    if (Object.keys(clean).length > 0) out[sheet] = clean;
  }
  return out;
}

function validateSheetOverrides(
  sheetName: string,
  overrides: Record<string, string>
): string | null {
  const seenLetters = new Map<string, string>();
  for (const [key, rawVal] of Object.entries(overrides)) {
    if (REMOVED_MAPPING_KEYS.has(key)) continue;
    const letter = rawVal.trim().toUpperCase();
    if (!letter) continue;
    if (!/^[A-Z]{1,2}$/.test(letter)) {
      return `En "${sheetName}", la letra "${letter}" para "${key}" no es una columna Excel válida (A–ZZ).`;
    }
    const prevKey = seenLetters.get(letter);
    if (prevKey && prevKey !== key) {
      return `En "${sheetName}", la columna "${letter}" está asignada duplicadamente a "${prevKey}" y "${key}".`;
    }
    seenLetters.set(letter, key);
  }
  return null;
}

function buildAnalysisSignature(forms: Record<string, SheetFormState>): string {
  const normalized = Object.keys(forms)
    .sort()
    .map((sheet) => {
      const f = forms[sheet];
      const ovKeys = Object.keys(f.columnOverrides ?? {}).sort();
      const ov: Record<string, string> = {};
      for (const k of ovKeys) {
        if (REMOVED_MAPPING_KEYS.has(k)) continue;
        const val = (f.columnOverrides[k] ?? '').trim().toUpperCase();
        if (val) ov[k] = val;
      }
      return [sheet, { overrides: ov }];
    });
  return JSON.stringify(normalized);
}
function friendlyFieldLabel(key?: string | null): string {
  if (!key) return '';
  const labels: Record<string, string> = {
    id_tarjeta: 'ID',
    nombre: 'Nombre y apellidos',
    categoria: 'Categoría',
    grupo: 'Grupo Salarial',
    ci: 'Carné de identidad',
    sexo: 'Sexo',
    cargo: 'Cargo',
    estamento: 'Área',
    vinculo: 'Situación laboral',
    sal_escala: 'Salario escala',
    antig_anios: 'Antig. años',
    antiguedad: 'Antigüedad',
    antig_1: 'Cond. esp. 1',
    antig_2: 'Cond. esp. 2',
    antig_3: 'Cond. esp. GB',
    antig_4: 'Cond. esp. 3',
    cond_laborables: 'Cond. Lab',
    cond_especiales: 'Cond. Esp',
    sium: 'SIUM',
    maestria: 'Maestría',
    cat_docente: 'Cat. Docente A',
    cat_docente_b: 'Cat. Docente B',
    cat_docente_c: 'Cat. Docente C',
    prov_r: 'Provisional R',
    prov_s: 'Provisional S',
    as_doc: 'A.S. DOC',
    pac_hosp: 'Pac. Hosp.',
    c_espc: 'C. ESPC',
    ptes_hosp_x: 'Cond. esp. P. Hosp.',
    guayabo: 'Guayabo',
    vac_acumuladas: 'Vac. Acumuladas',
    total_calculado: 'Total a cobrar',
    excel_total: 'Total del archivo',
  };
  return labels[key] ?? key;
}

function friendlyTypeLabel(type?: string | null): string {
  if (!type) return '';
  const types: Record<string, string> = {
    money: 'Dinero',
    ci11: 'Carné de identidad',
    text: 'Texto',
    boolean: 'Sí/No',
    catalog: 'Catálogo',
    calculated: 'Cálculo',
    date: 'Fecha',
    integer: 'Número',
  };
  return types[type] ?? type;
}

/** La hoja «Revisar» es de trabajo interno del archivo: no se muestra ni se importa. */
function isReviewSheet(sheetName: string): boolean {
  return sheetName.trim().toLowerCase() === 'revisar';
}

interface GroupedRowWarning {
  label: string;
  count: number;
  rows: number[];
}

/**
 * Agrupa los avisos de fila por tipo, sin repetir nombres ni carnés:
 * cada tipo se dice una vez, con cuántas filas afecta y cuáles son.
 */
function groupRowWarnings(errors: string[]): GroupedRowWarning[] {
  const groups = new Map<string, GroupedRowWarning>();
  for (const raw of errors) {
    const rowMatch = raw.match(/^Fila\s+(\d+)\s*:\s*/i);
    const row = rowMatch ? Number(rowMatch[1]) : null;
    const body = (rowMatch ? raw.slice(rowMatch[0].length) : raw).trim();
    let label: string;
    const invalidMoney = body.match(/monto inválido en '([^']+)'/i);
    const fieldError = body.match(/^'([^']+)'\s*\((.+)\)\.?$/);
    if (/duplicad/i.test(body)) {
      label = 'Carné duplicado en la misma área';
    } else if (/plantilla/i.test(body) && /(situaci|v[ií]nculo)/i.test(body)) {
      label = 'Situación laboral «Plantilla» en el archivo: se toma como sin situación';
    } else if (invalidMoney) {
      label = `Monto no válido en «${friendlyFieldLabel(invalidMoney[1])}»`;
    } else if (fieldError) {
      const detail = fieldError[2].replace(/\b\d{6,}\b/g, '…').trim();
      label = `«${fieldError[1]}»: ${detail}`;
    } else {
      label = body
        .replace(/\s*\([^)]*\)\.?$/, '')
        .replace(/'[^']*'/g, '«…»')
        .replace(/\b\d{6,}\b/g, '…')
        .replace(/\.$/, '')
        .trim();
      if (!label) label = 'Aviso de lectura';
    }
    const group = groups.get(label) ?? { label, count: 0, rows: [] };
    group.count += 1;
    if (row !== null && !group.rows.includes(row)) group.rows.push(row);
    groups.set(label, group);
  }
  return Array.from(groups.values()).sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label)
  );
}

function formatWarningRows(rows: number[]): string {
  if (rows.length === 0) return '';
  const sorted = [...rows].sort((a, b) => a - b);
  const shown = sorted.slice(0, 6).join(', ');
  const rest = sorted.length - 6;
  return ` (fila${sorted.length > 1 ? 's' : ''} ${shown}${rest > 0 ? ` y ${rest} más` : ''})`;
}

export function ExcelImportWizardModal({
  open,
  onClose,
  onCompleted,
}: ExcelImportWizardModalProps) {
  const styles = useStyles();
  const qc = useQueryClient();
  const { pushBanner } = useAppStore();
  const { data: catalogs = [] } = useCatalogsQuery();
  const { data: schema = [] } = useSchemaQuery();

  const areas = useMemo(
    () =>
      catalogs
        .filter((c) => c.catalogKey === 'estamentos' && c.active && c.label.toLowerCase() !== 'cuadros')
        .map((c) => c.label),
    [catalogs]
  );

  const advancedOverrideFields = useMemo(() => {
    const quickSet = new Set<string>(QUICK_OVERRIDE_KEYS.map((k) => k.key));
    const coreSet = new Set<string>(EXTRA_CORE_OVERRIDE_KEYS.map((k) => k.key));
    const schemaFields = [...schema]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .filter(
        (c) =>
          !quickSet.has(c.key) &&
          !coreSet.has(c.key) &&
          !REMOVED_MAPPING_KEYS.has(c.key) &&
          c.key !== 'g_elec' &&
          c.label.trim().toLowerCase().replace(/\s+/g, '') !== 'g.elec'
      )
      .map((c) => ({ key: c.key, label: `${c.label}${c.excelCol ? ` (${c.excelCol})` : ''}` }));
    return [...EXTRA_CORE_OVERRIDE_KEYS, ...schemaFields];
  }, [schema]);

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [filePath, setFilePath] = useState<string | null>(null);
  const [analyses, setAnalyses] = useState<ExcelSheetAnalysis[]>([]);
  const [sheetForms, setSheetForms] = useState<Record<string, SheetFormState>>({});
  const [analyzedSignature, setAnalyzedSignature] = useState<string>('');
  const [activeSheet, setActiveSheet] = useState<string>('');
  const [showAdvancedMapping, setShowAdvancedMapping] = useState<Record<string, boolean>>({});
  const [options, setOptions] = useState<ImportExecutionOptions>({
    importMonth: true,
    importCatalogs: true,
    importScales: true,
    importSchema: true,
    strategy: 'merge',
    legacyCuadroArea: null,
    scaleOverrides: {},
  });
  const [scaleChoices, setScaleChoices] = useState<Record<string, number>>({});
  // 'unset' | 'unclassified' | '<nombre de área>'
  const [cuadroDecision, setCuadroDecision] = useState<string>('unset');
  const [collapsedAreas, setCollapsedAreas] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setError(null);
    setCollapsedAreas({});
    if (!IS_TAURI_RUNTIME && analyses.length === 0) {
      dataAdapter.buildPreviewMockAnalysis().then((mock) => {
        applyAnalysisResult(mock.filePath, mock.analyses);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const applyAnalysisResult = (
    path: string,
    list: ExcelSheetAnalysis[],
    preserveExistingForms = false
  ) => {
    setFilePath(path);
    setAnalyses(list);
    const defaultYear = String(new Date().getFullYear());
    const nextForms: Record<string, SheetFormState> = {};
    for (const sh of list) {
      const [detY, detM] = (sh.detectedPeriod ?? '').split('-');
      const detectedMonthVal =
        detM && /^\d{2}$/.test(detM)
          ? detM
          : sh.detectedMonth && /^\d{1,2}$/.test(sh.detectedMonth)
            ? sh.detectedMonth.padStart(2, '0')
            : '';
      const prev = preserveExistingForms ? sheetForms[sh.sheetName] : undefined;
      nextForms[sh.sheetName] = {
        selected: isReviewSheet(sh.sheetName) ? false : (prev?.selected ?? sh.estimatedWorkers > 0),
        year: prev?.year || (detY && /^\d{4}$/.test(detY) ? detY : defaultYear),
        month: prev?.month || detectedMonthVal,
        replaceExisting: prev?.replaceExisting ?? false,
        columnOverrides: prev?.columnOverrides ?? {},
      };
    }
    setSheetForms(nextForms);
    setAnalyzedSignature(buildAnalysisSignature(nextForms));
    if (!preserveExistingForms) {
      setCuadroDecision('unset');
      const defaults: Record<string, number> = {};
      for (const sh of list) {
        if (isReviewSheet(sh.sheetName)) continue;
        for (const sd of sh.scaleDiffs ?? []) {
          defaults[sd.grupo] = sd.detectedCents;
        }
      }
      setScaleChoices(defaults);
    }
    const firstVisible = list.find((s) => !isReviewSheet(s.sheetName));
    if (
      firstVisible &&
      (!activeSheet || !list.some((s) => s.sheetName === activeSheet && !isReviewSheet(s.sheetName)))
    ) {
      setActiveSheet(firstVisible.sheetName);
    }
  };

  const overrideValidationError = useMemo(() => {
    for (const sh of analyses) {
      if (isReviewSheet(sh.sheetName)) continue;
      const form = sheetForms[sh.sheetName];
      if (!form) continue;
      const errMsg = validateSheetOverrides(sh.sheetName, form.columnOverrides);
      if (errMsg) return errMsg;
    }
    return null;
  }, [analyses, sheetForms]);

  const currentSignature = useMemo(() => buildAnalysisSignature(sheetForms), [sheetForms]);
  const isAnalysisDirty = analyses.length > 0 && currentSignature !== analyzedSignature;

  const resetLoadedWorkbook = () => {
    setFilePath(null);
    setAnalyses([]);
    setSheetForms({});
    setAnalyzedSignature('');
    setActiveSheet('');
    setShowAdvancedMapping({});
    setCuadroDecision('unset');
    setScaleChoices({});
    setStep(1);
  };

  const handlePickFile = async () => {
    setError(null);
    setBusy(true);
    try {
      if (!IS_TAURI_RUNTIME) {
        const mock = await dataAdapter.buildPreviewMockAnalysis();
        applyAnalysisResult(mock.filePath, mock.analyses, false);
        return;
      }
      const res = await dataAdapter.pickAndAnalyzeExcel();
      if (!res) return;
      applyAnalysisResult(res.filePath, res.analyses, false);
    } catch (err) {
      resetLoadedWorkbook();
      setError(err instanceof Error ? err.message : 'No se pudo analizar el archivo Excel.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOperation = async () => {
    try {
      await dataAdapter.cancelExcelTask();
    } catch {
      // Ignorar fallo de señal de cancelación si la tarea ya terminó
    }
  };

  const handleReanalyze = async () => {
    if (!filePath) return;
    if (overrideValidationError) {
      setError(overrideValidationError);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const overridesBySheet = buildOverridesMap(sheetForms);
      const targetPeriodsBySheet = buildTargetPeriodsMap(sheetForms);
      const updated = await dataAdapter.analyzeExcel(
        filePath,
        overridesBySheet,
        targetPeriodsBySheet
      );
      applyAnalysisResult(filePath, updated, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error re-analizando columnas.');
    } finally {
      setBusy(false);
    }
  };

  const visibleAnalyses = useMemo(
    () => analyses.filter((a) => !isReviewSheet(a.sheetName)),
    [analyses]
  );

  const selectedAnalyses = useMemo(
    () => visibleAnalyses.filter((a) => sheetForms[a.sheetName]?.selected),
    [visibleAnalyses, sheetForms]
  );

  const hasValidPeriods = useMemo(() => {
    if (selectedAnalyses.length === 0) return false;
    for (const sh of selectedAnalyses) {
      const f = sheetForms[sh.sheetName];
      const y = (f?.year ?? '').trim();
      const m = (f?.month ?? '').trim().padStart(2, '0');
      if (!/^\d{4}$/.test(y) || !/^(0[1-9]|1[0-2])$/.test(m)) {
        return false;
      }
    }
    return true;
  }, [selectedAnalyses, sheetForms]);

  const inspectedSheet =
    selectedAnalyses.find((a) => a.sheetName === activeSheet) ??
    selectedAnalyses[0] ??
    visibleAnalyses[0] ??
    null;

  const hasLegacyCuadros = selectedAnalyses.some((s) => s.legacyCuadroRows > 0);
  const cuadroNeedsDecision = hasLegacyCuadros && cuadroDecision === 'unset';
  const hasSelectionFlag =
    options.importMonth || options.importCatalogs || options.importScales || options.importSchema;

  const previewGroupedByArea = useMemo(() => {
    if (!inspectedSheet) return [];
    const map = new Map<string, ExcelPreviewWorker[]>();
    const resolvedCuadroArea =
      cuadroDecision !== 'unset' && cuadroDecision !== 'unclassified'
        ? cuadroDecision
        : 'Sin clasificar';
    for (const w of inspectedSheet.previewWorkers) {
      const isUnclassifiedCuadro =
        w.estamento === 'Cuadros' || (w.esCuadro && w.estamento === 'Sin clasificar');
      const area = isUnclassifiedCuadro
        ? resolvedCuadroArea
        : w.estamento || 'Sin clasificar';
      const arr = map.get(area) ?? [];
      arr.push(w);
      map.set(area, arr);
    }
    return Array.from(map.entries());
  }, [inspectedSheet, cuadroDecision]);

  const validatePeriods = (): boolean => {
    if (selectedAnalyses.length === 0) {
      setError('Seleccione al menos una hoja del libro Excel.');
      return false;
    }
    if (options.importMonth) {
      for (const sh of selectedAnalyses) {
        const f = sheetForms[sh.sheetName];
        const y = (f?.year ?? '').trim();
        const m = (f?.month ?? '').trim().padStart(2, '0');
        if (!/^\d{4}$/.test(y) || !/^(0[1-9]|1[0-2])$/.test(m)) {
          setError(
            `La hoja "${sh.sheetName}" requiere Año (4 dígitos) y Mes (01–12) válidos para importar el mes.`
          );
          return false;
        }
      }
    }
    return true;
  };

  const handleConfirmImport = async () => {
    if (!filePath || !hasSelectionFlag || !validatePeriods()) return;
    if (overrideValidationError) {
      setError(overrideValidationError);
      return;
    }
    if (isAnalysisDirty) {
      setError('Cambió el ajuste manual de columnas. Pulse «Volver a analizar» antes de confirmar.');
      return;
    }
    if (cuadroNeedsDecision) {
      setError('Elija explícitamente qué hacer con las filas de «CUADROS» sin Área en el Paso 4.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const mappings: ImportSheetMapping[] = selectedAnalyses.map((sh) => {
        const f = sheetForms[sh.sheetName];
        const y = f.year.trim() || String(new Date().getFullYear());
        const m = (f.month.trim() || '01').padStart(2, '0');
        const cleanOv: Record<string, string> = {};
        for (const [k, v] of Object.entries(f.columnOverrides ?? {})) {
          if (REMOVED_MAPPING_KEYS.has(k)) continue;
          if (v.trim()) cleanOv[k] = v.trim().toUpperCase();
        }
        return {
          sheetName: sh.sheetName,
          targetPeriod: `${y}-${m}`,
          selected: true,
          replaceExisting: options.strategy === 'replace' || f.replaceExisting,
          columnOverrides: cleanOv,
        };
      });

      const resolvedLegacyArea =
        cuadroDecision !== 'unset' && cuadroDecision !== 'unclassified' ? cuadroDecision : null;

      const finalOptions: ImportExecutionOptions = {
        ...options,
        legacyCuadroArea: resolvedLegacyArea,
        scaleOverrides: scaleChoices,
        expectedFileSha256:
          inspectedSheet?.fileSha256 ?? selectedAnalyses[0]?.fileSha256 ?? null,
      };

      const summaries = await dataAdapter.importExcelWithOptions(filePath, mappings, finalOptions);
      await qc.invalidateQueries();
      const totalWorkers = summaries.reduce((s, x) => s + x.importedWorkers, 0);
      const totalCats = summaries.reduce((s, x) => s + x.catalogsAdded, 0);
      const totalScales = summaries.reduce((s, x) => s + x.scalesUpdated, 0);
      const totalSchema = summaries.reduce((s, x) => s + x.schemaAdded, 0);
      const totalAudit = summaries.reduce((s, x) => s + x.auditItemsCreated, 0);
      const allErrors = summaries.flatMap((x) => x.rowErrors);
      const backupPath = summaries.find((x) => x.backupPath)?.backupPath;

      pushBanner({
        intent: allErrors.length > 0 ? 'warning' : 'success',
        title:
          allErrors.length > 0
            ? `Importación completada con ${allErrors.length} aviso(s) de fila`
            : 'Importación Excel ejecutada correctamente',
        body:
          `${totalWorkers} trabajadores · ${totalCats} catálogos · ${totalScales} escalas · ${totalSchema} columnas · ${totalAudit} avisos auditoría.` +
          (backupPath ? ` Respaldo: ${backupPath}.` : '') +
          (allErrors.length > 0 ? ` Primer aviso: ${allErrors[0]}` : ''),
      });
      onCompleted?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error ejecutando la importación.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && !busy && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody className={styles.body}>
          <DialogTitle>Asistente de importación Excel (.xlsx)</DialogTitle>
          <DialogContent className={styles.content}>
            <div className={styles.stepper}>
              {STEPS.map((s) => (
                <button
                  key={s.num}
                  type="button"
                  className={`${styles.stepBtn} ${step === s.num ? styles.stepBtnActive : ''}`}
                  aria-current={step === s.num ? 'step' : undefined}
                  disabled={
                    (visibleAnalyses.length === 0 && s.num > 1) ||
                    (isAnalysisDirty && s.num > 1) ||
                    (Boolean(overrideValidationError) && s.num > 1) ||
                    (cuadroNeedsDecision && s.num === 5)
                  }
                  onClick={() => setStep(s.num)}
                >
                  <span>{s.label}</span>
                </button>
              ))}
            </div>

            {error && (
              <MessageBar intent="error" layout="multiline">
                <MessageBarBody>{error}</MessageBarBody>
              </MessageBar>
            )}

            {overrideValidationError && (
              <MessageBar intent="error" layout="multiline">
                <MessageBarBody>{overrideValidationError}</MessageBarBody>
              </MessageBar>
            )}

            {isAnalysisDirty && filePath && (
              <MessageBar intent="warning" layout="multiline">
                <MessageBarBody>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <span>
                      Cambió la letra de alguna columna manual. Pulse «Volver a analizar» antes de avanzar. (Cambiar solo Año o Mes no requiere reanalizar).
                    </span>
                    <Button
                      size="small"
                      appearance="primary"
                      icon={<ArrowSyncRegular />}
                      disabled={busy || Boolean(overrideValidationError)}
                      onClick={handleReanalyze}
                    >
                      Volver a analizar
                    </Button>
                  </div>
                </MessageBarBody>
              </MessageBar>
            )}

            {/* PASO 1: Archivo, columnas y separadores */}
            {step === 1 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <Button
                    appearance="primary"
                    icon={<DocumentTableRegular />}
                    onClick={handlePickFile}
                    disabled={busy}
                  >
                    {IS_TAURI_RUNTIME
                      ? 'Seleccionar archivo Excel (.xlsx)…'
                      : 'Cargar archivo de ejemplo (.xlsx)'}
                  </Button>
                  {filePath && (
                    <Button
                      appearance={isAnalysisDirty ? 'primary' : 'outline'}
                      icon={<ArrowSyncRegular />}
                      onClick={handleReanalyze}
                      disabled={busy || Boolean(overrideValidationError)}
                    >
                      Volver a analizar
                    </Button>
                  )}
                  {filePath && (
                    <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
                      {filePath}
                    </Text>
                  )}
                </div>

                {visibleAnalyses.length === 0 ? (
                  <Card style={{ padding: '28px', textAlign: 'center' }}>
                    <Text size={400} weight="semibold" style={{ display: 'block' }}>
                      {analyses.length === 0
                        ? 'Seleccione un archivo Excel (.xlsx) para empezar'
                        : 'Este archivo no trae hojas para importar'}
                    </Text>
                    <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                      {analyses.length === 0
                        ? 'Revisaremos las áreas, las plazas vacantes, el total escrito en el archivo y las escalas salariales antes de guardar cualquier dato.'
                        : 'La única hoja encontrada es «Revisar», que es de trabajo interno y no se importa. Seleccione otro archivo.'}
                    </Text>
                    {analyses.length === 0 && (
                      <Text
                        size={100}
                        style={{
                          color: tokens.colorNeutralForeground3,
                          display: 'block',
                          marginTop: '8px',
                        }}
                      >
                        Límites admitidos: hasta 25 MB, 20.000 filas por hoja, 100 columnas y 20 hojas.
                      </Text>
                    )}
                  </Card>
                ) : (
                  visibleAnalyses.map((sh) => {
                    const form = sheetForms[sh.sheetName];
                    const diffMoney = sh.reconciliationDiffCents;
                    const detailOpen = Boolean(showAdvancedMapping[sh.sheetName]);
                    const covered = Math.max(0, sh.estimatedWorkers - sh.vacantCount);
                    const groupedWarnings = groupRowWarnings(sh.rowErrors);
                    const detectedLetter = (key: string) =>
                      sh.detectedColumns.find((dc) => dc.mappedKey === key)?.letter ??
                      (key === 'total_calculado'
                        ? sh.detectedColumns.find((dc) => dc.mappedKey === 'excel_total')?.letter
                        : undefined);
                    const overrideField = (ov: { key: string; label: string }) => (
                      <Field key={ov.key} label={ov.label} size="small" style={{ minWidth: 0 }}>
                        <Input
                          size="small"
                          className="mono-num"
                          aria-label={`${ov.label}: letra de la columna en el Excel`}
                          style={{ width: '100%', minWidth: 0 }}
                          placeholder={detectedLetter(ov.key) ?? 'Letra'}
                          value={form?.columnOverrides?.[ov.key] ?? ''}
                          onChange={(_, d) =>
                            setSheetForms((prev) => ({
                              ...prev,
                              [sh.sheetName]: {
                                ...prev[sh.sheetName],
                                columnOverrides: {
                                  ...prev[sh.sheetName].columnOverrides,
                                  [ov.key]: d.value.trim().toUpperCase(),
                                },
                              },
                            }))
                          }
                        />
                      </Field>
                    );
                    return (
                      <Card key={sh.sheetName} style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <Checkbox
                            checked={Boolean(form?.selected)}
                            label={`Hoja "${sh.sheetName}"`}
                            onChange={(_, d) =>
                              setSheetForms((prev) => ({
                                ...prev,
                                [sh.sheetName]: { ...prev[sh.sheetName], selected: Boolean(d.checked) },
                              }))
                            }
                          />
                          <div style={{ display: 'flex', gap: '8px', alignItems: 'end' }}>
                            <Field label="Año" size="small" style={{ width: '84px' }}>
                              <Input
                                size="small"
                                className="mono-num"
                                value={form?.year ?? ''}
                                onChange={(_, d) =>
                                  setSheetForms((prev) => ({
                                    ...prev,
                                    [sh.sheetName]: { ...prev[sh.sheetName], year: d.value },
                                  }))
                                }
                              />
                            </Field>
                            <Field label="Mes (01–12)" size="small" style={{ width: '92px' }}>
                              <Input
                                size="small"
                                className="mono-num"
                                value={form?.month ?? ''}
                                onChange={(_, d) =>
                                  setSheetForms((prev) => ({
                                    ...prev,
                                    [sh.sheetName]: { ...prev[sh.sheetName], month: d.value },
                                  }))
                                }
                              />
                            </Field>
                          </div>
                        </div>

                        <Text size={300}>
                          Se encontraron <strong>{sh.estimatedWorkers} filas</strong>:{' '}
                          {covered} plazas cubiertas, {sh.vacantCount} vacantes
                          {sh.cuadrosCount > 0 ? ` y ${sh.cuadrosCount} dirigentes` : ''}.
                          {sh.separatorsSkipped > 0
                            ? ` Los ${sh.separatorsSkipped} encabezados de área no se importan como trabajadores.`
                            : ''}
                          {sh.auditWarnings > 0
                            ? ` Quedan ${sh.auditWarnings} aviso(s) para revisar después de importar.`
                            : ''}
                        </Text>

                        <Text size={200} className="mono-num" style={{ color: tokens.colorNeutralForeground2 }}>
                          Suma calculada: {formatCubanCents(sh.totalCalculatedCents, true)} · Total
                          escrito en el archivo: {formatCubanCents(sh.totalExcelCents, true)}
                        </Text>
                        {diffMoney === 0 ? (
                          <Text size={200} style={{ color: tokens.colorPaletteGreenForeground1 }}>
                            El total del archivo coincide con la suma calculada.
                          </Text>
                        ) : (
                          <MessageBar intent="warning" layout="multiline">
                            <MessageBarBody>
                              La suma calculada es{' '}
                              <strong>{formatCubanCents(Math.abs(diffMoney), true)}</strong>{' '}
                              {diffMoney > 0 ? 'mayor' : 'menor'} que el total escrito en el
                              archivo. Suele ser un redondeo o una fórmula distinta en el
                              archivo. Puede continuar; la diferencia quedará señalada para
                              revisar.
                            </MessageBarBody>
                          </MessageBar>
                        )}

                        {groupedWarnings.length > 0 && (
                          <MessageBar intent="warning" layout="multiline">
                            <MessageBarBody>
                              <MessageBarTitle>
                                Avisos de lectura ({sh.rowErrors.length}), agrupados por tipo
                              </MessageBarTitle>
                              {groupedWarnings.map((g) => (
                                <div key={g.label}>
                                  · {g.label} — {g.count} {g.count === 1 ? 'fila' : 'filas'}
                                  {formatWarningRows(g.rows)}
                                </div>
                              ))}
                            </MessageBarBody>
                          </MessageBar>
                        )}

                        <div>
                          <Button
                            size="small"
                            appearance="subtle"
                            icon={detailOpen ? <ChevronDownRegular /> : <ChevronRightRegular />}
                            onClick={() =>
                              setShowAdvancedMapping((p) => ({
                                ...p,
                                [sh.sheetName]: !p[sh.sheetName],
                              }))
                            }
                          >
                            {detailOpen ? 'Ocultar detalle de columnas' : 'Ver detalle de columnas'}
                          </Button>
                        </div>

                        {detailOpen && (
                          <div
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '10px',
                              padding: '10px',
                              borderRadius: '6px',
                              backgroundColor: tokens.colorNeutralBackground2,
                              border: `1px solid ${tokens.colorNeutralStroke2}`,
                            }}
                          >
                            <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
                              Estas son las columnas encontradas en el archivo. Solo escriba otra
                              letra si su archivo trae las columnas en otro orden; si lo deja
                              vacío se usa la columna detectada, que se muestra como guía en
                              cada campo.
                            </Text>
                            {sh.detectedSeparators.length > 0 && (
                              <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                                Encabezados de área detectados (no se importan como
                                trabajadores): {sh.detectedSeparators.join(', ')}
                              </Text>
                            )}
                            {sh.detectedColumns.length > 0 && (
                              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                {sh.detectedColumns.map((dc) => (
                                  <Badge key={`${dc.letter}-${dc.index}`} appearance="outline">
                                    {dc.letter}: {dc.headerText || '—'}
                                    {dc.mappedKey && !REMOVED_MAPPING_KEYS.has(dc.mappedKey)
                                      ? ` → ${friendlyFieldLabel(dc.mappedKey)}`
                                      : ''}
                                    {dc.inferredType ? ` (${friendlyTypeLabel(dc.inferredType)})` : ''}
                                  </Badge>
                                ))}
                              </div>
                            )}
                            <Text size={100} weight="semibold">
                              Columnas principales
                            </Text>
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fill, minmax(135px, 1fr))',
                                gap: '8px',
                              }}
                            >
                              {QUICK_OVERRIDE_KEYS.map(overrideField)}
                            </div>
                            <Text size={100} weight="semibold">
                              Otras columnas
                            </Text>
                            <div
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fill, minmax(135px, 1fr))',
                                gap: '8px',
                              }}
                            >
                              {advancedOverrideFields.map(overrideField)}
                            </div>
                          </div>
                        )}
                      </Card>
                    );
                  })
                )}
              </div>
            )}

            {/* PASO 2: Diferencias frente a BD y catálogos nuevos */}
            {step === 2 && inspectedSheet && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {selectedAnalyses.length > 1 && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {selectedAnalyses.map((s) => (
                      <Button
                        key={s.sheetName}
                        size="small"
                        appearance={inspectedSheet.sheetName === s.sheetName ? 'primary' : 'outline'}
                        onClick={() => setActiveSheet(s.sheetName)}
                      >
                        {s.sheetName}
                      </Button>
                    ))}
                  </div>
                )}

                {inspectedSheet.diffVsDb?.existingClosed && (
                  <MessageBar intent="error" layout="multiline">
                    <MessageBarBody>
                      <MessageBarTitle>Mes cerrado</MessageBarTitle>
                      El mes {inspectedSheet.diffVsDb.existingMonthLabel} ({inspectedSheet.diffVsDb.period}) está cerrado. Debe reabrirlo en la sección Meses o desmarcar la importación de la plantilla en el Paso 3.
                    </MessageBarBody>
                  </MessageBar>
                )}

                {inspectedSheet.diffVsDb ? (
                  <>
                    <div className={styles.kpiRow}>
                      <div className={styles.kpiBox}>
                        <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Nuevos en Excel</Text>
                        <Text size={500} weight="semibold" style={{ display: 'block', color: tokens.colorPaletteGreenForeground1 }}>
                          +{inspectedSheet.diffVsDb.newWorkersCount}
                        </Text>
                      </div>
                      <div className={styles.kpiBox}>
                        <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Con cambios</Text>
                        <Text size={500} weight="semibold" style={{ display: 'block', color: tokens.colorPaletteMarigoldForeground1 }}>
                          {inspectedSheet.diffVsDb.updatedWorkersCount}
                        </Text>
                      </div>
                      <div className={styles.kpiBox}>
                        <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Sin cambios</Text>
                        <Text size={500} weight="semibold" style={{ display: 'block' }}>
                          {inspectedSheet.diffVsDb.unchangedWorkersCount}
                        </Text>
                      </div>
                      <div className={styles.kpiBox}>
                        <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Solo en registro actual</Text>
                        <Text size={500} weight="semibold" style={{ display: 'block', color: tokens.colorPaletteRedForeground1 }}>
                          {inspectedSheet.diffVsDb.removedWorkersCount}
                        </Text>
                      </div>
                    </div>

                    <Card style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <Text weight="semibold" size={300}>
                        Valores nuevos detectados para Catálogos
                      </Text>
                      <Text size={200}>
                        Áreas nuevas: {inspectedSheet.diffVsDb.newAreas.length > 0 ? inspectedSheet.diffVsDb.newAreas.join(', ') : 'Ninguna'}
                      </Text>
                      <Text size={200}>
                        Cargos nuevos: {inspectedSheet.diffVsDb.newCargos.length > 0 ? inspectedSheet.diffVsDb.newCargos.join(', ') : 'Ninguno'}
                      </Text>
                      <Text size={200}>
                        Grupos nuevos: {inspectedSheet.diffVsDb.newGrupos.length > 0 ? inspectedSheet.diffVsDb.newGrupos.join(', ') : 'Ninguno'}
                      </Text>
                      <Text size={200}>
                        Categorías nuevas: {inspectedSheet.diffVsDb.newCategorias.length > 0 ? inspectedSheet.diffVsDb.newCategorias.join(', ') : 'Ninguna'}
                      </Text>
                    </Card>

                    {inspectedSheet.scaleDiffs && inspectedSheet.scaleDiffs.length > 0 && (
                      <Card style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <Text weight="semibold" size={300}>
                          Escalas salariales detectadas
                        </Text>
                        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                          Si un grupo tiene más de un salario distinto en el archivo, elija cuál debe quedar como escala oficial:
                        </Text>
                        {inspectedSheet.scaleDiffs.map((sd) => {
                          const valueOptions =
                            sd.valueCounts && sd.valueCounts.length > 0
                              ? sd.valueCounts
                              : sd.conflictValuesCents.map((c) => ({ cents: c, count: 0 }));
                          const hasConflicts = valueOptions.length > 1;
                          const chosenCents = scaleChoices[sd.grupo] ?? sd.detectedCents;
                          const changed = sd.currentCents !== chosenCents;
                          return (
                            <div
                              key={sd.grupo}
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '6px',
                                fontSize: '12px',
                                borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
                                padding: '6px 0',
                              }}
                            >
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  gap: '8px',
                                  flexWrap: 'wrap',
                                }}
                              >
                                <span>
                                  <strong>Grupo {sd.grupo}</strong> ({sd.workerCount} plazas)
                                </span>
                                <span className="mono-num">
                                  Actual: {sd.currentCents != null ? formatCubanCents(sd.currentCents, true) : 'Nuevo'} → Seleccionado:{' '}
                                  {formatCubanCents(chosenCents, true)}
                                </span>
                                <div style={{ display: 'flex', gap: '4px' }}>
                                  {changed && <Badge size="small" color="warning">Cambio</Badge>}
                                  {hasConflicts && (
                                    <Badge size="small" color="important">
                                      {valueOptions.length} valores distintos
                                    </Badge>
                                  )}
                                </div>
                              </div>
                              {hasConflicts && (
                                <RadioGroup
                                  layout="horizontal"
                                  value={String(chosenCents)}
                                  onChange={(_, d) =>
                                    setScaleChoices((prev) => ({
                                      ...prev,
                                      [sd.grupo]: Number(d.value),
                                    }))
                                  }
                                >
                                  {valueOptions.map((vc) => (
                                    <Radio
                                      key={vc.cents}
                                      value={String(vc.cents)}
                                      label={`${formatCubanCents(vc.cents, true)} (${vc.count > 0 ? `${vc.count} trabajadores` : 'detectado'})`}
                                    />
                                  ))}
                                </RadioGroup>
                              )}
                            </div>
                          );
                        })}
                      </Card>
                    )}

                    {inspectedSheet.diffVsDb.sampleDiffs.length > 0 && (
                      <Card style={{ padding: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <Text weight="semibold" size={300}>
                          Muestra de diferencias detectadas
                        </Text>
                        {inspectedSheet.diffVsDb.sampleDiffs.map((line, i) => (
                          <Text key={i} size={200} className="mono-num">
                            · {line}
                          </Text>
                        ))}
                      </Card>
                    )}
                  </>
                ) : (
                  <MessageBar intent="info">
                    <MessageBarBody>
                      No hay registros previos comparables para esta hoja; todas las filas detectadas ingresarán como nuevas.
                    </MessageBarBody>
                  </MessageBar>
                )}
              </div>
            )}

            {/* PASO 3: Selección independiente de qué importar */}
            {step === 3 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <Text size={300} style={{ color: tokens.colorNeutralForeground2 }}>
                  Seleccione qué componentes desea importar. Puede actualizar únicamente Catálogos, Escalas o Esquema sin modificar la plantilla mensual.
                </Text>
                <div className={styles.optionGrid}>
                  <Card className={styles.optionCard}>
                    <Checkbox
                      checked={options.importMonth}
                      label={<Text weight="semibold">Plantilla de trabajadores del mes</Text>}
                      onChange={(_, d) => setOptions((o) => ({ ...o, importMonth: Boolean(d.checked) }))}
                    />
                    <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                      Importa personas, plazas vacantes, situación laboral, salarios y asigna ID de tarjeta consecutivo del año.
                    </Text>
                  </Card>

                  <Card className={styles.optionCard}>
                    <Checkbox
                      checked={options.importCatalogs}
                      label={<Text weight="semibold">Catálogos (áreas, cargos, categorías y escala salarial)</Text>}
                      onChange={(_, d) => setOptions((o) => ({ ...o, importCatalogs: Boolean(d.checked) }))}
                    />
                    <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                      Incorpora los valores nuevos encontrados en el libro sin duplicar ni crear «Cuadros» como Área.
                    </Text>
                  </Card>

                  <Card className={styles.optionCard}>
                    <Checkbox
                      checked={options.importScales}
                      label={<Text weight="semibold">Importes por escala salarial</Text>}
                      onChange={(_, d) => setOptions((o) => ({ ...o, importScales: Boolean(d.checked) }))}
                    />
                    <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                      Actualiza o inserta el salario escala base (CUP) según la moda estadística detectada para cada grupo romano.
                    </Text>
                  </Card>

                  <Card className={styles.optionCard}>
                    <Checkbox
                      checked={options.importSchema}
                      label={<Text weight="semibold">Esquema de columnas adicionales</Text>}
                      onChange={(_, d) => setOptions((o) => ({ ...o, importSchema: Boolean(d.checked) }))}
                    />
                    <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                      Registra columnas monetarias o de datos detectadas (con tipo inferido, omitiendo columna AA) que aún no existan en el esquema.
                    </Text>
                  </Card>
                </div>
                {!hasSelectionFlag && (
                  <MessageBar intent="warning">
                    <MessageBarBody>Marque al menos un elemento para continuar.</MessageBarBody>
                  </MessageBar>
                )}
              </div>
            )}

            {/* PASO 4: Estrategia fusionar / reemplazar + área de Cuadros heredados */}
            {step === 4 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <Card style={{ padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <Text weight="semibold" size={400}>
                    Cómo aplicar los cambios al mes
                  </Text>
                  <RadioGroup
                    value={options.strategy}
                    onChange={(_, d) =>
                      setOptions((o) => ({ ...o, strategy: d.value as 'merge' | 'replace' }))
                    }
                  >
                    <Radio
                      value="merge"
                      label="Combinar (Recomendado): conserva los registros existentes que no aparecen en el archivo, actualiza coincidencias sin duplicar vacantes y mantiene las revisiones ya resueltas."
                    />
                    <Radio
                      value="replace"
                      label="Reemplazar mes completo: guarda una copia de seguridad antes y sustituye todos los trabajadores del mes elegido."
                    />
                  </RadioGroup>
                </Card>

                {hasLegacyCuadros && (
                  <Card
                    style={{
                      padding: '14px',
                      borderColor: tokens.colorPaletteMarigoldBorder1,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <WarningRegular style={{ color: tokens.colorPaletteMarigoldForeground1 }} />
                      <Text weight="semibold" size={400}>
                        Decisión explícita requerida para el bloque «CUADROS» heredado
                      </Text>
                    </div>
                    <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
                      En el nuevo modelo, «Cuadro» es un indicador Sí/No y cada dirigente conserva su Área real. Decida si asignar estas filas a un Área específica o mantenerlas en «Sin clasificar» para asignarlas después (todas quedarán con Es Cuadro = Sí):
                    </Text>
                    <Field label="Destino para dirigentes del bloque «CUADROS» *" style={{ maxWidth: '360px' }}>
                      <Dropdown
                        placeholder="Seleccione una decisión…"
                        value={
                          cuadroDecision === 'unset'
                            ? ''
                            : cuadroDecision === 'unclassified'
                              ? 'Mantener en «Sin clasificar»'
                              : cuadroDecision
                        }
                        selectedOptions={cuadroDecision === 'unset' ? [] : [cuadroDecision]}
                        onOptionSelect={(_, d) => {
                          if (d.optionValue) setCuadroDecision(d.optionValue);
                        }}
                      >
                        <Option value="unclassified">
                          Mantener en «Sin clasificar» (decisión explícita)
                        </Option>
                        {areas.map((a) => (
                          <Option key={a} value={a}>
                            {a}
                          </Option>
                        ))}
                      </Dropdown>
                    </Field>
                    {cuadroNeedsDecision && (
                      <MessageBar intent="warning">
                        <MessageBarBody>
                          Debe elegir explícitamente un Área real o confirmar «Mantener en Sin clasificar» antes de continuar.
                        </MessageBarBody>
                      </MessageBar>
                    )}
                  </Card>
                )}
              </div>
            )}

            {/* PASO 5: Vista previa final agrupada por Área y confirmar */}
            {step === 5 && inspectedSheet && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <MessageBar intent="info">
                  <MessageBarBody>
                    Antes de aplicar los cambios se guardará una copia de seguridad automática de todos sus datos. Hojas:{' '}
                    <strong>{selectedAnalyses.map((s) => s.sheetName).join(', ')}</strong> · Modo:{' '}
                    <strong>{options.strategy === 'replace' ? 'Reemplazar mes' : 'Combinar'}</strong>.
                  </MessageBarBody>
                </MessageBar>

                {selectedAnalyses.some((s) => s.rowErrors.length > 0) && (
                  <MessageBar intent="warning" layout="multiline">
                    <MessageBarBody>
                      <MessageBarTitle>Avisos de lectura, agrupados por tipo</MessageBarTitle>
                      {selectedAnalyses.flatMap((sheet) =>
                        groupRowWarnings(sheet.rowErrors).map((g) => (
                          <div key={`${sheet.sheetName}-${g.label}`}>
                            · {selectedAnalyses.length > 1 ? `${sheet.sheetName}: ` : ''}
                            {g.label} — {g.count} {g.count === 1 ? 'fila' : 'filas'}
                            {formatWarningRows(g.rows)}
                          </div>
                        ))
                      )}
                    </MessageBarBody>
                  </MessageBar>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {previewGroupedByArea.map(([areaName, list]) => {
                    const isCollapsed = Boolean(collapsedAreas[areaName]);
                    return (
                      <div
                        key={areaName}
                        style={{
                          border: `1px solid ${tokens.colorNeutralStroke2}`,
                          borderRadius: '6px',
                          overflow: 'hidden',
                        }}
                      >
                        <button
                          type="button"
                          className={styles.areaGroupHeader}
                          aria-expanded={!isCollapsed}
                          style={{ width: '100%', border: 'none', font: 'inherit', textAlign: 'left' }}
                          onClick={() =>
                            setCollapsedAreas((p) => ({ ...p, [areaName]: !p[areaName] }))
                          }
                        >
                          <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            {isCollapsed ? <ChevronRightRegular /> : <ChevronDownRegular />}
                            <span>{areaName}</span>
                          </span>
                          <span style={{ color: tokens.colorNeutralForeground3 }}>
                            {list.length} fila(s) en vista previa
                          </span>
                        </button>
                        {!isCollapsed &&
                          list.slice(0, 25).map((w) => (
                            <div
                              key={`${w.rowNumber}-${w.ci}-${w.nombre}`}
                              className={styles.previewRow}
                              style={{ opacity: w.plazaOcupada ? 1 : 0.65 }}
                            >
                              <span className="mono-num">
                                {w.idTarjeta ? `#${w.idTarjeta}` : '—'}
                              </span>
                              <span style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden' }}>
                                <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {w.plazaOcupada ? w.nombre : 'Vacante'}
                                </span>
                                {w.esCuadro && <Badge size="small" color="brand">Cuadro</Badge>}
                                {!w.plazaOcupada && <Badge size="small" color="subtle">Vacante</Badge>}
                                {w.enMision && <Badge size="small" color="informative">Misión</Badge>}
                                {/^cert(\.|ificado) médico$/i.test(w.vinculo.trim()) && (
                                  <Badge size="small" color="warning">Cert. Méd.</Badge>
                                )}
                                {/^lic(\.|encia de) maternidad$/i.test(w.vinculo.trim()) && (
                                  <Badge size="small" color="important">Maternidad</Badge>
                                )}
                              </span>
                              <span className="mono-num">{w.ci || '—'}</span>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {w.cargo}
                              </span>
                              <span className="mono-num" style={{ textAlign: 'right' }}>
                                {formatCubanCents(w.calculatedTotalCents, true)}
                              </span>
                            </div>
                          ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </DialogContent>
          <DialogActions style={{ justifyContent: 'space-between', paddingTop: '8px' }}>
            <div style={{ display: 'flex', gap: '8px' }}>
              <Button appearance="secondary" onClick={onClose} disabled={busy}>
                Cancelar
              </Button>
              {busy && IS_TAURI_RUNTIME && (
                <Button appearance="outline" onClick={handleCancelOperation}>
                  Detener operación
                </Button>
              )}
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              {step > 1 && (
                <Button
                  appearance="outline"
                  icon={<ArrowLeftRegular />}
                  disabled={busy}
                  onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4 | 5) : s))}
                >
                  Anterior
                </Button>
              )}
              {step < 5 ? (
                <Button
                  appearance="primary"
                  icon={<ArrowRightRegular />}
                  iconPosition="after"
                  disabled={
                    busy ||
                    visibleAnalyses.length === 0 ||
                    isAnalysisDirty ||
                    Boolean(overrideValidationError) ||
                    (step === 1 && (!hasValidPeriods || selectedAnalyses.length === 0)) ||
                    (step === 3 && !hasSelectionFlag) ||
                    (step === 4 && cuadroNeedsDecision)
                  }
                  onClick={() => {
                    setError(null);
                    if (isAnalysisDirty) {
                      setError('Pulse «Volver a analizar» antes de continuar.');
                      return;
                    }
                    if (step === 1) {
                      if (selectedAnalyses.length === 0) {
                        setError('Marque al menos una hoja para continuar.');
                        return;
                      }
                      if (!validatePeriods()) return;
                    }
                    if (step === 3 && !validatePeriods()) return;
                    if (step === 4 && cuadroNeedsDecision) {
                      setError('Elija explícitamente qué hacer con las filas de «CUADROS».');
                      return;
                    }
                    setStep((s) => (s < 5 ? ((s + 1) as 1 | 2 | 3 | 4 | 5) : s));
                  }}
                >
                  Siguiente
                </Button>
              ) : (
                <Button
                  appearance="primary"
                  icon={<CheckmarkCircleRegular />}
                  disabled={
                    busy ||
                    !hasSelectionFlag ||
                    selectedAnalyses.length === 0 ||
                    isAnalysisDirty ||
                    Boolean(overrideValidationError) ||
                    cuadroNeedsDecision
                  }
                  onClick={handleConfirmImport}
                >
                  {busy ? 'Importando con respaldo…' : 'Confirmar importación'}
                </Button>
              )}
            </div>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
