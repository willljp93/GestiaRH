import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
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
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  Option,
  Text,
  tokens,
} from '@fluentui/react-components';
import {
  AlertRegular,
  ArrowDownloadRegular,
  BoardRegular,
  CalendarMonthRegular,
  ChevronDownRegular,
  ChevronRightRegular,
  DeleteRegular,
  DismissRegular,
  DocumentPdfRegular,
  EyeRegular,
  KeyRegular,
  PeopleTeamRegular,
  PrintRegular,
  SaveRegular,
  ShieldCheckmarkRegular,
  WarningRegular,
} from '@fluentui/react-icons';
import { dataAdapter, IS_TAURI_RUNTIME } from '../api/adapter';
import {
  qk,
  useAuditQuery,
  useCatalogsQuery,
  useDeleteReportTemplateMutation,
  useMonthsQuery,
  useReportTemplatesQuery,
  useSchemaQuery,
  useSaveReportTemplateMutation,
  useSaveWorkerExtraProfileMutation,
  useSystemUiSettingsQuery,
  useWorkerExtraProfilesQuery,
  useWorkersQuery,
} from '../api/hooks';
import type { FieldType, ReportTemplate, SchemaColumn, WorkerRecord } from '../api/types';
import { WorkerCardModal } from '../components/WorkerCardModal';
import { useAppStore } from '../store/useAppStore';
import { ageFromCi, birthDateFromCi, sexCodeFromCi, sexFromCi, sexNameFromCode } from '../utils/ci';
import { formatCubanCents } from '../utils/format';

function useActiveWorkers() {
  const activeMonthId = useAppStore((s) => s.activeMonthId);
  const sessionUser = useAppStore((s) => s.sessionUser);
  const pushBanner = useAppStore((s) => s.pushBanner);
  const { data: months = [] } = useMonthsQuery();
  const month = months.find((m) => m.monthId === activeMonthId) ?? months[0];
  const { data: workers = [] } = useWorkersQuery(month?.monthId ?? '');
  const { data: systemUi } = useSystemUiSettingsQuery();
  const canExport = sessionUser?.role === 'admin' || Boolean(sessionUser?.canExport);
  const occupied = workers.filter((w) => w.plazaOcupada);
  // Deduplica por carné para vistas personales (Cumpleaños y Vacaciones):
  // prioriza la plaza principal (no Pluriempleo) cuando la persona tiene dos plazas.
  const uniqueByCi = new Map<string, WorkerRecord>();
  for (const w of occupied) {
    const key = w.ci.trim() || w.id;
    const prev = uniqueByCi.get(key);
    if (!prev || (prev.vinculo === 'Pluriempleo' && w.vinculo !== 'Pluriempleo')) {
      uniqueByCi.set(key, w);
    }
  }
  const uniqueWorkers = [...uniqueByCi.values()];
  return {
    month,
    months,
    workers: occupied,
    uniqueWorkers,
    allWorkers: workers,
    institution: systemUi?.institutionName || 'GestiaRH',
    canExport,
    pushBanner,
    isAdmin: sessionUser?.role === 'admin',
    userId: sessionUser?.id,
  };
}

function loadLegacyJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function formatGroupDisplay(grupo: string): string {
  const clean = grupo.trim().toUpperCase();
  if (!clean || clean.toLowerCase() === 'sin clasificar') return '—';
  const stripped = clean.replace(/^GRUPO\s*/i, '');
  if (/^\d+$/.test(stripped)) return `Grupo ${stripped}`;
  const vals: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  let total = 0;
  let prev = 0;
  for (let i = stripped.length - 1; i >= 0; i -= 1) {
    const v = vals[stripped[i]];
    if (!v) return grupo;
    if (v < prev) total -= v;
    else {
      total += v;
      prev = v;
    }
  }
  return total > 0 ? `Grupo ${total}` : grupo;
}

async function downloadPdf(
  ctx: ReturnType<typeof useActiveWorkers>,
  title: string,
  lines: string[],
  orientation: 'vertical' | 'horizontal' = 'vertical'
) {
  if (!ctx.canExport) {
    ctx.pushBanner({
      intent: 'warning',
      title: 'Sin permiso para exportar',
      body: 'Pida al administrador que active la exportación en su cuenta.',
    });
    return;
  }
  const subtitle = `${ctx.month?.label ?? 'Mes actual'} · Emitido el ${new Date().toLocaleDateString('es-CU')}`;
  const res = await dataAdapter.generateReportPdf(
    ctx.institution,
    title,
    subtitle,
    lines,
    `${title.replace(/\s+/g, '_')}.pdf`,
    orientation
  );
  if (!res.cancelled) {
    ctx.pushBanner({
      intent: 'success',
      title: 'Informe PDF listo',
      body: 'Quedó guardado donde eligió, listo para imprimir.',
    });
  }
}

const pageStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  height: '100%',
  overflowY: 'auto',
  paddingRight: 4,
  paddingBottom: 16,
  boxSizing: 'border-box',
};

const cardBlockStyle: React.CSSProperties = {
  padding: 12,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  flexShrink: 0,
};

