import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { DataTable, type DataColumnDef, type DataTableColumnMeta } from '../components/DataTable/DataTable';
import { AvatarCropModal } from '../components/AvatarCropModal';
import { ExcelImportWizardModal } from '../components/ExcelImportWizardModal';
import { romanToInt } from '../utils/roman';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Combobox,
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
  Switch,
  Text,
  tokens,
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
  MoneyRegular,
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
  SalaryScale,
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
    gap: '14px',
    height: '100%',
    minHeight: 0,
    overflowY: 'auto',
    paddingRight: '4px',
  },
  groupsBar: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  groupRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    flexWrap: 'wrap',
  },
  groupLabel: {
    fontSize: '12px',
    fontWeight: 600,
    color: tokens.colorNeutralForeground3,
    minWidth: '86px',
  },
  segTabs: {
    display: 'flex',
    gap: '6px',
    flexWrap: 'wrap',
  },
  segTab: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '8px',
    padding: '8px 14px',
    borderRadius: '6px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    color: tokens.colorNeutralForeground1,
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: 500,
    whiteSpace: 'nowrap',
  },
  segTabActive: {
    borderTopColor: tokens.colorBrandStroke1,
    borderRightColor: tokens.colorBrandStroke1,
    borderBottomColor: tokens.colorBrandStroke1,
    borderLeftColor: tokens.colorBrandStroke1,
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    color: tokens.colorBrandForeground1,
    fontWeight: 600,
    boxShadow: `inset 0 -2px 0 0 ${tokens.colorBrandForeground1}`,
  },
  twoCards: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
    gap: '14px',
  },
  bigCard: {
    padding: '18px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  dangerCard: {
    padding: '16px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorPaletteRedBorder2}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
});

const SECTIONS = [
  { key: 'catalogos', group: 'Datos', label: 'Catálogos', desc: 'Áreas, plazas, categorías, escala salarial, situación laboral y cargos. Edite cada opción con el botón de editar.', icon: <BookOpenRegular fontSize={18} /> },
  { key: 'escalas', group: 'Datos', label: 'Escalas salariales', desc: 'Importes de la escala salarial editables, con vigencia opcional. Recalculan los meses abiertos sin tocar los cerrados.', icon: <MoneyRegular fontSize={18} /> },
  { key: 'esquema', group: 'Datos', label: 'Esquema fijo', desc: 'Columnas, tipos, orden, visibilidad, origen Excel y suma al total. Columnas base protegidas.', icon: <BoardRegular fontSize={18} /> },
  { key: 'usuarios', group: 'Aplicación', label: 'Usuarios y permisos', desc: 'Cuentas Administrador y Solo lectura, avatares circulares, reseteo de clave y bitácora.', icon: <PeopleRegular fontSize={18} /> },
  { key: 'excel', group: 'Aplicación', label: 'Importar / Exportar', desc: 'Asistente guiado .xlsx (5 pasos) y exportación .xlsx con subtotales, filtros y vacantes.', icon: <DatabaseRegular fontSize={18} /> },
  { key: 'dashboard-cfg', group: 'Aplicación', label: 'Editar resumen', desc: 'Acceso rápido para personalizar las tarjetas y gráficos del Resumen.', icon: <BoardRegular fontSize={18} /> },
  { key: 'peligro', group: 'Aplicación', label: 'Zona peligrosa', desc: 'Acciones delicadas con copia de seguridad automática previa y confirmación escrita.', icon: <WarningRegular fontSize={18} /> },
] as const;

const CATALOG_LABELS: Record<CatalogItem['catalogKey'], string> = {
  estamentos: 'Áreas',
  categorias: 'Categorías',
  grupos: 'Escala salarial',
  vinculos: 'Situación laboral',
  cargos: 'Cargos',
  plazas: 'Plazas',
};

