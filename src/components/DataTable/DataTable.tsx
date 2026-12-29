import { useMemo, useRef, useState } from 'react';
import {
  flexRender,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import {
  getCoreRowModel,
  getSortedRowModel,
  useLegacyTable,
  type LegacyColumnDef,
} from '@tanstack/react-table/legacy';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Divider,
  Dropdown,
  Input,
  makeStyles,
  Option,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Text,
  tokens,
  Tooltip,
} from '@fluentui/react-components';
import {
  ArrowSortDownLinesRegular,
  ArrowSortUpLinesRegular,
  ChevronDownRegular,
  ChevronRightRegular,
  CopyRegular,
  DeleteRegular,
  EditRegular,
  EyeRegular,
  FilterRegular,
  SearchRegular,
  PinRegular,
  SettingsRegular,
  TextAlignCenterRegular,
  TextAlignLeftRegular,
  TextAlignRightRegular,
} from '@fluentui/react-icons';
import { DEFAULT_TABLE_STYLE, useAppStore, type CargoDisplayMode, type ColumnAlign } from '../../store/useAppStore';

export type DataColumnDef<T extends { id: string }> = LegacyColumnDef<T, unknown>;

export interface DataTableGroupSummary {
  groupKey: string;
  label: string;
  count: number;
  detailText: string;
  totalText?: string;
}

export interface DataTableColumnMeta {
  label: string;
  align?: ColumnAlign;
  defaultWidth?: number;
  minWidth?: number;
  hideable?: boolean;
  isCargo?: boolean;
  isName?: boolean;
  tooltip?: string;
}

export interface DataTableProps<T extends { id: string }> {
  tableId: string;
  rows: T[];
  columns: DataColumnDef<T>[];
  searchPlaceholder?: string;
  getSearchText?: (row: T) => string;
  topActions?: React.ReactNode;
  filterPopoverContent?: React.ReactNode;
  activeFilterCount?: number;
  quickFilterTags?: React.ReactNode;
  groupByOptions?: Array<{ value: string; label: string }>;
  groupBy?: string;
  onGroupByChange?: (value: string) => void;
  getGroupValue?: (row: T) => string;
  summarizeGroup?: (groupKey: string, items: T[]) => DataTableGroupSummary;
  hiddenColumns?: string[];
  onToggleColumn?: (columnId: string) => void;
  columnAligns?: Record<string, ColumnAlign>;
  onChangeColumnAlign?: (columnId: string, align: ColumnAlign) => void;
  columnWidths?: Record<string, number>;
  onResizeColumn?: (columnId: string, width: number) => void;
  cargoMode?: CargoDisplayMode;
  onCargoModeChange?: (mode: CargoDisplayMode) => void;
  settingsPopoverExtra?: React.ReactNode;
  isRowMuted?: (row: T) => boolean;
  zebraRows?: boolean;
  enableSelection?: boolean;
  selectedIds?: string[];
  onSelectionChange?: (ids: string[]) => void;
  allFilteredIds?: string[];
  allFilteredCount?: number;
  onEditRow?: (row: T) => void;
  onViewRow?: (row: T) => void;
  onCopyRow?: (row: T) => void;
  onDeleteRow?: (row: T) => void;
  canEdit?: boolean;
  pinnedLeftCount?: 0 | 1 | 2;
  pinnedColumnIds?: string[];
  onTogglePinColumn?: (colId: string) => void;
  inlineFilterControls?: React.ReactNode;
  footerTotalLabel?: string;
  footerTotalValue?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  maxHeight?: string;
  rowHeight?: number;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  disableClientSearchFilter?: boolean;
  sorting?: SortingState;
  onSortingChange?: (next: SortingState) => void;
  manualSorting?: boolean;
  footerLeftExtra?: React.ReactNode;
}