const MONTH_NAMES_ES = [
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

const WEEKDAYS_ES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function daysUntilBirthday(birth: Date, today: Date): number {
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const next = new Date(today.getFullYear(), birth.getMonth(), birth.getDate());
  return Math.round((next.getTime() - base.getTime()) / 86400000);
}

function formatIsoDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function CumpleanosPage() {
  const ctx = useActiveWorkers();
  const qc = useQueryClient();
  const { data: catalogs = [] } = useCatalogsQuery();
  const { data: schema = [] } = useSchemaQuery();
  const [viewingWorker, setViewingWorker] = useState<WorkerRecord | null>(null);
  const { data: extraProfiles = [] } = useWorkerExtraProfilesQuery();
  const saveExtraMut = useSaveWorkerExtraProfileMutation();
  const migratedRef = useRef(false);
  const notifiedRef = useRef(false);

  const overrides = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of extraProfiles) {
      if (p.fechaNacimiento) map[p.ci] = p.fechaNacimiento;
    }
    return map;
  }, [extraProfiles]);

  // Migración única de correcciones antiguas guardadas en el navegador
  useEffect(() => {
    if (!IS_TAURI_RUNTIME || !ctx.isAdmin || migratedRef.current) return;
    migratedRef.current = true;
    const legacy = loadLegacyJson<Record<string, string>>('gestiarh_cumpleanos', {});
    const entries = Object.entries(legacy).filter(([k, v]) => k.trim() && /^\d{4}-\d{2}-\d{2}$/.test(v));
    if (entries.length === 0) return;
    void (async () => {
      try {
        for (const [ci, fechaNacimiento] of entries) {
          await saveExtraMut.mutateAsync({ ci, fechaNacimiento, fechaIngreso: '' });
        }
        localStorage.removeItem('gestiarh_cumpleanos');
        ctx.pushBanner({
          intent: 'info',
          title: 'Fechas guardadas en la base de datos',
          body: `Se trasladaron ${entries.length} correcciones de cumpleaños.`,
        });
      } catch {
        // Conserva copia local para reintentar
      }
    })();
  }, [ctx.isAdmin, saveExtraMut, ctx.pushBanner]);

  const today = useMemo(() => new Date(), []);
  const year = today.getFullYear();
  const monthIdx = today.getMonth();

  const [calendarOpen, setCalendarOpen] = useState(true);
  const [noDateOpen, setNoDateOpen] = useState(true);

  const items = useMemo(() => {
    return ctx.uniqueWorkers
      .map((w) => {
        const key = w.ci || w.id;
        return { w, birth: birthDateFromCi(w.ci, overrides[key]) };
      })
      .filter((x): x is { w: WorkerRecord; birth: Date } => Boolean(x.birth));
  }, [ctx.uniqueWorkers, overrides]);

  const noDate = useMemo(() => {
    return ctx.uniqueWorkers.filter((w) => !birthDateFromCi(w.ci, overrides[w.ci || w.id]));
  }, [ctx.uniqueWorkers, overrides]);

  const todayList = useMemo(
    () =>
      items
        .filter((x) => daysUntilBirthday(x.birth, today) === 0)
        .sort((a, b) => a.w.nombre.localeCompare(b.w.nombre)),
    [items, today]
  );
  const soon3List = useMemo(
    () =>
      items
        .filter((x) => {
          const d = daysUntilBirthday(x.birth, today);
          return d >= 1 && d <= 3;
        })
        .sort((a, b) => daysUntilBirthday(a.birth, today) - daysUntilBirthday(b.birth, today)),
    [items, today]
  );
  const monthList = useMemo(
    () =>
      items
        .filter((x) => x.birth.getMonth() === monthIdx)
        .sort((a, b) => a.birth.getDate() - b.birth.getDate()),
    [items, monthIdx]
  );

  // Avisos en la campanita el mismo día y 3 días antes (una vez por día y usuario)
  useEffect(() => {
    if (!ctx.userId || notifiedRef.current || items.length === 0) return;
    const exact3 = items.filter((x) => daysUntilBirthday(x.birth, today) === 3);
    if (todayList.length === 0 && exact3.length === 0) return;
    const dedupeKey = `gestiarh_bday_notified_${ctx.userId}_${formatIsoDayKey(today)}`;
    if (localStorage.getItem(dedupeKey)) {
      notifiedRef.current = true;
      return;
    }
    notifiedRef.current = true;
    void (async () => {
      try {
        let updated = false;
        if (todayList.length > 0) {
          const names = todayList.map((x) => x.w.nombre).join(', ');
          const data = await dataAdapter.pushNotification(
            'info',
            todayList.length === 1 ? 'Cumpleaños de hoy' : `${todayList.length} cumpleaños hoy`,
            `Hoy cumplen años: ${names}.`
          );
          qc.setQueryData(qk.notifications(ctx.userId!), data);
          updated = true;
        }
        if (exact3.length > 0) {
          const names = exact3.map((x) => x.w.nombre).join(', ');
          const data = await dataAdapter.pushNotification(
            'info',
            'Cumpleaños en 3 días',
            `Próximamente cumplen años: ${names}.`
          );
          qc.setQueryData(qk.notifications(ctx.userId!), data);
          updated = true;
        }
        if (updated) localStorage.setItem(dedupeKey, '1');
      } catch {
        // Silencioso si no hay sesión activa
      }
    })();
  }, [ctx.userId, items, todayList, today, qc]);

  const calendarCells = useMemo(() => {
    const first = new Date(year, monthIdx, 1);
    const startOffset = (first.getDay() + 6) % 7; // lunes = 0
    const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
    const cells: Array<{ day: number | null; list: typeof monthList }> = [];
    for (let i = 0; i < startOffset; i += 1) cells.push({ day: null, list: [] });
    for (let d = 1; d <= daysInMonth; d += 1) {
      cells.push({
        day: d,
        list: monthList.filter((x) => x.birth.getDate() === d),
      });
    }
    while (cells.length % 7 !== 0) cells.push({ day: null, list: [] });
    return cells;
  }, [year, monthIdx, monthList]);

  const pdfLines = useMemo(() => {
    return [
      'TH| Día | Nombre | Área | Cumple',
      ...monthList.map(
        (x) =>
          `${String(x.birth.getDate()).padStart(2, '0')} | ${x.w.nombre} | ${x.w.estamento} | ${year - x.birth.getFullYear()} años`
      ),
    ];
  }, [monthList, year]);

  const saveBirthDate = async (w: WorkerRecord, value: string) => {
    if (!value) return;
    try {
      await saveExtraMut.mutateAsync({
        ci: w.ci || w.id,
        fechaNacimiento: value,
        fechaIngreso: '',
      });
      ctx.pushBanner({
        intent: 'success',
        title: 'Fecha guardada',
        body: `Se actualizó el cumpleaños de ${w.nombre}.`,
      });
    } catch (err) {
      ctx.pushBanner({
        intent: 'error',
        title: 'No se pudo guardar',
        body: err instanceof Error ? err.message : 'Verifique sus permisos e inténtelo otra vez.',
      });
    }
  };

  return (
    <div style={pageStyle}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
          {MONTH_NAMES_ES[monthIdx]} de {year} · La fecha sale del carné; los avisos llegan el mismo día y 3 días antes. Toque un nombre para ver su tarjeta.
        </Text>
        <Button
          appearance="primary"
          icon={<DocumentPdfRegular />}
          disabled={!ctx.canExport}
          onClick={() => void downloadPdf(ctx, 'Cumpleaños del mes', pdfLines)}
        >
          Descargar PDF del mes
        </Button>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: 12,
          alignItems: 'stretch',
          flexShrink: 0,
        }}
      >
        {[
          { label: 'Hoy', list: todayList, highlight: true },
          { label: 'Próximos 3 días', list: soon3List, highlight: false },
          { label: `Total en ${MONTH_NAMES_ES[monthIdx]}`, list: monthList, highlight: false },
        ].filter((c, i, arr) => c.list.length > 0 || (i === 0 && arr.every((x) => x.list.length === 0))).map(({ label, list, highlight }) => (
          <Card
            key={label}
            style={{
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              flexShrink: 0,
              borderLeft: highlight && list.length > 0 ? `3px solid ${tokens.colorBrandStroke1}` : undefined,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
              <Text size={300} weight="semibold">
                {label}
              </Text>
              <Badge appearance={highlight && list.length > 0 ? 'filled' : 'tint'} color="brand">
                {list.length}
              </Badge>
            </div>
            {list.length === 0 ? (
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                Sin cumpleaños en este periodo.
              </Text>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))',
                  gap: 8,
                  maxHeight: 340,
                  overflowY: 'auto',
                  paddingRight: 4,
                  alignContent: 'start',
                }}
              >
                {list.map(({ w, birth }) => (
                  <div
                    key={w.ci || w.id}
                    style={{
                      display: 'flex',
                      gap: 8,
                      alignItems: 'center',
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: `1px solid ${tokens.colorNeutralStroke2}`,
                      background: tokens.colorNeutralBackground2,
                      minWidth: 0,
                    }}
                  >
                    {w.photoData ? (
                      <img
                        src={w.photoData}
                        alt=""
                        style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                      />
                    ) : (
                      <span
                        style={{
                          width: 32,
                          height: 32,
                          borderRadius: '50%',
                          background: tokens.colorBrandBackground2,
                          color: tokens.colorBrandForeground2,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 12,
                          fontWeight: 600,
                          flexShrink: 0,
                        }}
                      >
                        {w.nombre.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <div style={{ minWidth: 0 }}>
                      <button
                        type="button"
                        onClick={() => setViewingWorker(w)}
                        title={`Ver tarjeta de ${w.nombre}`}
                        style={{
                          display: 'block',
                          padding: 0,
                          border: 'none',
                          background: 'transparent',
                          cursor: 'pointer',
                          textAlign: 'left',
                          color: tokens.colorBrandForeground1,
                          font: 'inherit',
                        }}
                      >
                        <Text size={200} weight="semibold" style={{ display: 'block', overflowWrap: 'anywhere' }}>
                          {w.nombre}
                        </Text>
                      </button>
                      <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                        {birth.getDate()}/{birth.getMonth() + 1} · {w.estamento} · {year - birth.getFullYear()} años
                      </Text>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        ))}
      </div>

      <Card style={cardBlockStyle}>
        <button
          type="button"
          onClick={() => setCalendarOpen((v) => !v)}
          aria-expanded={calendarOpen}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            background: 'transparent',
            border: 'none',
            padding: 0,
            cursor: 'pointer',
            color: tokens.colorNeutralForeground1,
            width: '100%',
            textAlign: 'left',
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {calendarOpen ? <ChevronDownRegular fontSize={16} /> : <ChevronRightRegular fontSize={16} />}
            <Text size={400} weight="semibold">
              Calendario de {MONTH_NAMES_ES[monthIdx]} {year}
            </Text>
          </span>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            {monthList.length} persona{monthList.length === 1 ? '' : 's'} cumplen años este mes
          </Text>
        </button>
        {calendarOpen && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
              gap: 4,
              overflowX: 'auto',
            }}
            role="grid"
            aria-label={`Calendario de cumpleaños de ${MONTH_NAMES_ES[monthIdx]} ${year}`}
          >
            {WEEKDAYS_ES.map((wd) => (
              <div
                key={wd}
                style={{
                  padding: '4px 8px',
                  fontSize: 11,
                  fontWeight: 600,
                  color: tokens.colorNeutralForeground3,
                  textAlign: 'center',
                }}
              >
                {wd}
              </div>
            ))}
            {calendarCells.map((cell, idx) => {
              const isToday = cell.day === today.getDate();
              return (
                <div
                  key={idx}
                  style={{
                    minHeight: 68,
                    padding: 4,
                    borderRadius: 4,
                    border: `1px solid ${
                      isToday ? tokens.colorBrandStroke1 : tokens.colorNeutralStroke2
                    }`,
                    background:
                      cell.day === null
                        ? 'transparent'
                        : isToday
                          ? tokens.colorBrandBackground2
                          : tokens.colorNeutralBackground2,
                    opacity: cell.day === null ? 0.3 : 1,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  {cell.day !== null && (
                    <>
                      <Text
                        size={200}
                        weight={isToday ? 'bold' : 'semibold'}
                        style={{
                          color: isToday ? tokens.colorBrandForeground2 : tokens.colorNeutralForeground2,
                        }}
                      >
                        {cell.day}
                      </Text>
                      {cell.list.map(({ w, birth }) => (
                        <button
                          key={w.ci || w.id}
                          type="button"
                          onClick={() => setViewingWorker(w)}
                          title={`${w.nombre} (${w.estamento}) — cumple ${year - birth.getFullYear()} años. Toque para ver su tarjeta.`}
                          style={{
                            fontSize: 11,
                            lineHeight: 1.25,
                            padding: '2px 4px',
                            borderRadius: 4,
                            background: tokens.colorNeutralBackground1,
                            border: `1px solid ${tokens.colorNeutralStroke2}`,
                            color: tokens.colorBrandForeground1,
                            fontWeight: 600,
                            cursor: 'pointer',
                            textAlign: 'left',
                            width: '100%',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {w.nombre.split(' ')[0]}
                        </button>
                      ))}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {noDate.length > 0 && (
        <Card style={cardBlockStyle}>
          <button
            type="button"
            onClick={() => setNoDateOpen((v) => !v)}
            aria-expanded={noDateOpen}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              background: 'transparent',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              color: tokens.colorNeutralForeground1,
              width: '100%',
              textAlign: 'left',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {noDateOpen ? <ChevronDownRegular fontSize={16} /> : <ChevronRightRegular fontSize={16} />}
              <Text size={400} weight="semibold">
                Trabajadores sin fecha de nacimiento ({noDate.length})
              </Text>
            </span>
          </button>
          {noDateOpen && (
            <>
              {!ctx.isAdmin && (
                <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                  Solo el administrador puede corregir fechas de nacimiento.
                </Text>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 280, overflowY: 'auto', paddingRight: 4 }}>
                {noDate.map((w) => (
                  <div
                    key={w.ci || w.id}
                    style={{
                      display: 'flex',
                      gap: 8,
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      padding: '4px 0',
                      borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
                      flexShrink: 0,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setViewingWorker(w)}
                      title={`Ver tarjeta de ${w.nombre}`}
                      style={{
                        padding: 0,
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        textAlign: 'left',
                        color: tokens.colorBrandForeground1,
                        font: 'inherit',
                      }}
                    >
                      <Text size={200} weight="semibold">{w.nombre}</Text>
                    </button>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Text size={200}>Fecha de nacimiento</Text>
                    <Input
                      size="small"
                      type="text"
                      inputMode="numeric"
                      placeholder="dd/mm/aaaa"
                      disabled={!ctx.isAdmin}
                      aria-label={`Fecha de nacimiento de ${w.nombre}, día mes y año`}
                      onBlur={(e) => {
                        const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(e.target.value.trim());
                        if (m) {
                          const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
                          void saveBirthDate(w, iso);
                        }
                      }}
                    />
                    </label>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>
      )}

      <WorkerCardModal
        open={Boolean(viewingWorker)}
        worker={viewingWorker}
        institutionName={ctx.institution}
        monthLabel={ctx.month?.label}
        catalogs={catalogs}
        schema={schema}
        onClose={() => setViewingWorker(null)}
      />
    </div>
  );
}

interface ReportDef {
  id: string;
  title: string;
  desc: string;
  icon: ReactElement;
}

const REPORTS: ReportDef[] = [
  {
    id: 'plantilla',
    title: 'Plantilla del mes por área',
    desc: 'Trabajadores agrupados por área con su cargo y escala.',
    icon: <PeopleTeamRegular fontSize={18} />,
  },
  {
    id: 'nomina',
    title: 'Nómina del mes',
    desc: 'Importes por trabajador, total general y bloque de firmas.',
    icon: <BoardRegular fontSize={18} />,
  },
  {
    id: 'vacantes',
    title: 'Vacantes por área y cargo',
    desc: 'Plazas sin ocupar para gestionar cobertura.',
    icon: <WarningRegular fontSize={18} />,
  },
  {
    id: 'cuadros',
    title: 'Cuadros',
    desc: 'Personal dirigente marcado como Cuadro.',
    icon: <ShieldCheckmarkRegular fontSize={18} />,
  },
  {
    id: 'vinculos',
    title: 'Misión, pluriempleo y contrato',
    desc: 'Situaciones laborales especiales registradas en el mes.',
    icon: <ArrowTrendingLinesFallback />,
  },
  {
    id: 'auditoria',
    title: 'Auditoría del mes',
    desc: 'Avisos y errores pendientes de revisar.',
    icon: <AlertRegular fontSize={18} />,
  },
  {
    id: 'tarjetas',
    title: 'Tarjetas de firma',
    desc: 'Listado ordenado por número de tarjeta con espacio de firma.',
    icon: <KeyRegular fontSize={18} />,
  },
  {
    id: 'cumpleanos',
    title: 'Cumpleaños del mes',
    desc: 'Tabla Día, Nombre, Área y edad para felicitar a tiempo.',
    icon: <CalendarMonthRegular fontSize={18} />,
  },
];

function ArrowTrendingLinesFallback() {
  return <PeopleTeamRegular fontSize={18} />;
}

function PdfPreviewSheet({
  institution,
  title,
  subtitle,
  lines,
  orientation = 'vertical',
}: {
  institution: string;
  title: string;
  subtitle: string;
  lines: string[];
  orientation?: 'vertical' | 'horizontal';
}) {
  const linesPerPage = orientation === 'horizontal' ? 22 : 30;
  const firstPageLines = lines.slice(0, linesPerPage);
  const totalPages = Math.max(1, Math.ceil(lines.length / linesPerPage));

  return (
    <div
      id="gestiarh-pdf-preview-sheet"
      style={{
        background: '#ffffff',
        color: '#1b2733',
        borderRadius: 4,
        border: `1px solid ${tokens.colorNeutralStroke1}`,
        overflow: 'hidden',
        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.14)',
        maxWidth: orientation === 'horizontal' ? 1040 : 740,
        margin: '0 auto',
        width: '100%',
      }}
    >
      {/* Banda institucional igual al PDF real */}
      <div
        style={{
          background: '#0b4f6c',
          color: '#ffffff',
          padding: '16px 20px 12px',
          borderBottom: '3px solid #138fab',
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.92 }}>{institution}</div>
        <div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>{title}</div>
        <div style={{ fontSize: 11, opacity: 0.88, marginTop: 4 }}>{subtitle}</div>
      </div>

      <div style={{ padding: '12px 20px', display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div
          style={{
            background: '#eef5f8',
            color: '#334857',
            fontSize: 11,
            padding: '4px 8px',
            borderRadius: 4,
            marginBottom: 8,
          }}
        >
          Mes / emisión: {subtitle}
        </div>

        {firstPageLines.length === 0 ? (
          <div style={{ fontSize: 13, color: '#556677', padding: '16px 0' }}>
            Sin datos para este informe en el mes seleccionado.
          </div>
        ) : (
          firstPageLines.map((raw, idx) => {
            const trimmed = raw.trim();
            if (!trimmed) return <div key={idx} style={{ height: 8 }} />;
            if (trimmed.startsWith('## ')) {
              return (
                <div
                  key={idx}
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: '#0b4f6c',
                    borderBottom: '1px solid #b8ccd9',
                    padding: '8px 0 4px',
                    marginTop: 4,
                  }}
                >
                  {trimmed.slice(3)}
                </div>
              );
            }
            if (trimmed.includes('Elaborado:') && trimmed.includes('Revisado:')) {
              return (
                <div
                  key={idx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: 20,
                    marginTop: 24,
                    paddingTop: 12,
                  }}
                >
                  {['Elaborado por', 'Revisado por', 'Aprobado por'].map((lbl) => (
                    <div key={lbl} style={{ borderTop: '1px solid #475c6b', paddingTop: 4, fontSize: 11, color: '#40525f' }}>
                      {lbl}
                    </div>
                  ))}
                </div>
              );
            }
            if (trimmed.startsWith('TH| ')) {
              const cols = trimmed.slice(4).split('|').map((c) => c.trim());
              return (
                <div
                  key={idx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))`,
                    gap: 8,
                    background: '#d6e6ed',
                    color: '#0a2e40',
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '6px 8px',
                    borderBottom: '1px solid #0b4f6c',
                  }}
                >
                  {cols.map((c, ci) => (
                    <span key={ci}>{c}</span>
                  ))}
                </div>
              );
            }
            if (trimmed.includes('|')) {
              const cols = trimmed.split('|').map((c) => c.trim());
              return (
                <div
                  key={idx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))`,
                    gap: 8,
                    background: idx % 2 === 1 ? '#f4f8fb' : '#ffffff',
                    fontSize: 11,
                    padding: '4px 8px',
                    borderBottom: '1px solid #e0e8ed',
                  }}
                >
                  {cols.map((c, ci) => (
                    <span key={ci} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.3 }}>
                      {c}
                    </span>
                  ))}
                </div>
              );
            }
            return (
              <div key={idx} style={{ fontSize: 12, padding: '2px 0' }}>
                {trimmed}
              </div>
            );
          })
        )}

        <div
          style={{
            marginTop: 16,
            paddingTop: 8,
            borderTop: '1px solid #c7d6e0',
            fontSize: 10,
            color: '#617585',
            display: 'flex',
            justifyContent: 'space-between',
          }}
        >
          <span>Página 1 de {totalPages} · GestiaRH</span>
          {totalPages > 1 && <span>Mostrando primera página ({lines.length} filas en total)</span>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Informe personalizado: columnas, filtros, agrupación, orden y plantillas.
// La configuración se guarda en el configJson de la plantilla (versión 2);
// las plantillas viejas de 5 columnas se siguen leyendo.
// ---------------------------------------------------------------------------

type CustomGroupBy = 'ninguno' | 'area' | 'categoria' | 'situacion';
type CustomSortBy = 'nombre' | 'area' | 'total' | 'edad';
type CustomPlazaFilter = 'todas' | 'cubiertas' | 'vacantes';
type CustomOrientation = 'vertical' | 'horizontal';

interface CustomReportConfig {
  version: 2;
  columns: string[];
  filters: {
    areas: string[];
    categorias: string[];
    situaciones: string[];
    escalas: string[];
    plaza: CustomPlazaFilter;
  };
  groupBy: CustomGroupBy;
  sortBy: CustomSortBy;
  orientation: CustomOrientation;
}

const CUSTOM_DEFAULT_CONFIG: CustomReportConfig = {
  version: 2,
  columns: ['nombre', 'cargo', 'estamento', 'grupo', 'total_calculado'],
  filters: { areas: [], categorias: [], situaciones: [], escalas: [], plaza: 'cubiertas' },
  groupBy: 'ninguno',
  sortBy: 'nombre',
  orientation: 'vertical',
};

function cloneCustomConfig(cfg: CustomReportConfig): CustomReportConfig {
  return {
    ...cfg,
    columns: [...cfg.columns],
    filters: {
      areas: [...cfg.filters.areas],
      categorias: [...cfg.filters.categorias],
      situaciones: [...cfg.filters.situaciones],
      escalas: [...cfg.filters.escalas],
      plaza: cfg.filters.plaza,
    },
  };
}

const asStringArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [];

/** Lee una plantilla guardada; acepta el formato nuevo y el viejo de 5 columnas. */
function parseCustomConfig(configJson: string): CustomReportConfig {
  const cfg = cloneCustomConfig(CUSTOM_DEFAULT_CONFIG);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(configJson) as Record<string, unknown>;
  } catch {
    return cfg;
  }
  if (!parsed || typeof parsed !== 'object') return cfg;

  if (Array.isArray(parsed.columns)) {
    cfg.columns = asStringArray(parsed.columns).filter(
      (k) => !['plaza', 'certificado_medico', 'licencia_maternidad'].includes(k)
    );
    const f = (parsed.filters ?? {}) as Record<string, unknown>;
    cfg.filters = {
      areas: asStringArray(f.areas),
      categorias: asStringArray(f.categorias),
      situaciones: asStringArray(f.situaciones),
      escalas: asStringArray(f.escalas),
      plaza: f.plaza === 'todas' || f.plaza === 'vacantes' ? f.plaza : 'cubiertas',
    };
    if (parsed.groupBy === 'area' || parsed.groupBy === 'categoria' || parsed.groupBy === 'situacion') {
      cfg.groupBy = parsed.groupBy;
    }
    if (parsed.sortBy === 'area' || parsed.sortBy === 'total' || parsed.sortBy === 'edad') {
      cfg.sortBy = parsed.sortBy;
    }
    if (parsed.orientation === 'horizontal') cfg.orientation = 'horizontal';
    return cfg;
  }

  // Formato viejo: { nombre, cargo, area, escala, total } en verdadero/falso.
  const legacy: Array<[string, string]> = [
    ['nombre', 'nombre'],
    ['cargo', 'cargo'],
    ['area', 'estamento'],
    ['escala', 'grupo'],
    ['total', 'total_calculado'],
  ];
  if (legacy.some(([k]) => k in parsed)) {
    cfg.columns = legacy.filter(([k]) => parsed[k] !== false).map(([, key]) => key);
  }
  return cfg;
}

interface CustomColumnDef {
  key: string;
  label: string;
  section: 'Datos de la plaza' | 'Importes' | 'Datos personales y contacto';
  fieldType: FieldType | 'derived';
  money: boolean;
}

/** Todas las columnas elegibles: las del esquema más las derivadas del carné y de contacto. */
function buildCustomColumnDefs(schema: SchemaColumn[], workers: WorkerRecord[]): CustomColumnDef[] {
  const removedKeys = new Set(['plaza', 'certificado_medico', 'licencia_maternidad']);
  const defs: CustomColumnDef[] = [...schema]
    .filter((c) => c.exportable && !removedKeys.has(c.key))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((c) => ({
      key: c.key,
      label: c.key === 'grupo' ? 'Escala' : c.key === 'estamento' ? 'Área' : c.label,
      section: c.fieldType === 'money' || c.key === 'total_calculado' ? 'Importes' : 'Datos de la plaza',
      fieldType: c.fieldType,
      money: c.fieldType === 'money' || c.key === 'total_calculado',
    }));
  const known = new Set(defs.map((d) => d.key));
  // Datos guardados en la ficha que no son columnas del esquema.
  const extra: CustomColumnDef[] = [
    { key: 'estado_plaza', label: 'Plaza cubierta o vacante', section: 'Datos de la plaza', fieldType: 'derived', money: false },
    { key: 'edad', label: 'Edad', section: 'Datos personales y contacto', fieldType: 'derived', money: false },
    { key: 'sexo', label: 'Sexo', section: 'Datos personales y contacto', fieldType: 'derived', money: false },
    { key: 'fecha_nacimiento', label: 'Fecha de nacimiento', section: 'Datos personales y contacto', fieldType: 'derived', money: false },
    { key: 'direccion', label: 'Dirección', section: 'Datos personales y contacto', fieldType: 'derived', money: false },
    { key: 'movil1', label: 'Celular 1', section: 'Datos personales y contacto', fieldType: 'derived', money: false },
    { key: 'movil2', label: 'Celular 2', section: 'Datos personales y contacto', fieldType: 'derived', money: false },
    { key: 'telefono_fijo', label: 'Teléfono fijo', section: 'Datos personales y contacto', fieldType: 'derived', money: false },
    { key: 'total_archivo', label: 'Total escrito en el archivo', section: 'Importes', fieldType: 'derived', money: true },
  ];
  for (const d of extra) {
    if (!known.has(d.key)) {
      defs.push(d);
      known.add(d.key);
    }
  }
  // Cualquier dato extra presente en las fichas y no descrito en el esquema.
  for (const w of workers) {
    for (const key of Object.keys(w.fields)) {
      if (removedKeys.has(key)) continue;
      if (!known.has(key)) {
        known.add(key);
        defs.push({
          key,
          label: key.replace(/_/g, ' '),
          section: 'Datos de la plaza',
          fieldType: 'text',
          money: false,
        });
      }
    }
  }
  return defs;
}

function effectiveSituacion(w: WorkerRecord): string {
  return w.enMision ? 'En misión' : w.vinculo || '—';
}

function cleanCell(value: string): string {
  const clean = value.replace(/[|\r\n]+/g, ' ').trim();
  return clean || '—';
}

function customCellValue(
  w: WorkerRecord,
  def: CustomColumnDef,
  birthOverrides: Record<string, string>
): string {
  switch (def.key) {
    case 'id_tarjeta':
      return w.idTarjeta != null ? `#${w.idTarjeta}` : '—';
    case 'nombre':
      return cleanCell(w.nombre);
    case 'cargo':
      return cleanCell(w.cargo);
    case 'estamento':
      return cleanCell(w.estamento);
    case 'categoria':
      return cleanCell(w.categoria);
    case 'grupo':
      return cleanCell(formatGroupDisplay(w.grupo));
    case 'ci':
      return cleanCell(w.ci);
    case 'vinculo':
      return cleanCell(effectiveSituacion(w));
    case 'es_cuadro':
      return w.esCuadro ? 'Sí' : 'No';
    case 'certificado_medico':
      return ['Cert. médico', 'Certificado médico'].includes(w.vinculo.trim()) ? 'Sí' : 'No';
    case 'licencia_maternidad':
      return ['Lic. maternidad', 'Licencia de maternidad'].includes(w.vinculo.trim()) ? 'Sí' : 'No';
    case 'total_calculado':
      return formatCubanCents(w.calculatedTotalCents, true);
    case 'total_archivo':
      return w.excelTotalCents == null ? '—' : formatCubanCents(w.excelTotalCents, true);
    case 'estado_plaza':
      return w.plazaOcupada ? 'Cubierta' : 'Vacante';
    case 'edad': {
      const age = ageFromCi(w.ci, new Date(), birthOverrides[w.ci || w.id]);
      return age == null ? '—' : String(age);
    }
    case 'sexo': {
      const stored = String(w.fields.sexo ?? '').trim().toUpperCase();
      const code = stored === 'F' || stored === 'M' ? stored : sexCodeFromCi(w.ci);
      return sexNameFromCode(code) ?? sexFromCi(w.ci) ?? '—';
    }
    case 'fecha_nacimiento': {
      const b = birthDateFromCi(w.ci, birthOverrides[w.ci || w.id]);
      if (!b) return '—';
      const dd = String(b.getDate()).padStart(2, '0');
      const mm = String(b.getMonth() + 1).padStart(2, '0');
      return `${dd}/${mm}/${b.getFullYear()}`;
    }
    case 'direccion':
      return cleanCell(w.direccion ?? '');
    case 'movil1':
      return cleanCell(w.movil1 ?? '');
    case 'movil2':
      return cleanCell(w.movil2 ?? '');
    case 'telefono_fijo':
      return cleanCell(w.telefonoFijo ?? '');
    default: {
      const raw = w.fields[def.key];
      if (raw == null || raw === '') return '—';
      if (typeof raw === 'boolean') return raw ? 'Sí' : 'No';
      if (typeof raw === 'number') {
        if (def.fieldType === 'money') return formatCubanCents(raw, true);
        if (def.fieldType === 'integer') return String(Math.trunc(raw));
        return String(raw).replace('.', ',');
      }
      const text = String(raw).trim();
      const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
      if (def.fieldType === 'date' && iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
      if (def.fieldType === 'boolean') return /^(s[ií]|true|1)$/i.test(text) ? 'Sí' : 'No';
      return cleanCell(text);
    }
  }
}

/** Importe en centavos de una columna de dinero, para subtotales; null si no es importe. */
function customMoneyCents(w: WorkerRecord, def: CustomColumnDef): number | null {
  if (!def.money) return null;
  if (def.key === 'total_calculado') return w.calculatedTotalCents;
  if (def.key === 'total_archivo') return w.excelTotalCents ?? 0;
  const raw = w.fields[def.key];
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : 0;
}

function filterCustomWorkers(workers: WorkerRecord[], cfg: CustomReportConfig): WorkerRecord[] {
  const f = cfg.filters;
  return workers.filter(
    (w) =>
      (f.plaza === 'todas' || (f.plaza === 'cubiertas') === w.plazaOcupada) &&
      (f.areas.length === 0 || f.areas.includes(w.estamento)) &&
      (f.categorias.length === 0 || f.categorias.includes(w.categoria)) &&
      (f.situaciones.length === 0 || f.situaciones.includes(effectiveSituacion(w))) &&
      (f.escalas.length === 0 || f.escalas.includes(w.grupo))
  );
}

function sortCustomWorkers(
  workers: WorkerRecord[],
  sortBy: CustomSortBy,
  birthOverrides: Record<string, string>
): WorkerRecord[] {
  const byName = (a: WorkerRecord, b: WorkerRecord) =>
    (a.nombre || '').localeCompare(b.nombre || '', 'es') || a.rowOrder - b.rowOrder;
  return [...workers].sort((a, b) => {
    switch (sortBy) {
      case 'area':
        return a.estamento.localeCompare(b.estamento, 'es') || byName(a, b);
      case 'total':
        return b.calculatedTotalCents - a.calculatedTotalCents || byName(a, b);
      case 'edad': {
        const ea = ageFromCi(a.ci, new Date(), birthOverrides[a.ci || a.id]);
        const eb = ageFromCi(b.ci, new Date(), birthOverrides[b.ci || b.id]);
        if (ea == null && eb == null) return byName(a, b);
        if (ea == null) return 1;
        if (eb == null) return -1;
        return eb - ea || byName(a, b);
      }
      default:
        return byName(a, b);
    }
  });
}

function customGroupKey(w: WorkerRecord, groupBy: CustomGroupBy): string {
  switch (groupBy) {
    case 'area':
      return w.estamento || 'Sin área';
    case 'categoria':
      return w.categoria ? `Categoría ${w.categoria}` : 'Sin categoría';
    case 'situacion':
      return effectiveSituacion(w);
    default:
      return '';
  }
}

const CUSTOM_GROUP_LABEL: Record<Exclude<CustomGroupBy, 'ninguno'>, string> = {
  area: 'Área',
  categoria: 'Categoría',
  situacion: 'Situación laboral',
};

/** Líneas TH|/## del informe personalizado, el mismo formato de la vista previa y el PDF. */
function buildCustomReportLines(
  workers: WorkerRecord[],
  defs: CustomColumnDef[],
  cfg: CustomReportConfig,
  birthOverrides: Record<string, string>
): string[] {
  const selected = cfg.columns
    .map((key) => defs.find((d) => d.key === key))
    .filter((d): d is CustomColumnDef => Boolean(d));
  if (selected.length === 0) return [];
  const moneyDefs = selected.filter((d) => d.money);
  const filtered = filterCustomWorkers(workers, cfg);
  const header = `TH| ${selected.map((d) => d.label).join(' | ')}`;
  const rowLine = (w: WorkerRecord) =>
    selected.map((d) => customCellValue(w, d, birthOverrides)).join(' | ');
  const totalsText = (rows: WorkerRecord[]) =>
    moneyDefs
      .map((d) => `${d.label}: ${formatCubanCents(rows.reduce((s, w) => s + (customMoneyCents(w, d) ?? 0), 0), true)}`)
      .join(' · ');

  const out: string[] = [
    `Plazas incluidas: ${filtered.length}${cfg.orientation === 'horizontal' ? ' · Papel horizontal' : ''}`,
  ];
  if (cfg.groupBy === 'ninguno') {
    out.push(header);
    out.push(...sortCustomWorkers(filtered, cfg.sortBy, birthOverrides).map(rowLine));
  } else {
    const groups = new Map<string, WorkerRecord[]>();
    for (const w of filtered) {
      const key = customGroupKey(w, cfg.groupBy);
      const list = groups.get(key);
      if (list) list.push(w);
      else groups.set(key, [w]);
    }
    for (const key of [...groups.keys()].sort((a, b) => a.localeCompare(b, 'es'))) {
      const rows = sortCustomWorkers(groups.get(key) ?? [], cfg.sortBy, birthOverrides);
      out.push(`## ${CUSTOM_GROUP_LABEL[cfg.groupBy]}: ${key} (${rows.length} plaza${rows.length === 1 ? '' : 's'})`);
      out.push(header);
      out.push(...rows.map(rowLine));
      if (moneyDefs.length > 0) out.push(`## Subtotal ${key}: ${totalsText(rows)}`);
    }
  }
  if (moneyDefs.length > 0) out.push(`## Total general: ${totalsText(filtered)}`);
  return out;
}

export function InformesPage() {
  const ctx = useActiveWorkers();
  const { data: audit = [] } = useAuditQuery(ctx.month?.monthId);
  const { data: templates = [] } = useReportTemplatesQuery();
  const { data: extraProfiles = [] } = useWorkerExtraProfilesQuery();
  const { data: schema = [] } = useSchemaQuery();
  const saveTemplateMut = useSaveReportTemplateMutation();
  const deleteTemplateMut = useDeleteReportTemplateMutation();
  const migratedRef = useRef(false);

  const [area, setArea] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [customTitle, setCustomTitle] = useState('Informe personalizado');
  const [customConfig, setCustomConfig] = useState<CustomReportConfig>(() =>
    cloneCustomConfig(CUSTOM_DEFAULT_CONFIG)
  );
  const [previewTarget, setPreviewTarget] = useState<{
    title: string;
    lines: string[];
    orientation?: CustomOrientation;
  } | null>(null);

  const birthOverrides = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of extraProfiles) {
      if (p.fechaNacimiento) map[p.ci] = p.fechaNacimiento;
    }
    return map;
  }, [extraProfiles]);

  // Migración única de plantillas antiguas de informes
  useEffect(() => {
    if (!IS_TAURI_RUNTIME || !ctx.canExport || migratedRef.current) return;
    migratedRef.current = true;
    const legacy = loadLegacyJson<string[]>('gestiarh_informes', []).filter((t) => t.trim());
    if (legacy.length === 0) return;
    void (async () => {
      try {
        for (const title of legacy) {
          await saveTemplateMut.mutateAsync({
            id: '',
            title,
            configJson: JSON.stringify(CUSTOM_DEFAULT_CONFIG),
          });
        }
        localStorage.removeItem('gestiarh_informes');
      } catch {
        // Conserva copia local para reintentar
      }
    })();
  }, [ctx.canExport, saveTemplateMut]);

  const areas = useMemo(
    () => [...new Set(ctx.allWorkers.map((w) => w.estamento))].sort(),
    [ctx.allWorkers]
  );

  const customDefs = useMemo(
    () => buildCustomColumnDefs(schema, ctx.allWorkers),
    [schema, ctx.allWorkers]
  );
  const customOptions = useMemo(() => {
    const distinct = (pick: (w: WorkerRecord) => string) =>
      [...new Set(ctx.allWorkers.map(pick).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    return {
      areas: distinct((w) => w.estamento),
      categorias: distinct((w) => w.categoria),
      situaciones: distinct(effectiveSituacion),
      escalas: distinct((w) => w.grupo),
    };
  }, [ctx.allWorkers]);
  const customCount = useMemo(
    () => filterCustomWorkers(ctx.allWorkers, customConfig).length,
    [ctx.allWorkers, customConfig]
  );
  const customSelectedLabels = customConfig.columns
    .map((key) => customDefs.find((d) => d.key === key)?.label)
    .filter(Boolean) as string[];

  const patchCustom = (patch: Partial<CustomReportConfig>) =>
    setCustomConfig((prev) => ({ ...prev, ...patch }));
  const patchCustomFilters = (patch: Partial<CustomReportConfig['filters']>) =>
    setCustomConfig((prev) => ({ ...prev, filters: { ...prev.filters, ...patch } }));
  const toggleCustomColumn = (key: string, checked: boolean) =>
    setCustomConfig((prev) => ({
      ...prev,
      columns: checked
        ? [...prev.columns.filter((k) => k !== key), key]
        : prev.columns.filter((k) => k !== key),
    }));

  const build = (id: string): string[] => {
    const ws = ctx.allWorkers.filter((w) => !area || w.estamento === area);
    switch (id) {
      case 'vacantes':
        return [
          'TH| Área | Cargo | Escala',
          ...ws
            .filter((w) => !w.plazaOcupada)
            .map((w) => `${w.estamento} | ${w.cargo} | ${formatGroupDisplay(w.grupo)}`),
        ];
      case 'cuadros':
        return [
          'TH| Trabajador | Cargo | Área | Total',
          ...ws
            .filter((w) => w.esCuadro)
            .map((w) => `${w.nombre} | ${w.cargo} | ${w.estamento} | ${formatCubanCents(w.calculatedTotalCents, true)}`),
        ];
      case 'vinculos':
        return [
          'TH| Situación laboral | Trabajador | Cargo | Área',
          ...ws
            .filter((w) => (w.vinculo.trim() !== '' && w.vinculo.trim().toLowerCase() !== 'plantilla') || w.enMision)
            .map((w) => `${w.enMision ? 'En misión' : w.vinculo} | ${w.nombre} | ${w.cargo} | ${w.estamento}`),
        ];
      case 'auditoria':
        return [
          'TH| Tipo | Trabajador | Detalle',
          ...audit.map((a) => `${a.severity === 'error' ? 'Error' : 'Aviso'} | ${a.workerName} | ${a.message}`),
        ];
      case 'tarjetas':
        return [
          'TH| Tarjeta | Nombre | Área | Firma',
          ...ws
            .filter((w) => w.idTarjeta != null)
            .sort((a, b) => (a.idTarjeta ?? 0) - (b.idTarjeta ?? 0))
            .map((w) => `#${w.idTarjeta} | ${w.nombre} | ${w.estamento} | __________`),
        ];
      case 'cumpleanos': {
        const t = new Date();
        const rows = ctx.uniqueWorkers
          .map((w) => ({ w, b: birthDateFromCi(w.ci, birthOverrides[w.ci || w.id]) }))
          .filter((x): x is { w: WorkerRecord; b: Date } => Boolean(x.b) && x.b!.getMonth() === t.getMonth())
          .sort((a, b) => a.b.getDate() - b.b.getDate());
        return [
          'TH| Día | Nombre | Área | Cumple',
          ...rows.map(
            (x) =>
              `${String(x.b.getDate()).padStart(2, '0')} | ${x.w.nombre} | ${x.w.estamento} | ${t.getFullYear() - x.b.getFullYear()} años`
          ),
        ];
      }
      case 'personalizado':
        return buildCustomReportLines(ctx.allWorkers, customDefs, customConfig, birthOverrides);
      default: {
        const out: string[] = [];
        const groups = [...new Set(ws.map((w) => w.estamento))].sort();
        for (const a of groups) {
          out.push(`## ${a}`);
          out.push('TH| Trabajador | Cargo | Escala | Total');
          out.push(
            ...ws
              .filter((w) => w.estamento === a)
              .map(
                (w) =>
                  `${w.nombre} | ${w.cargo} | ${formatGroupDisplay(w.grupo)} | ${formatCubanCents(w.calculatedTotalCents, true)}`
              )
          );
        }
        const total = ws.reduce((s, w) => s + w.calculatedTotalCents, 0);
        out.push(`## Total general: ${formatCubanCents(total, true)}`);
        out.push('', 'Elaborado: __________   Revisado: __________   Aprobado: __________');
        return out;
      }
    }
  };

  const applyTemplate = (tpl: ReportTemplate) => {
    setCustomTitle(tpl.title);
    setCustomConfig(parseCustomConfig(tpl.configJson));
    setCustomOpen(true);
  };

  const saveTemplate = async () => {
    if (!customTitle.trim()) return;
    try {
      await saveTemplateMut.mutateAsync({
        id: '',
        title: customTitle.trim(),
        configJson: JSON.stringify(customConfig),
      });
      ctx.pushBanner({
        intent: 'success',
        title: 'Plantilla guardada',
        body: `«${customTitle.trim()}» quedó lista para reutilizar.`,
      });
    } catch (err) {
      ctx.pushBanner({
        intent: 'error',
        title: 'No se pudo guardar la plantilla',
        body: err instanceof Error ? err.message : 'Inténtelo de nuevo.',
      });
    }
  };

  const subtitle = `${ctx.month?.label ?? 'Mes actual'} · Emitido el ${new Date().toLocaleDateString('es-CU')}`;

  return (
    <div style={pageStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
          {ctx.month ? `Mes en uso: ${ctx.month.label}` : 'Sin meses creados'}
        </Text>
        <Dropdown
          size="small"
          aria-label="Filtrar por área"
          value={area || 'Todas las áreas'}
          selectedOptions={[area || '__all']}
          onOptionSelect={(_, d) => setArea(d.optionValue === '__all' ? '' : String(d.optionValue ?? ''))}
          style={{ minWidth: 220 }}
        >
          <Option value="__all">Todas las áreas</Option>
          {areas.map((a) => (
            <Option key={a} value={a}>
              {a}
            </Option>
          ))}
        </Dropdown>
      </div>

      {!ctx.canExport && (
        <MessageBar intent="info">
          <MessageBarBody>
            Su cuenta no tiene permiso para descargar informes PDF; pida al administrador que lo active.
          </MessageBarBody>
        </MessageBar>
      )}

      {/* Tarjetas de informes en dos columnas (una si la ventana es estrecha) */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, max(420px, calc(50% - 6px))), 1fr))',
          gap: 12,
          alignItems: 'stretch',
          flexShrink: 0,
        }}
      >
        {REPORTS.map((r) => (
          <Card
            key={r.id}
            style={{
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: 1 }}>
              <span
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 4,
                  background: tokens.colorBrandBackground2,
                  color: tokens.colorBrandForeground2,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                {r.icon}
              </span>
              <div style={{ minWidth: 0 }}>
                <Text size={300} weight="semibold" style={{ display: 'block' }}>
                  {r.title}
                </Text>
                <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                  {r.desc}
                </Text>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
              <Button
                size="small"
                icon={<EyeRegular />}
                onClick={() => setPreviewTarget({ title: r.title, lines: build(r.id) })}
              >
                Vista previa
              </Button>
              <Button
                size="small"
                icon={<ArrowDownloadRegular />}
                disabled={!ctx.canExport}
                onClick={() => void downloadPdf(ctx, r.title, build(r.id))}
              >
                Descargar PDF
              </Button>
            </div>
          </Card>
        ))}
      </div>

      {/* Bloque plegable para informe personalizado */}
      <Card style={{ padding: 0, overflow: 'visible', flexShrink: 0 }}>
        <button
          type="button"
          onClick={() => setCustomOpen((o) => !o)}
          aria-expanded={customOpen}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            color: tokens.colorNeutralForeground1,
            textAlign: 'left',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {customOpen ? <ChevronDownRegular fontSize={16} /> : <ChevronRightRegular fontSize={16} />}
            <Text size={300} weight="semibold">
              Informe personalizado
            </Text>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
              Elija columnas y filtros, agrupe y guarde sus plantillas frecuentes
            </Text>
          </div>
          {templates.length > 0 && (
            <Badge appearance="tint" color="brand">
              {templates.length} plantilla{templates.length === 1 ? '' : 's'}
            </Badge>
          )}
        </button>

        {customOpen && (
          <div
            style={{
              padding: '0 16px 16px',
              borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              paddingTop: 12,
            }}
          >
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <Field label="Título del informe" size="small">
                <Input
                  size="small"
                  value={customTitle}
                  onChange={(_, d) => setCustomTitle(d.value)}
                  placeholder="Título del informe"
                  style={{ minWidth: 260 }}
                />
              </Field>
              <Field label="Agrupar por" size="small">
                <Dropdown
                  size="small"
                  aria-label="Agrupar por"
                  value={
                    { ninguno: 'Sin agrupar', area: 'Área', categoria: 'Categoría', situacion: 'Situación laboral' }[
                      customConfig.groupBy
                    ]
                  }
                  selectedOptions={[customConfig.groupBy]}
                  onOptionSelect={(_, d) => patchCustom({ groupBy: d.optionValue as CustomGroupBy })}
                  style={{ minWidth: 170 }}
                >
                  <Option value="ninguno">Sin agrupar</Option>
                  <Option value="area">Área</Option>
                  <Option value="categoria">Categoría</Option>
                  <Option value="situacion">Situación laboral</Option>
                </Dropdown>
              </Field>
              <Field label="Ordenar por" size="small">
                <Dropdown
                  size="small"
                  aria-label="Ordenar por"
                  value={
                    {
                      nombre: 'Nombre (de la A a la Z)',
                      area: 'Área',
                      total: 'Total (mayor a menor)',
                      edad: 'Edad (mayor a menor)',
                    }[customConfig.sortBy]
                  }
                  selectedOptions={[customConfig.sortBy]}
                  onOptionSelect={(_, d) => patchCustom({ sortBy: d.optionValue as CustomSortBy })}
                  style={{ minWidth: 210 }}
                >
                  <Option value="nombre">Nombre (de la A a la Z)</Option>
                  <Option value="area">Área</Option>
                  <Option value="total">Total (mayor a menor)</Option>
                  <Option value="edad">Edad (mayor a menor)</Option>
                </Dropdown>
              </Field>
              <Field label="Papel" size="small">
                <Dropdown
                  size="small"
                  aria-label="Orientación del papel"
                  value={customConfig.orientation === 'horizontal' ? 'Horizontal' : 'Vertical'}
                  selectedOptions={[customConfig.orientation]}
                  onOptionSelect={(_, d) => patchCustom({ orientation: d.optionValue as CustomOrientation })}
                  style={{ minWidth: 140 }}
                >
                  <Option value="vertical">Vertical</Option>
                  <Option value="horizontal">Horizontal</Option>
                </Dropdown>
              </Field>
            </div>

            <div>
              <Text size={300} weight="semibold" style={{ display: 'block', marginBottom: 4 }}>
                Columnas del informe
              </Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3, display: 'block', marginBottom: 8 }}>
                Marque los datos que quiere ver; salen en el orden en que los marque. Si marca importes,
                el informe añade subtotales por grupo y el total general.
                {customConfig.columns.length > 6 && customConfig.orientation === 'vertical'
                  ? ' Con tantas columnas se lee mejor en papel horizontal.'
                  : ''}
              </Text>
              {(['Datos de la plaza', 'Importes', 'Datos personales y contacto'] as const).map((section) => (
                <div key={section} style={{ marginBottom: 8 }}>
                  <Text size={200} weight="semibold" style={{ display: 'block', marginBottom: 2 }}>
                    {section}
                  </Text>
                  <div style={{ display: 'flex', gap: '2px 14px', flexWrap: 'wrap' }}>
                    {customDefs
                      .filter((d) => d.section === section)
                      .map((d) => (
                        <Checkbox
                          key={d.key}
                          label={d.label}
                          checked={customConfig.columns.includes(d.key)}
                          onChange={(_, data) => toggleCustomColumn(d.key, Boolean(data.checked))}
                        />
                      ))}
                  </div>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <Button
                  size="small"
                  appearance="subtle"
                  onClick={() => patchCustom({ columns: [...CUSTOM_DEFAULT_CONFIG.columns] })}
                >
                  Columnas básicas
                </Button>
                <Button size="small" appearance="subtle" onClick={() => patchCustom({ columns: [] })}>
                  Quitar todas
                </Button>
                <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                  {customSelectedLabels.length === 0
                    ? 'Sin columnas: marque al menos una.'
                    : `Orden: ${customSelectedLabels.join(' → ')}`}
                </Text>
              </div>
            </div>

            <div>
              <Text size={300} weight="semibold" style={{ display: 'block', marginBottom: 4 }}>
                Filtros
              </Text>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3, display: 'block', marginBottom: 8 }}>
                Solo afectan a este informe. Si no marca nada en un filtro, entran todos.
              </Text>
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                {(
                  [
                    ['areas', 'Áreas', customOptions.areas, 'Todas las áreas'],
                    ['categorias', 'Categorías', customOptions.categorias, 'Todas'],
                    ['situaciones', 'Situaciones laborales', customOptions.situaciones, 'Todas'],
                    ['escalas', 'Escalas', customOptions.escalas, 'Todas'],
                  ] as const
                ).map(([key, label, options, allLabel]) => (
                  <Field key={key} label={label} size="small">
                    <Dropdown
                      size="small"
                      multiselect
                      aria-label={`Filtrar por ${label.toLowerCase()}`}
                      placeholder={allLabel}
                      value={
                        customConfig.filters[key].length === 0
                          ? allLabel
                          : key === 'escalas'
                            ? customConfig.filters[key].map((v) => formatGroupDisplay(v)).join(', ')
                            : customConfig.filters[key].join(', ')
                      }
                      selectedOptions={customConfig.filters[key]}
                      onOptionSelect={(_, d) => patchCustomFilters({ [key]: d.selectedOptions })}
                      style={{ minWidth: 180, maxWidth: 300 }}
                    >
                      {options.map((v) => (
                        <Option key={v} value={v}>
                          {key === 'escalas' ? formatGroupDisplay(v) : v}
                        </Option>
                      ))}
                    </Dropdown>
                  </Field>
                ))}
                <Field label="Plazas" size="small">
                  <Dropdown
                    size="small"
                    aria-label="Plazas cubiertas o vacantes"
                    value={
                      { todas: 'Todas', cubiertas: 'Solo cubiertas', vacantes: 'Solo vacantes' }[
                        customConfig.filters.plaza
                      ]
                    }
                    selectedOptions={[customConfig.filters.plaza]}
                    onOptionSelect={(_, d) =>
                      patchCustomFilters({ plaza: d.optionValue as CustomPlazaFilter })
                    }
                    style={{ minWidth: 160 }}
                  >
                    <Option value="todas">Todas</Option>
                    <Option value="cubiertas">Solo cubiertas</Option>
                    <Option value="vacantes">Solo vacantes</Option>
                  </Dropdown>
                </Field>
              </div>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3, display: 'block', marginTop: 8 }}>
                Con estos filtros salen {customCount} plaza{customCount === 1 ? '' : 's'}.
              </Text>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button
                size="small"
                icon={<EyeRegular />}
                disabled={customConfig.columns.length === 0}
                onClick={() =>
                  setPreviewTarget({
                    title: customTitle || 'Informe personalizado',
                    lines: build('personalizado'),
                    orientation: customConfig.orientation,
                  })
                }
              >
                Vista previa
              </Button>
              <Button
                size="small"
                icon={<ArrowDownloadRegular />}
                disabled={!ctx.canExport || customConfig.columns.length === 0}
                onClick={() =>
                    void downloadPdf(
                      ctx,
                      customTitle || 'Informe personalizado',
                      build('personalizado'),
                      customConfig.orientation
                    )
                  }
              >
                Descargar PDF
              </Button>
              <Button
                size="small"
                icon={<SaveRegular />}
                disabled={!ctx.canExport || !customTitle.trim() || customConfig.columns.length === 0}
                onClick={() => void saveTemplate()}
              >
                Guardar plantilla
              </Button>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3, alignSelf: 'center' }}>
                La plantilla guarda columnas, filtros, agrupación, orden y papel.
              </Text>
            </div>

            {templates.length > 0 && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                  Guardadas:
                </Text>
                {templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      border: `1px solid ${tokens.colorNeutralStroke2}`,
                      borderRadius: 4,
                      padding: '2px 4px 2px 8px',
                      background: tokens.colorNeutralBackground2,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => applyTemplate(tpl)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        color: tokens.colorNeutralForeground1,
                        fontSize: 12,
                        padding: 0,
                      }}
                    >
                      {tpl.title}
                    </button>
                    {ctx.canExport && (
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<DeleteRegular fontSize={14} />}
                        aria-label={`Eliminar plantilla ${tpl.title}`}
                        onClick={() => void deleteTemplateMut.mutateAsync(tpl.id)}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Modal grande de vista previa (primera página completa) */}
      <Dialog open={Boolean(previewTarget)} onOpenChange={(_, d) => { if (!d.open) setPreviewTarget(null); }}>
        <DialogSurface style={{ maxWidth: previewTarget?.orientation === 'horizontal' ? 1160 : 840, width: '94vw', maxHeight: '90vh' }}>
          <DialogBody style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '84vh' }}>
            <DialogTitle
              action={
                <Button
                  appearance="subtle"
                  aria-label="Cerrar vista previa"
                  icon={<DismissRegular />}
                  onClick={() => setPreviewTarget(null)}
                />
              }
            >
              Vista previa — {previewTarget?.title}
            </DialogTitle>
            <DialogContent style={{ overflowY: 'auto', paddingRight: 4, background: tokens.colorNeutralBackground3, padding: 12, borderRadius: 4 }}>
              {previewTarget && (
                <PdfPreviewSheet
                  institution={ctx.institution}
                  title={previewTarget.title}
                  subtitle={subtitle}
                  lines={previewTarget.lines}
                  orientation={previewTarget.orientation}
                />
              )}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="primary"
                icon={<ArrowDownloadRegular />}
                disabled={!ctx.canExport || !previewTarget}
                onClick={() => {
                  if (previewTarget)
                      void downloadPdf(ctx, previewTarget.title, previewTarget.lines, previewTarget.orientation ?? 'vertical');
                }}
              >
                Descargar
              </Button>
              <Button
                icon={<PrintRegular />}
                onClick={() => window.print()}
              >
                Imprimir
              </Button>
              <Button appearance="secondary" onClick={() => setPreviewTarget(null)}>
                Cerrar
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}

