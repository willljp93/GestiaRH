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
  useDeleteReportTemplateMutation,
  useDeleteVacacionMutation,
  useDeleteVacacionPlanMutation,
  useMonthsQuery,
  useReportTemplatesQuery,
  useSaveReportTemplateMutation,
  useSaveVacacionMutation,
  useSaveVacacionPlanMutation,
  useSaveWorkerExtraProfileMutation,
  useSystemUiSettingsQuery,
  useVacacionPlanesQuery,
  useVacacionesQuery,
  useWorkerExtraProfilesQuery,
  useWorkersQuery,
} from '../api/hooks';
import type { ReportTemplate, VacationPlan, VacationRecord, WorkerRecord } from '../api/types';
import { useAppStore } from '../store/useAppStore';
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

export function birthDateFromCi(ci: string, override?: string): Date | null {
  if (override) {
    const d = new Date(`${override}T00:00:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (!/^\d{11}$/.test(ci)) return null;
  const yy = Number(ci.slice(0, 2));
  const mm = Number(ci.slice(2, 4));
  const dd = Number(ci.slice(4, 6));
  const now = new Date();
  let year = 2000 + yy;
  if (year > now.getFullYear()) year -= 100;
  const d = new Date(year, mm - 1, dd);
  return d.getMonth() === mm - 1 && d.getDate() === dd ? d : null;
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
  lines: string[]
) {
  if (!ctx.canExport) {
    ctx.pushBanner({
      intent: 'warning',
      title: 'Sin permiso para exportar',
      body: 'Pida al administrador que active la exportación en su cuenta.',
    });
    return;
  }
  const subtitle = `${ctx.month?.label ?? 'Periodo actual'} · Emitido el ${new Date().toLocaleDateString('es-CU')}`;
  const res = await dataAdapter.generateReportPdf(
    ctx.institution,
    title,
    subtitle,
    lines,
    `${title.replace(/\s+/g, '_')}.pdf`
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
        <div>
          <Text size={600} weight="semibold" style={{ display: 'block' }}>
            Cumpleaños
          </Text>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            {MONTH_NAMES_ES[monthIdx]} de {year}. La fecha sale del carné; los avisos llegan el mismo día y 3 días antes.
          </Text>
        </div>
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
        ].map(({ label, list, highlight }) => (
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
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 280, overflowY: 'auto', paddingRight: 4 }}>
                {list.map(({ w, birth }) => (
                  <div
                    key={w.ci || w.id}
                    style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', flexShrink: 0 }}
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
                      <Text size={200} weight="semibold" style={{ display: 'block', overflowWrap: 'anywhere' }}>
                        {w.nombre}
                      </Text>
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
                        <div
                          key={w.ci || w.id}
                          title={`${w.nombre} (${w.estamento}) — cumple ${year - birth.getFullYear()} años`}
                          style={{
                            fontSize: 11,
                            lineHeight: 1.25,
                            padding: '2px 4px',
                            borderRadius: 4,
                            background: tokens.colorNeutralBackground1,
                            border: `1px solid ${tokens.colorNeutralStroke2}`,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {w.nombre.split(' ')[0]}
                        </div>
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
                    <Text size={200}>{w.nombre}</Text>
                    <Input
                      size="small"
                      type="date"
                      disabled={!ctx.isAdmin}
                      aria-label={`Fecha de nacimiento de ${w.nombre}`}
                      onChange={(_, d) => {
                        if (d.value) void saveBirthDate(w, d.value);
                      }}
                    />
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>
      )}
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
}: {
  institution: string;
  title: string;
  subtitle: string;
  lines: string[];
}) {
  const firstPageLines = lines.slice(0, 30);
  const totalPages = Math.max(1, Math.ceil(lines.length / 30));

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
        maxWidth: 740,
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
          Periodo / emisión: {subtitle}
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

export function InformesPage() {
  const ctx = useActiveWorkers();
  const { data: audit = [] } = useAuditQuery(ctx.month?.monthId);
  const { data: templates = [] } = useReportTemplatesQuery();
  const { data: extraProfiles = [] } = useWorkerExtraProfilesQuery();
  const saveTemplateMut = useSaveReportTemplateMutation();
  const deleteTemplateMut = useDeleteReportTemplateMutation();
  const migratedRef = useRef(false);

  const [area, setArea] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [customTitle, setCustomTitle] = useState('Informe personalizado');
  const [cols, setCols] = useState({ nombre: true, cargo: true, area: true, escala: true, total: true });
  const [previewTarget, setPreviewTarget] = useState<{ title: string; lines: string[] } | null>(null);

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
            configJson: JSON.stringify(cols),
          });
        }
        localStorage.removeItem('gestiarh_informes');
      } catch {
        // Conserva copia local para reintentar
      }
    })();
  }, [ctx.canExport, saveTemplateMut, cols]);

  const areas = useMemo(
    () => [...new Set(ctx.allWorkers.map((w) => w.estamento))].sort(),
    [ctx.allWorkers]
  );

  const build = (id: string): string[] => {
    const ws = ctx.allWorkers.filter((w) => !area || w.estamento === area);
    switch (id) {
      case 'vacantes':
        return [
          'TH| Área | Cargo | Plaza',
          ...ws.filter((w) => !w.plazaOcupada).map((w) => `${w.estamento} | ${w.cargo} | ${w.plaza}`),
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
            .filter((w) => w.vinculo !== 'Plantilla' || w.enMision)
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
      case 'personalizado': {
        const headers = [
          cols.nombre && 'Nombre',
          cols.cargo && 'Cargo',
          cols.area && 'Área',
          cols.escala && 'Escala',
          cols.total && 'Total',
        ].filter(Boolean) as string[];
        if (headers.length === 0) return [];
        return [
          `TH| ${headers.join(' | ')}`,
          ...ws
            .filter((w) => w.plazaOcupada)
            .map((w) =>
              [
                cols.nombre && w.nombre,
                cols.cargo && w.cargo,
                cols.area && w.estamento,
                cols.escala && formatGroupDisplay(w.grupo),
                cols.total && formatCubanCents(w.calculatedTotalCents, true),
              ]
                .filter(Boolean)
                .join(' | ')
            ),
        ];
      }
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
    try {
      const parsed = JSON.parse(tpl.configJson) as Partial<typeof cols>;
      setCols({
        nombre: parsed.nombre ?? true,
        cargo: parsed.cargo ?? true,
        area: parsed.area ?? true,
        escala: parsed.escala ?? true,
        total: parsed.total ?? true,
      });
    } catch {
      // Mantiene columnas actuales si la plantilla no tiene detalle
    }
    setCustomOpen(true);
  };

  const saveTemplate = async () => {
    if (!customTitle.trim()) return;
    try {
      await saveTemplateMut.mutateAsync({
        id: '',
        title: customTitle.trim(),
        configJson: JSON.stringify(cols),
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

  const subtitle = `${ctx.month?.label ?? 'Periodo actual'} · Emitido el ${new Date().toLocaleDateString('es-CU')}`;

  return (
    <div style={pageStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <Text size={600} weight="semibold" style={{ display: 'block' }}>
            Informes
          </Text>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            Documentos PDF con el nombre del centro, encabezados, tablas ordenadas, paginación y firmas.
          </Text>
        </div>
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

      {/* Lista compacta de informes */}
      <Card style={{ padding: 0, overflow: 'hidden', flexShrink: 0 }}>
        {REPORTS.map((r, idx) => (
          <div
            key={r.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '10px 16px',
              flexWrap: 'wrap',
              borderBottom: idx < REPORTS.length - 1 ? `1px solid ${tokens.colorNeutralStroke2}` : undefined,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 220, flex: 1 }}>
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
            <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
              <Button
                size="small"
                icon={<EyeRegular />}
                onClick={() => setPreviewTarget({ title: r.title, lines: build(r.id) })}
              >
                Vista previa
              </Button>
              <Button
                size="small"
                appearance="primary"
                icon={<ArrowDownloadRegular />}
                disabled={!ctx.canExport}
                onClick={() => void downloadPdf(ctx, r.title, build(r.id))}
              >
                Descargar PDF
              </Button>
            </div>
          </div>
        ))}
      </Card>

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
              Elija las columnas y guarde sus plantillas frecuentes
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
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <Input
                size="small"
                value={customTitle}
                onChange={(_, d) => setCustomTitle(d.value)}
                aria-label="Título del informe personalizado"
                placeholder="Título del informe"
                style={{ minWidth: 260 }}
              />
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {(
                  [
                    ['nombre', 'Nombre'],
                    ['cargo', 'Cargo'],
                    ['area', 'Área'],
                    ['escala', 'Escala'],
                    ['total', 'Total'],
                  ] as const
                ).map(([k, label]) => (
                  <Checkbox
                    key={k}
                    label={label}
                    checked={cols[k]}
                    onChange={(_, d) => setCols({ ...cols, [k]: Boolean(d.checked) })}
                  />
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button
                size="small"
                icon={<EyeRegular />}
                onClick={() => setPreviewTarget({ title: customTitle || 'Informe personalizado', lines: build('personalizado') })}
              >
                Vista previa
              </Button>
              <Button
                size="small"
                appearance="primary"
                icon={<ArrowDownloadRegular />}
                disabled={!ctx.canExport}
                onClick={() => void downloadPdf(ctx, customTitle || 'Informe personalizado', build('personalizado'))}
              >
                Descargar PDF
              </Button>
              <Button
                size="small"
                icon={<SaveRegular />}
                disabled={!ctx.canExport || !customTitle.trim()}
                onClick={() => void saveTemplate()}
              >
                Guardar plantilla
              </Button>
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
        <DialogSurface style={{ maxWidth: 840, width: '92vw', maxHeight: '90vh' }}>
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
                />
              )}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="primary"
                icon={<ArrowDownloadRegular />}
                disabled={!ctx.canExport || !previewTarget}
                onClick={() => {
                  if (previewTarget) void downloadPdf(ctx, previewTarget.title, previewTarget.lines);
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

function addDays(isoDate: string, days: number): Date {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + Math.max(0, days - 1));
  return d;
}

function calcDaysInclusive(startIso: string, endIso: string): number {
  if (!startIso || !endIso) return 0;
  const s = new Date(`${startIso}T00:00:00`).getTime();
  const e = new Date(`${endIso}T00:00:00`).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return 0;
  return Math.round((e - s) / 86400000) + 1;
}

function quincenaLabel(mes: number, q: number): string {
  const mName = MONTH_NAMES_ES[mes - 1] ?? `Mes ${mes}`;
  return `${q === 1 ? '1.ª quincena (1–15)' : '2.ª quincena (16–fin)'} de ${mName}`;
}

function overlaps(a: VacationRecord, b: VacationRecord): boolean {
  const aStart = new Date(`${a.fechaInicio}T00:00:00`).getTime();
  const aEnd = a.fechaFin
    ? new Date(`${a.fechaFin}T00:00:00`).getTime()
    : addDays(a.fechaInicio, a.dias).getTime();
  const bStart = new Date(`${b.fechaInicio}T00:00:00`).getTime();
  const bEnd = b.fechaFin
    ? new Date(`${b.fechaFin}T00:00:00`).getTime()
    : addDays(b.fechaInicio, b.dias).getTime();
  return aStart <= bEnd && bStart <= aEnd;
}

export function VacacionesPage() {
  const ctx = useActiveWorkers();
  const defaultYear = useMemo(() => {
    const p = ctx.month?.period;
    const parsed = p ? Number.parseInt(p.slice(0, 4), 10) : NaN;
    return Number.isFinite(parsed) ? parsed : new Date().getFullYear();
  }, [ctx.month?.period]);
  const [planYear, setPlanYear] = useState<number>(defaultYear);

  const { data: items = [] } = useVacacionesQuery();
  const { data: plans = [] } = useVacacionPlanesQuery(planYear);
  const { data: extraProfiles = [] } = useWorkerExtraProfilesQuery();
  const saveVacMut = useSaveVacacionMutation();
  const deleteVacMut = useDeleteVacacionMutation();
  const savePlanMut = useSaveVacacionPlanMutation(planYear);
  const deletePlanMut = useDeleteVacacionPlanMutation(planYear);
  const saveExtraMut = useSaveWorkerExtraProfileMutation();

  // --- Estado: Plan anual por quincenas ---
  const [planCi, setPlanCi] = useState('');
  const [mes1, setMes1] = useState('2');
  const [q1, setQ1] = useState('1');
  const [mes2, setMes2] = useState('8');
  const [q2, setQ2] = useState('1');
  const [planNotas, setPlanNotas] = useState('');

  // --- Estado: Disfrute real manual ---
  const [ci, setCi] = useState('');
  const [inicio, setInicio] = useState('');
  const [fin, setFin] = useState('');
  const [estado, setEstado] = useState<VacationRecord['estado']>('Disfrutado');
  const [periodoLink, setPeriodoLink] = useState<'none' | '1' | '2'>('1');
  const [motivo, setMotivo] = useState('');

  const ingresos = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of extraProfiles) {
      if (p.fechaIngreso) map[p.ci] = p.fechaIngreso;
    }
    return map;
  }, [extraProfiles]);

  const workerOptions = useMemo(
    () =>
      ctx.uniqueWorkers
        .filter((w) => w.ci.trim())
        .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    [ctx.uniqueWorkers]
  );

  const planWorker = workerOptions.find((w) => w.ci === planCi);
  const worker = workerOptions.find((w) => w.ci === ci);
  const workerPlan = useMemo(() => plans.find((p) => p.ci === ci), [plans, ci]);

  const monthGap = Math.abs(Number(mes2) - Number(mes1));
  const gapValid = monthGap >= 5 && monthGap <= 7;

  const computedDias = useMemo(() => calcDaysInclusive(inicio, fin), [inicio, fin]);

  const saldo = (w: WorkerRecord) => {
    const ingreso = ingresos[w.ci] ? new Date(`${ingresos[w.ci]}T00:00:00`) : null;
    const meses = ingreso ? Math.max(0, (Date.now() - ingreso.getTime()) / (30.44 * 86400000)) : 11;
    const acumulado = Math.min(30, (meses * 30) / 11);
    const disfrutado = items
      .filter((v) => v.ci === w.ci && v.estado === 'Disfrutado')
      .reduce((s, v) => s + v.dias, 0);
    return {
      acumulado,
      disfrutado,
      saldo: acumulado - disfrutado,
      importe: Math.round(w.calculatedTotalCents * 0.0909 * Math.min(meses, 11)),
    };
  };

  // Coincidencias de plan anual (misma área, misma quincena y mes)
  const planOverlaps = useMemo(() => {
    const slotMap = new Map<string, string[]>();
    for (const p of plans) {
      const k1 = `${p.area}||${p.mes1}||${p.quincena1}`;
      const k2 = `${p.area}||${p.mes2}||${p.quincena2}`;
      const l1 = slotMap.get(k1) ?? [];
      l1.push(p.nombre);
      slotMap.set(k1, l1);
      const l2 = slotMap.get(k2) ?? [];
      l2.push(p.nombre);
      slotMap.set(k2, l2);
    }
    const warns: Array<{ area: string; label: string; names: string }> = [];
    for (const [k, names] of slotMap) {
      const unique = [...new Set(names)];
      if (unique.length >= 2) {
        const [area, mStr, qStr] = k.split('||');
        warns.push({
          area,
          label: quincenaLabel(Number(mStr), Number(qStr)),
          names: unique.join(', '),
        });
      }
    }
    return warns;
  }, [plans]);

  // Coincidencias en fechas reales registradas
  const areaOverlaps = useMemo(() => {
    const active = items.filter((v) => v.estado !== 'Pospuesto' && v.estado !== 'Disfrutado');
    const byArea = new Map<string, VacationRecord[]>();
    for (const v of active) {
      const list = byArea.get(v.area) ?? [];
      list.push(v);
      byArea.set(v.area, list);
    }
    const warnings: Array<{ area: string; pair: string }> = [];
    for (const [area, list] of byArea) {
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          if (list[i].ci !== list[j].ci && overlaps(list[i], list[j])) {
            warnings.push({
              area,
              pair: `${list[i].nombre} (${list[i].fechaInicio}) y ${list[j].nombre} (${list[j].fechaInicio})`,
            });
          }
        }
      }
    }
    return warnings;
  }, [items]);

  const handleSavePlan = async () => {
    if (!ctx.isAdmin) {
      ctx.pushBanner({
        intent: 'warning',
        title: 'Solo el administrador edita el plan anual',
        body: 'Pida al administrador que guarde las quincenas planificadas.',
      });
      return;
    }
    if (!planWorker) {
      ctx.pushBanner({
        intent: 'warning',
        title: 'Elija un trabajador',
        body: 'Seleccione el trabajador para asignar sus dos quincenas del año.',
      });
      return;
    }
    if (!gapValid) {
      ctx.pushBanner({
        intent: 'warning',
        title: 'Separación fuera de rango',
        body: `Los dos periodos deben estar separados entre 5 y 7 meses (actualmente ${monthGap} mes(es)).`,
      });
      return;
    }
    try {
      const existing = plans.find((p) => p.ci === planWorker.ci);
      await savePlanMut.mutateAsync({
        id: existing?.id ?? '',
        year: planYear,
        ci: planWorker.ci,
        nombre: planWorker.nombre,
        area: planWorker.estamento,
        mes1: Number(mes1),
        quincena1: Number(q1),
        mes2: Number(mes2),
        quincena2: Number(q2),
        notas: planNotas.trim(),
      });
      setPlanNotas('');
      ctx.pushBanner({
        intent: 'success',
        title: 'Plan anual guardado',
        body: `Se registraron las dos quincenas de ${planWorker.nombre} para ${planYear}.`,
      });
    } catch (err) {
      ctx.pushBanner({
        intent: 'error',
        title: 'No se pudo guardar el plan',
        body: err instanceof Error ? err.message : 'Inténtelo nuevamente.',
      });
    }
  };

  const addDisfrute = async () => {
    if (!ctx.isAdmin) {
      ctx.pushBanner({
        intent: 'warning',
        title: 'Solo el administrador edita vacaciones',
        body: 'Pida al administrador que registre este disfrute real.',
      });
      return;
    }
    if (!worker || !inicio || !fin) {
      ctx.pushBanner({
        intent: 'warning',
        title: 'Faltan fechas o trabajador',
        body: 'Elija trabajador, fecha de inicio y fecha de fin real.',
      });
      return;
    }
    const startDate = new Date(`${inicio}T00:00:00`);
    if (startDate.getDay() === 0) {
      ctx.pushBanner({
        intent: 'warning',
        title: 'Inicio no laborable',
        body: 'Las vacaciones deben comenzar en día laborable (no domingo).',
      });
      return;
    }
    if (computedDias < 1 || computedDias > 60) {
      ctx.pushBanner({
        intent: 'warning',
        title: 'Rango de fechas inválido',
        body: 'La fecha de fin debe ser igual o posterior al inicio (entre 1 y 60 días naturales).',
      });
      return;
    }
    try {
      await saveVacMut.mutateAsync({
        id: '',
        ci: worker.ci,
        nombre: worker.nombre,
        area: worker.estamento,
        fechaInicio: inicio,
        fechaFin: fin,
        dias: computedDias,
        estado,
        motivo: motivo.trim(),
        planId: periodoLink !== 'none' && workerPlan ? workerPlan.id : null,
        periodoNum: periodoLink !== 'none' ? Number(periodoLink) : null,
      });
      setInicio('');
      setFin('');
      setMotivo('');
      ctx.pushBanner({
        intent: 'success',
        title: 'Disfrute real registrado',
        body: `Se guardaron ${computedDias} días (${inicio} al ${fin}) para ${worker.nombre}.`,
      });
    } catch (err) {
      ctx.pushBanner({
        intent: 'error',
        title: 'No se pudo registrar',
        body: err instanceof Error ? err.message : 'Inténtelo nuevamente.',
      });
    }
  };

  const pdfLines = useMemo(() => {
    const out: string[] = [];
    if (plans.length > 0) {
      out.push(`## Plan anual ${planYear} (dos quincenas por trabajador)`);
      out.push('TH| Trabajador | Área | Periodo 1 | Periodo 2');
      for (const p of plans) {
        out.push(
          `${p.nombre} | ${p.area} | ${quincenaLabel(p.mes1, p.quincena1)} | ${quincenaLabel(p.mes2, p.quincena2)}`
        );
      }
      out.push('');
    }
    out.push('## Disfrutes reales y solicitudes');
    out.push('TH| Inicio | Fin | Días | Trabajador | Área | Estado');
    const sorted = [...items].sort((a, b) => a.fechaInicio.localeCompare(b.fechaInicio));
    for (const v of sorted) {
      out.push(
        `${v.fechaInicio} | ${v.fechaFin || '—'} | ${v.dias} | ${v.nombre} | ${v.area} | ${v.estado}`
      );
    }
    return out;
  }, [plans, items, planYear]);

  return (
    <div style={pageStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, flexShrink: 0 }}>
        <div>
          <Text size={600} weight="semibold" style={{ display: 'block' }}>
            Vacaciones
          </Text>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            Plan anual de dos quincenas por trabajador (5 a 7 meses entre periodos) y registro manual del disfrute real.
          </Text>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Input
            size="small"
            type="number"
            aria-label="Año del plan"
            value={String(planYear)}
            onChange={(_, d) => {
              const y = Number.parseInt(d.value, 10);
              if (Number.isFinite(y) && y >= 2000 && y <= 2100) setPlanYear(y);
            }}
            style={{ width: 88 }}
          />
          <Button
            appearance="primary"
            icon={<DocumentPdfRegular />}
            disabled={!ctx.canExport}
            onClick={() => void downloadPdf(ctx, `Plan de vacaciones ${planYear}`, pdfLines)}
          >
            Plan en PDF
          </Button>
        </div>
      </div>

      {(planOverlaps.length > 0 || areaOverlaps.length > 0) && (
        <MessageBar intent="warning" style={{ flexShrink: 0 }}>
          <MessageBarBody>
            <MessageBarTitle>Coincidencia en la misma área</MessageBarTitle>
            {planOverlaps.slice(0, 4).map((ov, i) => (
              <div key={`p-${i}`}>
                <strong>{ov.area}</strong> ({ov.label}): {ov.names}
              </div>
            ))}
            {areaOverlaps.slice(0, 4).map((ov, i) => (
              <div key={`a-${i}`}>
                <strong>{ov.area}</strong> (fechas reales): {ov.pair}
              </div>
            ))}
          </MessageBarBody>
        </MessageBar>
      )}

      {/* 1. Plan anual por quincenas */}
      <Card style={cardBlockStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <Text size={400} weight="semibold" style={{ display: 'block' }}>
              1 · Plan anual {planYear} (dos quincenas)
            </Text>
            <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
              Cada trabajador elige una quincena en dos meses separados entre 5 y 7 meses.
            </Text>
          </div>
          <Badge appearance="tint" color={gapValid ? 'success' : 'warning'}>
            Diferencia: {monthGap} {monthGap === 1 ? 'mes' : 'meses'} {gapValid ? '✓' : '(debe ser 5–7)'}
          </Badge>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Dropdown
            size="small"
            aria-label="Trabajador para plan anual"
            placeholder="Seleccionar trabajador"
            selectedOptions={planCi ? [planCi] : []}
            onOptionSelect={(_, d) => {
              const nextCi = String(d.optionValue ?? '');
              setPlanCi(nextCi);
              const existing = plans.find((p) => p.ci === nextCi);
              if (existing) {
                setMes1(String(existing.mes1));
                setQ1(String(existing.quincena1));
                setMes2(String(existing.mes2));
                setQ2(String(existing.quincena2));
                setPlanNotas(existing.notas);
              }
            }}
            style={{ minWidth: 240 }}
          >
            {workerOptions.map((w) => (
              <Option key={w.ci} value={w.ci} text={w.nombre}>
                {w.nombre} · {w.estamento}
              </Option>
            ))}
          </Dropdown>

          <Dropdown
            size="small"
            aria-label="Mes periodo 1"
            value={MONTH_NAMES_ES[Number(mes1) - 1]}
            selectedOptions={[mes1]}
            onOptionSelect={(_, d) => d.optionValue && setMes1(d.optionValue)}
            style={{ minWidth: 120 }}
          >
            {MONTH_NAMES_ES.map((m, idx) => (
              <Option key={m} value={String(idx + 1)}>
                {m}
              </Option>
            ))}
          </Dropdown>
          <Dropdown
            size="small"
            aria-label="Quincena periodo 1"
            value={q1 === '1' ? '1.ª quincena' : '2.ª quincena'}
            selectedOptions={[q1]}
            onOptionSelect={(_, d) => d.optionValue && setQ1(d.optionValue)}
            style={{ minWidth: 128 }}
          >
            <Option value="1">1.ª quincena (1–15)</Option>
            <Option value="2">2.ª quincena (16–fin)</Option>
          </Dropdown>

          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>y</Text>

          <Dropdown
            size="small"
            aria-label="Mes periodo 2"
            value={MONTH_NAMES_ES[Number(mes2) - 1]}
            selectedOptions={[mes2]}
            onOptionSelect={(_, d) => d.optionValue && setMes2(d.optionValue)}
            style={{ minWidth: 120 }}
          >
            {MONTH_NAMES_ES.map((m, idx) => (
              <Option key={m} value={String(idx + 1)}>
                {m}
              </Option>
            ))}
          </Dropdown>
          <Dropdown
            size="small"
            aria-label="Quincena periodo 2"
            value={q2 === '1' ? '1.ª quincena' : '2.ª quincena'}
            selectedOptions={[q2]}
            onOptionSelect={(_, d) => d.optionValue && setQ2(d.optionValue)}
            style={{ minWidth: 128 }}
          >
            <Option value="1">1.ª quincena (1–15)</Option>
            <Option value="2">2.ª quincena (16–fin)</Option>
          </Dropdown>

          <Button appearance="primary" disabled={!ctx.isAdmin || !planCi || !gapValid} onClick={() => void handleSavePlan()}>
            Guardar plan
          </Button>
        </div>

        {plans.length === 0 ? (
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            Sin planes anuales cargados para {planYear}.
          </Text>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 260, overflowY: 'auto', paddingRight: 4 }}>
            {plans.map((p: VacationPlan) => (
              <div
                key={p.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 8,
                  padding: '6px 8px',
                  borderRadius: 6,
                  background: tokens.colorNeutralBackground2,
                  border: `1px solid ${tokens.colorNeutralStroke2}`,
                  flexShrink: 0,
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <Text size={200} weight="semibold" style={{ display: 'block' }}>
                    {p.nombre}{' '}
                    <span style={{ fontWeight: 400, color: tokens.colorNeutralForeground3 }}>
                      · {p.area}
                    </span>
                  </Text>
                  <Text size={100} style={{ color: tokens.colorNeutralForeground2 }}>
                    P1: {quincenaLabel(p.mes1, p.quincena1)} · P2: {quincenaLabel(p.mes2, p.quincena2)}
                  </Text>
                </div>
                <div style={{ display: 'flex', gap: 4 }}>
                  <Button
                    size="small"
                    appearance="subtle"
                    onClick={() => {
                      setCi(p.ci);
                      setPeriodoLink('1');
                    }}
                  >
                    Registrar disfrute
                  </Button>
                  {ctx.isAdmin && (
                    <Button
                      size="small"
                      appearance="subtle"
                      icon={<DeleteRegular fontSize={14} />}
                      aria-label={`Eliminar plan de ${p.nombre}`}
                      onClick={() => void deletePlanMut.mutateAsync(p.id)}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* 2. Registro manual del disfrute real */}
      <Card style={cardBlockStyle}>
        <Text size={400} weight="semibold">
          2 · Registrar disfrute real
        </Text>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Dropdown
            size="small"
            aria-label="Trabajador disfrute real"
            placeholder="Trabajador"
            selectedOptions={ci ? [ci] : []}
            onOptionSelect={(_, d) => setCi(String(d.optionValue ?? ''))}
            style={{ minWidth: 240 }}
          >
            {workerOptions.map((w) => (
              <Option key={w.ci} value={w.ci} text={w.nombre}>
                {w.nombre} · {w.estamento}
              </Option>
            ))}
          </Dropdown>
          <Input
            size="small"
            type="date"
            aria-label="Fecha real de inicio"
            title="Fecha real de inicio"
            value={inicio}
            onChange={(_, d) => setInicio(d.value)}
          />
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>al</Text>
          <Input
            size="small"
            type="date"
            aria-label="Fecha real de fin"
            title="Fecha real de fin"
            value={fin}
            onChange={(_, d) => setFin(d.value)}
          />
          {computedDias > 0 && (
            <Badge appearance="tint" color="informative">
              {computedDias} {computedDias === 1 ? 'día' : 'días'}
            </Badge>
          )}
          <Dropdown
            size="small"
            aria-label="Periodo enlazado"
            value={
              periodoLink === '1'
                ? 'Periodo 1'
                : periodoLink === '2'
                  ? 'Periodo 2'
                  : 'Sin enlazar'
            }
            selectedOptions={[periodoLink]}
            onOptionSelect={(_, d) => setPeriodoLink((d.optionValue as 'none' | '1' | '2') ?? 'none')}
            style={{ minWidth: 120 }}
          >
            <Option value="1">Periodo 1</Option>
            <Option value="2">Periodo 2</Option>
            <Option value="none">Sin enlazar</Option>
          </Dropdown>
          <Dropdown
            size="small"
            aria-label="Estado"
            value={estado}
            selectedOptions={[estado]}
            onOptionSelect={(_, d) => setEstado((d.optionValue as VacationRecord['estado']) ?? 'Disfrutado')}
            style={{ minWidth: 128 }}
          >
            {['Solicitado', 'Aprobado', 'Disfrutado', 'Pospuesto'].map((s) => (
              <Option key={s} value={s}>
                {s}
              </Option>
            ))}
          </Dropdown>
          <Input
            size="small"
            value={motivo}
            onChange={(_, d) => setMotivo(d.value)}
            placeholder="Nota o motivo (opcional)…"
            style={{ minWidth: 170 }}
          />
          {worker && (
            <Input
              size="small"
              type="date"
              disabled={!ctx.isAdmin}
              aria-label="Fecha de ingreso"
              title="Fecha de ingreso del trabajador (para cálculo de saldo)"
              value={ingresos[worker.ci] ?? ''}
              onChange={(_, d) => {
                if (d.value) {
                  void saveExtraMut.mutateAsync({
                    ci: worker.ci,
                    fechaNacimiento: '',
                    fechaIngreso: d.value,
                  });
                }
              }}
            />
          )}
          <Button appearance="primary" disabled={!ctx.isAdmin} onClick={() => void addDisfrute()}>
            Guardar disfrute
          </Button>
        </div>
        {worker && (
          <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
            Acumulado {saldo(worker).acumulado.toFixed(1)} días · Disfrutado {saldo(worker).disfrutado} · Saldo{' '}
            <strong>{saldo(worker).saldo.toFixed(1)} días</strong> · Importe acumulado aprox.{' '}
            {formatCubanCents(saldo(worker).importe, true)} (9,09 %)
            {workerPlan
              ? ` · Plan ${planYear}: ${quincenaLabel(workerPlan.mes1, workerPlan.quincena1)} / ${quincenaLabel(workerPlan.mes2, workerPlan.quincena2)}`
              : ''}
          </Text>
        )}
      </Card>

      {items.length === 0 ? (
        <Card style={{ padding: '12px 16px', flexShrink: 0 }}>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            Aún no hay disfrutes reales registrados. Use el bloque anterior cuando un trabajador salga de vacaciones.
          </Text>
        </Card>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
            gap: 12,
            alignItems: 'start',
            flexShrink: 0,
          }}
        >
          {[...new Set(items.map((v) => v.area))].sort().map((area) => (
            <Card key={area} style={cardBlockStyle}>
              <Text size={300} weight="semibold">
                {area}
              </Text>
              {items
                .filter((v) => v.area === area)
                .sort((a, b) => a.fechaInicio.localeCompare(b.fechaInicio))
                .map((v) => (
                  <div
                    key={v.id}
                    style={{
                      display: 'flex',
                      gap: 8,
                      alignItems: 'center',
                      padding: '4px 0',
                      borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <Text size={200} weight="semibold" style={{ display: 'block' }}>
                        {v.nombre}
                      </Text>
                      <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                        {v.fechaInicio}
                        {v.fechaFin ? ` → ${v.fechaFin}` : ''} · {v.dias} días · {v.estado}
                        {v.periodoNum ? ` · P${v.periodoNum}` : ''}
                      </Text>
                    </div>
                    {ctx.isAdmin && (
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={<DeleteRegular fontSize={14} />}
                        aria-label={`Quitar vacaciones de ${v.nombre}`}
                        onClick={() => void deleteVacMut.mutateAsync(v.id)}
                      />
                    )}
                  </div>
                ))}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
