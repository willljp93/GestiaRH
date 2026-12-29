import { useMemo, useState } from 'react';
import {
  Button,
  Dropdown,
  makeStyles,
  MessageBar,
  MessageBarBody,
  Option,
  Text,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowUndoRegular,
  CheckmarkRegular,
  DismissRegular,
} from '@fluentui/react-icons';
import { DataTable, type DataColumnDef, type DataTableColumnMeta } from '../components/DataTable/DataTable';
import { useAuditActionMutation, useAuditQuery, useMonthsQuery } from '../api/hooks';
import type { AuditItem } from '../api/types';
import { useAppStore } from '../store/useAppStore';

const useStyles = makeStyles({
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
    height: '100%',
    minHeight: 0,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    flexWrap: 'wrap',
  },
  filterStrip: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    flexWrap: 'wrap',
  },
});

const KIND_LABELS: Record<string, string> = {
  total_mismatch: 'Total no cuadra con el archivo',
  invalid_ci: 'CI inválido',
  missing_ci: 'Sin CI',
  group_normalized: 'Escala salarial corregida',
  invalid_money: 'Importe inválido',
  duplicate_ci: 'CI y plaza duplicados',
  duplicate_card_id: 'ID de tarjeta duplicado',
  antiguedad_mismatch: 'Diferencia en bonificación por años de servicio',
  unknown_catalog: 'Valor fuera de catálogo',
};