const useStyles = makeStyles({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    minHeight: 0,
    flex: 1,
  },
  topBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    flexWrap: 'wrap',
  },
  leftControls: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
  rightControls: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
    marginLeft: 'auto',
  },
  searchBarRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    flexWrap: 'wrap',
  },
  tableShell: {
    display: 'flex',
    flexDirection: 'column',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: '8px',
    backgroundColor: tokens.colorNeutralBackground1,
    overflow: 'hidden',
    flex: 1,
    minHeight: '260px',
  },
  scrollArea: {
    overflow: 'auto',
    flex: 1,
    position: 'relative',
  },
  headerRow: {
    display: 'flex',
    position: 'sticky',
    top: 0,
    zIndex: 5,
    backgroundColor: tokens.colorNeutralBackground3,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke2,
    minWidth: '100%',
  },
  headerCell: {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    padding: '0 8px',
    height: '34px',
    fontSize: '12px',
    fontWeight: 600,
    color: tokens.colorNeutralForeground2,
    userSelect: 'none',
    flexShrink: 0,
    borderRightWidth: '1px',
    borderRightStyle: 'solid',
    borderRightColor: tokens.colorNeutralStroke3,
    boxSizing: 'border-box',
  },
  headerBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    backgroundColor: 'transparent',
    border: 'none',
    color: 'inherit',
    fontWeight: 'inherit',
    fontSize: 'inherit',
    cursor: 'pointer',
    padding: 0,
    width: '100%',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    textOverflow: 'ellipsis',
  },
  resizer: {
    position: 'absolute',
    right: '-3px',
    top: 0,
    width: '6px',
    height: '100%',
    cursor: 'col-resize',
    zIndex: 6,
  },
  groupRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    padding: '0 12px',
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke2,
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 600,
    color: tokens.colorBrandForeground1,
    minWidth: '100%',
    boxSizing: 'border-box',
    ':hover': {
      backgroundColor: tokens.colorSubtleBackgroundHover,
    },
  },
  dataRow: {
    display: 'flex',
    alignItems: 'center',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke3,
    backgroundColor: tokens.colorNeutralBackground1,
    fontSize: '12.5px',
    minWidth: '100%',
    boxSizing: 'border-box',
    ':hover': {
      backgroundColor: tokens.colorNeutralBackground1Hover,
    },
  },
  zebraRow: {
    backgroundColor: tokens.colorNeutralBackground2,
  },
  mutedRow: {
    backgroundColor: tokens.colorNeutralBackground3,
    color: tokens.colorNeutralForeground3,
  },
  cell: {
    display: 'flex',
    alignItems: 'center',
    padding: '0 8px',
    height: '100%',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    textOverflow: 'ellipsis',
    flexShrink: 0,
    boxSizing: 'border-box',
    borderRightWidth: '1px',
    borderRightStyle: 'solid',
    borderRightColor: tokens.colorNeutralStroke3,
  },
  actionsSticky: {
    position: 'sticky',
    right: 0,
    marginLeft: 'auto',
    backgroundColor: tokens.colorNeutralBackground1,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '2px',
    padding: '0 14px 0 8px',
    flexShrink: 0,
    borderLeftWidth: '1px',
    borderLeftStyle: 'solid',
    borderLeftColor: tokens.colorNeutralStroke2,
    height: '100%',
    zIndex: 2,
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '7px 12px',
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: tokens.colorNeutralStroke2,
    backgroundColor: tokens.colorNeutralBackground2,
    fontSize: '12.5px',
    gap: '12px',
    flexWrap: 'wrap',
  },
  emptyState: {
    padding: '38px 20px',
    textAlign: 'center',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '6px',
    color: tokens.colorNeutralForeground3,
  },
  popoverContent: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    minWidth: '300px',
    maxWidth: '380px',
    maxHeight: '470px',
    overflowY: 'auto',
  },
  colPrefRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '6px',
    padding: '2px 0',
  },
  alignBtns: {
    display: 'flex',
    alignItems: 'center',
    gap: '2px',
  },
});

function contrastTextForHex(hex: string): string | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return undefined;
  const n = Number.parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const toLin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
  return lum < 0.35 ? '#ffffff' : '#111827';
}

type VirtualItem<T> =
  | { kind: 'group'; summary: DataTableGroupSummary; rowIds: string[] }
  | { kind: 'row'; rowId: string; data: T; zebraIdx: number };

