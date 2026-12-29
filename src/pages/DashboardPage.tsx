import { useMemo, useState } from 'react';
import {
  Button,
  Card,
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
  Option,
  Text,
  tokens,
} from '@fluentui/react-components';
import {
  AddRegular,
  ArrowDownRegular,
  ArrowUpRegular,
  CheckmarkRegular,
  DeleteRegular,
  DismissRegular,
  SettingsRegular,
} from '@fluentui/react-icons';
import { EChartPanel } from '../components/EChartPanel';
import {
  useCatalogsQuery,
  useDashboardSummaryQuery,
  useDashboardWidgetsQuery,
  useMonthsQuery,
  useSalaryScalesQuery,
  useSaveDashboardMutation,
  useSchemaQuery,
} from '../api/hooks';
import type { DashboardFilter, DashboardWidget } from '../api/types';
import { useAppStore, type DashboardColorPreset } from '../store/useAppStore';
import { resolveAccentRgb, resolveAccentSwatch } from '../theme/fluentTheme';
import { formatCubanCents, formatCubanCentsCompact, formatIntegerLocale } from '../utils/format';
import { romanToInt } from '../utils/roman';

const useStyles = makeStyles({
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    overflowY: 'auto',
    height: '100%',
    paddingRight: '4px',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap',
  },
  summaryGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))',
    gap: '10px',
  },
  summaryCard: {
    padding: '12px 14px',
    borderRadius: '8px',
    cursor: 'pointer',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    transition: 'transform 140ms ease, border-color 140ms ease',
    ':hover': {
      borderTopColor: tokens.colorBrandStroke1,
      borderRightColor: tokens.colorBrandStroke1,
      borderBottomColor: tokens.colorBrandStroke1,
      borderLeftColor: tokens.colorBrandStroke1,
      transform: 'translateY(-1px)',
    },
  },
  chartsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))',
    gap: '14px',
  },
  chartCard: {
    padding: '14px 16px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  widgetRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '9px 12px',
    borderRadius: '6px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
  },
  builderBox: {
    padding: '14px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  builderGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
    gap: '12px',
    alignItems: 'end',
  },
  emptyCard: {
    padding: '28px',
    borderRadius: '8px',
    border: `1px dashed ${tokens.colorNeutralStroke1}`,
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    alignItems: 'center',
  },
});

const METRIC_LABELS: Record<DashboardWidget['metric'], string> = {
  count: 'Conteo de registros',
  sum: 'Suma (CUP)',
  avg: 'Promedio (CUP)',
  vacantes: 'Plazas vacantes',
  pluriempleo: 'Pluriempleo',
  mision: 'En misión',
  cuadros: 'Cuadros (dirigentes)',
};

const GROUP_BY_LABELS: Record<NonNullable<DashboardWidget['groupBy']>, string> = {
  estamento: 'Área',
  estamento_con_cuadros: 'Área (Cuadros aparte)',
  categoria: 'Categoría',
  grupo: 'Grupo',
  vinculo: 'Situación laboral',
  cargo: 'Cargo',
  plaza: 'Plaza',
};

const CHART_TYPE_LABELS: Record<NonNullable<DashboardWidget['chartType']>, string> = {
  bar: 'Barras',
  stacked_bar: 'Barras apiladas',
  line: 'Líneas',
  pie: 'Pastel',
};

const FILTER_KEY_OPTIONS = [
  { value: '', label: 'Sin filtro adicional' },
  { value: 'estamento', label: 'Área' },
  { value: 'categoria', label: 'Categoría' },
  { value: 'grupo', label: 'Escala salarial' },
  { value: 'vinculo', label: 'Situación laboral' },
  { value: 'plazaOcupada', label: 'Estado de plaza' },
  { value: 'esCuadro', label: 'Es Cuadro' },
  { value: 'enMision', label: 'En misión' },
  { value: 'certificado_medico', label: 'Certificado médico' },
  { value: 'licencia_maternidad', label: 'Licencia maternidad' },
] as const;

const BOOLEAN_FILTER_KEYS = new Set([
  'plazaOcupada',
  'esCuadro',
  'enMision',
  'certificado_medico',
  'licencia_maternidad',
]);