const FIELD_TYPES: Array<{ value: FieldType; label: string }> = [
  { value: 'money', label: 'Dinero (CUP)' },
  { value: 'text', label: 'Texto' },
  { value: 'integer', label: 'Entero' },
  { value: 'ci11', label: 'CI (11 dígitos)' },
  { value: 'catalog', label: 'Lista / Catálogo' },
  { value: 'boolean', label: 'Sí / No' },
  { value: 'date', label: 'Fecha' },
  { value: 'decimal_percent', label: 'Decimal / Porcentaje' },
  { value: 'long_text', label: 'Texto largo' },
  { value: 'calculated', label: 'Calculado' },
];

export function AdminPage() {
  const styles = useStyles();
  const qc = useQueryClient();
  const { adminSection, setAdminSection, setActiveRoute, activeMonthId, pushBanner } = useAppStore();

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
  const [newCatCode, setNewCatCode] = useState('');
  const [newCatLabel, setNewCatLabel] = useState('');
  const [catAdding, setCatAdding] = useState(false);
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

  // --- Escalas ---
  const [scaleDrafts, setScaleDrafts] = useState<Record<string, string>>({});
  const [scaleEffectiveDrafts, setScaleEffectiveDrafts] = useState<Record<string, string>>({});

  // --- Esquema ---
  const [schemaModal, setSchemaModal] = useState<SchemaColumn | null>(null);
  const [deleteColTarget, setDeleteColTarget] = useState<SchemaColumn | null>(null);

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

  const activeMeta = SECTIONS.find((s) => s.key === adminSection) ?? SECTIONS[0];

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

  const catRows = useMemo(() => {
    const rows = catalogs.filter((c) => c.catalogKey === catFilter);
    if (catFilter !== 'categorias') return rows;
    const seen = new Set<string>();
    return rows.filter((c) => { const k = c.code.trim().toUpperCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  }, [catalogs, catFilter]);

  const catCols = useMemo<DataColumnDef<CatalogItem>[]>(
    () => {
      const wrap = (v: unknown) => (
        <span title={String(v ?? '')} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.35 }}>
          {String(v ?? '') || '—'}
        </span>
      );
      if (catFilter === 'categorias') {
        return [
          { id: 'code', accessorKey: 'code', header: 'Código', meta: { label: 'Código', defaultWidth: 100, align: 'center' } satisfies DataTableColumnMeta },
          { id: 'altName', accessorKey: 'altName', header: 'Nombre', meta: { label: 'Nombre', defaultWidth: 360, isName: true } satisfies DataTableColumnMeta, cell: ({ row }) => wrap(row.original.altName?.trim() || row.original.label) },
        ];
      }
      if (catFilter === 'grupos') {
        return [
          { id: 'code', accessorKey: 'code', header: 'Código', meta: { label: 'Código', defaultWidth: 110, align: 'center' } satisfies DataTableColumnMeta },
          { id: 'label', accessorKey: 'label', header: 'Nombre', meta: { label: 'Nombre', defaultWidth: 320, isName: true } satisfies DataTableColumnMeta, cell: ({ row }) => { const n = romanToInt(row.original.code); return wrap(n ? `Grupo ${n}` : row.original.label); } },
        ];
      }
      return [
        { id: 'code', accessorKey: 'code', header: 'Código', meta: { label: 'Código', defaultWidth: 90, align: 'center' } satisfies DataTableColumnMeta },
        { id: 'label', accessorKey: 'label', header: 'Nombre', meta: { label: 'Nombre', defaultWidth: 280, isName: true } satisfies DataTableColumnMeta, cell: ({ getValue }) => wrap(getValue()) },
        { id: 'active', accessorKey: 'active', header: 'Estado', meta: { label: 'Estado', defaultWidth: 85, align: 'center' } satisfies DataTableColumnMeta, cell: ({ getValue }) => (getValue() ? 'Activo' : 'Inactivo') },
      ];
    },
    [catFilter, catRows]
  );

  const scaleRows = useMemo(() => scales.map((s) => ({ ...s, id: s.grupo })), [scales]);

  const scaleCols = useMemo<DataColumnDef<SalaryScale & { id: string }>[]>(
    () => [
      { id: 'grupo', accessorKey: 'grupo', header: 'Código', meta: { label: 'Código', defaultWidth: 85, align: 'center' } satisfies DataTableColumnMeta },
      { id: 'description', accessorKey: 'description', header: 'Descripción', meta: { label: 'Descripción', defaultWidth: 215, isName: true } satisfies DataTableColumnMeta },
      {
        id: 'effectiveFrom',
        accessorKey: 'effectiveFrom',
        header: 'Vigencia (YYYY-MM)',
        meta: { label: 'Vigencia', defaultWidth: 145, align: 'center' } satisfies DataTableColumnMeta,
        cell: ({ row }) => {
          const g = row.original.grupo;
          const val = scaleEffectiveDrafts[g] ?? row.original.effectiveFrom ?? '';
          return (
            <Input
              size="small"
              className="mono-num"
              placeholder="Siempre"
              value={val}
              onChange={(_, d) => setScaleEffectiveDrafts((prev) => ({ ...prev, [g]: d.value }))}
              style={{ width: '115px' }}
            />
          );
        },
      },
      {
        id: 'salarioEscalaCents',
        accessorKey: 'salarioEscalaCents',
        header: 'Salario escala (CUP)',
        meta: { label: 'Salario escala', defaultWidth: 200, align: 'right' } satisfies DataTableColumnMeta,
        cell: ({ row }) => {
          const g = row.original.grupo;
          const draft = scaleDrafts[g] ?? formatCubanCents(row.original.salarioEscalaCents);
          const eff = (scaleEffectiveDrafts[g] ?? row.original.effectiveFrom ?? '').trim();
          return (
            <div style={{ display: 'flex', gap: '4px', alignItems: 'center', width: '100%' }}>
              <Input
                size="small"
                className="mono-num"
                value={draft}
                onChange={(_, d) => setScaleDrafts((prev) => ({ ...prev, [g]: d.value }))}
                style={{ width: '115px' }}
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
                      ...row.original,
                      salarioEscalaCents: parsed.cents,
                      effectiveFrom: eff || null,
                    });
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
                OK
              </Button>
            </div>
          );
        },
      },
    ],
    [scaleDrafts, scaleEffectiveDrafts, saveScale, pushBanner]
  );

  const schemaRows = useMemo(() => schema.map((c) => ({ ...c, id: c.key })), [schema]);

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
            {row.original.lockedBase && <LockClosedRegular fontSize={13} />}
            <strong>{row.original.label}</strong>
          </span>
        ),
      },
      { id: 'fieldType', accessorKey: 'fieldType', header: 'Tipo', meta: { label: 'Tipo', defaultWidth: 115 } satisfies DataTableColumnMeta },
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

  return (
    <div className={styles.page}>
      <div>
        <Text size={600} weight="semibold" style={{ display: 'block' }}>
          Administración
        </Text>
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
          Configuración exclusiva para cuentas de Administrador
        </Text>
      </div>

      {/* Dos grupos etiquetados con pestañas segmentadas */}
      <div className={styles.groupsBar}>
        {(['Datos', 'Aplicación'] as const).map((grp) => (
          <div key={grp} className={styles.groupRow}>
            <span className={styles.groupLabel}>{grp}</span>
            <div className={styles.segTabs}>
              {SECTIONS.filter((s) => s.group === grp).map((sec) => {
                const active = sec.key === adminSection;
                return (
                  <button
                    key={sec.key}
                    type="button"
                    className={`${styles.segTab} ${active ? styles.segTabActive : ''}`}
                    onClick={() => {
                      if (sec.key === 'dashboard-cfg') {
                        setActiveRoute('dashboard');
                      } else {
                        setAdminSection(sec.key);
                      }
                    }}
                  >
                    {sec.icon}
                    <span>{sec.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <MessageBar intent="info">
        <MessageBarBody>{activeMeta.desc}</MessageBarBody>
      </MessageBar>

      {/* --- CATÁLOGOS --- */}
      {adminSection === 'catalogos' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, minHeight: '340px' }}>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {(['estamentos', 'categorias', 'grupos', 'vinculos', 'cargos', 'plazas'] as const).map((k) => (
              <Button
                key={k}
                size="small"
                appearance={catFilter === k ? 'primary' : 'outline'}
                onClick={() => setCatFilter(k)}
              >
                {CATALOG_LABELS[k]}
              </Button>
            ))}
            <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
              {(catFilter === 'categorias' || catFilter === 'grupos') && (
                <Input
                  size="small"
                  value={newCatCode}
                  onChange={(_, d) => setNewCatCode(d.value)}
                  onInput={(e) => setNewCatCode((e.target as HTMLInputElement).value)}
                  placeholder={catFilter === 'categorias' ? 'Código (ej. E)…' : 'Romano (ej. XXVI)…'}
                  style={{ width: '132px' }}
                  aria-label="Código del nuevo elemento"
                />
              )}
              <Input
                size="small"
                value={newCatLabel}
                onChange={(_, d) => setNewCatLabel(d.value)}
                onInput={(e) => setNewCatLabel((e.target as HTMLInputElement).value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && newCatLabel.trim() && !catAdding) {
                    e.preventDefault();
                    const trimmed = newCatLabel.trim();
                    const code = (newCatCode.trim() || trimmed.slice(0, 6)).toUpperCase();
                    setCatAdding(true);
                    try {
                      await saveCatalog.mutateAsync({
                        id: '',
                        catalogKey: catFilter,
                        code,
                        label: trimmed,
                        altName: catFilter === 'categorias' || catFilter === 'grupos' ? trimmed : '',
                        sortOrder: catRows.length * 10 + 10,
                        active: true,
                      });
                      setNewCatLabel('');
                      setNewCatCode('');
                      pushBanner({
                        intent: 'success',
                        title: 'Opción añadida',
                        body: `Se agregó «${trimmed}» a ${CATALOG_LABELS[catFilter]}.`,
                      });
                    } catch (err) {
                      pushBanner({
                        intent: 'error',
                        title: 'Error en catálogo',
                        body: err instanceof Error ? err.message : 'No se pudo guardar.',
                      });
                    } finally {
                      setCatAdding(false);
                    }
                  }
                }}
                placeholder={
                  catFilter === 'estamentos'
                    ? 'Nueva Área…'
                    : catFilter === 'categorias'
                      ? 'Nombre de categoría…'
                      : catFilter === 'plazas'
                        ? 'Nueva plaza…'
                        : catFilter === 'grupos'
                          ? 'Nombre (ej. Grupo 26)…'
                          : catFilter === 'vinculos'
                            ? 'Nueva situación laboral…'
                            : 'Nuevo cargo…'
                }
                aria-label={`Nuevo elemento en ${CATALOG_LABELS[catFilter]}`}
              />
              <Button
                size="small"
                appearance="primary"
                icon={<AddRegular />}
                disabled={!newCatLabel.trim() || catAdding}
                onClick={async () => {
                  const trimmed = newCatLabel.trim();
                  if (!trimmed) {
                    pushBanner({
                      intent: 'warning',
                      title: 'Escriba un nombre',
                      body: `Indique el nombre de la nueva opción para ${CATALOG_LABELS[catFilter]}.`,
                    });
                    return;
                  }
                  const code = (newCatCode.trim() || trimmed.slice(0, 6)).toUpperCase();
                  setCatAdding(true);
                  try {
                    await saveCatalog.mutateAsync({
                      id: '',
                      catalogKey: catFilter,
                      code,
                      label: trimmed,
                      altName: catFilter === 'categorias' || catFilter === 'grupos' ? trimmed : '',
                      sortOrder: catRows.length * 10 + 10,
                      active: true,
                    });
                    setNewCatLabel('');
                    setNewCatCode('');
                    pushBanner({
                      intent: 'success',
                      title: 'Opción añadida',
                      body: `Se agregó «${trimmed}» a ${CATALOG_LABELS[catFilter]}.`,
                    });
                  } catch (err) {
                    pushBanner({
                      intent: 'error',
                      title: 'Error en catálogo',
                      body: err instanceof Error ? err.message : 'No se pudo guardar.',
                    });
                  } finally {
                    setCatAdding(false);
                  }
                }}
              >
                {catAdding ? 'Añadiendo…' : 'Añadir'}
              </Button>
            </div>
          </div>
          <DataTable
            tableId="admin-catalogos"
            rows={catRows}
            columns={catCols}
            getSearchText={(c) => `${c.code} ${c.label}`}
            maxHeight="250px"
            canEdit
            onEditRow={(c) => setCatModal(c)}
            onDeleteRow={async (c) => {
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
            }}
          />

          {catFilter === 'estamentos' && (
            <Card style={{ padding: '14px', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <Text size={400} weight="semibold" style={{ display: 'block' }}>
                    Plazas aprobadas por Área y Cargo (vigencia {approvedYear})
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
                  <Card style={{ padding: '8px 12px' }}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Total aprobadas</Text>
                    <Text size={500} weight="semibold" className="tabular-nums">
                      {formatIntegerLocale(approvedOverview.totalApproved)}
                    </Text>
                  </Card>
                  <Card style={{ padding: '8px 12px' }}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Cubiertas</Text>
                    <Text size={500} weight="semibold" className="tabular-nums">
                      {formatIntegerLocale(approvedOverview.totalOccupied)}
                    </Text>
                  </Card>
                  <Card style={{ padding: '8px 12px' }}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>Vacantes en plantilla</Text>
                    <Text size={500} weight="semibold" className="tabular-nums">
                      {formatIntegerLocale(approvedOverview.totalVacantRegistered)}
                    </Text>
                  </Card>
                  <Card style={{ padding: '8px 12px' }}>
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
                  </Card>
                </div>
              )}

              <div style={{ maxHeight: '280px', overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: '6px' }}>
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
            </Card>
          )}
        </div>
      )}

      {/* --- ESCALAS SALARIALES --- */}
      {adminSection === 'escalas' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: 1, minHeight: '340px' }}>
          <DataTable
            tableId="admin-escalas"
            rows={scaleRows}
            columns={scaleCols}
            getSearchText={(s) => `${s.grupo} ${s.description}`}
            topActions={
              <Button
                size="small"
                appearance="primary"
                onClick={async () => {
                  try {
                    const updated = await dataAdapter.recalculateOpenMonthsFromScales();
                    qc.invalidateQueries({ queryKey: ['workers'] });
                    qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
                    qc.invalidateQueries({ queryKey: ['compare'] });
                    pushBanner({
                      intent: 'success',
                      title: 'Meses abiertos recalculados',
                      body: `Se actualizaron ${updated} trabajadores respetando vigencia y meses cerrados.`,
                    });
                  } catch (err) {
                    pushBanner({
                      intent: 'error',
                      title: 'Error recalculando escalas',
                      body: err instanceof Error ? err.message : 'No se pudieron recalcular los meses.',
                    });
                  }
                }}
              >
                Recalcular meses abiertos
              </Button>
            }
          />
        </div>
      )}

      {/* --- ESQUEMA FIJO --- */}
      {adminSection === 'esquema' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: 1, minHeight: '340px' }}>
          <DataTable
            tableId="admin-esquema"
            rows={schemaRows}
            columns={schemaCols}
            getSearchText={(c) => `${c.label} ${c.key} ${c.note} ${c.excelCol ?? ''}`}
            canEdit
            onEditRow={(c) => setSchemaModal(c)}
            onDeleteRow={(c) => {
              if (c.lockedBase) {
                pushBanner({
                  intent: 'warning',
                  title: 'Columna base protegida',
                  body: 'Las columnas base con candado no pueden eliminarse.',
                });
                return;
              }
              setDeleteColTarget(c);
            }}
            topActions={
              <Button
                size="small"
                appearance="primary"
                icon={<AddRegular />}
                onClick={() =>
                  setSchemaModal({
                    key: `campo_${Date.now().toString().slice(-4)}`,
                    label: 'Nuevo concepto',
                    fieldType: 'money',
                    note: '',
                    sortOrder: (schema.length + 1) * 10,
                    visible: true,
                    sumsToTotal: true,
                    excelCol: null,
                    required: false,
                    uniqueInMonth: false,
                    defaultValue: '0',
                    catalogKey: null,
                    formula: null,
                    format: 'CUP',
                    width: 120,
                    editableByRole: 'admin',
                    exportable: true,
                    lockedBase: false,
                  })
                }
              >
                Añadir columna
              </Button>
            }
          />
        </div>
      )}

      {/* --- USUARIOS Y BITÁCORA --- */}
      {adminSection === 'usuarios' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', flex: 1, minHeight: '340px' }}>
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
            <Card style={{ padding: '12px 14px', borderRadius: '8px' }}>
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
            </Card>
          )}
        </div>
      )}

      {/* --- IMPORTAR / EXPORTAR --- */}
      {adminSection === 'excel' && (
        <div className={styles.twoCards}>
          <Card className={styles.bigCard}>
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
          </Card>

          <Card className={styles.bigCard}>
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
          </Card>
        </div>
      )}

      {/* --- ZONA PELIGROSA --- */}
      {adminSection === 'peligro' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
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

          <div className={styles.twoCards}>
            <div className={styles.dangerCard}>
              <Text weight="semibold" size={400}>Vaciar un mes</Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Elimina los trabajadores del mes seleccionado manteniendo el periodo y creando respaldo verificado previo.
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

            <div className={styles.dangerCard}>
              <Text weight="semibold" size={400}>Eliminar mes completo</Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Borra el mes y su auditoría previa copia de seguridad con verificación de integridad.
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

            <div className={styles.dangerCard}>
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
                Restablecer BD
              </Button>
            </div>
          </div>

          <Card style={{ padding: '14px', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <Text weight="semibold" size={300}>
                Respaldos verificados recientes ({backups.length})
              </Text>
              <Button
                size="small"
                appearance="outline"
                icon={<ShieldCheckmarkRegular />}
                onClick={async () => {
                  try {
                    const b = await createBackup.mutateAsync();
                    pushBanner({
                      intent: 'success',
                      title: 'Respaldo verificado creado',
                      body: `${b.path} (${b.verifiedTables})`,
                    });
                  } catch (err) {
                    pushBanner({
                      intent: 'error',
                      title: 'No se pudo crear la copia de seguridad',
                      body: err instanceof Error ? err.message : 'Intente nuevamente.',
                    });
                  }
                }}
              >
                Crear copia de seguridad ahora
              </Button>
            </div>
            {backups.length === 0 ? (
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Aún no se han guardado copias de seguridad.
              </Text>
            ) : (
              backups.slice(0, 8).map((b) => (
                <div
                  key={b.id || b.sha256 + b.createdAt}
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}
                >
                  <Text size={200} className="mono-num" style={{ flex: 1 }}>
                    {b.integrityOk ? 'Correcta' : 'Revisar'} · {b.path} · {b.verifiedTables} · {formatDateTimeLocale(b.createdAt)}
                  </Text>
                  <Button
                    size="small"
                    appearance="subtle"
                    onClick={() => {
                      setRestorePath(b.path);
                      setRestoreSha(b.sha256);
                      setRestoreConfirm('');
                    }}
                  >
                    Seleccionar
                  </Button>
                </div>
              ))
            )}
          </Card>

          <Card style={{ padding: '14px', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <Text weight="semibold" size={400}>
              Restaurar respaldo verificado
            </Text>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
              Comprueba que la copia de seguridad esté sana antes de restaurarla. Antes de reemplazar los datos actuales se guarda otra copia automática, y si algo falla no se pierde información. Al terminar se cerrarán las sesiones abiertas.
            </Text>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '8px', alignItems: 'end' }}>
              <Field label="Ubicación del archivo de copia de seguridad">
                <Input
                  value={restorePath}
                  onChange={(_, d) => setRestorePath(d.value)}
                  placeholder="Seleccione un respaldo o indique la ruta completa…"
                  className="mono-num"
                />
              </Field>
              <Button
                appearance="outline"
                onClick={async () => {
                  try {
                    const picked = await dataAdapter.pickBackupFile();
                    if (picked) {
                      setRestorePath(picked);
                      setRestoreSha('');
                    }
                  } catch (err) {
                    pushBanner({
                      intent: 'error',
                      title: 'No se pudo seleccionar archivo',
                      body: err instanceof Error ? err.message : 'Error abriendo selector.',
                    });
                  }
                }}
              >
                Examinar…
              </Button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <Field label="Código de verificación (opcional)">
                <Input
                  value={restoreSha}
                  onChange={(_, d) => setRestoreSha(d.value)}
                  placeholder="Se completa solo al elegir de la lista"
                  className="mono-num"
                />
              </Field>
              <Field label="Escriba exactamente: RESTAURAR RESPALDO">
                <Input
                  value={restoreConfirm}
                  onChange={(_, d) => setRestoreConfirm(d.value)}
                  placeholder="RESTAURAR RESPALDO"
                  className="mono-num"
                />
              </Field>
            </div>
            <Field label="Contraseña actual del administrador (obligatoria)">
              <Input
                type="password"
                value={restorePassword}
                onChange={(_, d) => setRestorePassword(d.value)}
                placeholder="Ingrese su contraseña para autorizar la restauración"
                autoComplete="current-password"
              />
            </Field>
            <div>
              <Button
                appearance="primary"
                style={{ backgroundColor: tokens.colorPaletteRedBackground3 }}
                disabled={
                  restoring ||
                  !restorePath.trim() ||
                  restoreConfirm.trim() !== 'RESTAURAR RESPALDO' ||
                  !restorePassword
                }
                onClick={async () => {
                  setRestoring(true);
                  try {
                    const res = await dataAdapter.restoreBackup(
                      restorePath.trim(),
                      restoreSha.trim() || null,
                      restoreConfirm.trim(),
                      restorePassword
                    );
                    setRestorePassword('');
                    qc.clear();
                    pushBanner({
                      intent: 'success',
                      title: 'Base de datos restaurada',
                      body: `Restaurado desde ${res.restoredFromPath}. Respaldo previo: ${res.safetyBackup.path}. Inicie sesión nuevamente.`,
                    });
                  } catch (err) {
                    setRestorePassword('');
                    pushBanner({
                      intent: 'error',
                      title: 'Restauración cancelada (base intacta)',
                      body: err instanceof Error ? err.message : 'No se pudo restaurar el respaldo.',
                    });
                  } finally {
                    setRestoring(false);
                  }
                }}
              >
                {restoring ? 'Verificando y restaurando…' : 'Restaurar respaldo ahora'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Modal edición opción de catálogo */}
      <Dialog open={Boolean(catModal)} onOpenChange={(_, d) => !d.open && setCatModal(null)}>
        <DialogSurface style={{ maxWidth: '420px' }}>
          {catModal && (
            <DialogBody>
              <DialogTitle>Editar opción de catálogo</DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <Field label="Código">
                  <Input
                    value={catModal.code}
                    onChange={(_, d) => setCatModal({ ...catModal, code: d.value })}
                  />
                </Field>
                {catModal.catalogKey !== 'categorias' && (
                  <Field label="Nombre *">
                    <Input
                      value={catModal.label}
                      onChange={(_, d) => setCatModal({ ...catModal, label: d.value })}
                    />
                  </Field>
                )}
                {catModal.catalogKey !== 'grupos' && (
                <Field
                  label={
                    catModal.catalogKey === 'categorias'
                      ? 'Nombre *'
                      : 'Nombre para mostrar (opcional)'
                  }
                >
                  <Input
                    value={catModal.altName ?? ''}
                    placeholder={
                      catModal.catalogKey === 'categorias'
                        ? 'Ej. Cuadro, Técnico, Administrativo…'
                        : 'Ej. Nombre corto o completo para la tabla'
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
                {catModal.catalogKey !== 'categorias' && catModal.catalogKey !== 'grupos' && (
                <Field label="Ayuda breve (se muestra al pasar el cursor en Plantilla)">
                  <Input
                    value={catModal.description ?? ''}
                    placeholder="Ej. Personal técnico de nivel medio"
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
                <Switch
                  checked={catModal.active}
                  label="Activo (desactivar conserva registros históricos)"
                  onChange={(_, d) => setCatModal({ ...catModal, active: d.checked })}
                />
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
                      : !catModal.label.trim()
                  }
                  onClick={async () => {
                    try {
                      const trimmedAlt = catModal.altName?.trim() || '';
                      const trimmedCode = catModal.code.trim();
                      const effectiveLabel =
                        catModal.catalogKey === 'categorias'
                          ? trimmedAlt || catModal.label.trim() || trimmedCode
                          : catModal.label.trim();
                      await saveCatalog.mutateAsync({
                        ...catModal,
                        code: trimmedCode,
                        label: effectiveLabel,
                        altName: trimmedAlt,
                        description: catModal.description?.trim() || '',
                      });
                      setCatModal(null);
                    } catch (err) {
                      pushBanner({
                        intent: 'error',
                        title: 'Error actualizando catálogo',
                        body: err instanceof Error ? err.message : 'No se pudo guardar.',
                      });
                    }
                  }}
                >
                  Guardar cambios
                </Button>
              </DialogActions>
            </DialogBody>
          )}
        </DialogSurface>
      </Dialog>

      {/* Modal edición columna de esquema */}
      <Dialog open={Boolean(schemaModal)} onOpenChange={(_, d) => !d.open && setSchemaModal(null)}>
        <DialogSurface style={{ maxWidth: '540px' }}>
          {schemaModal && (
            <DialogBody>
              <DialogTitle>Editar columna de esquema</DialogTitle>
              <DialogContent style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <Field label="Etiqueta">
                  <Input value={schemaModal.label} onChange={(_, d) => setSchemaModal({ ...schemaModal, label: d.value })} />
                </Field>
                <Field label="Tipo de dato">
                  <Dropdown
                    disabled={schemaModal.lockedBase}
                    value={FIELD_TYPES.find((t) => t.value === schemaModal.fieldType)?.label ?? schemaModal.fieldType}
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
                <Switch
                  checked={schemaModal.visible}
                  label="Visible por defecto"
                  onChange={(_, d) => setSchemaModal({ ...schemaModal, visible: d.checked })}
                />
                <Switch
                  checked={schemaModal.sumsToTotal}
                  label="Suma al total"
                  onChange={(_, d) => setSchemaModal({ ...schemaModal, sumsToTotal: d.checked })}
                />
                <Switch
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

      {/* Modal confirmar borrado columna */}
      <Dialog open={Boolean(deleteColTarget)} onOpenChange={(_, d) => !d.open && setDeleteColTarget(null)}>
        <DialogSurface style={{ maxWidth: '440px' }}>
          <DialogBody>
            <DialogTitle>Eliminar columna "{deleteColTarget?.label}"</DialogTitle>
            <DialogContent>
              Advertencia de dependencias: eliminar esta columna retirará su aporte de los totales calculados en meses abiertos y de futuras exportaciones.
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setDeleteColTarget(null)}>
                Cancelar
              </Button>
              <Button
                appearance="primary"
                style={{ backgroundColor: tokens.colorPaletteRedBackground3 }}
                onClick={async () => {
                  if (!deleteColTarget) return;
                  try {
                    await dataAdapter.deleteSchemaColumn(deleteColTarget.key);
                    qc.invalidateQueries({ queryKey: qk.schema });
                    qc.invalidateQueries({ queryKey: ['workers'] });
                    qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
                    setDeleteColTarget(null);
                  } catch (err) {
                    pushBanner({
                      intent: 'error',
                      title: 'No se pudo eliminar columna',
                      body: err instanceof Error ? err.message : 'Error eliminando columna.',
                    });
                  }
                }}
              >
                Eliminar columna
              </Button>
            </DialogActions>
          </DialogBody>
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