export function DataTable<T extends { id: string }>({
  rows,
  columns,
  searchPlaceholder = 'Buscar en la tabla…',
  getSearchText,
  topActions,
  filterPopoverContent,
  activeFilterCount = 0,
  quickFilterTags,
  groupByOptions,
  groupBy = 'none',
  onGroupByChange,
  getGroupValue,
  summarizeGroup,
  hiddenColumns = [],
  onToggleColumn,
  columnAligns = {},
  onChangeColumnAlign,
  columnWidths = {},
  onResizeColumn,
  cargoMode,
  onCargoModeChange,
  settingsPopoverExtra,
  isRowMuted,
  zebraRows: zebraRowsProp,
  enableSelection = false,
  selectedIds = [],
  onSelectionChange,
  allFilteredIds,
  allFilteredCount,
  onEditRow,
  onViewRow,
  onCopyRow,
  onDeleteRow,
  canEdit = false,
  pinnedLeftCount = 0,
  pinnedColumnIds,
  onTogglePinColumn,
  inlineFilterControls,
  footerTotalLabel = 'Total general',
  footerTotalValue,
  emptyTitle = 'Sin registros para mostrar',
  emptyDescription = 'Ajuste los filtros o agregue un nuevo registro.',
  maxHeight,
  rowHeight = 36,
  searchValue,
  onSearchChange,
  disableClientSearchFilter = false,
  sorting: sortingProp,
  onSortingChange: onSortingChangeProp,
  manualSorting = false,
  footerLeftExtra,
}: DataTableProps<T>) {
  const styles = useStyles();
  const scrollRef = useRef<HTMLDivElement>(null);
  const storeZebraRows = useAppStore((s) => s.zebraRows);
  const tableStyle = useAppStore((s) => s.tableStyle) ?? DEFAULT_TABLE_STYLE;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const zebraRows = zebraRowsProp ?? storeZebraRows;

  const [internalSorting, setInternalSorting] = useState<SortingState>([]);
  const [internalSearch, setInternalSearch] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const sorting = sortingProp ?? internalSorting;
  const handleSortingChange = (updater: Updater<SortingState>) => {
    const next = typeof updater === 'function' ? updater(sorting) : updater;
    if (onSortingChangeProp) onSortingChangeProp(next);
    else setInternalSorting(next);
  };

  const search = searchValue ?? internalSearch;
  const setSearch = onSearchChange ?? setInternalSearch;

  const filteredRows = useMemo(() => {
    if (disableClientSearchFilter) return rows;
    const q = search.trim().toLowerCase();
    if (!q || !getSearchText) return rows;
    return rows.filter((r) => getSearchText(r).toLowerCase().includes(q));
  }, [rows, search, getSearchText, disableClientSearchFilter]);

  const hiddenSet = useMemo(() => new Set(hiddenColumns), [hiddenColumns]);

  const visibleColumns = useMemo(() => {
    return columns.filter((col) => {
      const id = col.id ?? ('accessorKey' in col ? String(col.accessorKey) : '');
      const meta = col.meta as DataTableColumnMeta | undefined;
      if (meta?.isCargo && cargoMode && cargoMode !== 'column') return false;
      return !hiddenSet.has(id);
    });
  }, [columns, hiddenSet, cargoMode]);

  const table = useLegacyTable({
    data: filteredRows,
    columns: visibleColumns,
    state: { sorting },
    onSortingChange: handleSortingChange,
    manualSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const sortedRowModels = table.getRowModel().rows;

  const flatItems = useMemo<VirtualItem<T>[]>(() => {
    if (!groupBy || groupBy === 'none' || !getGroupValue) {
      return sortedRowModels.map((r, idx) => ({
        kind: 'row',
        rowId: r.id,
        data: r.original,
        zebraIdx: idx,
      }));
    }
    const buckets = new Map<string, typeof sortedRowModels>();
    for (const r of sortedRowModels) {
      const g = getGroupValue(r.original) || 'Sin clasificar';
      const arr = buckets.get(g) ?? [];
      arr.push(r);
      buckets.set(g, arr);
    }
    const out: VirtualItem<T>[] = [];
    for (const [key, groupRows] of buckets.entries()) {
      const items = groupRows.map((gr) => gr.original);
      const summary: DataTableGroupSummary = summarizeGroup
        ? summarizeGroup(key, items)
        : { groupKey: key, label: key, count: items.length, detailText: `${items.length} registros` };
      out.push({ kind: 'group', summary, rowIds: items.map((it) => it.id) });
      if (!collapsedGroups[key]) {
        groupRows.forEach((gr, idx) => {
          out.push({ kind: 'row', rowId: gr.id, data: gr.original, zebraIdx: idx });
        });
      }
    }
    return out;
  }, [sortedRowModels, groupBy, getGroupValue, summarizeGroup, collapsedGroups]);

  const virtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) => (flatItems[index]?.kind === 'group' ? 32 : rowHeight),
    overscan: 12,
  });

  const actionsColWidth = onViewRow ? 156 : 128;
  const hasActionsColumn = Boolean(onViewRow || onEditRow || onCopyRow || onDeleteRow);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const hasFullFilteredList =
    Array.isArray(allFilteredIds) &&
    allFilteredIds.length > 0 &&
    (allFilteredCount === undefined || allFilteredIds.length === allFilteredCount);
  const selectableIds = hasFullFilteredList
    ? allFilteredIds
    : filteredRows.map((r) => r.id);
  const selectedInScopeCount = selectableIds.filter((id) => selectedSet.has(id)).length;
  const allSelected =
    enableSelection &&
    selectableIds.length > 0 &&
    selectedInScopeCount === selectableIds.length;
  const someSelected =
    enableSelection &&
    selectedInScopeCount > 0 &&
    selectedInScopeCount < selectableIds.length;
  const selectAllLabel = hasFullFilteredList
    ? `Seleccionar todos los ${selectableIds.length} registros filtrados`
    : allFilteredCount !== undefined && allFilteredCount > filteredRows.length
      ? `Seleccionar los ${filteredRows.length} registros de esta página`
      : `Seleccionar los ${filteredRows.length} registros visibles`;

  const toggleAllSelection = () => {
    if (!onSelectionChange) return;
    if (allSelected) onSelectionChange([]);
    else onSelectionChange(selectableIds);
  };

  const toggleGroupSelection = (rowIds: string[]) => {
    if (!onSelectionChange || rowIds.length === 0) return;
    const allInGroup = rowIds.every((id) => selectedSet.has(id));
    if (allInGroup) {
      const drop = new Set(rowIds);
      onSelectionChange(selectedIds.filter((id) => !drop.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...rowIds]);
      onSelectionChange(Array.from(merged));
    }
  };

  const toggleRowSelection = (id: string) => {
    if (!onSelectionChange) return;
    if (selectedSet.has(id)) onSelectionChange(selectedIds.filter((x) => x !== id));
    else onSelectionChange([...selectedIds, id]);
  };

  const startResize = (e: React.MouseEvent, colId: string, startWidth: number) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const onMove = (ev: MouseEvent) => {
      const delta = ev.clientX - startX;
      const next = Math.max(58, Math.round(startWidth + delta));
      onResizeColumn?.(colId, next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const autoFitColumn = (e: React.MouseEvent, colId: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (!onResizeColumn) return;
    const col = columns.find((c) => (c.id ?? ('accessorKey' in c ? String(c.accessorKey) : '')) === colId);
    const meta = col?.meta as DataTableColumnMeta | undefined;
    const accessorKey = col && 'accessorKey' in col ? String(col.accessorKey) : colId;
    const texts: string[] = [];
    for (const row of filteredRows) {
      const raw = (row as Record<string, unknown>)[accessorKey];
      if (raw !== null && raw !== undefined && String(raw).trim()) texts.push(String(raw).trim());
    }
    if (texts.length === 0 && scrollRef.current) {
      const escaped = CSS.escape ? CSS.escape(colId) : colId;
      scrollRef.current.querySelectorAll<HTMLElement>(`[data-col-id="${escaped}"]`).forEach((n) => {
        const t = n.textContent?.trim();
        if (t) texts.push(t);
      });
    }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const font = '12.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    const measure = (t: string) => {
      if (ctx) { ctx.font = font; return ctx.measureText(t).width; }
      return t.length * 7.5;
    };
    const avg = texts.length ? texts.reduce((sum, t) => sum + measure(t), 0) / texts.length : 90;
    const headerW = measure(meta?.label ?? colId) + 24;
    const computed = Math.round(Math.max(avg + 28, Math.min(headerW, 220)));
    onResizeColumn(colId, Math.min(420, Math.max(72, computed)));
  };

  const getColWidth = (colId: string, defaultWidth = 130, minWidth = 0) =>
    Math.max(columnWidths[colId] ?? defaultWidth, minWidth);

  const pinnedOffsets = useMemo(() => {
    const map = new Map<string, number>();
    let cursor = enableSelection ? 38 : 0;
    const ids = pinnedColumnIds && pinnedColumnIds.length > 0
      ? pinnedColumnIds
      : visibleColumns.slice(0, pinnedLeftCount).map((c) => c.id ?? ('accessorKey' in c ? String(c.accessorKey) : ''));
    for (const col of visibleColumns) {
      const colId = col.id ?? ('accessorKey' in col ? String(col.accessorKey) : '');
      if (!ids.includes(colId)) continue;
      const meta = col.meta as DataTableColumnMeta | undefined;
      map.set(colId, cursor);
      cursor += getColWidth(colId, meta?.defaultWidth ?? 130, meta?.minWidth ?? 0);
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinnedLeftCount, pinnedColumnIds, enableSelection, visibleColumns, columnWidths]);

  const lastPinnedColId = useMemo(() => {
    const pinned = visibleColumns.filter((c) => pinnedOffsets.has(c.id ?? ('accessorKey' in c ? String(c.accessorKey) : '')));
    const col = pinned[pinned.length - 1];
    return col ? (col.id ?? ('accessorKey' in col ? String(col.accessorKey) : null)) : null;
  }, [pinnedOffsets, visibleColumns]);

  const totalContentWidth = useMemo(() => {
    let sum = enableSelection ? 38 : 0;
    for (const col of visibleColumns) {
      const colId = col.id ?? ('accessorKey' in col ? String(col.accessorKey) : '');
      const meta = col.meta as DataTableColumnMeta | undefined;
      sum += getColWidth(colId, meta?.defaultWidth ?? 130, meta?.minWidth ?? 0);
    }
    if (hasActionsColumn) sum += actionsColWidth;
    return sum;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleColumns, columnWidths, enableSelection, hasActionsColumn, actionsColWidth]);

  const showSettingsGear = Boolean(onToggleColumn || settingsPopoverExtra);
  const headerBg = tableStyle.headerBackground || tokens.colorBrandBackground;
  const headerFg = tableStyle.headerBackground
    ? contrastTextForHex(tableStyle.headerBackground)
    : tokens.colorNeutralForegroundOnBrand;
  const footerBg = tableStyle.footerBackground || undefined;
  const footerFg = tableStyle.footerBackground
    ? contrastTextForHex(tableStyle.footerBackground)
    : undefined;

  return (
    <div className={styles.root} style={maxHeight ? { flex: '0 0 auto' } : undefined}>
      {/* Barra superior: agrupación/filtros izquierda, acciones + tuerquita alineada derecha */}
      <div className={styles.topBar}>
        <div className={styles.leftControls}>
          {groupByOptions && onGroupByChange && (
            <Dropdown
              size="small"
              aria-label="Agrupar por"
              value={groupByOptions.find((o) => o.value === groupBy)?.label ?? 'Sin agrupar'}
              selectedOptions={[groupBy]}
              onOptionSelect={(_, d) => d.optionValue && onGroupByChange(d.optionValue)}
              style={{ minWidth: '175px' }}
            >
              {groupByOptions.map((opt) => (
                <Option key={opt.value} value={opt.value}>
                  {opt.label}
                </Option>
              ))}
            </Dropdown>
          )}

          {filterPopoverContent && (
            <Popover withArrow positioning="below-start">
              <PopoverTrigger disableButtonEnhancement>
                <Button size="small" appearance={activeFilterCount > 0 ? 'primary' : 'outline'} icon={<FilterRegular />}>
                  {activeFilterCount > 0 ? `Filtros (${activeFilterCount})` : 'Filtros'}
                </Button>
              </PopoverTrigger>
              <PopoverSurface>
                <div className={styles.popoverContent}>{filterPopoverContent}</div>
              </PopoverSurface>
            </Popover>
          )}

          {inlineFilterControls}
        </div>

        <div className={styles.rightControls}>
          {topActions}
          {showSettingsGear && (
            <>
              <Tooltip content="Configurar vista de tabla, vacantes, indicadores y columnas" relationship="label">
                <Button size="small" appearance="subtle" icon={<SettingsRegular />} aria-label="Configuración de tabla" onClick={() => setSettingsOpen(true)} />
              </Tooltip>
              <Dialog open={settingsOpen} onOpenChange={(_, d) => setSettingsOpen(d.open)}>
                <DialogSurface style={{ maxWidth: '860px', width: '94vw' }}>
                  <DialogBody>
                    <DialogTitle>Configurar vista de tabla</DialogTitle>
                    <DialogContent style={{ maxHeight: '76vh', overflowY: 'auto' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {settingsPopoverExtra}
                  {cargoMode && onCargoModeChange && (
                    <>
                      <Text weight="semibold" size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                        Visualización del campo Cargo
                      </Text>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }} role="radiogroup" aria-label="Visualización del campo Cargo">
                        {([['column','Columna propia'],['under-name','Bajo el nombre'],['hidden','Oculto']] as Array<[CargoDisplayMode,string]>).map(([v,label]) => (
                          <Button key={v} size="small" appearance={cargoMode === v ? 'primary' : 'outline'} onClick={() => onCargoModeChange(v)}>{label}</Button>
                        ))}
                      </div>
                      <Divider />
                    </>
                  )}
                  {onToggleColumn && (
                    <>
                      <Text weight="semibold" size={300}>
                        Columnas y alineación
                      </Text>
                      <div style={{ display: 'grid', gridTemplateColumns: '56px 1fr 44px 108px', gap: '8px', fontSize: '12px', fontWeight: 600, color: tokens.colorNeutralForeground3, padding: '0 4px' }}>
                        <span>Mostrar</span><span>Columna</span><span>Fijar</span><span>Alineación</span>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '2px 24px' }}>
                      {columns.map((col) => {
                        const colId = col.id ?? ('accessorKey' in col ? String(col.accessorKey) : '');
                        const meta = col.meta as DataTableColumnMeta | undefined;
                        const label = meta?.label ?? colId;
                        const visible = !hiddenSet.has(colId);
                        const align = columnAligns[colId] ?? meta?.align ?? 'left';
                        return (
                          <div key={colId} style={{ display: 'grid', gridTemplateColumns: '56px 1fr 44px 108px', alignItems: 'center', gap: '8px', padding: '2px 4px' }}>
                            <Checkbox
                              checked={visible}
                              aria-label={`Mostrar columna ${label}`}
                              onChange={() => onToggleColumn(colId)}
                            />
                            <span style={{ fontSize: '13px' }}>{label}</span>
                            <Tooltip content={pinnedColumnIds?.includes(colId) ? 'Quitar tachuela' : 'Fijar con tachuela al desplazar a la derecha'} relationship="label">
                              <Button size="small" appearance={pinnedColumnIds?.includes(colId) ? 'primary' : 'subtle'} icon={<PinRegular />} aria-label={`Fijar columna ${label}`} aria-pressed={Boolean(pinnedColumnIds?.includes(colId))} onClick={() => onTogglePinColumn?.(colId)} />
                            </Tooltip>
                            {onChangeColumnAlign && (
                              <div className={styles.alignBtns}>
                                <Button
                                  size="small"
                                  appearance={align === 'left' ? 'secondary' : 'subtle'}
                                  icon={<TextAlignLeftRegular />}
                                  onClick={() => onChangeColumnAlign(colId, 'left')}
                                  aria-label="Alinear izquierda"
                                />
                                <Button
                                  size="small"
                                  appearance={align === 'center' ? 'secondary' : 'subtle'}
                                  icon={<TextAlignCenterRegular />}
                                  onClick={() => onChangeColumnAlign(colId, 'center')}
                                  aria-label="Centrar"
                                />
                                <Button
                                  size="small"
                                  appearance={align === 'right' ? 'secondary' : 'subtle'}
                                  icon={<TextAlignRightRegular />}
                                  onClick={() => onChangeColumnAlign(colId, 'right')}
                                  aria-label="Alinear derecha"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                      </div>
                    </>
                  )}
                </div>
                    </DialogContent>
                    <DialogActions>
                      <Button appearance="primary" onClick={() => setSettingsOpen(false)}>Listo</Button>
                    </DialogActions>
                  </DialogBody>
                </DialogSurface>
              </Dialog>
            </>
          )}
        </div>
      </div>

      {/* Búsqueda debajo de los botones + etiquetas separadas de filtros activos */}
      {(getSearchText || quickFilterTags) && (
        <div className={styles.searchBarRow}>
          {getSearchText && (
            <Input
              size="small"
              contentBefore={<SearchRegular />}
              value={search}
              onChange={(_, d) => setSearch(d.value)}
              placeholder={searchPlaceholder}
              style={{
                flex: quickFilterTags ? '1 1 380px' : '1 1 100%',
                minWidth: '280px',
                width: quickFilterTags ? undefined : '100%',
                maxWidth: '100%',
              }}
            />
          )}
          {quickFilterTags && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {quickFilterTags}
            </div>
          )}
        </div>
      )}

      {/* Contenedor virtualizado con ancho completo para scroll horizontal limpio */}
      <div
        className={styles.tableShell}
        style={maxHeight ? { height: maxHeight, maxHeight, flex: '0 0 auto', minHeight: '180px' } : undefined}
      >
        <div
          ref={scrollRef}
          className={styles.scrollArea}
        >
          <div
            className={styles.headerRow}
            style={{ minWidth: '100%', width: `${totalContentWidth}px`, backgroundColor: headerBg, color: headerFg, fontSize: `${tableStyle.headerFontSize}px`, fontWeight: tableStyle.headerBold ? 700 : 400, fontStyle: tableStyle.headerItalic ? 'italic' : 'normal' }}
          >
            {enableSelection && (
              <div
                className={styles.headerCell}
                style={{
                  width: 38,
                  justifyContent: 'center',
                  position: pinnedOffsets.size > 0 ? 'sticky' : 'relative',
                  left: pinnedOffsets.size > 0 ? 0 : undefined,
                  zIndex: pinnedOffsets.size > 0 ? 7 : undefined,
                  backgroundColor: headerBg,
                  color: headerFg,
                }}
              >
                <Tooltip content={selectAllLabel} relationship="label">
                  <Checkbox
                    checked={someSelected ? 'mixed' : allSelected}
                    onChange={toggleAllSelection}
                    aria-label={selectAllLabel}
                  />
                </Tooltip>
              </div>
            )}
            {table.getHeaderGroups().map((hg) =>
              hg.headers.map((header) => {
                const colId = header.column.id;
                const meta = header.column.columnDef.meta as DataTableColumnMeta | undefined;
                const width = getColWidth(colId, meta?.defaultWidth ?? 130, meta?.minWidth ?? 0);
                const align = columnAligns[colId] ?? meta?.align ?? 'left';
                const sorted = header.column.getIsSorted();
                const pinLeft = pinnedOffsets.get(colId);
                const isPinned = pinLeft !== undefined;
                const isLastPinned = lastPinnedColId === colId;
                return (
                  <div
                    key={header.id}
                    data-col-id={colId}
                    className={styles.headerCell}
                    title={meta?.tooltip}
                    style={{
                      width,
                      flexGrow: !isPinned && (meta?.isName || meta?.isCargo) ? 1 : 0,
                      position: isPinned ? 'sticky' : 'relative',
                      left: isPinned ? pinLeft : undefined,
                      zIndex: isPinned ? 7 : undefined,
                      backgroundColor: headerBg,
                      color: headerFg,
                      fontSize: `${tableStyle.headerFontSize}px`,
                      fontWeight: tableStyle.headerBold ? 700 : 400,
                      fontStyle: tableStyle.headerItalic ? 'italic' : 'normal',
                      boxShadow: isLastPinned ? '2px 0 6px -2px rgba(0,0,0,0.18)' : undefined,
                    }}
                  >
                    <button
                      type="button"
                      className={styles.headerBtn}
                      title={meta?.tooltip}
                      style={{
                        justifyContent:
                          align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start',
                      }}
                      onClick={header.column.getToggleSortingHandler()}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {flexRender(header.column.columnDef.header, header.getContext())}
                      </span>
                      {sorted === 'asc' && <ArrowSortUpLinesRegular fontSize={13} />}
                      {sorted === 'desc' && <ArrowSortDownLinesRegular fontSize={13} />}
                    </button>
                    {onResizeColumn && (
                      <div
                        className={styles.resizer}
                        onMouseDown={(e) => startResize(e, colId, width)}
                        onDoubleClick={(e) => autoFitColumn(e, colId)}
                        title="Arrastrar para ajustar o doble clic para autoajustar"
                      />
                    )}
                  </div>
                );
              })
            )}
            {hasActionsColumn && (
              <div
                className={styles.headerCell}
                style={{
                  width: actionsColWidth,
                  position: 'sticky',
                  right: 0,
                  marginLeft: 'auto',
                  backgroundColor: headerBg,
                  color: headerFg,
                  fontSize: `${tableStyle.headerFontSize}px`,
                  fontWeight: tableStyle.headerBold ? 700 : 400,
                  fontStyle: tableStyle.headerItalic ? 'italic' : 'normal',
                  borderLeftWidth: '1px',
                  borderLeftStyle: 'solid',
                  borderLeftColor: tokens.colorNeutralStroke2,
                  borderRightWidth: 0,
                  justifyContent: 'flex-end',
                  paddingRight: '14px',
                  zIndex: 8,
                }}
              >
                Acciones
              </div>
            )}
          </div>

          {flatItems.length === 0 ? (
            <div className={styles.emptyState}>
              <Text weight="semibold" size={400}>
                {emptyTitle}
              </Text>
              <Text size={200}>{emptyDescription}</Text>
            </div>
          ) : (
            <div
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                minWidth: '100%',
                width: `${totalContentWidth}px`,
                position: 'relative',
              }}
            >
              {virtualizer.getVirtualItems().map((vItem) => {
                const entry = flatItems[vItem.index];
                if (!entry) return null;

                if (entry.kind === 'group') {
                  const collapsed = Boolean(collapsedGroups[entry.summary.groupKey]);
                  const selectedInGroup = entry.rowIds.filter((id) => selectedSet.has(id)).length;
                  const allGroupSelected =
                    entry.rowIds.length > 0 && selectedInGroup === entry.rowIds.length;
                  const groupMixed = selectedInGroup > 0 && selectedInGroup < entry.rowIds.length;
                  return (
                    <div
                      key={`g-${entry.summary.groupKey}`}
                      className={styles.groupRow}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: `${vItem.size}px`,
                        transform: `translateY(${vItem.start}px)`,
                      }}
                      onClick={() =>
                        setCollapsedGroups((prev) => ({
                          ...prev,
                          [entry.summary.groupKey]: !prev[entry.summary.groupKey],
                        }))
                      }
                    >
                      <span
                        style={{
                          position: 'sticky',
                          left: 8,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {enableSelection && (
                          <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex' }}>
                            <Checkbox
                              checked={groupMixed ? 'mixed' : allGroupSelected}
                              onChange={() => toggleGroupSelection(entry.rowIds)}
                              aria-label={`Seleccionar grupo ${entry.summary.label}`}
                            />
                          </span>
                        )}
                        {collapsed ? <ChevronRightRegular /> : <ChevronDownRegular />}
                        <span>{entry.summary.label}</span>
                        <span style={{ color: tokens.colorNeutralForeground3, fontWeight: 400 }}>
                          · {entry.summary.detailText}
                        </span>
                      </span>
                      {entry.summary.totalText && (
                        <span
                          className="tabular-nums"
                          style={{ position: 'sticky', right: 12, whiteSpace: 'nowrap' }}
                        >
                          {entry.summary.totalText}
                        </span>
                      )}
                    </div>
                  );
                }

                const rowObj = table.getRowModel().rowsById[entry.rowId];
                if (!rowObj) return null;
                const isSelected = selectedSet.has(entry.data.id);
                const muted = Boolean(isRowMuted?.(entry.data));
                const zebra = zebraRows && !muted && !isSelected && entry.zebraIdx % 2 === 1;

                const rowClasses = [
                  styles.dataRow,
                  zebra ? styles.zebraRow : '',
                  muted ? styles.mutedRow : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                const actionsBg = isSelected
                  ? tokens.colorBrandBackground2
                  : muted
                    ? tokens.colorNeutralBackground3
                    : zebra
                      ? tokens.colorNeutralBackground2
                      : tokens.colorNeutralBackground1;

                return (
                  <div
                    key={entry.data.id}
                    className={rowClasses}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: `${vItem.size}px`,
                      transform: `translateY(${vItem.start}px)`,
                      backgroundColor: isSelected ? tokens.colorBrandBackground2 : undefined,
                    }}
                  >
                    {enableSelection && (
                      <div
                        className={styles.cell}
                        style={{
                          width: 38,
                          justifyContent: 'center',
                          position: pinnedOffsets.size > 0 ? 'sticky' : 'relative',
                          left: pinnedOffsets.size > 0 ? 0 : undefined,
                          zIndex: pinnedOffsets.size > 0 ? 3 : undefined,
                          backgroundColor: pinnedOffsets.size > 0 ? actionsBg : undefined,
                        }}
                      >
                        <Checkbox
                          checked={isSelected}
                          onChange={() => toggleRowSelection(entry.data.id)}
                          aria-label="Seleccionar fila"
                        />
                      </div>
                    )}
                    {rowObj.getVisibleCells().map((cell) => {
                      const colId = cell.column.id;
                      const meta = cell.column.columnDef.meta as DataTableColumnMeta | undefined;
                      const width = getColWidth(colId, meta?.defaultWidth ?? 130, meta?.minWidth ?? 0);
                      const align = columnAligns[colId] ?? meta?.align ?? 'left';
                      const pinLeft = pinnedOffsets.get(colId);
                      const isPinned = pinLeft !== undefined;
                      const isLastPinned = lastPinnedColId === colId;
                      return (
                        <div
                          key={cell.id}
                          data-col-id={colId}
                          className={styles.cell}
                          style={{
                            width,
                            flexGrow: !isPinned && (meta?.isName || meta?.isCargo) ? 1 : 0,
                            justifyContent:
                              align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start',
                            position: isPinned ? 'sticky' : 'relative',
                            left: isPinned ? pinLeft : undefined,
                            zIndex: isPinned ? 3 : undefined,
                            backgroundColor: isPinned ? actionsBg : undefined,
                            boxShadow: isLastPinned ? '2px 0 6px -2px rgba(0,0,0,0.16)' : undefined,
                          }}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </div>
                      );
                    })}
                    {hasActionsColumn && (
                      <div
                        className={styles.actionsSticky}
                        style={{ width: actionsColWidth, backgroundColor: actionsBg, zIndex: 4 }}
                      >
                        {onViewRow && (
                          <Tooltip content="Ver tarjeta" relationship="label">
                            <Button
                              size="small"
                              appearance="subtle"
                              icon={<EyeRegular fontSize={18} />}
                              onClick={() => onViewRow(entry.data)}
                              aria-label="Ver tarjeta"
                            />
                          </Tooltip>
                        )}
                        {onEditRow && canEdit && (
                          <Tooltip content="Editar" relationship="label">
                            <Button
                              size="small"
                              appearance="subtle"
                              icon={<EditRegular fontSize={18} />}
                              onClick={() => onEditRow(entry.data)}
                              aria-label="Editar"
                            />
                          </Tooltip>
                        )}
                        {onCopyRow && canEdit && (
                          <Tooltip content="Duplicar" relationship="label">
                            <Button
                              size="small"
                              appearance="subtle"
                              icon={<CopyRegular fontSize={18} />}
                              onClick={() => onCopyRow(entry.data)}
                              aria-label="Duplicar"
                            />
                          </Tooltip>
                        )}
                        {onDeleteRow && canEdit && (
                          <Tooltip content="Eliminar" relationship="label">
                            <Button
                              size="small"
                              appearance="subtle"
                              icon={<DeleteRegular fontSize={18} style={{ color: tokens.colorPaletteRedForeground1 }} />}
                              onClick={() => onDeleteRow(entry.data)}
                              aria-label="Eliminar"
                            />
                          </Tooltip>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Pie con conteo de filtrados y total */}
        <div
          className={styles.footer}
          onWheel={(e) => {
            const el = scrollRef.current;
            if (!el || el.scrollWidth <= el.clientWidth) return;
            const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
            if (delta === 0) return;
            const prev = el.scrollLeft;
            el.scrollLeft += delta;
            if (el.scrollLeft !== prev) e.preventDefault();
          }}
          title="Deslice la rueda del mouse aquí para mover la tabla horizontalmente"
          style={{
            backgroundColor: footerBg,
            color: footerFg,
            fontSize: `${tableStyle.footerFontSize}px`,
            fontWeight: tableStyle.footerBold ? 700 : 400,
            fontStyle: tableStyle.footerItalic ? 'italic' : 'normal',
          }}
        >
          <span
            style={{
              color: footerFg ?? tokens.colorNeutralForeground2,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              flexWrap: 'wrap',
            }}
          >
            {tableStyle.showFooterCount && (
              <span>
                Mostrando <strong className="tabular-nums">{filteredRows.length}</strong> de{' '}
                <span className="tabular-nums">{rows.length}</span> registros
                {selectedIds.length > 0 && ` · ${selectedIds.length} seleccionados`}
              </span>
            )}
            {footerLeftExtra}
          </span>
          {tableStyle.showFooterTotal && footerTotalValue && (
            <span>
              <span
                style={{
                  color: footerFg ?? tokens.colorNeutralForeground3,
                  opacity: footerFg ? 0.85 : 1,
                  marginRight: '8px',
                }}
              >
                {footerTotalLabel}:
              </span>
              <strong className="mono-num">{footerTotalValue}</strong>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
