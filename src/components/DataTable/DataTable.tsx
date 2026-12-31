import { Fragment, memo, useCallback, useMemo, useRef, useState } from 'react';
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
  type LegacyRow,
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
  ReOrderDotsVerticalRegular,
  ChevronUpRegular,
  TextAlignCenterRegular,
  TextAlignLeftRegular,
  TextAlignRightRegular,
} from '@fluentui/react-icons';
import { DEFAULT_TABLE_STYLE, normalizeTablePrefs, useAppStore, type CargoDisplayMode, type ColumnAlign, type ColumnFormat } from '../../store/useAppStore';
import { SegmentedControl } from '../SegmentedControl';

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
  /** Barra de filtros y acciones en una sola fila (sin saltar de línea). */
  singleRowToolbar?: boolean;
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
  /** Texto acomodado en líneas según el ancho (Auditoría). */
  wrapText?: boolean;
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
    flex: '0 1 auto',
    minHeight: '180px',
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
    justifyContent: 'flex-start',
    gap: '12px',
    padding: 0,
    '--dt-group-bg': tokens.colorSubtleBackgroundSelected,
    backgroundColor: 'var(--dt-group-bg)',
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
      '--dt-group-bg': tokens.colorSubtleBackgroundHover,
      backgroundColor: tokens.colorSubtleBackgroundHover,
    },
  },
  dataRow: {
    display: 'flex',
    alignItems: 'center',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: tokens.colorNeutralStroke3,
    '--dt-row-bg': tokens.colorNeutralBackground1,
    backgroundColor: 'var(--dt-row-bg)',
    fontSize: '12.5px',
    minWidth: '100%',
    boxSizing: 'border-box',
    ':hover': {
      // Acento claro y opaco: también tiñe columnas fijadas (usan la misma variable).
      '--dt-row-bg': `color-mix(in srgb, ${tokens.colorBrandBackground2} 62%, ${tokens.colorNeutralBackground1})`,
      backgroundColor: `color-mix(in srgb, ${tokens.colorBrandBackground2} 62%, ${tokens.colorNeutralBackground1})`,
    },
  },
  zebraRow: {
    '--dt-row-bg': tokens.colorNeutralBackground2,
    backgroundColor: 'var(--dt-row-bg)',
  },
  mutedRow: {
    '--dt-row-bg': tokens.colorNeutralBackground3,
    backgroundColor: 'var(--dt-row-bg)',
    color: tokens.colorNeutralForeground3,
  },
  selectedRow: {
    '--dt-row-bg': tokens.colorBrandBackground2,
    backgroundColor: 'var(--dt-row-bg)',
    ':hover': {
      '--dt-row-bg': tokens.colorBrandBackground2Hover,
      backgroundColor: tokens.colorBrandBackground2Hover,
    },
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
    backgroundColor: 'var(--dt-row-bg)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '2px',
    padding: '0 8px',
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

function getColumnWidth(
  columnWidths: Record<string, number>,
  colId: string,
  defaultWidth = 130,
  minWidth = 0
): number {
  // El ancho guardado manda hasta el mínimo de la columna (bajo, para poder estrechar).
  const floor = minWidth > 0 ? minWidth : 40;
  return Math.max(columnWidths[colId] ?? defaultWidth, floor);
}

interface DataRowProps<T extends { id: string }> {
  data: T;
  rowObj: LegacyRow<T>;
  size: number;
  start: number;
  isSelected: boolean;
  muted: boolean;
  zebra: boolean;
  enableSelection: boolean;
  hasPinned: boolean;
  pinnedOffsets: Map<string, number>;
  lastPinnedColId: string | null;
  columnAligns: Record<string, ColumnAlign>;
  columnWidths: Record<string, number>;
  columnFormats: Record<string, ColumnFormat>;
  wrapText: boolean;
  hasActionsColumn: boolean;
  actionsColWidth: number;
  canEdit: boolean;
  hasView: boolean;
  hasEdit: boolean;
  hasCopy: boolean;
  hasDelete: boolean;
  rowClass: string;
  zebraClass: string;
  mutedClass: string;
  selectedClass: string;
  cellClass: string;
  actionsClass: string;
  onToggleSelection: (id: string) => void;
  onView: (row: T) => void;
  onEdit: (row: T) => void;
  onCopy: (row: T) => void;
  onDelete: (row: T) => void;
}

function DataRowInner<T extends { id: string }>({
  data,
  rowObj,
  size,
  start,
  isSelected,
  muted,
  zebra,
  enableSelection,
  hasPinned,
  pinnedOffsets,
  lastPinnedColId,
  columnAligns,
  columnWidths,
  columnFormats,
  wrapText,
  hasActionsColumn,
  actionsColWidth,
  canEdit,
  hasView,
  hasEdit,
  hasCopy,
  hasDelete,
  rowClass,
  zebraClass,
  mutedClass,
  selectedClass,
  cellClass,
  actionsClass,
  onToggleSelection,
  onView,
  onEdit,
  onCopy,
  onDelete,
}: DataRowProps<T>) {
  const rowClasses = [
    rowClass,
    zebra ? zebraClass : '',
    muted ? mutedClass : '',
    isSelected ? selectedClass : '',
  ]
    .filter(Boolean)
    .join(' ');
  const iconBtnStyle = { minWidth: '28px', width: '28px', padding: 0 } as const;
  return (
    <div
      className={rowClasses}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: `${size}px`,
        transform: `translateY(${start}px)`,
      }}
    >
      {enableSelection && (
        <div
          className={cellClass}
          style={{
            width: 38,
            justifyContent: 'center',
            position: hasPinned ? 'sticky' : 'relative',
            left: hasPinned ? 0 : undefined,
            zIndex: hasPinned ? 3 : undefined,
            backgroundColor: hasPinned ? 'var(--dt-row-bg)' : undefined,
          }}
        >
          <Checkbox
            checked={isSelected}
            onChange={() => onToggleSelection(data.id)}
            aria-label="Seleccionar fila"
          />
        </div>
      )}
      {rowObj.getVisibleCells().map((cell) => {
        const colId = cell.column.id;
        const meta = cell.column.columnDef.meta as DataTableColumnMeta | undefined;
        const width = getColumnWidth(columnWidths, colId, meta?.defaultWidth ?? 130, meta?.minWidth ?? 0);
        const align = columnAligns[colId] ?? meta?.align ?? 'left';
        const pinLeft = pinnedOffsets.get(colId);
        const isPinned = pinLeft !== undefined;
        const isLastPinned = lastPinnedColId === colId;
        return (
          <div
            key={cell.id}
            data-col-id={colId}
            className={cellClass}
            style={{
              width,
              flexGrow: !isPinned && (meta?.isName || meta?.isCargo) ? 1 : 0,
              justifyContent:
                align === 'right' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start',
              position: isPinned ? 'sticky' : 'relative',
              left: isPinned ? pinLeft : undefined,
              zIndex: isPinned ? 3 : undefined,
              backgroundColor: isPinned ? 'var(--dt-row-bg)' : undefined,
              boxShadow: isLastPinned ? '2px 0 6px -2px rgba(0,0,0,0.16)' : undefined,
              fontWeight: columnFormats[colId]?.bold ? 700 : 400,
              fontStyle: columnFormats[colId]?.italic ? 'italic' : 'normal',
              textDecoration: columnFormats[colId]?.underline ? 'underline' : 'none',
              whiteSpace: wrapText ? 'normal' : undefined,
              overflowWrap: wrapText ? 'anywhere' : undefined,
              lineHeight: wrapText ? 1.3 : undefined,
              paddingTop: wrapText ? '4px' : undefined,
              paddingBottom: wrapText ? '4px' : undefined,
            }}
          >
            {flexRender(cell.column.columnDef.cell, cell.getContext())}
          </div>
        );
      })}
      {hasActionsColumn && (
        <div className={actionsClass} style={{ width: actionsColWidth, zIndex: 4 }}>
          {hasView && (
            <Tooltip content="Ver tarjeta" relationship="label">
              <Button
                size="small"
                appearance="subtle"
                icon={<EyeRegular fontSize={18} />}
                onClick={() => onView(data)}
                aria-label="Ver tarjeta"
                style={iconBtnStyle}
              />
            </Tooltip>
          )}
          {hasEdit && canEdit && (
            <Tooltip content="Editar" relationship="label">
              <Button
                size="small"
                appearance="subtle"
                icon={<EditRegular fontSize={18} />}
                onClick={() => onEdit(data)}
                aria-label="Editar"
                style={iconBtnStyle}
              />
            </Tooltip>
          )}
          {hasCopy && canEdit && (
            <Tooltip content="Duplicar" relationship="label">
              <Button
                size="small"
                appearance="subtle"
                icon={<CopyRegular fontSize={18} />}
                onClick={() => onCopy(data)}
                aria-label="Duplicar"
                style={iconBtnStyle}
              />
            </Tooltip>
          )}
          {hasDelete && canEdit && (
            <Tooltip content="Eliminar" relationship="label">
              <Button
                size="small"
                appearance="subtle"
                icon={
                  <DeleteRegular
                    fontSize={18}
                    style={{ color: tokens.colorPaletteRedForeground1 }}
                  />
                }
                onClick={() => onDelete(data)}
                aria-label="Eliminar"
                style={iconBtnStyle}
              />
            </Tooltip>
          )}
        </div>
      )}
    </div>
  );
}