export function DashboardPage({ effectiveMode }: { effectiveMode: 'light' | 'dark' }) {
  const styles = useStyles();
  const {
    sessionUser,
    dashboardMonthId,
    setDashboardMonthId,
    setActiveMonthId,
    setActiveRoute,
    setPlantillaQuickFilter,
    accentPreset,
    dashboardColorPreset,
    setDashboardColorPreset,
    pushBanner,
  } = useAppStore();
  const isAdmin = sessionUser?.role === 'admin';

  const { data: months = [] } = useMonthsQuery();
  const selectedMonthId = months.some((m) => m.monthId === dashboardMonthId)
    ? dashboardMonthId
    : months[0]?.monthId ?? '';

  const [filterEstamento, setFilterEstamento] = useState('');
  const [filterGrupo, setFilterGrupo] = useState('');
  const [filterCargo, setFilterCargo] = useState('');
  const [filterPlaza, setFilterPlaza] = useState('');
  const [filterSearch, setFilterSearch] = useState('');

  const dashboardFilter = useMemo<DashboardFilter | undefined>(() => {
    const f: DashboardFilter = {};
    if (filterEstamento.trim()) f.estamentos = [filterEstamento.trim()];
    if (filterGrupo.trim()) f.grupos = [filterGrupo.trim()];
    if (filterCargo.trim()) f.cargos = [filterCargo.trim()];
    if (filterPlaza.trim()) f.plazas = [filterPlaza.trim()];
    if (filterSearch.trim()) f.search = filterSearch.trim();
    return Object.keys(f).length > 0 ? f : undefined;
  }, [filterEstamento, filterGrupo, filterCargo, filterPlaza, filterSearch]);

  const { data: catalogs = [] } = useCatalogsQuery();
  const { data: schema = [] } = useSchemaQuery();
  const { data: scales = [] } = useSalaryScalesQuery();
  const { data: widgets = [] } = useDashboardWidgetsQuery();
  const { data: summary, error: summaryError } = useDashboardSummaryQuery(
    selectedMonthId,
    dashboardFilter
  );
  const saveDashboard = useSaveDashboardMutation();

  const estamentoOpts = useMemo(
    () =>
      catalogs.filter(
        (c) => c.catalogKey === 'estamentos' && c.active && c.label.toLowerCase() !== 'cuadros'
      ),
    [catalogs]
  );
  const categoriaOpts = useMemo(
    () => catalogs.filter((c) => c.catalogKey === 'categorias' && c.active),
    [catalogs]
  );
  const vinculoOpts = useMemo(
    () => catalogs.filter((c) => c.catalogKey === 'vinculos' && c.active),
    [catalogs]
  );

  const numericColumns = useMemo(() => {
    const cols = schema
      .filter((c) => c.fieldType === 'money' || c.fieldType === 'integer' || c.key === 'total_calculado')
      .map((c) => ({ key: c.key, label: c.label, isMoney: c.fieldType === 'money' || c.key === 'total_calculado' }));
    if (!cols.some((c) => c.key === 'total_calculado')) {
      cols.unshift({ key: 'total_calculado', label: 'Total a pagar', isMoney: true });
    }
    return cols;
  }, [schema]);

  const activeFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (filterEstamento) parts.push(`Área: ${filterEstamento}`);
    if (filterGrupo) parts.push(`Escala salarial: ${filterGrupo}`);
    if (filterCargo.trim()) parts.push(`Cargo: ${filterCargo.trim()}`);
    if (filterPlaza.trim()) parts.push(`Plaza: ${filterPlaza.trim()}`);
    if (filterSearch.trim()) parts.push(`Búsqueda: "${filterSearch.trim()}"`);
    return parts;
  }, [filterEstamento, filterGrupo, filterCargo, filterPlaza, filterSearch]);

  // Estado borrador del modal Editar Resumen (Cancelar descarta todo, Guardar aplica)
  const [editorOpen, setEditorOpen] = useState(false);
  const [draftWidgets, setDraftWidgets] = useState<DashboardWidget[]>([]);
  const [draftPalette, setDraftPalette] = useState<DashboardColorPreset>(dashboardColorPreset);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftKind, setDraftKind] = useState<'kpi' | 'chart'>('kpi');
  const [draftMetric, setDraftMetric] = useState<DashboardWidget['metric']>('sum');
  const [draftColumnKey, setDraftColumnKey] = useState<string>('total_calculado');
  const [draftGroupBy, setDraftGroupBy] =
    useState<NonNullable<DashboardWidget['groupBy']>>('estamento');
  const [draftChartType, setDraftChartType] =
    useState<NonNullable<DashboardWidget['chartType']>>('bar');
  const [draftFilterKey, setDraftFilterKey] = useState<string>('');
  const [draftFilterValue, setDraftFilterValue] = useState<string>('');
  const [savingEditor, setSavingEditor] = useState(false);

  const openEditor = () => {
    setDraftWidgets(widgets.map((w) => ({ ...w })));
    setDraftPalette(dashboardColorPreset);
    setDraftTitle('');
    setDraftKind('kpi');
    setDraftMetric('sum');
    setDraftColumnKey('total_calculado');
    setDraftGroupBy('estamento');
    setDraftChartType('bar');
    setDraftFilterKey('');
    setDraftFilterValue('');
    setEditorOpen(true);
  };

  const closeEditorDiscard = () => {
    if (savingEditor) return;
    setEditorOpen(false);
  };

  const isMoneyColumn = (colKey?: string) => {
    if (!colKey) return true;
    const found = numericColumns.find((c) => c.key === colKey);
    return found ? found.isMoney : colKey !== 'id_tarjeta';
  };

  const kpis = useMemo(() => widgets.filter((w) => w.kind === 'kpi'), [widgets]);
  const charts = useMemo(() => widgets.filter((w) => w.kind === 'chart'), [widgets]);

  const kpiValueMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of summary?.kpis ?? []) {
      map.set(item.widgetId, item.value);
    }
    return map;
  }, [summary]);

  const chartPointsMap = useMemo(() => {
    const map = new Map<string, Array<{ label: string; value: number; rawValue: number }>>();
    for (const item of summary?.charts ?? []) {
      map.set(item.widgetId, item.points);
    }
    return map;
  }, [summary]);

  const activeMonthObj = months.find((m) => m.monthId === selectedMonthId);
  const textColor = effectiveMode === 'dark' ? '#e2e8f0' : '#1e293b';
  const mutedColor = effectiveMode === 'dark' ? '#94a3b8' : '#64748b';
  const gridLineColor =
    effectiveMode === 'dark' ? 'rgba(148,163,184,0.16)' : 'rgba(15,23,42,0.08)';

  const handleCardClick = (item: DashboardWidget) => {
    if (!selectedMonthId) return;
    setActiveMonthId(selectedMonthId);
    if (item.metric === 'vacantes') {
      setPlantillaQuickFilter({ key: 'plazaOcupada', value: 'false', label: 'Solo vacantes' });
    } else if (item.metric === 'mision') {
      setPlantillaQuickFilter({ key: 'vinculo', value: 'Misión', label: 'En misión' });
    } else if (item.metric === 'pluriempleo') {
      setPlantillaQuickFilter({ key: 'vinculo', value: 'Pluriempleo', label: 'Pluriempleo' });
    } else {
      setPlantillaQuickFilter(null);
    }
    setActiveRoute('plantilla');
  };

  const accentHex = resolveAccentSwatch(accentPreset);
  const accentRgb = resolveAccentRgb(accentPreset);
  const chartPalette = useMemo(() => {
    if (dashboardColorPreset === 'clinical') {
      return ['#0f766e', '#0284c7', '#15803d', '#d97706', '#7c3aed', '#db2777', '#0d9488', '#4f46e5', '#b45309', '#64748b'];
    }
    if (dashboardColorPreset === 'ocean') {
      return ['#0067c0', '#d97706', '#15803d', '#7c3aed', '#db2777', '#0f766e', '#b91c1c', '#0284c7', '#65a30d', '#475569'];
    }
    if (dashboardColorPreset === 'contrast') {
      return effectiveMode === 'dark'
        ? ['#38bdf8', '#fbbf24', '#4ade80', '#f472b6', '#c084fc', '#fb7185', '#2dd4bf', '#facc15', '#93c5fd', '#fdba74']
        : ['#0f172a', '#b91c1c', '#15803d', '#1d4ed8', '#7e22ce', '#b45309', '#0f766e', '#be185d', '#0369a1', '#4d7c0f'];
    }
    return [accentHex, '#0284c7', '#0f766e', '#d97706', '#7c3aed', '#db2777', '#15803d', '#b91c1c', '#4f46e5', '#64748b'];
  }, [accentHex, dashboardColorPreset, effectiveMode]);

  const buildChartOption = (w: DashboardWidget) => {
    const rawPoints = chartPointsMap.get(w.id) ?? [];
    const points =
      w.groupBy === 'grupo'
        ? (() => {
            const byNum = new Map<string, { num: number; label: string; value: number; rawValue: number }>();
            for (const p of rawPoints) {
              const clean = p.label.trim();
              if (!clean || clean.toLowerCase() === 'sin clasificar') continue;
              const numMatch = clean.match(/^Grupo\s+(\d+)$/i);
              const parsedNum = numMatch ? Number(numMatch[1]) : romanToInt(clean);
              const label = parsedNum ? `Grupo ${parsedNum}` : clean;
              const prev = byNum.get(label);
              if (prev) {
                prev.value += p.value;
                prev.rawValue += p.rawValue;
              } else {
                byNum.set(label, {
                  num: parsedNum || Number.MAX_SAFE_INTEGER,
                  label,
                  value: p.value,
                  rawValue: p.rawValue,
                });
              }
            }
            return Array.from(byNum.values()).sort(
              (a, b) => a.num - b.num || a.label.localeCompare(b.label, 'es')
            );
          })()
        : rawPoints;
    const labels = points.map((p) => p.label);
    const values = points.map((p) => p.value);
    const isMoney = (w.metric === 'sum' || w.metric === 'avg') && isMoneyColumn(w.columnKey);
    const primaryColor = chartPalette[0] ?? accentHex;
    const colorAt = (i: number) => chartPalette[i % chartPalette.length] ?? primaryColor;
    // El valor del gráfico viene en pesos; el dinero se muestra en CUP.
    const formatValue = (val: number) =>
      isMoney ? formatCubanCents(Math.round(val * 100), true) : formatIntegerLocale(val);
    const formatValueShort = (val: number) => {
      if (!isMoney) return formatIntegerLocale(val);
      // Etiquetas cortas para que no se solapen: «189,4 mil CUP».
      if (Math.abs(val) >= 10000) return `${(val / 1000).toFixed(1).replace('.', ',')} mil CUP`;
      return formatCubanCentsCompact(Math.round(val * 100));
    };
    // Tooltip acorde al tema: oscuro en tema oscuro, claro en tema claro.
    const tooltipStyle = {
      backgroundColor: effectiveMode === 'dark' ? '#292929' : '#ffffff',
      borderColor: effectiveMode === 'dark' ? '#484848' : '#d1d1d1',
      borderWidth: 1,
      textStyle: { color: effectiveMode === 'dark' ? '#f5f5f5' : '#242424', fontSize: 12 },
      extraCssText: 'border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,0.22);',
    };

    if (w.chartType === 'pie') {
      return {
        color: chartPalette,
        tooltip: {
          ...tooltipStyle,
          trigger: 'item',
          formatter: (params: { name: string; value: number; percent: number }) =>
            `${params.name}: ${formatValue(params.value)} (${params.percent}%)`,
        },
        legend: {
          type: 'scroll',
          bottom: 2,
          left: 'center',
          width: '94%',
          icon: 'roundRect',
          itemWidth: 12,
          itemHeight: 12,
          itemGap: 12,
          padding: [4, 8, 2, 8],
          pageIconColor: mutedColor,
          pageTextStyle: { color: mutedColor },
          textStyle: { color: textColor, fontSize: 11 },
        },
        series: [
          {
            type: 'pie',
            radius: ['30%', '50%'],
            center: ['50%', '39%'],
            avoidLabelOverlap: true,
            itemStyle: {
              borderRadius: 4,
              borderWidth: 1,
              borderColor: effectiveMode === 'dark' ? '#1e293b' : '#ffffff',
            },
            label: {
              color: textColor,
              fontSize: 11,
              formatter: (params: { name: string; value: number }) =>
                `${params.name}: ${formatValueShort(params.value)}`,
              overflow: 'break',
              width: 130,
            },
            labelLine: { length: 8, length2: 6 },
            data: points.map((p) => ({ name: p.label, value: p.value })),
          },
        ],
      };
    }

    const isLine = w.chartType === 'line';
    const longestLabel = labels.reduce((max, l) => Math.max(max, l.length), 0);
    return {
      color: chartPalette,
      tooltip: {
        ...tooltipStyle,
        trigger: 'axis',
        axisPointer: { type: isLine ? 'line' : 'shadow' },
        valueFormatter: (val: unknown) => formatValue(Number(val)),
      },
      grid: { left: 8, right: 28, top: 34, bottom: 26, containLabel: true },
      xAxis: {
        type: 'category',
        data: labels,
        axisTick: { show: false },
        axisLabel: {
          color: textColor,
          fontSize: 11,
          interval: 0,
          hideOverlap: true,
          rotate: labels.length > 6 || longestLabel > 14 ? 28 : 0,
        },
        axisLine: { lineStyle: { color: gridLineColor } },
      },
      yAxis: {
        type: 'value',
        name: isMoney ? 'CUP' : METRIC_LABELS[w.metric],
        nameTextStyle: { color: mutedColor, fontSize: 11, align: 'left' },
        nameGap: 10,
        axisLabel: {
          color: mutedColor,
          fontSize: 11,
          formatter: (val: number) => formatValueShort(val),
        },
        splitLine: { lineStyle: { color: gridLineColor, type: 'dashed' } },
      },
      series: [
        {
          type: isLine ? 'line' : 'bar',
          name: w.title,
          smooth: true,
          // Un color por categoría/grupo, también en los puntos de la línea.
          colorBy: 'data',
          data: values.map((value, i) => ({
            value,
            itemStyle: { color: colorAt(i) },
          })),
          barMaxWidth: 44,
          itemStyle: { borderRadius: isLine ? 0 : [6, 6, 0, 0] },
          label: {
            show: true,
            position: 'top',
            color: textColor,
            fontSize: 11,
            fontWeight: 600,
            formatter: (params: { value: number }) =>
              params.value === 0 ? '' : formatValueShort(params.value),
          },
          labelLayout: { hideOverlap: true },
          lineStyle: { width: 2.5, color: primaryColor },
          symbolSize: 7,
          areaStyle: isLine
            ? {
                color:
                  dashboardColorPreset === 'accent'
                    ? `rgba(${accentRgb}, 0.16)`
                    : `${primaryColor}28`,
              }
            : undefined,
        },
      ],
    };
  };

  const describeFilter = (key?: string, val?: string) => {
    if (!key || !val) return '';
    const label = FILTER_KEY_OPTIONS.find((f) => f.value === key)?.label ?? key;
    if (BOOLEAN_FILTER_KEYS.has(key)) {
      if (key === 'plazaOcupada') return val === 'true' ? 'Solo cubiertas' : 'Solo vacantes';
      return `${label}: ${val === 'true' ? 'Sí' : 'No'}`;
    }
    return `${label}: ${val}`;
  };

  const handleAddDraftWidget = () => {
    if (!draftTitle.trim()) return;
    const needsColumn = draftMetric === 'sum' || draftMetric === 'avg';
    const colLabel = numericColumns.find((c) => c.key === draftColumnKey)?.label ?? draftColumnKey;
    const filterDesc = describeFilter(draftFilterKey, draftFilterValue);
    const subtitleParts: string[] = [];
    if (draftKind === 'chart') {
      subtitleParts.push(`Por ${GROUP_BY_LABELS[draftGroupBy]}`);
    } else if (needsColumn) {
      subtitleParts.push(colLabel);
    } else {
      subtitleParts.push(METRIC_LABELS[draftMetric]);
    }
    if (filterDesc) subtitleParts.push(filterDesc);

    const newItem: DashboardWidget = {
      id: `wdg-${Date.now()}`,
      kind: draftKind,
      title: draftTitle.trim(),
      subtitle: subtitleParts.join(' · '),
      metric: draftMetric,
      columnKey: needsColumn ? draftColumnKey : 'ci',
      groupBy: draftKind === 'chart' ? draftGroupBy : undefined,
      chartType: draftKind === 'chart' ? draftChartType : undefined,
      filterKey: draftFilterKey && draftFilterValue ? draftFilterKey : undefined,
      filterValue: draftFilterKey && draftFilterValue ? draftFilterValue : undefined,
      sortOrder: (draftWidgets.length + 1) * 10,
    };

    setDraftWidgets((prev) => [...prev, newItem]);
    setDraftTitle('');
    setDraftFilterKey('');
    setDraftFilterValue('');
  };

  const moveDraftWidget = (idx: number, dir: -1 | 1) => {
    setDraftWidgets((prev) => {
      const next = [...prev];
      const target = idx + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return next.map((w, i) => ({ ...w, sortOrder: (i + 1) * 10 }));
    });
  };

  const removeDraftWidget = (id: string) => {
    setDraftWidgets((prev) => prev.filter((w) => w.id !== id));
  };

  const handleSaveEditor = async () => {
    setSavingEditor(true);
    try {
      const ordered = draftWidgets.map((w, idx) => ({ ...w, sortOrder: (idx + 1) * 10 }));
      await saveDashboard.mutateAsync(ordered);
      setDashboardColorPreset(draftPalette);
      setEditorOpen(false);
      pushBanner({
        intent: 'success',
        title: 'Resumen actualizado',
        body: 'Se guardaron las tarjetas, gráficos y colores seleccionados.',
      });
    } catch (err) {
      pushBanner({
        intent: 'error',
        title: 'No se pudo guardar el resumen',
        body:
          err instanceof Error
            ? err.message
            : 'Ocurrió un error al guardar la configuración. Intente nuevamente.',
      });
    } finally {
      setSavingEditor(false);
    }
  };

  const showDraftColumnSelector = draftMetric === 'sum' || draftMetric === 'avg';

  const renderFilterValueField = () => {
    if (!draftFilterKey) return null;
    if (BOOLEAN_FILTER_KEYS.has(draftFilterKey)) {
      const yesLabel = draftFilterKey === 'plazaOcupada' ? 'Cubierta' : 'Sí';
      const noLabel = draftFilterKey === 'plazaOcupada' ? 'Vacante' : 'No';
      return (
        <Field label="Valor del filtro" style={{ minWidth: 0 }}>
          <Dropdown
            size="small"
            placeholder="Elegir…"
            value={draftFilterValue === 'true' ? yesLabel : draftFilterValue === 'false' ? noLabel : ''}
            selectedOptions={draftFilterValue ? [draftFilterValue] : []}
            onOptionSelect={(_, d) => d.optionValue && setDraftFilterValue(d.optionValue)}
            style={{ width: '100%', minWidth: 0 }}
          >
            <Option value="true">{yesLabel}</Option>
            <Option value="false">{noLabel}</Option>
          </Dropdown>
        </Field>
      );
    }
    if (draftFilterKey === 'estamento') {
      return (
        <Field label="Área" style={{ minWidth: 0 }}>
          <Dropdown
            size="small"
            placeholder="Elegir área…"
            value={draftFilterValue}
            selectedOptions={draftFilterValue ? [draftFilterValue] : []}
            onOptionSelect={(_, d) => d.optionValue && setDraftFilterValue(d.optionValue)}
            style={{ width: '100%', minWidth: 0 }}
          >
            {estamentoOpts.map((e) => (
              <Option key={e.id} value={e.label}>
                {e.label}
              </Option>
            ))}
          </Dropdown>
        </Field>
      );
    }
    if (draftFilterKey === 'categoria') {
      return (
        <Field label="Categoría" style={{ minWidth: 0 }}>
          <Dropdown
            size="small"
            placeholder="Elegir categoría…"
            value={draftFilterValue}
            selectedOptions={draftFilterValue ? [draftFilterValue] : []}
            onOptionSelect={(_, d) => d.optionValue && setDraftFilterValue(d.optionValue)}
            style={{ width: '100%', minWidth: 0 }}
          >
            {categoriaOpts.map((c) => (
              <Option key={c.id} value={c.code} text={`${c.code} — ${c.label}`}>
                {c.code} — {c.label}
              </Option>
            ))}
          </Dropdown>
        </Field>
      );
    }
    if (draftFilterKey === 'grupo') {
      return (
        <Field label="Escala salarial" style={{ minWidth: 0 }}>
          <Dropdown
            size="small"
            placeholder="Elegir grupo…"
            value={draftFilterValue}
            selectedOptions={draftFilterValue ? [draftFilterValue] : []}
            onOptionSelect={(_, d) => d.optionValue && setDraftFilterValue(d.optionValue)}
            style={{ width: '100%', minWidth: 0 }}
          >
            {scales.map((s) => (
              <Option key={s.grupo} value={s.grupo}>
                {s.grupo}
              </Option>
            ))}
          </Dropdown>
        </Field>
      );
    }
    if (draftFilterKey === 'vinculo') {
      return (
        <Field label="Situación laboral" style={{ minWidth: 0 }}>
          <Dropdown
            size="small"
            placeholder="Elegir situación laboral…"
            value={draftFilterValue}
            selectedOptions={draftFilterValue ? [draftFilterValue] : []}
            onOptionSelect={(_, d) => d.optionValue && setDraftFilterValue(d.optionValue)}
            style={{ width: '100%', minWidth: 0 }}
          >
            {vinculoOpts.map((v) => (
              <Option key={v.id} value={v.label}>
                {v.label}
              </Option>
            ))}
          </Dropdown>
        </Field>
      );
    }
    return (
      <Field label="Valor exacto" style={{ minWidth: 0 }}>
        <Input
          size="small"
          value={draftFilterValue}
          onChange={(_, d) => setDraftFilterValue(d.value)}
          placeholder="Escribir valor…"
          style={{ width: '100%', minWidth: 0 }}
        />
      </Field>
    );
  };

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
          {activeMonthObj
            ? `${activeMonthObj.label} · ${activeMonthObj.closed ? 'Cerrado' : 'Abierto'}`
            : 'Sin meses creados'}
        </Text>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <Dropdown
            size="small"
            aria-label="Mes del resumen"
            value={activeMonthObj?.label ?? 'Sin mes disponible'}
            selectedOptions={selectedMonthId ? [selectedMonthId] : []}
            onOptionSelect={(_, d) => d.optionValue && setDashboardMonthId(d.optionValue)}
            style={{ minWidth: '175px' }}
          >
            {months.map((m) => (
              <Option key={m.monthId} value={m.monthId} text={m.label}>
                {m.label}{m.closed ? ' · Cerrado' : ''}
              </Option>
            ))}
          </Dropdown>

          {isAdmin && (
            <Button
              size="small"
              appearance="outline"
              icon={<SettingsRegular />}
              onClick={openEditor}
            >
              Editar resumen
            </Button>
          )}
        </div>
      </div>

      {months.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
            padding: '8px 10px',
            borderRadius: '6px',
            border: `1px solid ${tokens.colorNeutralStroke2}`,
            backgroundColor: tokens.colorNeutralBackground2,
          }}
        >
          <Dropdown
            size="small"
            placeholder="Área: Todas"
            value={filterEstamento || 'Todas las áreas'}
            selectedOptions={[filterEstamento || '__all']}
            onOptionSelect={(_, d) =>
              setFilterEstamento(d.optionValue === '__all' ? '' : String(d.optionValue ?? ''))
            }
            style={{ minWidth: '155px' }}
          >
            <Option value="__all">Todas las áreas</Option>
            {estamentoOpts.map((e) => (
              <Option key={e.id} value={e.label}>
                {e.label}
              </Option>
            ))}
          </Dropdown>
          <Dropdown
            size="small"
            placeholder="Escala salarial: todas"
            value={filterGrupo || 'Todas las escalas'}
            selectedOptions={[filterGrupo || '__all']}
            onOptionSelect={(_, d) =>
              setFilterGrupo(d.optionValue === '__all' ? '' : String(d.optionValue ?? ''))
            }
            style={{ minWidth: '130px' }}
          >
            <Option value="__all">Todas las escalas</Option>
            {scales.map((s) => (
              <Option key={s.grupo} value={s.grupo}>
                {s.grupo}
              </Option>
            ))}
          </Dropdown>
          <Input
            size="small"
            placeholder="Cargo exacto…"
            value={filterCargo}
            onChange={(_, d) => setFilterCargo(d.value)}
            style={{ width: '155px' }}
          />
          <Input
            size="small"
            placeholder="Plaza exacta…"
            value={filterPlaza}
            onChange={(_, d) => setFilterPlaza(d.value)}
            style={{ width: '140px' }}
          />
          <Input
            size="small"
            placeholder="Buscar trabajador / CI…"
            value={filterSearch}
            onChange={(_, d) => setFilterSearch(d.value)}
            style={{ flex: '1 1 200px', minWidth: '185px', maxWidth: '280px' }}
          />
          {activeFilterSummary.length > 0 && (
            <Button
              size="small"
              appearance="subtle"
              onClick={() => {
                setFilterEstamento('');
                setFilterGrupo('');
                setFilterCargo('');
                setFilterPlaza('');
                setFilterSearch('');
              }}
            >
              Limpiar filtros
            </Button>
          )}
          {summary && (
            <Text
              size={100}
              style={{ marginLeft: 'auto', color: tokens.colorNeutralForeground3 }}
              className="tabular-nums"
            >
              {activeFilterSummary.length > 0
                ? `Filtros activos (${summary.workerCount} de ${summary.totalWorkerCount} plazas)`
                : `${summary.workerCount} plazas del mes`}
            </Text>
          )}
        </div>
      )}

      {activeFilterSummary.length > 0 && (
        <MessageBar intent="info">
          <MessageBarBody>
            Mostrando cifras filtradas por: {activeFilterSummary.join(' · ')}
          </MessageBarBody>
        </MessageBar>
      )}

      {summaryError && (
        <MessageBar intent="error">
          <MessageBarBody>
            {summaryError instanceof Error
              ? summaryError.message
              : 'No se pudieron calcular las cifras. Intente recargar la pantalla.'}
          </MessageBarBody>
        </MessageBar>
      )}

      {months.length === 0 ? (
        <div className={styles.emptyCard}>
          <Text size={400} weight="semibold">
            No hay meses registrados todavía
          </Text>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            Cree un mes desde la sección Meses o importe un archivo Excel desde Administración para ver las cifras.
          </Text>
        </div>
      ) : (
        <>
          <div className={styles.summaryGrid}>
            {kpis.map((item) => {
              const val = kpiValueMap.get(item.id) ?? 0;
              const isMoney = (item.metric === 'sum' || item.metric === 'avg') && isMoneyColumn(item.columnKey);
              return (
                <Card
                  key={item.id}
                  className={styles.summaryCard}
                  onClick={() => handleCardClick(item)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && handleCardClick(item)}
                  style={{ borderTop: `3px solid ${accentHex}` }}
                >
                  <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                    {item.title}
                  </Text>
                  <Text
                    size={500}
                    weight="semibold"
                    className="tabular-nums"
                    style={{
                      display: 'block',
                      fontSize: 'clamp(17px, 1.45vw, 21px)',
                      lineHeight: '26px',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {isMoney ? formatCubanCentsCompact(val) : formatIntegerLocale(val)}
                  </Text>
                  <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                    {item.subtitle}
                  </Text>
                </Card>
              );
            })}
          </div>

          {summary && summary.workerCount === 0 ? (
            <div className={styles.emptyCard}>
              <Text size={400} weight="semibold">
                {activeFilterSummary.length > 0
                  ? 'Sin trabajadores que coincidan con los filtros activos'
                  : 'Este mes aún no tiene trabajadores cargados'}
              </Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                {activeFilterSummary.length > 0
                  ? 'Limpie o ajuste los filtros de arriba para volver a ver los gráficos del mes.'
                  : `Los gráficos aparecerán automáticamente en cuanto registre o importe trabajadores en ${activeMonthObj?.label}.`}
              </Text>
            </div>
          ) : (
            <div className={styles.chartsGrid}>
              {charts.map((chart) => (
                <div key={chart.id} className={styles.chartCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px' }}>
                    <Text size={400} weight="semibold">
                      {chart.title}
                    </Text>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                      {chart.subtitle}
                    </Text>
                  </div>
                  <EChartPanel option={buildChartOption(chart)} height={292} />
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Modal rediseñado para editar tarjetas y gráficos del Resumen */}
      <Dialog
        open={editorOpen}
        onOpenChange={(_, d) => {
          if (!d.open) closeEditorDiscard();
        }}
      >
        <DialogSurface style={{ maxWidth: '820px', width: '94vw', overflowX: 'hidden' }}>
          <DialogBody>
            <DialogTitle
              action={
                <Button
                  appearance="subtle"
                  size="small"
                  aria-label="Cerrar sin guardar"
                  icon={<DismissRegular />}
                  disabled={savingEditor}
                  onClick={closeEditorDiscard}
                />
              }
            >
              Editar resumen
            </DialogTitle>
            <DialogContent
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
                overflowX: 'hidden',
                maxHeight: '72vh',
                overflowY: 'auto',
                paddingRight: '4px',
              }}
            >
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Cree tarjetas y gráficos personalizados, reordénelos o elimínelos. Los cambios solo se aplican al pulsar «Guardar».
              </Text>

              <div className={styles.builderBox}>
                <Text weight="semibold" size={300}>
                  Nueva tarjeta o gráfico
                </Text>

                <div className={styles.builderGrid}>
                  <Field label="Título visible" style={{ gridColumn: '1 / -1', minWidth: 0 }}>
                    <Input
                      size="small"
                      value={draftTitle}
                      onChange={(_, d) => setDraftTitle(d.value)}
                      placeholder="Ej. Antigüedad promedio por Área"
                      style={{ width: '100%' }}
                    />
                  </Field>

                  <Field label="Tipo de elemento" style={{ minWidth: 0 }}>
                    <Dropdown
                      size="small"
                      value={draftKind === 'kpi' ? 'Tarjeta de resumen' : 'Gráfico'}
                      selectedOptions={[draftKind]}
                      onOptionSelect={(_, d) =>
                        d.optionValue && setDraftKind(d.optionValue as 'kpi' | 'chart')
                      }
                      style={{ width: '100%', minWidth: 0 }}
                    >
                      <Option value="kpi">Tarjeta de resumen</Option>
                      <Option value="chart">Gráfico</Option>
                    </Dropdown>
                  </Field>

                  <Field label="Métrica" style={{ minWidth: 0 }}>
                    <Dropdown
                      size="small"
                      value={METRIC_LABELS[draftMetric]}
                      selectedOptions={[draftMetric]}
                      onOptionSelect={(_, d) =>
                        d.optionValue && setDraftMetric(d.optionValue as DashboardWidget['metric'])
                      }
                      style={{ width: '100%', minWidth: 0 }}
                    >
                      {(Object.keys(METRIC_LABELS) as DashboardWidget['metric'][]).map((mk) => (
                        <Option key={mk} value={mk}>
                          {METRIC_LABELS[mk]}
                        </Option>
                      ))}
                    </Dropdown>
                  </Field>

                  {showDraftColumnSelector && (
                    <Field label="Columna a calcular" style={{ minWidth: 0 }}>
                      <Dropdown
                        size="small"
                        value={numericColumns.find((c) => c.key === draftColumnKey)?.label ?? draftColumnKey}
                        selectedOptions={[draftColumnKey]}
                        onOptionSelect={(_, d) => d.optionValue && setDraftColumnKey(d.optionValue)}
                        style={{ width: '100%', minWidth: 0 }}
                      >
                        {numericColumns.map((col) => (
                          <Option key={col.key} value={col.key}>
                            {col.label}
                          </Option>
                        ))}
                      </Dropdown>
                    </Field>
                  )}

                  {draftKind === 'chart' && (
                    <>
                      <Field label="Agrupar por" style={{ minWidth: 0 }}>
                        <Dropdown
                          size="small"
                          value={GROUP_BY_LABELS[draftGroupBy]}
                          selectedOptions={[draftGroupBy]}
                          onOptionSelect={(_, d) =>
                            d.optionValue &&
                            setDraftGroupBy(
                              d.optionValue as NonNullable<DashboardWidget['groupBy']>
                            )
                          }
                          style={{ width: '100%', minWidth: 0 }}
                        >
                          {(
                            Object.keys(GROUP_BY_LABELS) as NonNullable<DashboardWidget['groupBy']>[]
                          ).map((gk) => (
                            <Option key={gk} value={gk}>
                              {GROUP_BY_LABELS[gk]}
                            </Option>
                          ))}
                        </Dropdown>
                      </Field>

                      <Field label="Estilo de gráfico" style={{ minWidth: 0 }}>
                        <Dropdown
                          size="small"
                          value={CHART_TYPE_LABELS[draftChartType]}
                          selectedOptions={[draftChartType]}
                          onOptionSelect={(_, d) =>
                            d.optionValue &&
                            setDraftChartType(
                              d.optionValue as NonNullable<DashboardWidget['chartType']>
                            )
                          }
                          style={{ width: '100%', minWidth: 0 }}
                        >
                          {(
                            Object.keys(CHART_TYPE_LABELS) as NonNullable<DashboardWidget['chartType']>[]
                          ).map((ct) => (
                            <Option key={ct} value={ct}>
                              {CHART_TYPE_LABELS[ct]}
                            </Option>
                          ))}
                        </Dropdown>
                      </Field>
                    </>
                  )}

                  <Field label="Filtro opcional" style={{ minWidth: 0 }}>
                    <Dropdown
                      size="small"
                      value={
                        FILTER_KEY_OPTIONS.find((f) => f.value === draftFilterKey)?.label ??
                        'Sin filtro adicional'
                      }
                      selectedOptions={[draftFilterKey]}
                      onOptionSelect={(_, d) => {
                        setDraftFilterKey(d.optionValue ?? '');
                        setDraftFilterValue('');
                      }}
                      style={{ width: '100%', minWidth: 0 }}
                    >
                      {FILTER_KEY_OPTIONS.map((opt) => (
                        <Option key={opt.value || '__none'} value={opt.value}>
                          {opt.label}
                        </Option>
                      ))}
                    </Dropdown>
                  </Field>

                  {renderFilterValueField()}
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-end', gap: '12px', flexWrap: 'wrap' }}>
                  <Button
                    appearance="primary"
                    size="small"
                    icon={<AddRegular />}
                    onClick={handleAddDraftWidget}
                    disabled={!draftTitle.trim() || (Boolean(draftFilterKey) && !draftFilterValue.trim())}
                    style={{ flexShrink: 0 }}
                  >
                    Añadir a la lista
                  </Button>

                  <Field
                    label="Paleta de colores de los gráficos"
                    style={{ flex: '1 1 260px', minWidth: '220px' }}
                  >
                    <Dropdown
                      size="small"
                      value={
                        draftPalette === 'clinical'
                          ? 'Clínico (Verde / Turquesa)'
                          : draftPalette === 'ocean'
                            ? 'Azul institucional'
                            : draftPalette === 'contrast'
                              ? 'Alto contraste'
                              : 'Seguir color principal'
                      }
                      selectedOptions={[draftPalette]}
                      onOptionSelect={(_, d) =>
                        d.optionValue && setDraftPalette(d.optionValue as DashboardColorPreset)
                      }
                      style={{ width: '100%' }}
                    >
                      <Option value="accent">Seguir color principal</Option>
                      <Option value="clinical">Clínico (Verde / Turquesa)</Option>
                      <Option value="ocean">Azul institucional</Option>
                      <Option value="contrast">Alto contraste</Option>
                    </Dropdown>
                  </Field>
                </div>
              </div>

              <Divider />

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <Text weight="semibold" size={300}>
                  Elementos actuales ({draftWidgets.length})
                </Text>
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                    maxHeight: '260px',
                    overflowY: 'auto',
                  }}
                >
                  {draftWidgets.map((w, idx) => {
                    const colLabel =
                      w.metric === 'sum' || w.metric === 'avg'
                        ? numericColumns.find((c) => c.key === w.columnKey)?.label ?? w.columnKey
                        : '';
                    const filtText = describeFilter(w.filterKey, w.filterValue);
                    return (
                      <div key={w.id} className={styles.widgetRow}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <Text
                            weight="semibold"
                            size={300}
                            style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                          >
                            {w.title}
                          </Text>
                          <Text
                            size={100}
                            style={{ display: 'block', color: tokens.colorNeutralForeground3 }}
                          >
                            {w.kind === 'kpi' ? 'Tarjeta' : `Gráfico (${CHART_TYPE_LABELS[w.chartType ?? 'bar']})`} ·{' '}
                            {METRIC_LABELS[w.metric]}
                            {colLabel ? ` de ${colLabel}` : ''}
                            {w.groupBy ? ` · por ${GROUP_BY_LABELS[w.groupBy]}` : ''}
                            {filtText ? ` · ${filtText}` : ''}
                          </Text>
                        </div>
                        <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                          <Button
                            size="small"
                            appearance="subtle"
                            icon={<ArrowUpRegular />}
                            disabled={idx === 0}
                            onClick={() => moveDraftWidget(idx, -1)}
                            aria-label="Subir"
                          />
                          <Button
                            size="small"
                            appearance="subtle"
                            icon={<ArrowDownRegular />}
                            disabled={idx === draftWidgets.length - 1}
                            onClick={() => moveDraftWidget(idx, 1)}
                            aria-label="Bajar"
                          />
                          <Button
                            size="small"
                            appearance="subtle"
                            icon={<DeleteRegular style={{ color: tokens.colorPaletteRedForeground1 }} />}
                            onClick={() => removeDraftWidget(w.id)}
                            aria-label="Eliminar"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={closeEditorDiscard} disabled={savingEditor}>
                Cancelar
              </Button>
              <Button
                appearance="primary"
                icon={<CheckmarkRegular />}
                onClick={handleSaveEditor}
                disabled={savingEditor}
              >
                {savingEditor ? 'Guardando…' : 'Guardar'}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