export function AuditoriaPage() {
  const styles = useStyles();
  const { sessionUser, activeMonthId, pushBanner } = useAppStore();
  const isAdmin = sessionUser?.role === 'admin';
  const { data: months = [] } = useMonthsQuery();
  const [monthFilter, setMonthFilter] = useState<string>(activeMonthId || '');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'error' | 'warning'>('all');
  const [statusFilter, setStatusFilter] = useState<'open' | 'applied' | 'ignored' | 'all'>('open');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const effectiveMonthFilter =
    monthFilter && months.some((m) => m.monthId === monthFilter) ? monthFilter : '';

  const { data: items = [], error } = useAuditQuery(effectiveMonthFilter || undefined);
  const auditAction = useAuditActionMutation();

  const filtered = useMemo(() => {
    const visible = items.filter((a) => {
      if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      return true;
    });
    // Avisos antiguos repetidos (p. ej. 284 «Valor fuera de catálogo») se resumen en una fila.
    const groups = new Map<string, AuditItem & { groupIds: string[]; groupCount: number }>();
    const out: Array<AuditItem & { groupIds: string[]; groupCount: number }> = [];
    for (const a of visible) {
      if (a.kind !== 'unknown_catalog') {
        out.push({ ...a, groupIds: [a.id], groupCount: 1 });
        continue;
      }
      const key = `${a.kind}|${a.message}|${a.currentValue}|${a.status}|${a.severity}`;
      const existing = groups.get(key);
      if (existing) {
        existing.groupIds.push(a.id);
        existing.groupCount += 1;
        existing.workerName = `${existing.groupCount} registros afectados`;
        existing.ci = '';
      } else {
        const row = { ...a, groupIds: [a.id], groupCount: 1 };
        groups.set(key, row);
        out.push(row);
      }
    }
    return out;
  }, [items, severityFilter, statusFilter]);

  const expandSelectedIds = (ids: string[]) =>
    filtered.filter((a) => ids.includes(a.id)).flatMap((a) => a.groupIds);

  const runBatch = async (ids: string[], status: 'applied' | 'ignored' | 'open') => {
    if (!ids.length) return;
    try {
      const res = await auditAction.mutateAsync({ ids, status });
      setSelectedIds([]);
      const parts: string[] = [];
      if (res.appliedCount > 0) parts.push(`${res.appliedCount} aplicado(s)`);
      if (res.ignoredCount > 0) parts.push(`${res.ignoredCount} ignorado(s)`);
      if (res.reopenedCount > 0) parts.push(`${res.reopenedCount} reabierto(s)`);
      if (res.notAppliedCount > 0) parts.push(`${res.notAppliedCount} sin aplicar`);
      if (res.errorCount > 0) parts.push(`${res.errorCount} error(es)`);
      const firstReason = res.outcomes.find(
        (o) => o.status === 'not_applied' || o.status === 'error'
      )?.reason;
      const hasIssues = res.notAppliedCount > 0 || res.errorCount > 0;
      pushBanner({
        intent: hasIssues ? 'warning' : 'success',
        title: hasIssues ? 'Auditoría procesada con observaciones' : 'Auditoría actualizada',
        body: `${parts.join(' · ') || 'Sin cambios.'}${firstReason ? ` Motivo: ${firstReason}` : ''}`,
      });
    } catch (err) {
      pushBanner({
        intent: 'error',
        title: 'No se pudo actualizar auditoría',
        body: err instanceof Error ? err.message : 'Error aplicando cambios de auditoría.',
      });
    }
  };

  const columns = useMemo<DataColumnDef<AuditItem & { groupIds: string[]; groupCount: number }>[]>(
    () => [
      {
        id: 'severity',
        accessorKey: 'severity',
        header: 'Gravedad',
        meta: { label: 'Gravedad', defaultWidth: 85, align: 'center' } satisfies DataTableColumnMeta,
        cell: ({ getValue }) => {
          const s = String(getValue());
          return (
            <strong
              style={{
                color:
                  s === 'error'
                    ? tokens.colorPaletteRedForeground1
                    : tokens.colorPaletteMarigoldForeground1,
              }}
            >
              {s === 'error' ? 'Error' : 'Aviso'}
            </strong>
          );
        },
      },
      {
        id: 'kind',
        accessorKey: 'kind',
        header: 'Tipo',
        meta: { label: 'Tipo', defaultWidth: 145 } satisfies DataTableColumnMeta,
        cell: ({ getValue }) => KIND_LABELS[String(getValue())] ?? String(getValue()),
      },
      { id: 'workerName', accessorKey: 'workerName', header: 'Trabajador', meta: { label: 'Trabajador', defaultWidth: 180 } satisfies DataTableColumnMeta },
      { id: 'ci', accessorKey: 'ci', header: 'CI', meta: { label: 'CI', defaultWidth: 112, align: 'center' } satisfies DataTableColumnMeta, cell: ({ getValue }) => <span className="mono-num">{String(getValue())}</span> },
      {
        id: 'message',
        accessorKey: 'message',
        header: 'Detalle de auditoría',
        meta: { label: 'Detalle', defaultWidth: 340, isCargo: true } satisfies DataTableColumnMeta,
        cell: ({ getValue }) => {
          const text = String(getValue()).replace(/^Validación fallida:\s*/i, '').replace(/CI inválido:\s*'?(\d+)'? \(debe contener exactamente 11 dígitos\)\.?/i, (_m, d: string) => `El carné tiene ${d.length} dígitos; debe tener 11.`);
          return (
            <span
              title={text}
              style={{
                whiteSpace: 'normal',
                overflowWrap: 'anywhere',
                lineHeight: 1.35,
                maxWidth: '100%',
              }}
            >
              {text}
            </span>
          );
        },
      },
      {
        id: 'suggestedValue',
        accessorKey: 'suggestedValue',
        header: 'Sugerido',
        meta: { label: 'Sugerido', defaultWidth: 130, align: 'right' } satisfies DataTableColumnMeta,
        cell: ({ row }) => (
          <span className="mono-num" style={{ whiteSpace: 'nowrap' }}>
            {row.original.currentValue} {row.original.suggestedValue ? `→ ${row.original.suggestedValue}` : ''}
          </span>
        ),
      },
      {
        id: 'status',
        accessorKey: 'status',
        header: 'Estado',
        meta: { label: 'Estado', defaultWidth: 110, align: 'center' } satisfies DataTableColumnMeta,
        cell: ({ getValue }) => {
          const st = String(getValue());
          return st === 'applied' ? 'Aplicado' : st === 'ignored' ? 'Ignorado' : 'Pendiente';
        },
      },
    ],
    []
  );

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <Text size={600} weight="semibold" style={{ display: 'block' }}>
            Auditoría
          </Text>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            Revisión de diferencias con el total escrito en el archivo, bonificación por años de servicio, plazas cubiertas sin carné, tarjetas repetidas y escalas salariales
          </Text>
        </div>

        <Dropdown
          size="small"
          aria-label="Filtrar por mes"
          value={
            effectiveMonthFilter
              ? months.find((m) => m.monthId === effectiveMonthFilter)?.label ?? 'Mes'
              : 'Todos los meses'
          }
          selectedOptions={[effectiveMonthFilter || 'all']}
          onOptionSelect={(_, d) =>
            setMonthFilter(d.optionValue === 'all' ? '' : String(d.optionValue))
          }
        >
          <Option value="all">Todos los meses</Option>
          {months.map((m) => (
            <Option key={m.monthId} value={m.monthId} text={`${m.label} (${m.period})`}>
              {m.label} ({m.period})
            </Option>
          ))}
        </Dropdown>
      </div>

      {error && (
        <MessageBar intent="error">
          <MessageBarBody>{error instanceof Error ? error.message : 'Error cargando auditoría.'}</MessageBarBody>
        </MessageBar>
      )}

      <div className={styles.filterStrip}>
        <Button size="small" appearance={severityFilter === 'all' ? 'primary' : 'outline'} onClick={() => setSeverityFilter('all')}>
          Todas
        </Button>
        <Button size="small" appearance={severityFilter === 'error' ? 'primary' : 'outline'} onClick={() => setSeverityFilter('error')}>
          Errores
        </Button>
        <Button size="small" appearance={severityFilter === 'warning' ? 'primary' : 'outline'} onClick={() => setSeverityFilter('warning')}>
          Avisos
        </Button>
        <span style={{ color: tokens.colorNeutralStroke1 }}>|</span>
        <Button size="small" appearance={statusFilter === 'open' ? 'secondary' : 'subtle'} onClick={() => setStatusFilter('open')}>
          Pendientes
        </Button>
        <Button size="small" appearance={statusFilter === 'applied' ? 'secondary' : 'subtle'} onClick={() => setStatusFilter('applied')}>
          Aplicados
        </Button>
        <Button size="small" appearance={statusFilter === 'ignored' ? 'secondary' : 'subtle'} onClick={() => setStatusFilter('ignored')}>
          Ignorados
        </Button>
        <Button size="small" appearance={statusFilter === 'all' ? 'secondary' : 'subtle'} onClick={() => setStatusFilter('all')}>
          Historial completo
        </Button>
      </div>

      <DataTable
        tableId="auditoria"
        rows={filtered}
        columns={columns}
        searchPlaceholder="Buscar hallazgo por nombre, CI o mensaje…"
        getSearchText={(a) => `${a.workerName} ${a.ci} ${a.message} ${a.kind}`}
        enableSelection={isAdmin}
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
        topActions={
          isAdmin && selectedIds.length > 0 ? (
            <>
              <Button size="small" appearance="primary" icon={<CheckmarkRegular />} onClick={() => runBatch(expandSelectedIds(selectedIds), 'applied')}>
                Aplicar ({selectedIds.length})
              </Button>
              <Button size="small" appearance="outline" icon={<DismissRegular />} onClick={() => runBatch(expandSelectedIds(selectedIds), 'ignored')}>
                Ignorar
              </Button>
              <Button size="small" appearance="subtle" icon={<ArrowUndoRegular />} onClick={() => runBatch(expandSelectedIds(selectedIds), 'open')}>
                Deshacer
              </Button>
            </>
          ) : undefined
        }
        emptyTitle="Auditoría limpia"
        emptyDescription="No hay hallazgos pendientes con los filtros seleccionados."
      />
    </div>
  );
}
