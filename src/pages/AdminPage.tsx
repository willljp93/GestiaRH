import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DataTable, type DataColumnDef, type DataTableColumnMeta } from '../components/DataTable/DataTable';
import { SegmentedControl } from '../components/SegmentedControl';
import { AvatarCropModal } from '../components/AvatarCropModal';
import { ExcelImportWizardModal } from '../components/ExcelImportWizardModal';
import { normalizeGrupoLabel, ROMAN_GROUPS_1_TO_32, romanToInt } from '../utils/roman';
import {
  Avatar,
  Badge,
  Button,
  Combobox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Divider,
  Dropdown,
  Field,
  Input,
  makeStyles,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  Option,
  Switch,
  Text,
  tokens,
  Tooltip,
} from '@fluentui/react-components';
import {
  AddRegular,
  ArrowDownloadRegular,
  ArrowUploadRegular,
  BoardRegular,
  BookOpenRegular,
  CameraRegular,
  DatabaseRegular,
  DeleteRegular,
  EditRegular,
  KeyResetRegular,
  LockClosedRegular,
  PeopleRegular,
  ShieldCheckmarkRegular,
  ShieldRegular,
  WarningRegular,
} from '@fluentui/react-icons';
import { dataAdapter, IS_TAURI_RUNTIME } from '../api/adapter';
import {
  qk,
  useApprovedOverviewQuery,
  useAuthAuditQuery,
  useBackupsQuery,
  useCatalogsQuery,
  useCreateBackupMutation,
  useDeleteCatalogMutation,
  useMonthsQuery,
  useSalaryScalesQuery,
  useSaveApprovedPositionMutation,
  useSaveCatalogMutation,
  useSaveScaleMutation,
  useSaveSchemaMutation,
  useSaveUserMutation,
  useSchemaQuery,
  useUsersQuery,
} from '../api/hooks';
import type {
  AdminUserSaveInput,
  ApprovedPosition,
  CatalogItem,
  CatalogUsage,
  ExportScope,
  FieldType,
  SchemaColumn,
  UserAccount,
} from '../api/types';
import { useAppStore } from '../store/useAppStore';
import {
  formatCubanCents,
  formatDateTimeLocale,
  formatIntegerLocale,
  parseCubanMoneyToCents,
} from '../utils/format';

const useStyles = makeStyles({
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden',
  },
  groupsBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    flexWrap: 'wrap',
    flexShrink: 0,
    width: '100%',
  },
  groupsDivider: {
    width: '1px',
    alignSelf: 'stretch',
    backgroundColor: tokens.colorNeutralStroke2,
  },
  twoCols: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
    gap: '14px',
  },
  plainSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    minWidth: 0,
  },
  dangerBlock: {
    borderLeft: `3px solid ${tokens.colorPaletteRedBorder2}`,
    paddingLeft: '12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    alignItems: 'flex-start',
  },
});

const SECTIONS = [
  { key: 'catalogos', group: 'Datos', label: 'Catálogos', icon: <BookOpenRegular fontSize={18} />, desc: 'Áreas, categorías, escala salarial (grupos 1 al 32), situación laboral y cargos.' },
  { key: 'esquema', group: 'Datos', label: 'Esquema fijo', desc: 'Columnas de la plantilla. Solo ID, Nombre y CI tienen candado; las demás se pueden editar y eliminar.', icon: <BoardRegular fontSize={18} /> },
  { key: 'plazas', group: 'Datos', label: 'Plazas aprobadas', desc: 'Plazas autorizadas por Área y Cargo, comparadas con las cubiertas y las vacantes.', icon: <PeopleRegular fontSize={18} /> },
  { key: 'usuarios', group: 'Aplicación', label: 'Usuarios', desc: 'Cuentas de Administrador y Solo lectura, fotos, cambio de clave y registro de entradas.', icon: <PeopleRegular fontSize={18} /> },
  { key: 'excel', group: 'Aplicación', label: 'Importar / Exportar', desc: 'Traer datos desde Excel con ayuda paso a paso y guardar libros Excel.', icon: <DatabaseRegular fontSize={18} /> },
  { key: 'respaldos', group: 'Aplicación', label: 'Respaldos', desc: 'Copias de seguridad y restauración.', icon: <ShieldCheckmarkRegular fontSize={18} /> },
  { key: 'peligro', group: 'Aplicación', label: 'Zona peligrosa', desc: 'Acciones que borran datos. Piden confirmación escrita y su contraseña.', icon: <WarningRegular fontSize={18} /> },
] as const;

const CATALOG_LABELS: Record<CatalogItem['catalogKey'], string> = {
  estamentos: 'Áreas',
  categorias: 'Categorías',
  grupos: 'Escala salarial',
  vinculos: 'Situación laboral',
  cargos: 'Cargos',
};

const FIELD_TYPES: Array<{ value: FieldType; label: string }> = [
  { value: 'money', label: 'Dinero (pesos)' },
  { value: 'text', label: 'Texto' },
  { value: 'integer', label: 'Número entero' },
  { value: 'ci11', label: 'Carné de identidad (11 dígitos)' },
  { value: 'catalog', label: 'Lista de opciones' },
  { value: 'boolean', label: 'Sí / No' },
  { value: 'date', label: 'Fecha' },
  { value: 'decimal_percent', label: 'Número decimal / porcentaje' },
  { value: 'long_text', label: 'Texto largo' },
  { value: 'calculated', label: 'Se calcula solo' },
];

/** Nombre llano del tipo de columna; nunca se muestra el código interno. */
function fieldTypeLabel(value: string): string {
  return FIELD_TYPES.find((t) => t.value === value)?.label ?? 'Texto';
}

/** Tipos que se pueden crear desde «Agregar columna» (nombre llano -> tipo). */
const NEW_COLUMN_TYPES: Array<{ value: FieldType; label: string; hint: string }> = [
  { value: 'money', label: 'Importe (dinero)', hint: 'Se escribe en pesos y puede sumar al Total a cobrar.' },
  { value: 'integer', label: 'Número entero', hint: 'Solo números sin decimales, como días o cantidades.' },
  { value: 'text', label: 'Texto', hint: 'Texto libre corto.' },
  { value: 'boolean', label: 'Sí / No', hint: 'Una marca de sí o no.' },
];

/** Clave interna segura y única a partir del nombre visible. */
function makeSchemaKey(label: string, existing: SchemaColumn[]): string {
  const base =
    label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'columna';
  const taken = new Set(existing.map((c) => c.key));
  const reserved = new Set([
    'id', 'month_id', 'row_order', 'id_tarjeta', 'nombre', 'categoria', 'grupo', 'ci',
    'cargo', 'estamento', 'vinculo', 'plaza_ocupada', 'en_mision', 'es_cuadro',
    'total_calculado', 'plaza', 'certificado_medico', 'licencia_maternidad',
  ]);
  let key = /^[a-z]/.test(base) ? base : `col_${base}`;
  if (!taken.has(key) && !reserved.has(key)) return key;
  for (let i = 2; ; i += 1) {
    const candidate = `${key}_${i}`;
    if (!taken.has(candidate) && !reserved.has(candidate)) return candidate;
  }
}

/** Solo ID, Nombre y CI tienen candado; el resto se edita y se elimina. */
const LOCKED_SCHEMA_KEYS = new Set(['id_tarjeta', 'nombre', 'ci']);
function isSchemaLocked(col: Pick<SchemaColumn, 'key'>): boolean {
  return LOCKED_SCHEMA_KEYS.has(col.key);
}