const DataRow = memo(DataRowInner) as typeof DataRowInner;

export function DataTable<T extends { id: string }>({
  tableId,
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
  singleRowToolbar = false,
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
  wrapText = false,
}: DataTableProps<T>) {
  const styles = useStyles();
  const scrollRef = useRef<HTMLDivElement>(null);
  const storeZebraRows = useAppStore((s) => s.zebraRows);
  const tableStyle = useAppStore((s) => s.tableStyle) ?? DEFAULT_TABLE_STYLE;
  const storedPrefs = useAppStore((s) => s.tablePrefs[tableId]);
  const updateTablePrefs = useAppStore((s) => s.updateTablePrefs);
  const columnOrder = storedPrefs?.columnOrder ?? [];
  const columnFormats = useMemo(
    () => normalizeTablePrefs({ [tableId]: storedPrefs as never })[tableId]?.columnFormats ?? {},
    [storedPrefs, tableId]
  );
  const effectiveWidths = useMemo(
    () => ({ ...(storedPrefs?.columnWidths ?? {}), ...columnWidths }),
    [storedPrefs?.columnWidths, columnWidths]
  );
  const effectiveResize = (colId: string, width: number) => {
    if (onResizeColumn) onResizeColumn(colId, width);
    else updateTablePrefs(tableId, { columnWidths: { ...(storedPrefs?.columnWidths ?? {}), [colId]: width } });
  };
  const [dragColId, setDragColId] = useState<string | null>(null);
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

  const orderedColumns = useMemo(() => {
    if (!columnOrder.length) return columns;
    const rank = new Map(columnOrder.map((id, i) => [id, i]));
    return [...columns].sort((a, b) => {
      const ai = a.id ?? ('accessorKey' in a ? String(a.accessorKey) : '');
      const bi = b.id ?? ('accessorKey' in b ? String(b.accessorKey) : '');
      return (rank.get(ai) ?? 9999) - (rank.get(bi) ?? 9999);
    });
  }, [columns, columnOrder]);
  const moveColumn = (colId: string, dir: -1 | 1) => {
    const ids = orderedColumns.map((c) => c.id ?? ('accessorKey' in c ? String(c.accessorKey) : ''));
    const i = ids.indexOf(colId); const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    updateTablePrefs(tableId, { columnOrder: ids });
  };
  // Arrastre con pointer events: el drag HTML5 sale prohibido en WebView2.
  const startPointerDrag = (colId: string, e: React.PointerEvent) => {
    e.preventDefault();
    const row = (e.currentTarget as HTMLElement).closest('[data-col-row]') as HTMLElement | null;
    const rowH = Math.max(24, row?.getBoundingClientRect().height ?? 32);
    const ids = orderedColumns.map((c) => c.id ?? ('accessorKey' in c ? String(c.accessorKey) : ''));
    const index = ids.indexOf(colId);
    if (index < 0) return;
    const startY = e.clientY;
    setDragColId(colId);
    const onMove = (ev: PointerEvent) => {
      const steps = Math.round((ev.clientY - startY) / rowH);
      const desired = Math.min(ids.length - 1, Math.max(0, index + steps));
      const current = ids.indexOf(colId);
      if (desired !== current) {
        ids.splice(desired, 0, ids.splice(current, 1)[0]);
        updateTablePrefs(tableId, { columnOrder: [...ids] });
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setDragColId(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  const visibleColumns = useMemo(() => {
    return orderedColumns.filter((col) => {
      const id = col.id ?? ('accessorKey' in col ? String(col.accessorKey) : '');
      const meta = col.meta as DataTableColumnMeta | undefined;
      if (meta?.isCargo && cargoMode && cargoMode !== 'column') return false;
      return !hiddenSet.has(id);
    });
  }, [orderedColumns, hiddenSet, cargoMode]);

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
    overscan: 28,
  });

  const actionsCount =
    (onViewRow ? 1 : 0) +
    (canEdit ? (onEditRow ? 1 : 0) + (onCopyRow ? 1 : 0) + (onDeleteRow ? 1 : 0) : 0);
  // Justo para los iconos visibles: 28 px cada uno, 2 px de separación y 8+8 de aire.
  const actionsColWidth =
    actionsCount > 0 ? Math.max(64, actionsCount * 28 + (actionsCount - 1) * 2 + 16) : 64;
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

  // Manejadores estables para que las filas memorizadas no se repinten por identidad.
  const rowHandlersRef = useRef({ onViewRow, onEditRow, onCopyRow, onDeleteRow, toggleRowSelection });
  rowHandlersRef.current = { onViewRow, onEditRow, onCopyRow, onDeleteRow, toggleRowSelection };
  const stableToggleSelection = useCallback(
    (id: string) => rowHandlersRef.current.toggleRowSelection(id),
    []
  );
  const stableViewRow = useCallback((row: T) => rowHandlersRef.current.onViewRow?.(row), []);
  const stableEditRow = useCallback((row: T) => rowHandlersRef.current.onEditRow?.(row), []);
  const stableCopyRow = useCallback((row: T) => rowHandlersRef.current.onCopyRow?.(row), []);
  const stableDeleteRow = useCallback((row: T) => rowHandlersRef.current.onDeleteRow?.(row), []);

  const startResize = (
    e: React.MouseEvent,
    colId: string,
    startWidth: number,
    minWidth = 40
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const floor = minWidth > 0 ? minWidth : 40;
    const onMove = (ev: MouseEvent) => {
      const delta = ev.clientX - startX;
      const next = Math.max(floor, Math.round(startWidth + delta));
      effectiveResize(colId, next);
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

    const col = columns.find((c) => (c.id ?? ('accessorKey' in c ? String(c.accessorKey) : '')) === colId);
    const meta = col?.meta as DataTableColumnMeta | undefined;
    const accessorKey = col && 'accessorKey' in col ? String(col.accessorKey) : colId;
    const texts: string[] = [];
    // Texto tal como se ve (celdas visibles) y, si existe, el valor completo de la fila.
    if (scrollRef.current) {
      const escaped = CSS.escape ? CSS.escape(colId) : colId;
      scrollRef.current
        .querySelectorAll<HTMLElement>(`[data-col-id="${escaped}"]`)
        .forEach((n) => {
          const t = n.textContent?.trim();
          if (t) texts.push(t);
        });
    }
    for (const row of filteredRows) {
      const raw = (row as Record<string, unknown>)[accessorKey];
      if (raw !== null && raw !== undefined && String(raw).trim()) texts.push(String(raw).trim());
    }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const measure = (t: string, font: string) => {
      if (ctx) {
        ctx.font = font;
        return ctx.measureText(t).width;
      }
      return t.length * 7.2;
    };
    const cellFont = '12.5px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif';
    const headerFont = `600 ${tableStyle.headerFontSize}px "Segoe UI Variable", "Segoe UI", system-ui, sans-serif`;
    // Percentil 95: ajustado sin que un valor raro dispare el ancho; tope razonable.
    const widths = texts.map((t) => measure(t, cellFont)).sort((a, b) => a - b);
    const contentW = widths.length
      ? widths[Math.min(widths.length - 1, Math.floor(widths.length * 0.95))]
      : 64;
    const headerW = measure(meta?.label ?? colId, headerFont) + 26; // aire + flecha de orden
    const computed = Math.round(Math.max(contentW + 18, headerW));
    const floor = meta?.minWidth && meta.minWidth > 0 ? meta.minWidth : 44;
    effectiveResize(colId, Math.min(340, Math.max(floor, computed)));
  };

  const getColWidth = (colId: string, defaultWidth = 130, minWidth = 0) =>
    getColumnWidth(effectiveWidths, colId, defaultWidth, minWidth);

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
  }, [pinnedLeftCount, pinnedColumnIds, enableSelection, visibleColumns, effectiveWidths]);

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
  }, [visibleColumns, effectiveWidths, enableSelection, hasActionsColumn, actionsColWidth]);

  const showSettingsGear = Boolean(onToggleColumn || settingsPopoverExtra || wrapText);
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
      <div
        className={styles.topBar}
        style={singleRowToolbar ? { flexWrap: 'nowrap' } : undefined}
      >
        <div
          className={styles.leftControls}
          style={singleRowToolbar ? { flexWrap: 'nowrap', minWidth: 0 } : undefined}
        >
          {groupByOptions && onGroupByChange && (
            <Dropdown
              size="small"
              aria-label="Agrupar por"
              value={groupByOptions.find((o) => o.value === groupBy)?.label ?? 'Sin agrupar'}
              selectedOptions={[groupBy]}
              onOptionSelect={(_, d) => d.optionValue && onGroupByChange(d.optionValue)}
              style={{
                width: `${Math.round(
                  (groupByOptions.find((o) => o.value === groupBy)?.label ?? 'Sin agrupar').length * 6.6 + 40
                )}px`,
                minWidth: `${Math.round(
                  (groupByOptions.find((o) => o.value === groupBy)?.label ?? 'Sin agrupar').length * 6.6 + 40
                )}px`,
                flexShrink: 0,
              }}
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

        <div
          className={styles.rightControls}
          style={singleRowToolbar ? { flexWrap: 'nowrap', flexShrink: 0 } : undefined}
        >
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
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                        <Text weight="semibold" size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                          Visualización del campo Cargo
                        </Text>
                        <SegmentedControl
                          ariaLabel="Visualización del campo Cargo"
                          options={[
                            { value: 'column', label: 'Columna propia' },
                            { value: 'under-name', label: 'Bajo el nombre' },
                            { value: 'hidden', label: 'Oculto' },
                          ]}
                          value={cargoMode}
                          onChange={(v) => onCargoModeChange(v as CargoDisplayMode)}
                        />
                      </div>
                      <Divider />
                    </>
                  )}
                  {(onToggleColumn || wrapText) && (
                    <>
                      <Text weight="semibold" size={300}>
                        Columnas y alineación
                      </Text>
                      <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                        Arrastre una columna para cambiar el orden en que sale en la tabla. Con N, K y S pone negrita, cursiva o subrayado a toda la columna; también sale así al exportar a Excel.
                      </Text>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '28px 52px minmax(0, 1fr) 40px auto auto', gap: '8px', fontSize: '12px', fontWeight: 600, color: tokens.colorNeutralForeground3, padding: '0 4px' }}>
                          <span /><span>Mostrar</span><span>Columna</span><span>Fijar</span><span>Formato</span><span>Alineación</span>
                        </div>
                        {orderedColumns.map((col) => {
                          const colId = col.id ?? ('accessorKey' in col ? String(col.accessorKey) : '');
                          const meta = col.meta as DataTableColumnMeta | undefined;
                          const label = meta?.label ?? colId;
                          const visible = !hiddenSet.has(colId);
                          const align = columnAligns[colId] ?? meta?.align ?? 'left';
                          const pinned = Boolean(pinnedColumnIds?.includes(colId));
                          return (
                            <div key={colId} data-col-row={colId}
                              style={{ display: 'grid', gridTemplateColumns: '28px 52px minmax(0, 1fr) 40px auto auto', alignItems: 'center', gap: '8px', padding: '2px 4px', borderRadius: '6px', opacity: dragColId === colId ? 0.45 : 1, backgroundColor: dragColId && dragColId !== colId ? tokens.colorSubtleBackgroundHover : undefined }}>
                              <span title="Arrastrar para ordenar" aria-label={`Arrastrar columna ${label}`} onPointerDown={(e) => startPointerDrag(colId, e)} style={{ cursor: dragColId === colId ? 'grabbing' : 'grab', display: 'inline-flex', color: tokens.colorNeutralForeground3, touchAction: 'none', userSelect: 'none' }}>
                                <ReOrderDotsVerticalRegular fontSize={18} />
                                <span style={{ display: 'inline-flex', flexDirection: 'column' }}>
                                  <button type="button" aria-label={`Subir columna ${label}`} onClick={() => moveColumn(colId, -1)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, lineHeight: 0, minHeight: 0, color: 'inherit' }}><ChevronUpRegular fontSize={12} /></button>
                                  <button type="button" aria-label={`Bajar columna ${label}`} onClick={() => moveColumn(colId, 1)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, lineHeight: 0, minHeight: 0, color: 'inherit' }}><ChevronDownRegular fontSize={12} /></button>
                                </span>
                              </span>
                              <Checkbox checked={visible} aria-label={`Mostrar columna ${label}`} onChange={() => onToggleColumn?.(colId)} />
                              <span title={label} style={{ fontSize: '13px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: columnFormats[colId]?.bold ? 700 : 400, fontStyle: columnFormats[colId]?.italic ? 'italic' : 'normal', textDecoration: columnFormats[colId]?.underline ? 'underline' : 'none' }}>{label}</span>
                              <Tooltip content={pinned ? 'Quitar tachuela' : 'Fijar con tachuela al desplazar a la derecha'} relationship="label">
                                <Button size="small" appearance={pinned ? 'primary' : 'subtle'} icon={<PinRegular />} aria-label={`Fijar columna ${label}`} aria-pressed={pinned} onClick={() => onTogglePinColumn?.(colId)} style={{ minWidth: '28px', width: '28px', padding: 0 }} />
                              </Tooltip>
                              <span role="group" aria-label={`Formato de la columna ${label}`} style={{ display: 'inline-flex', gap: '2px' }}>
                                {([
                                  { key: 'bold', letter: 'N', name: 'Negrita', style: { fontWeight: 700 } },
                                  { key: 'italic', letter: 'K', name: 'Cursiva', style: { fontStyle: 'italic' as const } },
                                  { key: 'underline', letter: 'S', name: 'Subrayado', style: { textDecoration: 'underline' as const } },
                                ] as const).map((f) => {
                                  const active = Boolean(columnFormats[colId]?.[f.key]);
                                  return (
                                    <Tooltip key={f.key} content={`${f.name} en ${label}`} relationship="label">
                                      <Button
                                        size="small"
                                        appearance={active ? 'primary' : 'outline'}
                                        aria-label={`${f.name} en columna ${label}`}
                                        aria-pressed={active}
                                        onClick={() =>
                                          updateTablePrefs(tableId, {
                                            columnFormats: {
                                              ...columnFormats,
                                              [colId]: { ...columnFormats[colId], [f.key]: !active },
                                            },
                                          })
                                        }
                                        style={{ minWidth: '28px', width: '28px', height: '28px', minHeight: '28px', padding: 0, ...f.style }}
                                      >
                                        {f.letter}
                                      </Button>
                                    </Tooltip>
                                  );
                                })}
                              </span>
                              {onChangeColumnAlign ? (
                                <SegmentedControl ariaLabel={`Alineación de ${label}`}
                                  options={[
                                    { value: 'left', label: <TextAlignLeftRegular />, tooltip: 'Izquierda', ariaLabel: 'Izquierda' },
                                    { value: 'center', label: <TextAlignCenterRegular />, tooltip: 'Centro', ariaLabel: 'Centro' },
                                    { value: 'right', label: <TextAlignRightRegular />, tooltip: 'Derecha', ariaLabel: 'Derecha' },
                                  ]}
                                  value={align} onChange={(v) => onChangeColumnAlign(colId, v as ColumnAlign)} />
                              ) : <span />}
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
        style={maxHeight ? { height: maxHeight, maxHeight, flex: '0 0 auto', minHeight: '180px' } : { height: `min(100%, ${120 + flatItems.length * rowHeight}px)` }}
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
                    <div
                      className={styles.resizer}
                      onMouseDown={(e) => startResize(e, colId, width, meta?.minWidth ?? 40)}
                      onDoubleClick={(e) => autoFitColumn(e, colId)}
                      title="Arrastrar para ajustar o doble clic para autoajustar"
                    />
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
                  justifyContent: 'center',
                  paddingRight: '8px',
                  paddingLeft: '8px',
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
                          left: 0,
                          zIndex: 2,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          whiteSpace: 'nowrap',
                          minWidth: 0,
                          maxWidth: 'min(760px, 72vw)',
                          overflow: 'hidden',
                          paddingLeft: '12px',
                          paddingRight: '8px',
                          marginRight: 'auto',
                          backgroundColor: 'var(--dt-group-bg)',
                          boxShadow: '2px 0 6px -2px rgba(0,0,0,0.14)',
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
                        {collapsed ? (
                          <ChevronRightRegular style={{ flexShrink: 0 }} />
                        ) : (
                          <ChevronDownRegular style={{ flexShrink: 0 }} />
                        )}
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {entry.summary.label}
                        </span>
                        <span
                          style={{
                            color: tokens.colorNeutralForeground3,
                            fontWeight: 400,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          · {entry.summary.detailText}
                        </span>
                      </span>
                      {entry.summary.totalText && (
                        <span
                          className="tabular-nums"
                          style={{
                            position: 'sticky',
                            right: 0,
                            zIndex: 2,
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                            paddingLeft: '10px',
                            paddingRight: '12px',
                            backgroundColor: 'var(--dt-group-bg)',
                            boxShadow: '-2px 0 6px -2px rgba(0,0,0,0.14)',
                          }}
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
                return (
                  <DataRow
                    key={entry.data.id}
                    data={entry.data}
                    rowObj={rowObj}
                    size={vItem.size}
                    start={vItem.start}
                    isSelected={isSelected}
                    muted={muted}
                    zebra={zebra}
                    enableSelection={enableSelection}
                    hasPinned={pinnedOffsets.size > 0}
                    pinnedOffsets={pinnedOffsets}
                    lastPinnedColId={lastPinnedColId}
                    columnAligns={columnAligns}
                    columnWidths={effectiveWidths}
                    columnFormats={columnFormats}
                    wrapText={wrapText}
                    hasActionsColumn={hasActionsColumn}
                    actionsColWidth={actionsColWidth}
                    canEdit={canEdit}
                    hasView={Boolean(onViewRow)}
                    hasEdit={Boolean(onEditRow)}
                    hasCopy={Boolean(onCopyRow)}
                    hasDelete={Boolean(onDeleteRow)}
                    rowClass={styles.dataRow}
                    zebraClass={styles.zebraRow}
                    mutedClass={styles.mutedRow}
                    selectedClass={styles.selectedRow}
                    cellClass={styles.cell}
                    actionsClass={styles.actionsSticky}
                    onToggleSelection={stableToggleSelection}
                    onView={stableViewRow}
                    onEdit={stableEditRow}
                    onCopy={stableCopyRow}
                    onDelete={stableDeleteRow}
                  />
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