/** Tamaño llano de una copia de seguridad. */
function formatBackupSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'tamaño no disponible';
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString('es-ES', { maximumFractionDigits: 1 })} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString('es-ES', { maximumFractionDigits: 1 })} MB`;
}

export function AdminPage() {
  const styles = useStyles();
  const qc = useQueryClient();
  const { adminSection, setAdminSection, activeMonthId, pushBanner, backupPrefs, setBackupPrefs } = useAppStore();
  const bp = backupPrefs ?? { autoOnOpen: true, intervalHours: 4, keepCount: 10 };

  const { data: catalogs = [] } = useCatalogsQuery();
  const { data: scales = [] } = useSalaryScalesQuery();
  const { data: schema = [] } = useSchemaQuery();
  const { data: users = [] } = useUsersQuery();
  const { data: months = [] } = useMonthsQuery();
  const { data: backups = [] } = useBackupsQuery();
  const { data: authAudit = [] } = useAuthAuditQuery(
    IS_TAURI_RUNTIME && adminSection === 'usuarios'
  );

  const saveCatalog = useSaveCatalogMutation();
  const deleteCatalog = useDeleteCatalogMutation();
  const createBackup = useCreateBackupMutation();
  const saveScale = useSaveScaleMutation();
  const saveSchema = useSaveSchemaMutation();
  const saveUser = useSaveUserMutation();

  // --- Catálogos y Plazas aprobadas ---
  const [catFilter, setCatFilter] = useState<CatalogItem['catalogKey']>('estamentos');
  const [catModal, setCatModal] = useState<CatalogItem | null>(null);
  const [deleteCatTarget, setDeleteCatTarget] = useState<CatalogItem | null>(null);
  const [deleteCatUsage, setDeleteCatUsage] = useState<CatalogUsage | null>(null);
  const [deleteCatLoading, setDeleteCatLoading] = useState(false);
  const [approvedYear, setApprovedYear] = useState<number>(() => {
    const activeP = months.find((m) => m.monthId === activeMonthId)?.period;
    const parsed = activeP ? Number.parseInt(activeP.slice(0, 4), 10) : NaN;
    return Number.isFinite(parsed) ? parsed : new Date().getFullYear();
  });
  const [approvedMonthId, setApprovedMonthId] = useState<string>('');
  const [approvedModal, setApprovedModal] = useState<ApprovedPosition | null>(null);

  const resolvedApprovedMonthId =
    approvedMonthId && months.some((m) => m.monthId === approvedMonthId) ? approvedMonthId : null;
  const { data: approvedOverview } = useApprovedOverviewQuery(approvedYear, resolvedApprovedMonthId);
  const saveApprovedPosition = useSaveApprovedPositionMutation(approvedYear);

  // --- Escala salarial unificada (Grupos 1..32) ---
  const [scaleDrafts, setScaleDrafts] = useState<Record<string, string>>({});
  const [scaleEffectiveDrafts, setScaleEffectiveDrafts] = useState<Record<string, string>>({});
  const [recalcBusy, setRecalcBusy] = useState(false);

  // --- Esquema ---
  const [schemaModal, setSchemaModal] = useState<SchemaColumn | null>(null);
  const [newColumnOpen, setNewColumnOpen] = useState(false);
  const [newColumnLabel, setNewColumnLabel] = useState('');
  const [newColumnType, setNewColumnType] = useState<FieldType>('money');
  const [newColumnSums, setNewColumnSums] = useState(true);
  const [creatingColumn, setCreatingColumn] = useState(false);
  const [deleteSchemaTarget, setDeleteSchemaTarget] = useState<SchemaColumn | null>(null);
  const [deletingSchema, setDeletingSchema] = useState(false);

  // --- Usuarios ---
  const [userModal, setUserModal] = useState<AdminUserSaveInput | null>(null);
  const [avatarCropOpen, setAvatarCropOpen] = useState(false);
  const [issuedCredentials, setIssuedCredentials] = useState<{
    username: string;
    temporaryPassword?: string | null;
    recoveryCode?: string | null;
  } | null>(null);

  // --- Excel Import/Export ---
  const [wizardOpen, setWizardOpen] = useState(false);

  const [exportScopeKind, setExportScopeKind] = useState<'single' | 'range' | 'year' | 'template'>('single');
  const [exportMonthId, setExportMonthId] = useState<string>(activeMonthId || '');
  const [exportFromPeriod, setExportFromPeriod] = useState<string>('');
  const [exportToPeriod, setExportToPeriod] = useState<string>('');
  const [exportYear, setExportYear] = useState<string>(() => String(new Date().getFullYear()));

  // --- Zona peligrosa ---
  const [dangerAction, setDangerAction] = useState<'clear_month' | 'delete_month' | 'reset_db' | null>(null);
  const [dangerMonthId, setDangerMonthId] = useState<string>('');
  const [dangerText, setDangerText] = useState('');
  const [dangerPassword, setDangerPassword] = useState('');
  const [restorePath, setRestorePath] = useState('');
  const [restoreSha, setRestoreSha] = useState('');
  const [restoreConfirm, setRestoreConfirm] = useState('');
  const [restorePassword, setRestorePassword] = useState('');
  const [restoring, setRestoring] = useState(false);

  const currentSection = SECTIONS.some((sec) => sec.key === adminSection)
    ? adminSection
    : 'catalogos';
  const activeGroup =
    SECTIONS.find((sec) => sec.key === currentSection)?.group ?? 'Datos';
  const [lastSectionByGroup, setLastSectionByGroup] = useState<Record<string, string>>(() => ({
    Datos: activeGroup === 'Datos' ? currentSection : 'catalogos',
    Aplicación: activeGroup === 'Aplicación' ? currentSection : 'usuarios',
  }));

  const resolvedExportMonthId = months.some((m) => m.monthId === exportMonthId)
    ? exportMonthId
    : months.some((m) => m.monthId === activeMonthId)
      ? activeMonthId
      : months[0]?.monthId ?? '';

  const resolvedDangerMonthId = months.some((m) => m.monthId === dangerMonthId)
    ? dangerMonthId
    : months.some((m) => m.monthId === activeMonthId)
      ? activeMonthId
      : months[0]?.monthId ?? '';

  type UnifiedScaleCatalogRow = CatalogItem & {
    groupNum: number;
    salarioEscalaCents: number;
    effectiveFrom: string | null;
    scaleDescription: string;
  };

  const catRows = useMemo<UnifiedScaleCatalogRow[]>(() => {
    const scaleByGrupo = new Map(scales.map((s) => [normalizeGrupoLabel(s.grupo), s]));
    if (catFilter === 'grupos') {
      const catByGrupo = new Map<string, CatalogItem>();
      for (const c of catalogs.filter((x) => x.catalogKey === 'grupos')) {
        const key = normalizeGrupoLabel(c.code || c.label);
        if (key && !catByGrupo.has(key)) catByGrupo.set(key, c);
      }
      const list: UnifiedScaleCatalogRow[] = [];
      for (let i = 0; i < ROMAN_GROUPS_1_TO_32.length; i++) {
        const roman = ROMAN_GROUPS_1_TO_32[i];
        const num = i + 1;
        const cat = catByGrupo.get(roman);
        const sc = scaleByGrupo.get(roman);
        list.push({
          id: cat?.id ?? `grp-${roman}`,
          catalogKey: 'grupos',
          code: roman,
          label: cat?.label ?? roman,
          altName: cat?.altName ?? `Grupo ${num}`,
          description: cat?.description ?? sc?.description ?? `Grupo ${num}`,
          sortOrder: num * 10,
          active: cat?.active ?? true,
          groupNum: num,
          salarioEscalaCents: sc?.salarioEscalaCents ?? 0,
          effectiveFrom: sc?.effectiveFrom ?? null,
          scaleDescription: sc?.description ?? cat?.description ?? `Grupo ${num}`,
        });
      }
      for (const [k, cat] of catByGrupo.entries()) {
        if (ROMAN_GROUPS_1_TO_32.includes(k)) continue;
        const num = romanToInt(k) ?? 99;
        const sc = scaleByGrupo.get(k);
        list.push({
          ...cat,
          groupNum: num,
          salarioEscalaCents: sc?.salarioEscalaCents ?? 0,
          effectiveFrom: sc?.effectiveFrom ?? null,
          scaleDescription: sc?.description ?? cat.description ?? cat.label,
        });
      }
      return list.sort((a, b) => a.groupNum - b.groupNum || a.code.localeCompare(b.code, 'es'));
    }

    const baseRows = catalogs.filter(
      (c) =>
        c.catalogKey === catFilter &&
        !(c.catalogKey === 'vinculos' && c.label.trim().toLowerCase() === 'plantilla')
    );
    const deduped =
      catFilter === 'categorias'
        ? (() => {
            const seen = new Set<string>();
            return baseRows.filter((c) => {
              const k = c.code.trim().toUpperCase();
              if (seen.has(k)) return false;
              seen.add(k);
              return true;
            });
          })()
        : baseRows;
    return deduped.map((c) => ({
      ...c,
      groupNum: 0,
      salarioEscalaCents: 0,
      effectiveFrom: null,
      scaleDescription: c.description ?? '',
    }));
  }, [catalogs, scales, catFilter]);

  const catCols = useMemo<DataColumnDef<UnifiedScaleCatalogRow>[]>(
    () => {
      const wrap = (v: unknown) => (
        <span title={String(v ?? '')} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.35 }}>
          {String(v ?? '') || '—'}
        </span>
      );
      if (catFilter === 'grupos') {
        return [
          {
            id: 'groupNum',
            accessorKey: 'groupNum',
            header: 'Grupo',
            meta: { label: 'Grupo (decimal)', defaultWidth: 84, align: 'center' } satisfies DataTableColumnMeta,
            cell: ({ row }) => (
              <Tooltip
                content={`Romano: ${row.original.code} · Salario escala: ${formatCubanCents(row.original.salarioEscalaCents, true)}`}
                relationship="description"
              >
                <span className="mono-num">{row.original.groupNum}</span>
              </Tooltip>
            ),
          },
          {
            id: 'groupRoman',
            accessorKey: 'code',
            header: 'Romano',
            meta: { label: 'Grupo (romano)', defaultWidth: 92, align: 'center' } satisfies DataTableColumnMeta,
            cell: ({ row }) => (
              <Tooltip
                content={`Grupo ${row.original.groupNum} · Salario escala: ${formatCubanCents(row.original.salarioEscalaCents, true)}`}
                relationship="description"
              >
                <span className="mono-num">{row.original.code}</span>
              </Tooltip>
            ),
          },
          {
            id: 'description',
            accessorKey: 'scaleDescription',
            header: 'Descripción',
            meta: { label: 'Descripción', defaultWidth: 230, isName: true } satisfies DataTableColumnMeta,
            cell: ({ row }) => wrap(row.original.scaleDescription || row.original.altName || row.original.label),
          },
          {
            id: 'effectiveFrom',
            accessorKey: 'effectiveFrom',
            header: 'Vigencia (AAAA-MM)',
            meta: { label: 'Vigencia', defaultWidth: 140, align: 'center' } satisfies DataTableColumnMeta,
            cell: ({ row }) => {
              const g = row.original.code;
              const val = scaleEffectiveDrafts[g] ?? row.original.effectiveFrom ?? '';
              return (
                <Input
                  size="small"
                  className="mono-num"
                  placeholder="Siempre"
                  aria-label={`Vigencia del grupo ${g}`}
                  value={val}
                  onChange={(_, d) => setScaleEffectiveDrafts((prev) => ({ ...prev, [g]: d.value }))}
                  style={{ width: '112px' }}
                />
              );
            },
          },
          {
            id: 'salarioEscalaCents',
            accessorKey: 'salarioEscalaCents',
            header: 'Salario escala (CUP)',
            meta: { label: 'Salario escala', defaultWidth: 215, align: 'right' } satisfies DataTableColumnMeta,
            cell: ({ row }) => {
              const g = row.original.code;
              const draft = scaleDrafts[g] ?? formatCubanCents(row.original.salarioEscalaCents);
              const eff = (scaleEffectiveDrafts[g] ?? row.original.effectiveFrom ?? '').trim();
              return (
                <div style={{ display: 'flex', gap: '4px', alignItems: 'center', width: '100%', justifyContent: 'flex-end' }}>
                  <Input
                    size="small"
                    className="mono-num"
                    aria-label={`Salario escala del grupo ${g}`}
                    value={draft}
                    onChange={(_, d) => setScaleDrafts((prev) => ({ ...prev, [g]: d.value }))}
                    style={{ width: '118px' }}
                  />
                  <Button
                    size="small"
                    appearance="subtle"
                    onClick={async () => {
                      const parsed = parseCubanMoneyToCents(draft);
                      if (parsed.ok === false) {
                        pushBanner({ intent: 'error', title: 'Importe inválido', body: parsed.error });
                        return;
                      }
                      try {
                        await saveScale.mutateAsync({
                          grupo: g,
                          salarioEscalaCents: parsed.cents,
                          description: row.original.scaleDescription || `Grupo ${row.original.groupNum}`,
                          sortOrder: row.original.groupNum * 10,
                          effectiveFrom: eff || null,
                        });
                        qc.invalidateQueries({ queryKey: qk.catalogs });
                        pushBanner({
                          intent: 'success',
                          title: `Escala ${g} guardada`,
                          body: `${formatCubanCents(parsed.cents, true)}${eff ? ` (vigencia ${eff})` : ''}`,
                        });
                      } catch (err) {
                        pushBanner({
                          intent: 'error',
                          title: 'Error guardando escala',
                          body: err instanceof Error ? err.message : 'No se pudo guardar.',
                        });
                      }
                    }}
                  >
                    Guardar
                  </Button>
                </div>
              );
            },
          },
        ];
      }
      if (catFilter === 'categorias') {
        return [
          { id: 'code', accessorKey: 'code', header: 'Código', meta: { label: 'Código', defaultWidth: 96, align: 'center' } satisfies DataTableColumnMeta },
          { id: 'altName', accessorKey: 'altName', header: 'Nombre', meta: { label: 'Nombre', defaultWidth: 210 } satisfies DataTableColumnMeta, cell: ({ row }) => wrap(row.original.altName?.trim() || row.original.label) },
          { id: 'description', accessorKey: 'description', header: 'Descripción', meta: { label: 'Descripción', defaultWidth: 280, isName: true } satisfies DataTableColumnMeta, cell: ({ row }) => wrap(row.original.description) },
        ];
      }
      if (catFilter === 'cargos') {
        return [
          { id: 'code', accessorKey: 'code', header: 'Código', meta: { label: 'Código', defaultWidth: 96, align: 'center' } satisfies DataTableColumnMeta },
          { id: 'label', accessorKey: 'label', header: 'Nombre', meta: { label: 'Nombre', defaultWidth: 340, isName: true } satisfies DataTableColumnMeta, cell: ({ getValue }) => wrap(getValue()) },
        ];
      }
      return [
        { id: 'code', accessorKey: 'code', header: 'Código', meta: { label: 'Código', defaultWidth: 90, align: 'center' } satisfies DataTableColumnMeta },
        { id: 'label', accessorKey: 'label', header: 'Nombre', meta: { label: 'Nombre', defaultWidth: 220 } satisfies DataTableColumnMeta, cell: ({ getValue }) => wrap(getValue()) },
        { id: 'description', accessorKey: 'description', header: 'Descripción', meta: { label: 'Descripción', defaultWidth: 260, isName: true } satisfies DataTableColumnMeta, cell: ({ row }) => wrap(row.original.description) },
        { id: 'active', accessorKey: 'active', header: 'Estado', meta: { label: 'Estado', defaultWidth: 85, align: 'center' } satisfies DataTableColumnMeta, cell: ({ getValue }) => (getValue() ? 'Activo' : 'Inactivo') },
      ];
    },
    [catFilter, scaleDrafts, scaleEffectiveDrafts, saveScale, pushBanner, qc]
  );

  const schemaRows = useMemo(
    () =>
      [...schema]
        .filter((c) => !['plaza', 'certificado_medico', 'licencia_maternidad'].includes(c.key))
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((c) => ({ ...c, id: c.key })),
    [schema]
  );

  const schemaCols = useMemo<DataColumnDef<SchemaColumn & { id: string }>[]>(
    () => [
      { id: 'sortOrder', accessorKey: 'sortOrder', header: 'Orden', meta: { label: 'Orden', defaultWidth: 70, align: 'center' } satisfies DataTableColumnMeta },
      {
        id: 'label',
        accessorKey: 'label',
        header: 'Etiqueta',
        meta: { label: 'Etiqueta', defaultWidth: 190, isName: true } satisfies DataTableColumnMeta,
        cell: ({ row }) => (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            {isSchemaLocked(row.original) && (
              <Tooltip content="Con candado: no se puede eliminar; su etiqueta y su nota sí se pueden cambiar" relationship="description">
                <LockClosedRegular fontSize={13} />
              </Tooltip>
            )}
            <strong>{row.original.label}</strong>
          </span>
        ),
      },
      { id: 'fieldType', accessorKey: 'fieldType', header: 'Tipo', meta: { label: 'Tipo', defaultWidth: 190 } satisfies DataTableColumnMeta, cell: ({ row }) => fieldTypeLabel(row.original.fieldType) },
      { id: 'excelCol', accessorKey: 'excelCol', header: 'Col. Excel', meta: { label: 'Col. Excel', defaultWidth: 85, align: 'center' } satisfies DataTableColumnMeta, cell: ({ getValue }) => String(getValue() ?? '—') },
      { id: 'visible', accessorKey: 'visible', header: 'Visible', meta: { label: 'Visible', defaultWidth: 78, align: 'center' } satisfies DataTableColumnMeta, cell: ({ getValue }) => (getValue() ? 'Sí' : 'Oculta') },
      { id: 'sumsToTotal', accessorKey: 'sumsToTotal', header: 'Suma total', meta: { label: 'Suma total', defaultWidth: 92, align: 'center' } satisfies DataTableColumnMeta, cell: ({ getValue }) => (getValue() ? 'Sí' : 'No') },
      { id: 'exportable', accessorKey: 'exportable', header: 'Exportar', meta: { label: 'Exportar', defaultWidth: 82, align: 'center' } satisfies DataTableColumnMeta, cell: ({ getValue }) => (getValue() ? 'Sí' : 'No') },
    ],
    []
  );

  const userCols = useMemo<DataColumnDef<UserAccount>[]>(
    () => [
      { id: 'username', accessorKey: 'username', header: 'Usuario', meta: { label: 'Usuario', defaultWidth: 145 } satisfies DataTableColumnMeta },
      {
        id: 'displayName',
        accessorKey: 'displayName',
        header: 'Nombre visible',
        meta: { label: 'Nombre visible', defaultWidth: 225, isName: true } satisfies DataTableColumnMeta,
        cell: ({ row }) => (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <Avatar
              size={24}
              name={row.original.displayName || row.original.username}
              image={row.original.avatarData ? { src: row.original.avatarData } : undefined}
            />
            <span>{row.original.displayName}</span>
          </span>
        ),
      },
      { id: 'role', accessorKey: 'role', header: 'Rol', meta: { label: 'Rol', defaultWidth: 115, align: 'center' } satisfies DataTableColumnMeta, cell: ({ getValue }) => (getValue() === 'admin' ? 'Administrador' : 'Solo lectura') },
      { id: 'canExport', accessorKey: 'canExport', header: 'Puede exportar', meta: { label: 'Exportar', defaultWidth: 115, align: 'center' } satisfies DataTableColumnMeta, cell: ({ row }) => (row.original.role === 'admin' || row.original.canExport ? 'Permitido' : 'Restringido') },
      { id: 'mustChangePassword', accessorKey: 'mustChangePassword', header: 'Clave temp.', meta: { label: 'Clave temp.', defaultWidth: 100, align: 'center' } satisfies DataTableColumnMeta, cell: ({ getValue }) => (getValue() ? 'Sí' : 'No') },
      { id: 'active', accessorKey: 'active', header: 'Estado', meta: { label: 'Estado', defaultWidth: 85, align: 'center' } satisfies DataTableColumnMeta, cell: ({ getValue }) => (getValue() ? 'Activo' : 'Inactivo') },
    ],
    []
  );

  const expectedPhrase =
    dangerAction === 'reset_db'
      ? 'RESTABLECER BASE'
      : dangerAction === 'clear_month'
        ? 'VACIAR MES'
        : 'ELIMINAR MES';

  const handleConfirmDanger = async () => {
    const phrase = dangerText.trim();
    if (phrase !== expectedPhrase) {
      pushBanner({ intent: 'error', title: 'Confirmación inválida', body: `Debe escribir exactamente: ${expectedPhrase}` });
      return;
    }
    if (!dangerPassword) {
      pushBanner({
        intent: 'error',
        title: 'Contraseña requerida',
        body: 'Ingrese su contraseña actual de administrador para confirmar esta acción.',
      });
      return;
    }
    try {
      let backup;
      if (dangerAction === 'reset_db') {
        backup = await dataAdapter.resetEntireDatabase(phrase, dangerPassword);
      } else if (dangerAction === 'clear_month') {
        if (!resolvedDangerMonthId) throw new Error('Seleccione un mes para vaciar.');
        backup = await dataAdapter.clearMonth(resolvedDangerMonthId, phrase, dangerPassword);
      } else if (dangerAction === 'delete_month') {
        if (!resolvedDangerMonthId) throw new Error('Seleccione un mes para eliminar.');
        backup = await dataAdapter.deleteMonth(resolvedDangerMonthId, phrase, dangerPassword);
      }
      qc.invalidateQueries();
      setDangerAction(null);
      setDangerText('');
      setDangerPassword('');
      pushBanner({
        intent: 'warning',
        title: 'Acción completada con copia de seguridad',
        body: `Se guardó una copia de seguridad previa en: ${backup?.path ?? 'carpeta de respaldos'}.`,
      });
    } catch (err) {
      setDangerPassword('');
      pushBanner({
        intent: 'error',
        title: 'Operación cancelada o bloqueada',
        body: err instanceof Error ? err.message : 'No se pudo completar la operación destructiva.',
      });
    }
  };

  const handleExportWorkbook = async () => {
    try {
      let scope: ExportScope;
      let defaultName: string;
      if (exportScopeKind === 'template') {
        scope = { kind: 'clean_template' };
        defaultName = 'GestiaRH_Plantilla_Limpia.xlsx';
      } else if (exportScopeKind === 'year') {
        const y = Number.parseInt(exportYear, 10);
        if (!Number.isFinite(y) || y < 2000 || y > 2100) {
          throw new Error('Indique un año válido entre 2000 y 2100.');
        }
        scope = { kind: 'full_year', year: y };
        defaultName = `GestiaRH_${y}.xlsx`;
      } else if (exportScopeKind === 'range') {
        if (!/^\d{4}-\d{2}$/.test(exportFromPeriod) || !/^\d{4}-\d{2}$/.test(exportToPeriod)) {
          throw new Error('Indique periodos válidos en formato YYYY-MM.');
        }
        scope = { kind: 'range', fromPeriod: exportFromPeriod, toPeriod: exportToPeriod };
        defaultName = `GestiaRH_${exportFromPeriod}_a_${exportToPeriod}.xlsx`;
      } else {
        if (!resolvedExportMonthId) {
          throw new Error('No hay mes seleccionado para exportar.');
        }
        const mObj = months.find((m) => m.monthId === resolvedExportMonthId);
        scope = { kind: 'single_month', monthId: resolvedExportMonthId };
        defaultName = `GestiaRH_${mObj?.period ?? 'mes'}.xlsx`;
      }

      const res = await dataAdapter.exportWorkbook(scope, defaultName);
      if (res.cancelled) return;
      pushBanner({
        intent: 'success',
        title: 'Libro .xlsx generado correctamente',
        body: `${res.exportedCount} registros exportados${res.outputPath ? ` en ${res.outputPath}` : ''}.`,
      });
    } catch (err) {
      pushBanner({
        intent: 'error',
        title: 'No se pudo exportar .xlsx',
        body: err instanceof Error ? err.message : 'Error generando el archivo Excel.',
      });
    }
  };

  const goSection = (group: string, key: string) => {
    setLastSectionByGroup((prev) => ({ ...prev, [group]: key }));
    setAdminSection(key);
  };

  const openNewCatalog = () =>
    setCatModal({
      id: '',
      catalogKey: catFilter,
      code: '',
      label: '',
      altName: '',
      description: '',
      sortOrder: catRows.length * 10 + 10,
      active: true,
    });

  const handleRecalcScales = async () => {
    setRecalcBusy(true);
    try {
      const updated = await dataAdapter.recalculateOpenMonthsFromScales();
      qc.invalidateQueries({ queryKey: ['workers'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      qc.invalidateQueries({ queryKey: ['compare'] });
      pushBanner({
        intent: 'success',
        title: 'Meses abiertos recalculados',
        body: `Se actualizaron ${updated} trabajadores respetando la vigencia y los meses cerrados.`,
      });
    } catch (err) {
      pushBanner({
        intent: 'error',
        title: 'No se pudieron recalcular los meses',
        body: err instanceof Error ? err.message : 'No se pudieron recalcular los meses.',
      });
    } finally {
      setRecalcBusy(false);
    }
  };

  const handleCreateColumn = async () => {
    const label = newColumnLabel.trim();
    if (!label || creatingColumn) return;
    if (schema.some((c) => c.label.trim().toLowerCase() === label.toLowerCase())) {
      pushBanner({
        intent: 'warning',
        title: 'Ya existe una columna con ese nombre',
        body: `«${label}» ya está en el esquema. Póngale otro nombre para no confundirlas.`,
      });
      return;
    }
    const totalCol = schema.find((c) => c.key === 'total_calculado');
    const maxOrder = schema.reduce((acc, c) => Math.max(acc, c.sortOrder), 0);
    // Justo antes de Total a cobrar si hay hueco; si no, al final útil.
    const beforeTotal = schema
      .filter((c) => totalCol && c.sortOrder < totalCol.sortOrder)
      .reduce((acc, c) => Math.max(acc, c.sortOrder), 0);
    const sortOrder =
      totalCol && totalCol.sortOrder - beforeTotal > 1
        ? Math.floor((beforeTotal + totalCol.sortOrder) / 2)
        : maxOrder + 5;
    const column: SchemaColumn = {
      key: makeSchemaKey(label, schema),
      label,
      fieldType: newColumnType,
      note: 'Columna agregada desde Administración',
      sortOrder,
      visible: true,
      sumsToTotal: newColumnType === 'money' && newColumnSums,
      excelCol: null,
      required: false,
      uniqueInMonth: false,
      defaultValue: newColumnType === 'boolean' ? 'No' : newColumnType === 'text' ? '' : '0',
      catalogKey: null,
      formula: null,
      format: newColumnType === 'money' ? 'CUP' : newColumnType === 'integer' ? '0' : null,
      width: newColumnType === 'text' ? 150 : 112,
      editableByRole: 'admin',
      exportable: true,
      lockedBase: false,
    };
    setCreatingColumn(true);
    try {
      await saveSchema.mutateAsync(column);
      qc.invalidateQueries({ queryKey: ['workers'] });
      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
      setNewColumnOpen(false);
      setNewColumnLabel('');
      pushBanner({
        intent: 'success',
        title: 'Columna agregada',
        body: `«${label}» ya sale en la plantilla, en el formulario del trabajador y al exportar a Excel.${
          column.sumsToTotal ? ' Su importe suma al Total a cobrar.' : ''
        }`,
      });
    } catch (err) {
      pushBanner({
        intent: 'error',
        title: 'No se pudo agregar la columna',
        body: err instanceof Error ? err.message : 'Inténtelo de nuevo.',
      });
    } finally {
      setCreatingColumn(false);
    }
  };

  return (
    <div className={styles.page}>
      {/* Barra superior: Datos/Aplicación en pastilla y secciones en la misma fila */}
      <div className={styles.groupsBar}>
        <SegmentedControl
          ariaLabel="Grupo de administración"
          options={[
            { value: 'Datos', label: 'Datos' },
            { value: 'Aplicación', label: 'Aplicación' },
          ]}
          value={activeGroup}
          onChange={(grp) => setAdminSection(lastSectionByGroup[grp] ?? 'catalogos')}
        />
        <div className={styles.groupsDivider} aria-hidden="true" />
        {activeGroup === 'Datos' && (
          <Dropdown
            size="small"
            aria-label="Catálogos: escoger catálogo"
            value={`Catálogos: ${CATALOG_LABELS[catFilter]}`}
            selectedOptions={[catFilter]}
            onOptionSelect={(_, d) => {
              if (!d.optionValue) return;
              setCatFilter(d.optionValue as CatalogItem['catalogKey']);
              goSection('Datos', 'catalogos');
            }}
            style={{
              minWidth: '215px',
              fontWeight: currentSection === 'catalogos' ? 600 : 400,
            }}
          >
            {(['estamentos', 'categorias', 'grupos', 'vinculos', 'cargos'] as const).map((k) => (
              <Option key={k} value={k}>
                {CATALOG_LABELS[k]}
              </Option>
            ))}
          </Dropdown>
        )}
        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }} role="tablist" aria-label={`Secciones de ${activeGroup}`}>
          {SECTIONS.filter((sec) => sec.group === activeGroup && sec.key !== 'catalogos').map((sec) => {
            const active = sec.key === currentSection;
            return (
              <Button
                key={sec.key}
                size="small"
                role="tab"
                aria-selected={active}
                title={sec.desc}
                appearance={active ? 'primary' : 'subtle'}
                icon={sec.icon}
                onClick={() => goSection(sec.group, sec.key)}
              >
                {sec.label}
              </Button>
            );
          })}
        </div>
        {currentSection === 'catalogos' && (
          <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {catFilter === 'grupos' && (
              <Button size="small" appearance="outline" disabled={recalcBusy} onClick={handleRecalcScales}>
                {recalcBusy ? 'Recalculando…' : 'Recalcular meses abiertos'}
              </Button>
            )}
            <Button size="small" appearance="primary" icon={<AddRegular />} onClick={openNewCatalog}>
              Añadir
            </Button>
          </div>
        )}
      </div>

      {/* --- CATÁLOGOS Y ESCALA SALARIAL --- */}
      {currentSection === 'catalogos' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, width: '100%' }}>
          <DataTable
            tableId={`admin-catalogos-${catFilter}`}
            rows={catRows}
            columns={catCols}
            searchPlaceholder="Buscar en la tabla…"
            getSearchText={(c) => `${c.code} ${c.label} ${c.altName ?? ''} ${c.description ?? ''}`}
            canEdit
            rowHeight={46}
            onEditRow={(c) => setCatModal(c)}
            onDeleteRow={
              catFilter === 'grupos'
                ? undefined
                : async (c) => {
                    setDeleteCatTarget(c);
                    setDeleteCatUsage(null);
                    setDeleteCatLoading(true);
                    try {
                      const usage = await dataAdapter.getCatalogUsage(c.id);
                      setDeleteCatUsage(usage);
                    } catch {
                      setDeleteCatUsage(null);
                    } finally {
                      setDeleteCatLoading(false);
                    }
                  }
            }
          />
        </div>
      )}

      {/* --- PLAZAS APROBADAS POR ÁREA Y CARGO --- */}
      {currentSection === 'plazas' && (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: 1, minHeight: 0, width: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <Text size={300} weight="semibold" style={{ display: 'block' }}>
                    Vigencia {approvedYear}
                  </Text>
                  <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                    Defina la plantilla institucional autorizada por Área/Cargo y compárela contra cubiertas, vacantes y faltantes.
                  </Text>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <Input
                    size="small"
                    type="number"
                    className="mono-num"
                    value={String(approvedYear)}
                    onChange={(_, d) => {
                      const y = Number.parseInt(d.value, 10);
                      if (Number.isFinite(y) && y >= 2000 && y <= 2100) setApprovedYear(y);
                    }}
                    style={{ width: '88px' }}
                    aria-label="Año de vigencia"
                  />
                  <Dropdown
                    size="small"
                    value={
                      resolvedApprovedMonthId
                        ? months.find((m) => m.monthId === resolvedApprovedMonthId)?.label ?? 'Mes'
                        : 'Último mes del año'
                    }
                    selectedOptions={[resolvedApprovedMonthId || '__auto']}
                    onOptionSelect={(_, d) =>
                      setApprovedMonthId(d.optionValue === '__auto' ? '' : String(d.optionValue ?? ''))
                    }
                    style={{ minWidth: '175px' }}
                  >
                    <Option value="__auto">Último mes del año</Option>
                    {months
                      .filter((m) => m.period.startsWith(`${approvedYear}-`))
                      .map((m) => (
                        <Option key={m.monthId} value={m.monthId} text={`${m.label} (${m.period})`}>
                          {m.label} ({m.period})
                        </Option>
                      ))}
                  </Dropdown>
                  <Button
                    size="small"
                    appearance="primary"
                    icon={<AddRegular />}
                    onClick={() =>
                      setApprovedModal({
                        id: '',
                        year: approvedYear,
                        areaLabel:
                          catalogs.find((c) => c.catalogKey === 'estamentos' && c.active)?.label ??
                          'Médicos',
                        cargoLabel: '',
                        approvedCount: 1,
                        note: '',
                        updatedAt: '',
                      })
                    }
                  >
                    Nueva cuota
                  </Button>
                </div>
              </div>

              {approvedOverview && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Total aprobadas</Text>
                    <Text size={500} weight="semibold" className="tabular-nums">
                      {formatIntegerLocale(approvedOverview.totalApproved)}
                    </Text>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Cubiertas</Text>
                    <Text size={500} weight="semibold" className="tabular-nums">
                      {formatIntegerLocale(approvedOverview.totalOccupied)}
                    </Text>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Vacantes en plantilla</Text>
                    <Text size={500} weight="semibold" className="tabular-nums">
                      {formatIntegerLocale(approvedOverview.totalVacantRegistered)}
                    </Text>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Faltantes / Exceso</Text>
                    <Text
                      size={500}
                      weight="semibold"
                      className="tabular-nums"
                      style={{
                        color:
                          approvedOverview.totalMissing > 0
                            ? tokens.colorPaletteRedForeground1
                            : approvedOverview.totalMissing < 0
                              ? tokens.colorPaletteBlueForeground2
                              : tokens.colorPaletteGreenForeground1,
                      }}
                    >
                      {approvedOverview.totalMissing > 0
                        ? `Faltan ${approvedOverview.totalMissing}`
                        : approvedOverview.totalMissing < 0
                          ? `Exceso ${Math.abs(approvedOverview.totalMissing)}`
                          : 'Cuadrado (0)'}
                    </Text>
                  </div>
                </div>
              )}

              <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: '6px' }}>
                {(approvedOverview?.rows ?? []).length === 0 ? (
                  <div style={{ padding: '14px', textAlign: 'center' }}>
                    <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                      No hay cuotas aprobadas ni registros para {approvedYear}.
                    </Text>
                  </div>
                ) : (
                  (approvedOverview?.rows ?? []).map((r) => (
                    <div
                      key={`${r.areaLabel}::${r.cargoLabel}::${r.id ?? 'unmapped'}`}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '1.2fr 1.4fr 80px 80px 80px 100px 90px',
                        gap: '8px',
                        alignItems: 'center',
                        padding: '6px 10px',
                        borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
                        fontSize: '12px',
                      }}
                    >
                      <span style={{ fontWeight: 500 }}>{r.areaLabel}</span>
                      <span>{r.cargoLabel || '(Toda el Área)'}</span>
                      <span className="mono-num" style={{ textAlign: 'right' }}>{r.approvedCount}</span>
                      <span className="mono-num" style={{ textAlign: 'right' }}>{r.occupiedCount}</span>
                      <span className="mono-num" style={{ textAlign: 'right' }}>{r.vacantCount}</span>
                      <span style={{ textAlign: 'right' }}>
                        <Badge
                          size="small"
                          color={
                            r.missingCount > 0 ? 'danger' : r.missingCount < 0 ? 'informative' : 'success'
                          }
                        >
                          {r.missingCount > 0
                            ? `-${r.missingCount} falta`
                            : r.missingCount < 0
                              ? `+${Math.abs(r.missingCount)} exc.`
                              : 'OK'}
                        </Badge>
                      </span>
                      <span style={{ display: 'flex', justifyContent: 'flex-end', gap: '4px' }}>
                        <Button
                          size="small"
                          appearance="subtle"
                          icon={<EditRegular />}
                          aria-label="Editar cuota"
                          onClick={() =>
                            setApprovedModal({
                              id: r.id ?? '',
                              year: approvedYear,
                              areaLabel: r.areaLabel,
                              cargoLabel: r.cargoLabel,
                              approvedCount: r.approvedCount,
                              note: r.note === 'Sin cuota aprobada definida' ? '' : r.note,
                              updatedAt: '',
                            })
                          }
                        />
                        {r.id && (
                          <Button
                            size="small"
                            appearance="subtle"
                            icon={<DeleteRegular style={{ color: tokens.colorPaletteRedForeground1 }} />}
                            aria-label="Eliminar cuota"
                            onClick={async () => {
                              if (!r.id) return;
                              try {
                                await dataAdapter.deleteApprovedPosition(r.id, approvedYear);
                                qc.invalidateQueries({ queryKey: qk.approvedPositions(approvedYear) });
                                qc.invalidateQueries({ queryKey: ['approved-overview', approvedYear] });
                              } catch (err) {
                                pushBanner({
                                  intent: 'error',
                                  title: 'No se pudo eliminar cuota',
                                  body: err instanceof Error ? err.message : 'Error eliminando cuota.',
                                });
                              }
                            }}
                          />
                        )}
                      </span>
                    </div>
                  ))
                )}
              </div>
          </div>
        </div>
      )}

      {/* --- ESQUEMA FIJO --- */}
      {currentSection === 'esquema' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: 1, minHeight: 0, width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3, flex: '1 1 320px' }}>
              Solo ID, Nombre y CI tienen candado: no se pueden eliminar ni cambiar su tipo, pero su
              etiqueta y su nota sí se pueden cambiar. Todas las demás columnas se pueden editar
              completas y también eliminar.
            </Text>
            <Button
              appearance="primary"
              size="small"
              icon={<AddRegular />}
              style={{ height: '24px', minHeight: '24px', flexShrink: 0 }}
              onClick={() => {
                setNewColumnLabel('');
                setNewColumnType('money');
                setNewColumnSums(true);
                setNewColumnOpen(true);
              }}
            >
              Agregar columna
            </Button>
          </div>
          <DataTable
            tableId="admin-esquema"
            rows={schemaRows}
            columns={schemaCols}
            searchPlaceholder="Buscar en la tabla…"
            getSearchText={(c) => `${c.label} ${fieldTypeLabel(c.fieldType)} ${c.note} ${c.excelCol ?? ''}`}
            canEdit
            onEditRow={(c) => setSchemaModal(c)}
            onDeleteRow={(c) => {
              if (isSchemaLocked(c)) {
                pushBanner({
                  intent: 'warning',
                  title: 'Columna con candado',
                  body: 'ID, Nombre y CI no se pueden eliminar. Sí puede cambiar su etiqueta y su nota.',
                });
                return;
              }
              setDeleteSchemaTarget(c);
            }}
          />
        </div>
      )}

      {/* --- USUARIOS Y BITÁCORA --- */}
      {currentSection === 'usuarios' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, minHeight: 0 }}>
          {issuedCredentials && (
            <MessageBar intent="success" layout="multiline">
              <MessageBarBody>
                <MessageBarTitle>Credenciales emitidas (única vista) — {issuedCredentials.username}</MessageBarTitle>
                {issuedCredentials.temporaryPassword && (
                  <div>
                    Clave temporal: <strong className="mono-num">{issuedCredentials.temporaryPassword}</strong>
                  </div>
                )}
                {issuedCredentials.recoveryCode && (
                  <div>
                    Código de recuperación único: <strong className="mono-num">{issuedCredentials.recoveryCode}</strong>
                  </div>
                )}
              </MessageBarBody>
            </MessageBar>
          )}

          <DataTable
            tableId="admin-usuarios"
            rows={users}
            columns={userCols}
            getSearchText={(u) => `${u.username} ${u.displayName} ${u.role}`}
            canEdit
            onEditRow={(u) =>
              setUserModal({
                id: u.id,
                username: u.username,
                displayName: u.displayName,
                role: u.role,
                canExport: u.canExport,
                active: u.active,
                initialPassword: '',
                avatarData: u.avatarData ?? null,
              })
            }
            onDeleteRow={async (u) => {
              try {
                await dataAdapter.deleteUser(u.id);
                qc.invalidateQueries({ queryKey: qk.users });
                qc.invalidateQueries({ queryKey: qk.authAudit });
              } catch (err) {
                pushBanner({
                  intent: 'error',
                  title: 'Operación bloqueada',
                  body: err instanceof Error ? err.message : 'No se pudo eliminar el usuario.',
                });
              }
            }}
            topActions={
              <Button
                size="small"
                appearance="primary"
                icon={<AddRegular />}
                onClick={() =>
                  setUserModal({
                    id: null,
                    username: '',
                    displayName: '',
                    role: 'reader',
                    canExport: false,
                    active: true,
                    initialPassword: '',
                  })
                }
              >
                Nuevo usuario
              </Button>
            }
          />

          {IS_TAURI_RUNTIME && (
            <div style={{ borderTop: `1px solid ${tokens.colorNeutralStroke2}`, paddingTop: '10px' }}>
              <Text weight="semibold" size={300} style={{ marginBottom: '6px', display: 'block' }}>
                Auditoría reciente de autenticación y cierres ({authAudit.length})
              </Text>
              {authAudit.length === 0 ? (
                <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                  Sin eventos registrados aún.
                </Text>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '140px', overflowY: 'auto' }}>
                  {authAudit.slice(0, 12).map((ev) => (
                    <Text key={ev.id} size={200} className="mono-num">
                      {ev.success ? 'OK' : 'DENEGADO'} · {ev.eventType} · {ev.username} · {ev.detail} ({formatDateTimeLocale(ev.createdAt)})
                    </Text>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* --- IMPORTAR / EXPORTAR --- */}
      {currentSection === 'excel' && (
        <div className={styles.twoCols} style={{ flex: 1, minHeight: 0, overflowY: 'auto', alignContent: 'start', paddingRight: '4px' }}>
          <div className={styles.plainSection}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ArrowUploadRegular fontSize={22} style={{ color: tokens.colorBrandForeground1 }} />
              <div>
                <Text size={400} weight="semibold" style={{ display: 'block' }}>
                  Importar desde Excel (.xlsx) — Asistente guiado
                </Text>
                <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                  Asistente en 5 pasos: revisar archivo, comparar diferencias, elegir qué importar, combinar o reemplazar, y confirmar por Área.
                </Text>
              </div>
            </div>

            <MessageBar intent="info" layout="multiline">
              <MessageBarBody>
                Omite encabezados de área para no crear trabajadores falsos, mantiene a los Cuadros dentro de su Área real, acepta plazas vacantes sin carné y crea una copia de seguridad automática antes de guardar.
              </MessageBarBody>
            </MessageBar>

            <div>
              <Button
                appearance="primary"
                icon={<ArrowUploadRegular />}
                onClick={() => setWizardOpen(true)}
              >
                Abrir Asistente de Importación Excel
              </Button>
            </div>
          </div>

          <div className={styles.plainSection}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <ArrowDownloadRegular fontSize={22} style={{ color: tokens.colorBrandForeground1 }} />
              <div>
                <Text size={400} weight="semibold" style={{ display: 'block' }}>
                  Exportar libro Excel (.xlsx)
                </Text>
                <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                  Libro .xlsx real (jamás CSV disfrazado) con encabezados, separadores y CI como texto
                </Text>
              </div>
            </div>

            <Field label="Alcance de exportación">
              <Dropdown
                value={
                  exportScopeKind === 'single'
                    ? 'Un solo mes'
                    : exportScopeKind === 'range'
                      ? 'Rango de meses (YYYY-MM)'
                      : exportScopeKind === 'year'
                        ? 'Año completo (una pestaña por mes)'
                        : 'Plantilla limpia sin trabajadores'
                }
                selectedOptions={[exportScopeKind]}
                onOptionSelect={(_, d) =>
                  d.optionValue &&
                  setExportScopeKind(d.optionValue as 'single' | 'range' | 'year' | 'template')
                }
              >
                <Option value="single">Un solo mes</Option>
                <Option value="range">Rango de meses</Option>
                <Option value="year">Año completo (pestaña por mes)</Option>
                <Option value="template">Plantilla limpia</Option>
              </Dropdown>
            </Field>

            {exportScopeKind === 'single' && (
              <Field label="Mes a exportar">
                <Dropdown
                  value={months.find((m) => m.monthId === resolvedExportMonthId)?.label ?? 'Sin meses'}
                  selectedOptions={resolvedExportMonthId ? [resolvedExportMonthId] : []}
                  onOptionSelect={(_, d) => d.optionValue && setExportMonthId(d.optionValue)}
                >
                  {months.map((m) => (
                    <Option key={m.monthId} value={m.monthId} text={`${m.label} (${m.period})`}>
                      {m.label} ({m.period})
                    </Option>
                  ))}
                </Dropdown>
              </Field>
            )}

            {exportScopeKind === 'range' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <Field label="Desde (YYYY-MM)">
                  <Input
                    className="mono-num"
                    placeholder="2025-01"
                    value={exportFromPeriod}
                    onChange={(_, d) => setExportFromPeriod(d.value)}
                  />
                </Field>
                <Field label="Hasta (YYYY-MM)">
                  <Input
                    className="mono-num"
                    placeholder="2025-03"
                    value={exportToPeriod}
                    onChange={(_, d) => setExportToPeriod(d.value)}
                  />
                </Field>
              </div>
            )}

            {exportScopeKind === 'year' && (
              <Field label="Año a exportar">
                <Input
                  type="number"
                  className="mono-num"
                  value={exportYear}
                  onChange={(_, d) => setExportYear(d.value)}
                />
              </Field>
            )}

            <Button
              appearance="primary"
              icon={<ArrowDownloadRegular />}
              onClick={handleExportWorkbook}
            >
              Guardar archivo .xlsx
            </Button>
          </div>
        </div>
      )}

      {/* --- RESPALDOS --- */}
      {currentSection === 'respaldos' && (() => {
        const kindOf = (b: (typeof backups)[number]) => b.kind ?? (b.path.includes('copia_automatica') ? 'automatica' : b.path.includes('copia_rapida') ? 'rapida' : b.path.includes('copia_elegida') ? 'elegida' : 'previa');
        const lastQuick = backups.find((b) => kindOf(b) === 'rapida') ?? backups.find((b) => kindOf(b) === 'previa');
        const lastAuto = backups.find((b) => kindOf(b) === 'automatica');
        const lastChosen = backups.find((b) => kindOf(b) === 'elegida');
        const card = (label: string, b: typeof lastQuick) => (
          <div style={{ flex: '1 1 240px', padding: '12px', borderRadius: '8px', border: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground2 }}>
            <Text weight="semibold" size={200} style={{ display: 'block' }}>{label}</Text>
            {b ? (<>
              <Text size={200} style={{ display: 'block', marginTop: '4px' }}>
                {formatDateTimeLocale(b.createdAt)} · {formatBackupSize(b.bytes)} · {b.integrityOk ? 'Copia correcta' : 'Copia por revisar'}
              </Text>
              <details style={{ marginTop: '6px' }}>
                <summary style={{ cursor: 'pointer', fontSize: '12px', color: tokens.colorNeutralForeground3 }}>Ver detalles</summary>
                <Text size={100} className="mono-num" style={{ display: 'block', overflowWrap: 'anywhere', color: tokens.colorNeutralForeground3 }}>{b.path}</Text>
              </details>
              <Button size="small" appearance="subtle" style={{ marginTop: '6px' }}
                onClick={() => { setRestorePath(b.path); setRestoreSha(b.sha256); setRestoreConfirm(''); setRestorePassword(''); }}>
                Restaurar
              </Button>
            </>) : <Text size={200} style={{ display: 'block', marginTop: '4px', color: tokens.colorNeutralForeground3 }}>Todavía no hay ninguna.</Text>}
          </div>
        );
        return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: '4px', width: '100%' }}>
          <section aria-label="Crear copias de seguridad" style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '14px', borderRadius: '10px', border: `1px solid ${tokens.colorBrandStroke2}`, backgroundColor: tokens.colorBrandBackground2 }}>
            <Text weight="semibold" size={400}>Copias de seguridad</Text>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <Button appearance="primary" icon={<ShieldCheckmarkRegular />} disabled={createBackup.isPending}
                onClick={async () => {
                  try {
                    const b = await dataAdapter.createVerifiedBackupNow('rapida', bp.keepCount);
                    await qc.invalidateQueries({ queryKey: ['backups'] });
                    pushBanner({ intent: 'success', title: 'Copia rápida creada', body: `${formatDateTimeLocale(b.createdAt)} · ${formatBackupSize(b.bytes)}` });
                  } catch (err) {
                    pushBanner({ intent: 'error', title: 'No se pudo crear la copia', body: err instanceof Error ? err.message : 'Intente nuevamente.' });
                  }
                }}>
                Copia rápida
              </Button>
              <Button appearance="outline" icon={<ArrowDownloadRegular />}
                onClick={async () => {
                  try {
                    const b = await dataAdapter.createBackupWhereChosen();
                    if (!b) return;
                    await qc.invalidateQueries({ queryKey: ['backups'] });
                    pushBanner({ intent: 'success', title: 'Copia guardada', body: `${formatDateTimeLocale(b.createdAt)} · ${formatBackupSize(b.bytes)}.` });
                  } catch (err) {
                    pushBanner({ intent: 'error', title: 'No se pudo guardar la copia', body: err instanceof Error ? err.message : 'Intente nuevamente.' });
                  }
                }}>
                Guardar copia…
              </Button>
            </div>
            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
              {card('Última copia rápida', lastQuick)}
              {card('Última copia automática', lastAuto)}
              {card('Última copia manual', lastChosen)}
            </div>
            <Divider />
            <Text weight="semibold" size={300}>Copias automáticas</Text>
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'end' }}>
              <Switch checked={bp.autoOnOpen} label="Al abrir la aplicación"
                onChange={(_, d) => setBackupPrefs({ autoOnOpen: d.checked })} />
              <Field label="También cada">
                <Dropdown size="small" value={bp.intervalHours === 0 ? 'No repetir' : `${bp.intervalHours} horas`}
                  selectedOptions={[String(bp.intervalHours)]}
                  onOptionSelect={(_, d) => d.optionValue !== undefined && setBackupPrefs({ intervalHours: Number(d.optionValue) })}>
                  <Option value="0">No repetir</Option><Option value="1">1 hora</Option><Option value="2">2 horas</Option>
                  <Option value="4">4 horas</Option><Option value="8">8 horas</Option><Option value="24">24 horas</Option>
                </Dropdown>
              </Field>
              <Field label="Copias a conservar">
                <Dropdown size="small" value={String(bp.keepCount)} selectedOptions={[String(bp.keepCount)]}
                  onOptionSelect={(_, d) => d.optionValue !== undefined && setBackupPrefs({ keepCount: Number(d.optionValue) })}>
                  <Option value="3">3</Option><Option value="5">5</Option><Option value="10">10</Option><Option value="20">20</Option>
                </Dropdown>
              </Field>
            </div>
          </section>

          <section aria-label="Restaurar una copia" style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '14px', borderRadius: '10px', border: `1px solid ${tokens.colorPaletteRedBorder2}`, backgroundColor: tokens.colorNeutralBackground2 }}>
            <Text weight="semibold" size={400}>Restaurar</Text>
            <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
              Se guardará una copia de los datos actuales antes de restaurar.
            </Text>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '8px', alignItems: 'end' }}>
              <Field label="Copia elegida">
                <Input value={restorePath ? restorePath.split(/[\\/]/).pop() ?? restorePath : ''}
                  readOnly placeholder="Seleccione una copia" />
              </Field>
              <Button appearance="outline" onClick={async () => {
                try {
                  const picked = await dataAdapter.pickBackupFile();
                  if (picked) { setRestorePath(picked); setRestoreSha(''); }
                } catch (err) {
                  pushBanner({ intent: 'error', title: 'No se pudo seleccionar el archivo', body: err instanceof Error ? err.message : 'Error abriendo el selector.' });
                }
              }}>Examinar…</Button>
            </div>
            {restorePath && (
              <details>
                <summary style={{ cursor: 'pointer', fontSize: '12px', color: tokens.colorNeutralForeground3 }}>Ver detalles</summary>
                {(() => { const sel = backups.find((b) => b.path === restorePath); return (<>
                  {sel && <Text size={200} style={{ display: 'block', marginTop: '4px' }}>{formatDateTimeLocale(sel.createdAt)} · {formatBackupSize(sel.bytes)} · {sel.integrityOk ? 'Copia correcta' : 'Copia por revisar'}</Text>}
                  <Text size={100} className="mono-num" style={{ display: 'block', marginTop: '4px', overflowWrap: 'anywhere', color: tokens.colorNeutralForeground3 }}>{restorePath}</Text>
                </>); })()}
              </details>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <Field label="Escriba exactamente: RESTAURAR RESPALDO">
                <Input value={restoreConfirm} onChange={(_, d) => setRestoreConfirm(d.value)} placeholder="RESTAURAR RESPALDO" />
              </Field>
              <Field label="Contraseña actual del administrador">
                <Input type="password" value={restorePassword} onChange={(_, d) => setRestorePassword(d.value)}
                  placeholder="Contraseña del administrador" autoComplete="current-password" />
              </Field>
            </div>
            <div>
              <Button appearance="primary" style={{ backgroundColor: tokens.colorPaletteRedBackground3 }}
                disabled={restoring || !restorePath.trim() || restoreConfirm.trim() !== 'RESTAURAR RESPALDO' || !restorePassword}
                onClick={async () => {
                  setRestoring(true);
                  try {
                    await dataAdapter.restoreBackup(restorePath.trim(), restoreSha.trim() || null, restoreConfirm.trim(), restorePassword);
                    setRestorePassword(''); qc.clear();
                    pushBanner({ intent: 'success', title: 'Copia restaurada', body: 'Entre de nuevo con su usuario.' });
                  } catch (err) {
                    setRestorePassword('');
                    pushBanner({ intent: 'error', title: 'No se pudo restaurar', body: err instanceof Error ? err.message : 'No se pudo restaurar la copia.' });
                  } finally { setRestoring(false); }
                }}>
                {restoring ? 'Restaurando…' : 'Restaurar'}
              </Button>
            </div>
          </section>
        </div>
        );
      })()}

      {/* --- ZONA PELIGROSA --- */}
      {currentSection === 'peligro' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: '4px' }}>
          {months.length > 0 && (
            <Field label="Mes objetivo para vaciar / eliminar" style={{ maxWidth: '300px' }}>
              <Dropdown
                value={months.find((m) => m.monthId === resolvedDangerMonthId)?.label ?? 'Seleccionar mes'}
                selectedOptions={resolvedDangerMonthId ? [resolvedDangerMonthId] : []}
                onOptionSelect={(_, d) => d.optionValue && setDangerMonthId(d.optionValue)}
              >
                {months.map((m) => (
                  <Option key={m.monthId} value={m.monthId} text={`${m.label} (${m.period})`}>
                    {m.label} ({m.period})
                  </Option>
                ))}
              </Dropdown>
            </Field>
          )}

          <div className={styles.twoCols}>
            <div className={styles.dangerBlock}>
              <Text weight="semibold" size={400}>Vaciar un mes</Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Quita los trabajadores del mes escogido y deja el mes vacío. Antes se guarda una copia de seguridad.
              </Text>
              <Button
                appearance="outline"
                icon={<DeleteRegular />}
                disabled={!resolvedDangerMonthId}
                onClick={() => setDangerAction('clear_month')}
              >
                Vaciar mes seleccionado
              </Button>
            </div>

            <div className={styles.dangerBlock}>
              <Text weight="semibold" size={400}>Eliminar mes completo</Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Borra el mes completo con sus trabajadores. Antes se guarda una copia de seguridad.
              </Text>
              <Button
                appearance="outline"
                icon={<DeleteRegular />}
                disabled={!resolvedDangerMonthId}
                onClick={() => setDangerAction('delete_month')}
              >
                Eliminar mes seleccionado
              </Button>
            </div>

            <div className={styles.dangerBlock}>
              <Text weight="semibold" size={400}>Restablecer todos los datos</Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Guarda una copia de seguridad automática y borra plantilla, meses y auditoría (conserva usuarios y columnas).
              </Text>
              <Button
                appearance="primary"
                style={{ backgroundColor: tokens.colorPaletteRedBackground3 }}
                icon={<ShieldRegular />}
                onClick={() => setDangerAction('reset_db')}
              >
                Restablecer todos los datos
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal creación / edición opción de catálogo */}
      <Dialog open={Boolean(catModal)} onOpenChange={(_, d) => !d.open && setCatModal(null)}>
        <DialogSurface style={{ maxWidth: '440px' }}>
          {catModal && (
            <DialogBody>
              <DialogTitle>
                {catModal.id ? 'Editar' : 'Añadir'} en {CATALOG_LABELS[catModal.catalogKey]}
              </DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <Field label={catModal.catalogKey === 'grupos' ? 'Grupo romano (I–XXXII) *' : 'Código'}>
                  <Input
                    value={catModal.code}
                    placeholder={
                      catModal.catalogKey === 'grupos'
                        ? 'Ej. XXVI o 26'
                        : catModal.catalogKey === 'categorias'
                          ? 'Ej. E'
                          : 'Opcional'
                    }
                    onChange={(_, d) => setCatModal({ ...catModal, code: d.value })}
                  />
                </Field>
                {catModal.catalogKey !== 'categorias' && (
                  <Field label="Nombre *">
                    <Input
                      value={catModal.label}
                      placeholder={
                        catModal.catalogKey === 'estamentos'
                          ? 'Ej. Cardiología'
                          : catModal.catalogKey === 'vinculos'
                            ? 'Ej. Subsidio'
                            : catModal.catalogKey === 'grupos'
                              ? 'Ej. Grupo 26'
                              : 'Ej. Especialista'
                      }
                      onChange={(_, d) => setCatModal({ ...catModal, label: d.value })}
                    />
                  </Field>
                )}
                {catModal.catalogKey !== 'grupos' && (
                  <Field
                    label={
                      catModal.catalogKey === 'categorias'
                        ? 'Nombre *'
                        : 'Nombre corto o alternativo (opcional)'
                    }
                  >
                    <Input
                      value={catModal.altName ?? ''}
                      placeholder={
                        catModal.catalogKey === 'categorias'
                          ? 'Ej. Cuadro, Técnico, Administrativo…'
                          : 'Ej. Nombre breve para mostrar en tabla'
                      }
                      onChange={(_, d) =>
                        setCatModal({
                          ...catModal,
                          altName: d.value,
                          ...(catModal.catalogKey === 'categorias' ? { label: d.value } : {}),
                        })
                      }
                    />
                  </Field>
                )}
                {catModal.catalogKey !== 'cargos' && (
                  <Field label="Descripción">
                    <Input
                      value={catModal.description ?? ''}
                      placeholder="Descripción clara para ayudar al usuario"
                      onChange={(_, d) => setCatModal({ ...catModal, description: d.value })}
                    />
                  </Field>
                )}
                <Field label="Orden">
                  <Input
                    type="number"
                    value={String(catModal.sortOrder)}
                    onChange={(_, d) => setCatModal({ ...catModal, sortOrder: Number(d.value) || 0 })}
                  />
                </Field>
                {catModal.catalogKey !== 'cargos' && (
                  <Switch
                    checked={catModal.active}
                    label="Activo (desactivar conserva registros históricos)"
                    onChange={(_, d) => setCatModal({ ...catModal, active: d.checked })}
                  />
                )}
              </DialogContent>
              <DialogActions>
                <Button appearance="secondary" onClick={() => setCatModal(null)}>
                  Cancelar
                </Button>
                <Button
                  appearance="primary"
                  disabled={
                    catModal.catalogKey === 'categorias'
                      ? !catModal.code.trim() && !catModal.altName?.trim()
                      : !catModal.label.trim() && !catModal.code.trim()
                  }
                  onClick={async () => {
                    try {
                      const trimmedAlt = catModal.altName?.trim() || '';
                      const rawLabel = catModal.label.trim();
                      const rawCode =
                        catModal.catalogKey === 'grupos'
                          ? normalizeGrupoLabel(catModal.code || rawLabel)
                          : (catModal.code.trim() || rawLabel.slice(0, 6).toUpperCase());
                      const effectiveLabel =
                        catModal.catalogKey === 'categorias'
                          ? trimmedAlt || rawLabel || rawCode
                          : rawLabel || rawCode;
                      await saveCatalog.mutateAsync({
                        ...catModal,
                        code: rawCode,
                        label: effectiveLabel,
                        altName: trimmedAlt,
                        description: catModal.description?.trim() || '',
                        active: catModal.catalogKey === 'cargos' ? true : catModal.active,
                      });
                      setCatModal(null);
                    } catch (err) {
                      pushBanner({
                        intent: 'error',
                        title: 'Error guardando catálogo',
                        body: err instanceof Error ? err.message : 'No se pudo guardar.',
                      });
                    }
                  }}
                >
                  {catModal.id ? 'Guardar cambios' : 'Añadir opción'}
                </Button>
              </DialogActions>
            </DialogBody>
          )}
        </DialogSurface>
      </Dialog>

      {/* Diálogo para agregar una columna nueva al esquema */}
      <Dialog open={newColumnOpen} onOpenChange={(_, d) => !d.open && !creatingColumn && setNewColumnOpen(false)}>
        <DialogSurface style={{ maxWidth: '440px' }}>
          <DialogBody>
            <DialogTitle>Agregar columna</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <Field label="Nombre de la columna">
                <Input
                  value={newColumnLabel}
                  placeholder="Ej. Guardias, Transporte, Observación…"
                  aria-label="Nombre de la columna nueva"
                  onChange={(_, d) => setNewColumnLabel(d.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCreateColumn();
                  }}
                />
              </Field>
              <Field label="Tipo de dato">
                <Dropdown
                  aria-label="Tipo de dato de la columna nueva"
                  value={NEW_COLUMN_TYPES.find((t) => t.value === newColumnType)?.label ?? 'Importe (dinero)'}
                  selectedOptions={[newColumnType]}
                  onOptionSelect={(_, d) => {
                    if (!d.optionValue) return;
                    const next = d.optionValue as FieldType;
                    setNewColumnType(next);
                    if (next !== 'money') setNewColumnSums(false);
                    else setNewColumnSums(true);
                  }}
                >
                  {NEW_COLUMN_TYPES.map((t) => (
                    <Option key={t.value} value={t.value} text={t.label}>
                      {t.label}
                    </Option>
                  ))}
                </Dropdown>
              </Field>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                {NEW_COLUMN_TYPES.find((t) => t.value === newColumnType)?.hint} La columna nueva
                sale visible en la plantilla, en el formulario del trabajador y al exportar a Excel.
              </Text>
              {newColumnType === 'money' && (
                <Switch
                  checked={newColumnSums}
                  label="Sumar al Total a cobrar"
                  onChange={(_, d) => setNewColumnSums(d.checked)}
                />
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" disabled={creatingColumn} onClick={() => setNewColumnOpen(false)}>
                Cancelar
              </Button>
              <Button
                appearance="primary"
                disabled={creatingColumn || !newColumnLabel.trim()}
                onClick={() => void handleCreateColumn()}
              >
                {creatingColumn ? 'Agregando…' : 'Agregar columna'}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      {/* Modal edición columna de esquema */}
      <Dialog open={Boolean(schemaModal)} onOpenChange={(_, d) => !d.open && setSchemaModal(null)}>
        <DialogSurface style={{ maxWidth: '540px' }}>
          {schemaModal && (
            <DialogBody>
              <DialogTitle>Editar columna «{schemaModal.label}»</DialogTitle>
              <DialogContent style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <Field label="Etiqueta">
                  <Input value={schemaModal.label} onChange={(_, d) => setSchemaModal({ ...schemaModal, label: d.value })} />
                </Field>
                <Field label="Tipo de dato">
                  <Dropdown
                    disabled={isSchemaLocked(schemaModal)}
                    value={fieldTypeLabel(schemaModal.fieldType)}
                    selectedOptions={[schemaModal.fieldType]}
                    onOptionSelect={(_, d) =>
                      d.optionValue && setSchemaModal({ ...schemaModal, fieldType: d.optionValue as FieldType })
                    }
                  >
                    {FIELD_TYPES.map((ft) => (
                      <Option key={ft.value} value={ft.value}>
                        {ft.label}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
                <Field label="Columna origen Excel">
                  <Input
                    disabled={isSchemaLocked(schemaModal)}
                    value={schemaModal.excelCol ?? ''}
                    onChange={(_, d) => setSchemaModal({ ...schemaModal, excelCol: d.value || null })}
                  />
                </Field>
                <Field label="Orden">
                  <Input
                    type="number"
                    value={String(schemaModal.sortOrder)}
                    onChange={(_, d) => setSchemaModal({ ...schemaModal, sortOrder: Number(d.value) || 0 })}
                  />
                </Field>
                <Field label="Nota" style={{ gridColumn: '1 / -1' }}>
                  <Input value={schemaModal.note} onChange={(_, d) => setSchemaModal({ ...schemaModal, note: d.value })} />
                </Field>
                <Text size={200} style={{ gridColumn: '1 / -1', color: tokens.colorNeutralForeground3 }}>
                  {isSchemaLocked(schemaModal)
                    ? 'Esta columna tiene candado (solo ID, Nombre y CI lo tienen): no se puede eliminar ni cambiar su tipo, su columna de Excel ni si es requerida. Sí puede cambiar su etiqueta y su nota, además del orden y las opciones de abajo.'
                    : 'Esta columna se puede editar completa y también eliminar.'}
                </Text>
                <Switch
                  checked={schemaModal.visible}
                  label="Visible por defecto"
                  onChange={(_, d) => setSchemaModal({ ...schemaModal, visible: d.checked })}
                />
                <Switch
                  checked={schemaModal.fieldType === 'money' && schemaModal.sumsToTotal}
                  disabled={schemaModal.fieldType !== 'money'}
                  label="Suma al total (solo importes)"
                  onChange={(_, d) => setSchemaModal({ ...schemaModal, sumsToTotal: d.checked })}
                />
                <Switch
                  disabled={isSchemaLocked(schemaModal)}
                  checked={schemaModal.required}
                  label="Requerido"
                  onChange={(_, d) => setSchemaModal({ ...schemaModal, required: d.checked })}
                />
                <Switch
                  checked={schemaModal.exportable}
                  label="Incluir al exportar"
                  onChange={(_, d) => setSchemaModal({ ...schemaModal, exportable: d.checked })}
                />
              </DialogContent>
              <DialogActions>
                {!isSchemaLocked(schemaModal) && (
                  <Button
                    appearance="outline"
                    icon={<DeleteRegular />}
                    style={{ marginRight: 'auto', color: tokens.colorPaletteRedForeground1 }}
                    onClick={() => setDeleteSchemaTarget(schemaModal)}
                  >
                    Eliminar columna
                  </Button>
                )}
                <Button appearance="secondary" onClick={() => setSchemaModal(null)}>
                  Cancelar
                </Button>
                <Button
                  appearance="primary"
                  onClick={async () => {
                    try {
                      await saveSchema.mutateAsync(schemaModal);
                      setSchemaModal(null);
                    } catch (err) {
                      pushBanner({
                        intent: 'error',
                        title: 'Error guardando columna',
                        body: err instanceof Error ? err.message : 'No se pudo guardar la columna.',
                      });
                    }
                  }}
                >
                  Guardar columna
                </Button>
              </DialogActions>
            </DialogBody>
          )}
        </DialogSurface>
      </Dialog>

      {/* Modal edición columna de esquema */}

      {/* Confirmación para eliminar una columna sin candado */}
      <Dialog
        open={Boolean(deleteSchemaTarget)}
        onOpenChange={(_, d) => !d.open && !deletingSchema && setDeleteSchemaTarget(null)}
      >
        <DialogSurface style={{ maxWidth: '440px' }}>
          {deleteSchemaTarget && (
            <DialogBody>
              <DialogTitle>Eliminar la columna «{deleteSchemaTarget.label}»</DialogTitle>
              <DialogContent>
                <Text>
                  La columna dejará de salir en la plantilla. Esto no se puede deshacer desde
                  aquí; si tiene dudas, guarde antes una copia en Respaldos.
                </Text>
              </DialogContent>
              <DialogActions>
                <Button
                  appearance="secondary"
                  disabled={deletingSchema}
                  onClick={() => setDeleteSchemaTarget(null)}
                >
                  Cancelar
                </Button>
                <Button
                  appearance="primary"
                  disabled={deletingSchema}
                  style={{ backgroundColor: tokens.colorPaletteRedBackground3 }}
                  onClick={async () => {
                    setDeletingSchema(true);
                    try {
                      await dataAdapter.deleteSchemaColumn(deleteSchemaTarget.key);
                      qc.invalidateQueries({ queryKey: qk.schema });
                      qc.invalidateQueries({ queryKey: ['workers'] });
                      qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
                      pushBanner({
                        intent: 'success',
                        title: 'Columna eliminada',
                        body: `Se eliminó la columna «${deleteSchemaTarget.label}».`,
                      });
                      if (schemaModal?.key === deleteSchemaTarget.key) setSchemaModal(null);
                      setDeleteSchemaTarget(null);
                    } catch (err) {
                      pushBanner({
                        intent: 'error',
                        title: 'No se pudo eliminar la columna',
                        body: err instanceof Error ? err.message : 'No se pudo eliminar la columna.',
                      });
                    } finally {
                      setDeletingSchema(false);
                    }
                  }}
                >
                  {deletingSchema ? 'Eliminando…' : 'Eliminar columna'}
                </Button>
              </DialogActions>
            </DialogBody>
          )}
        </DialogSurface>
      </Dialog>

      {/* Modal usuarios */}
      <Dialog open={Boolean(userModal)} onOpenChange={(_, d) => !d.open && setUserModal(null)}>
        <DialogSurface style={{ maxWidth: '460px' }}>
          {userModal && (
            <DialogBody>
              <DialogTitle>{userModal.id ? 'Editar usuario' : 'Nuevo usuario'}</DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <Avatar
                    size={56}
                    name={userModal.displayName || userModal.username || 'Usuario'}
                    image={userModal.avatarData ? { src: userModal.avatarData } : undefined}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <Button
                      size="small"
                      appearance="outline"
                      icon={<CameraRegular />}
                      onClick={() => setAvatarCropOpen(true)}
                    >
                      Cambiar foto circular…
                    </Button>
                    {userModal.avatarData && (
                      <Button
                        size="small"
                        appearance="subtle"
                        onClick={() => setUserModal({ ...userModal, avatarData: null })}
                      >
                        Quitar foto
                      </Button>
                    )}
                  </div>
                </div>
                <Field label="Usuario">
                  <Input
                    value={userModal.username}
                    disabled={Boolean(userModal.id)}
                    onChange={(_, d) => setUserModal({ ...userModal, username: d.value })}
                  />
                </Field>
                <Field label="Nombre visible">
                  <Input
                    value={userModal.displayName}
                    onChange={(_, d) => setUserModal({ ...userModal, displayName: d.value })}
                  />
                </Field>
                {!userModal.id && (
                  <Field label="Contraseña inicial (opcional; mín. 8 caracteres o automática)">
                    <Input
                      type="password"
                      value={userModal.initialPassword ?? ''}
                      placeholder="Vacío = generar clave temporal automática"
                      onChange={(_, d) => setUserModal({ ...userModal, initialPassword: d.value })}
                    />
                  </Field>
                )}
                <Field label="Rol">
                  <Dropdown
                    value={userModal.role === 'admin' ? 'Administrador' : 'Solo lectura'}
                    selectedOptions={[userModal.role]}
                    onOptionSelect={(_, d) =>
                      d.optionValue &&
                      setUserModal({ ...userModal, role: d.optionValue as 'admin' | 'reader' })
                    }
                  >
                    <Option value="admin">Administrador</Option>
                    <Option value="reader">Solo lectura</Option>
                  </Dropdown>
                </Field>
                <Switch
                  checked={userModal.canExport}
                  label="Permitir exportar Excel (para rol Lector)"
                  onChange={(_, d) => setUserModal({ ...userModal, canExport: d.checked })}
                />
                <Switch
                  checked={userModal.active}
                  label="Cuenta activa"
                  onChange={(_, d) => setUserModal({ ...userModal, active: d.checked })}
                />

                {userModal.id && (
                  <Button
                    size="small"
                    appearance="outline"
                    icon={<KeyResetRegular />}
                    onClick={async () => {
                      if (!userModal.id) return;
                      try {
                        const res = await dataAdapter.adminResetUserPassword(userModal.id, null);
                        qc.invalidateQueries({ queryKey: qk.users });
                        qc.invalidateQueries({ queryKey: qk.authAudit });
                        setIssuedCredentials({
                          username: userModal.username,
                          temporaryPassword: res.temporaryPassword,
                          recoveryCode: res.recoveryCode,
                        });
                        setUserModal(null);
                      } catch (err) {
                        pushBanner({
                          intent: 'error',
                          title: 'Error restableciendo clave',
                          body: err instanceof Error ? err.message : 'No se pudo generar clave temporal.',
                        });
                      }
                    }}
                  >
                    Generar nueva clave temporal + código de recuperación
                  </Button>
                )}
              </DialogContent>
              <DialogActions>
                <Button appearance="secondary" onClick={() => setUserModal(null)}>
                  Cancelar
                </Button>
                <Button
                  appearance="primary"
                  disabled={!userModal.username.trim() || !userModal.displayName.trim()}
                  onClick={async () => {
                    try {
                      const res = await saveUser.mutateAsync({
                        ...userModal,
                        initialPassword: userModal.initialPassword?.trim() || null,
                      });
                      if (res.recoveryCode || res.temporaryPassword) {
                        setIssuedCredentials({
                          username: userModal.username.trim(),
                          temporaryPassword: res.temporaryPassword,
                          recoveryCode: res.recoveryCode,
                        });
                      }
                      setUserModal(null);
                    } catch (err) {
                      pushBanner({
                        intent: 'error',
                        title: 'Error guardando usuario',
                        body: err instanceof Error ? err.message : 'No se pudo guardar el usuario.',
                      });
                    }
                  }}
                >
                  Guardar usuario
                </Button>
              </DialogActions>
            </DialogBody>
          )}
        </DialogSurface>
      </Dialog>

      {/* Confirmación fuerte Zona Peligrosa */}
      <Dialog
        open={Boolean(dangerAction)}
        onOpenChange={(_, d) => {
          if (!d.open) {
            setDangerAction(null);
            setDangerText('');
            setDangerPassword('');
          }
        }}
      >
        <DialogSurface style={{ maxWidth: '440px' }}>
          <DialogBody>
            <DialogTitle>Confirmación fuerte obligatoria</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <Text>
                Se guardará una copia de seguridad antes de ejecutar esta acción. Escriba exactamente{' '}
                <strong>{expectedPhrase}</strong> e ingrese su contraseña actual de administrador:
              </Text>
              <Field label={`Frase de confirmación (${expectedPhrase})`}>
                <Input
                  value={dangerText}
                  onChange={(_, d) => setDangerText(d.value)}
                  placeholder={expectedPhrase}
                  className="mono-num"
                />
              </Field>
              <Field label="Contraseña actual de administrador">
                <Input
                  type="password"
                  value={dangerPassword}
                  onChange={(_, d) => setDangerPassword(d.value)}
                  placeholder="Contraseña obligatoria"
                  autoComplete="current-password"
                />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                onClick={() => {
                  setDangerAction(null);
                  setDangerText('');
                  setDangerPassword('');
                }}
              >
                Cancelar
              </Button>
              <Button
                appearance="primary"
                style={{ backgroundColor: tokens.colorPaletteRedBackground3 }}
                disabled={dangerText.trim() !== expectedPhrase || !dangerPassword}
                onClick={handleConfirmDanger}
              >
                Ejecutar con respaldo
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      {/* Modal cuotas aprobadas por Área y Cargo */}
      <Dialog open={Boolean(approvedModal)} onOpenChange={(_, d) => !d.open && setApprovedModal(null)}>
        <DialogSurface style={{ maxWidth: '460px' }}>
          {approvedModal && (
            <DialogBody>
              <DialogTitle>Cuota de plazas aprobadas ({approvedModal.year})</DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <Field label="Área *">
                  <Dropdown
                    value={approvedModal.areaLabel}
                    selectedOptions={[approvedModal.areaLabel]}
                    onOptionSelect={(_, d) =>
                      d.optionValue && setApprovedModal({ ...approvedModal, areaLabel: d.optionValue })
                    }
                  >
                    {catalogs
                      .filter((c) => c.catalogKey === 'estamentos' && c.active)
                      .map((a) => (
                        <Option key={a.id} value={a.label}>
                          {a.label}
                        </Option>
                      ))}
                  </Dropdown>
                </Field>
                <Field label="Cargo (vacío = cuota general del Área)">
                  <Combobox
                    freeform
                    value={approvedModal.cargoLabel}
                    onOptionSelect={(_, d) =>
                      setApprovedModal({ ...approvedModal, cargoLabel: d.optionValue ?? '' })
                    }
                    onInput={(e) =>
                      setApprovedModal({
                        ...approvedModal,
                        cargoLabel: (e.target as HTMLInputElement).value,
                      })
                    }
                    placeholder="Ej. Médico Especialista o vacío"
                  >
                    {catalogs
                      .filter((c) => c.catalogKey === 'cargos' && c.active)
                      .map((c) => (
                        <Option key={c.id} value={c.label}>
                          {c.label}
                        </Option>
                      ))}
                  </Combobox>
                </Field>
                <Field label="Plazas aprobadas">
                  <Input
                    type="number"
                    className="mono-num"
                    value={String(approvedModal.approvedCount)}
                    onChange={(_, d) =>
                      setApprovedModal({
                        ...approvedModal,
                        approvedCount: Math.max(0, Number.parseInt(d.value, 10) || 0),
                      })
                    }
                  />
                </Field>
                <Field label="Nota">
                  <Input
                    value={approvedModal.note}
                    onChange={(_, d) => setApprovedModal({ ...approvedModal, note: d.value })}
                  />
                </Field>
              </DialogContent>
              <DialogActions>
                <Button appearance="secondary" onClick={() => setApprovedModal(null)}>
                  Cancelar
                </Button>
                <Button
                  appearance="primary"
                  disabled={!approvedModal.areaLabel.trim()}
                  onClick={async () => {
                    try {
                      await saveApprovedPosition.mutateAsync(approvedModal);
                      setApprovedModal(null);
                    } catch (err) {
                      pushBanner({
                        intent: 'error',
                        title: 'Error guardando cuota',
                        body: err instanceof Error ? err.message : 'No se pudo guardar la cuota.',
                      });
                    }
                  }}
                >
                  Guardar cuota
                </Button>
              </DialogActions>
            </DialogBody>
          )}
        </DialogSurface>
      </Dialog>

      <AvatarCropModal
        open={avatarCropOpen}
        initialAvatar={userModal?.avatarData ?? null}
        displayName={userModal?.displayName || userModal?.username || 'Usuario'}
        onClose={() => setAvatarCropOpen(false)}
        onConfirm={(dataUrl) => {
          if (userModal) setUserModal({ ...userModal, avatarData: dataUrl });
        }}
      />

      <Dialog
        open={Boolean(deleteCatTarget)}
        onOpenChange={(_, d) => {
          if (!d.open) {
            setDeleteCatTarget(null);
            setDeleteCatUsage(null);
          }
        }}
      >
        <DialogSurface style={{ maxWidth: '460px' }}>
          {deleteCatTarget && (
            <DialogBody>
              <DialogTitle>Confirmar eliminación de opción</DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <Text>
                  ¿Desea eliminar <strong>«{deleteCatTarget.label}»</strong>
                  {deleteCatTarget.code ? ` (código: ${deleteCatTarget.code})` : ''} del catálogo{' '}
                  <strong>{CATALOG_LABELS[deleteCatTarget.catalogKey]}</strong>?
                </Text>
                {deleteCatLoading ? (
                  <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                    Comprobando si esta opción está en uso…
                  </Text>
                ) : deleteCatUsage && (deleteCatUsage.workersCount > 0 || deleteCatUsage.approvedCount > 0) ? (
                  <MessageBar intent="warning">
                    <MessageBarBody>
                      Está en uso por{' '}
                      <strong>{deleteCatUsage.workersCount}</strong> trabajador(es)
                      {deleteCatUsage.approvedCount > 0
                        ? ` y ${deleteCatUsage.approvedCount} definición(es) en Plazas aprobadas`
                        : ''}
                      . No se puede eliminar; puede editarla y desactivarla en su lugar.
                    </MessageBarBody>
                  </MessageBar>
                ) : (
                  <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
                    No está en uso actualmente. Esta acción no se puede deshacer.
                  </Text>
                )}
              </DialogContent>
              <DialogActions>
                <Button
                  appearance="secondary"
                  onClick={() => {
                    setDeleteCatTarget(null);
                    setDeleteCatUsage(null);
                  }}
                >
                  Cancelar
                </Button>
                <Button
                  appearance="primary"
                  disabled={
                    deleteCatLoading ||
                    Boolean(deleteCatUsage && (deleteCatUsage.workersCount > 0 || deleteCatUsage.approvedCount > 0))
                  }
                  style={
                    deleteCatUsage && (deleteCatUsage.workersCount > 0 || deleteCatUsage.approvedCount > 0)
                      ? undefined
                      : { backgroundColor: tokens.colorPaletteRedBackground3, color: '#fff' }
                  }
                  onClick={async () => {
                    try {
                      await deleteCatalog.mutateAsync(deleteCatTarget.id);
                      pushBanner({
                        intent: 'success',
                        title: 'Opción eliminada',
                        body: `Se eliminó «${deleteCatTarget.label}» de ${CATALOG_LABELS[deleteCatTarget.catalogKey]}.`,
                      });
                      setDeleteCatTarget(null);
                      setDeleteCatUsage(null);
                    } catch (err) {
                      pushBanner({
                        intent: 'error',
                        title: 'No se pudo eliminar opción',
                        body: err instanceof Error ? err.message : 'Error al eliminar del catálogo.',
                      });
                    }
                  }}
                >
                  Eliminar opción
                </Button>
              </DialogActions>
            </DialogBody>
          )}
        </DialogSurface>
      </Dialog>

      <ExcelImportWizardModal
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
      />
    </div>
  );
}
