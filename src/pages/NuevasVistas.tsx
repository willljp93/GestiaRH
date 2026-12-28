import { useMemo, useState } from 'react';
import { Button, Card, Checkbox, Dropdown, Input, Option, Text, tokens } from '@fluentui/react-components';
import { dataAdapter } from '../api/adapter';
import { useAuditQuery, useMonthsQuery, useSystemUiSettingsQuery, useWorkersQuery } from '../api/hooks';
import type { WorkerRecord } from '../api/types';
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
  return { month, months, workers: workers.filter((w) => w.plazaOcupada), allWorkers: workers, institution: systemUi?.institutionName || 'GestiaRH', canExport, pushBanner, isAdmin: sessionUser?.role === 'admin' };
}

export function birthDateFromCi(ci: string, override?: string): Date | null {
  if (override) { const d = new Date(`${override}T00:00:00`); return Number.isNaN(d.getTime()) ? null : d; }
  if (!/^\d{11}$/.test(ci)) return null;
  const yy = Number(ci.slice(0, 2)); const mm = Number(ci.slice(2, 4)); const dd = Number(ci.slice(4, 6));
  const now = new Date(); let year = 2000 + yy; if (year > now.getFullYear()) year -= 100;
  const d = new Date(year, mm - 1, dd);
  return d.getMonth() === mm - 1 && d.getDate() === dd ? d : null;
}

function loadJson<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? '') as T; } catch { return fallback; }
}

async function downloadPdf(ctx: ReturnType<typeof useActiveWorkers>, title: string, lines: string[]) {
  if (!ctx.canExport) { ctx.pushBanner({ intent: 'warning', title: 'Sin permiso para exportar', body: 'Pida al administrador que active la exportación en su cuenta.' }); return; }
  const res = await dataAdapter.generateReportPdf(ctx.institution, title, `${ctx.month?.label ?? ''} · Emitido el ${new Date().toLocaleDateString('es-CU')}`, lines, `${title.replace(/\s+/g, '_')}.pdf`);
  if (!res.cancelled) ctx.pushBanner({ intent: 'success', title: 'Informe PDF listo', body: 'Quedó guardado donde eligió, listo para imprimir.' });
}

const pageStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12, height: '100%', overflowY: 'auto', paddingRight: 4 };
const gridStyle: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: 12 };

export function CumpleanosPage() {
  const ctx = useActiveWorkers();
  const [overrides, setOverrides] = useState<Record<string, string>>(() => loadJson('gestiarh_cumpleanos', {}));
  const today = new Date();
  const items = ctx.workers.map((w) => ({ w, birth: birthDateFromCi(w.ci, overrides[w.ci]) })).filter((x) => x.birth) as Array<{ w: WorkerRecord; birth: Date }>;
  const noDate = ctx.workers.filter((w) => !birthDateFromCi(w.ci, overrides[w.ci]));
  const inDays = (d: Date, days: number) => { const t = new Date(today.getFullYear(), d.getMonth(), d.getDate()); const diff = Math.round((t.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000); return diff >= 0 && diff < days; };
  const groups: Array<[string, typeof items]> = [
    ['Hoy', items.filter((x) => inDays(x.birth, 1))],
    ['Esta semana', items.filter((x) => inDays(x.birth, 7))],
    ['Este mes', items.filter((x) => x.birth.getMonth() === today.getMonth())],
  ];
  const lines = groups[2][1].sort((a, b) => a.birth.getDate() - b.birth.getDate()).map((x) => `${x.birth.getDate()} - ${x.w.nombre} (${x.w.estamento}) cumple ${today.getFullYear() - x.birth.getFullYear()} años`);
  return (
    <div style={pageStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div><Text size={600} weight="semibold" style={{ display: 'block' }}>Cumpleaños</Text>
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>La fecha sale del carné; puede corregirla a mano si hace falta.</Text></div>
        <Button appearance="primary" disabled={!ctx.canExport} onClick={() => void downloadPdf(ctx, 'Cumpleaños del mes', lines)}>Descargar PDF del mes</Button>
      </div>
      <div style={gridStyle}>
        {groups.map(([label, list]) => (
          <Card key={label} style={{ padding: 14 }}>
            <Text size={400} weight="semibold">{label} ({list.length})</Text>
            {list.length === 0 && <Text size={200} style={{ display: 'block', color: tokens.colorNeutralForeground3 }}>Sin cumpleaños en este periodo.</Text>}
            {list.sort((a, b) => a.birth.getDate() - b.birth.getDate()).map(({ w, birth }) => (
              <div key={w.id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0' }}>
                {w.photoData ? <img src={w.photoData} alt="" style={{ width: 36, height: 36, borderRadius: '50%', objectFit: 'cover' }} /> : <span style={{ width: 36, height: 36, borderRadius: '50%', background: tokens.colorBrandBackground2, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{w.nombre.slice(0, 1)}</span>}
                <span><strong>{w.nombre}</strong><br /><small>{birth.getDate()}/{birth.getMonth() + 1} · {w.estamento} · cumple {today.getFullYear() - birth.getFullYear()} años</small></span>
              </div>
            ))}
          </Card>
        ))}
      </div>
      {noDate.length > 0 && <Card style={{ padding: 14 }}><Text size={400} weight="semibold">Sin fecha ({noDate.length})</Text>
        {noDate.slice(0, 20).map((w) => <div key={w.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0' }}><span style={{ flex: 1 }}>{w.nombre}</span>
          <Input size="small" type="date" aria-label={`Fecha de nacimiento de ${w.nombre}`} onChange={(_, d) => { const next = { ...overrides, [w.ci || w.id]: d.value }; setOverrides(next); localStorage.setItem('gestiarh_cumpleanos', JSON.stringify(next)); }} /></div>)}
      </Card>}
    </div>
  );
}

const REPORTS: Array<{ id: string; title: string; desc: string }> = [
  { id: 'plantilla', title: 'Plantilla del mes por área', desc: 'Trabajadores agrupados por área con su cargo.' },
  { id: 'nomina', title: 'Nómina del mes', desc: 'Importes por trabajador, total y firmas.' },
  { id: 'vacantes', title: 'Vacantes por área y cargo', desc: 'Plazas sin ocupar para gestionar cobertura.' },
  { id: 'cuadros', title: 'Cuadros', desc: 'Personal dirigente marcado como Cuadro.' },
  { id: 'vinculos', title: 'Misión, pluriempleo y contrato', desc: 'Vínculos especiales del mes.' },
  { id: 'auditoria', title: 'Auditoría del mes', desc: 'Avisos y errores pendientes de revisar.' },
  { id: 'tarjetas', title: 'Tarjetas de firma', desc: 'Listado por número de tarjeta.' },
  { id: 'cumpleanos', title: 'Cumpleaños del mes', desc: 'Para el mural o felicitar a tiempo.' },
];

export function InformesPage() {
  const ctx = useActiveWorkers();
  const { data: audit = [] } = useAuditQuery(ctx.month?.monthId);
  const [selected, setSelected] = useState('nomina');
  const [area, setArea] = useState('');
  const [customTitle, setCustomTitle] = useState('Informe personalizado');
  const [cols, setCols] = useState({ nombre: true, cargo: true, area: true, escala: true, total: true });
  const [templates, setTemplates] = useState<string[]>(() => loadJson('gestiarh_informes', []));
  const areas = [...new Set(ctx.allWorkers.map((w) => w.estamento))].sort();
  const build = (id: string): string[] => {
    const ws = ctx.allWorkers.filter((w) => !area || w.estamento === area);
    const line = (w: WorkerRecord) => `${w.nombre} | ${w.cargo} | ${w.estamento} | ${formatCubanCents(w.calculatedTotalCents, true)}`;
    switch (id) {
      case 'vacantes': return ws.filter((w) => !w.plazaOcupada).map((w) => `${w.estamento} | ${w.cargo} | ${w.plaza}`);
      case 'cuadros': return ws.filter((w) => w.esCuadro).map(line);
      case 'vinculos': return ws.filter((w) => w.vinculo !== 'Plantilla' || w.enMision).map((w) => `${w.enMision ? 'En misión' : w.vinculo} | ${line(w)}`);
      case 'auditoria': return audit.map((a) => `${a.severity === 'error' ? 'Error' : 'Aviso'} | ${a.workerName} | ${a.message}`);
      case 'tarjetas': return ws.filter((w) => w.idTarjeta != null).sort((a, b) => (a.idTarjeta ?? 0) - (b.idTarjeta ?? 0)).map((w) => `#${w.idTarjeta} | ${w.nombre} | Firma: __________`);
      case 'cumpleanos': { const t = new Date(); return ctx.workers.map((w) => ({ w, b: birthDateFromCi(w.ci) })).filter((x) => x.b && x.b.getMonth() === t.getMonth()).map((x) => `${x.b!.getDate()} - ${x.w.nombre} (${x.w.estamento})`); }
      case 'personalizado': return ws.filter((w) => w.plazaOcupada).map((w) => [cols.nombre && w.nombre, cols.cargo && w.cargo, cols.area && w.estamento, cols.escala && `Escala ${w.grupo}`, cols.total && formatCubanCents(w.calculatedTotalCents, true)].filter(Boolean).join(' | '));
      default: {
        const out: string[] = [];
        for (const a of [...new Set(ws.map((w) => w.estamento))].sort()) { out.push(`## ${a}`); out.push(...ws.filter((w) => w.estamento === a).map(line)); }
        out.push(`## Total: ${formatCubanCents(ws.reduce((s, w) => s + w.calculatedTotalCents, 0), true)}`);
        out.push('', 'Elaborado: __________   Revisado: __________   Aprobado: __________');
        return out;
      }
    }
  };
  const preview = useMemo(() => build(selected).slice(0, 18), [selected, area, ctx.allWorkers, audit, cols]);
  return (
    <div style={pageStyle}>
      <div><Text size={600} weight="semibold" style={{ display: 'block' }}>Informes</Text>
      <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>PDF listo para imprimir, con el nombre del centro, paginación y firmas.</Text></div>
      {!ctx.canExport && <Text size={200}>Su cuenta no tiene permiso para exportar; pida al administrador que lo active.</Text>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Dropdown size="small" aria-label="Área" value={area || 'Todas las áreas'} selectedOptions={[area || '__all']} onOptionSelect={(_, d) => setArea(d.optionValue === '__all' ? '' : String(d.optionValue ?? ''))}>
          <Option value="__all">Todas las áreas</Option>{areas.map((a) => <Option key={a} value={a}>{a}</Option>)}
        </Dropdown>
      </div>
      <div style={gridStyle}>
        {REPORTS.map((r) => <Card key={r.id} style={{ padding: 14, outline: selected === r.id ? `2px solid ${tokens.colorBrandStroke1}` : undefined }}>
          <Text size={400} weight="semibold" style={{ display: 'block' }}>{r.title}</Text>
          <Text size={200} style={{ display: 'block', color: tokens.colorNeutralForeground3 }}>{r.desc}</Text>
          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <Button size="small" onClick={() => setSelected(r.id)}>Vista previa</Button>
            <Button size="small" appearance="primary" disabled={!ctx.canExport} onClick={() => void downloadPdf(ctx, r.title, build(r.id))}>Descargar PDF</Button>
          </div></Card>)}
        <Card style={{ padding: 14 }}>
          <Text size={400} weight="semibold" style={{ display: 'block' }}>Informe personalizado</Text>
          <Input size="small" value={customTitle} onChange={(_, d) => setCustomTitle(d.value)} aria-label="Título del informe" style={{ margin: '6px 0' }} />
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {(Object.keys(cols) as Array<keyof typeof cols>).map((k) => <Checkbox key={k} label={k} checked={cols[k]} onChange={(_, d) => setCols({ ...cols, [k]: Boolean(d.checked) })} />)}
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
            <Button size="small" onClick={() => setSelected('personalizado')}>Vista previa</Button>
            <Button size="small" appearance="primary" disabled={!ctx.canExport} onClick={() => void downloadPdf(ctx, customTitle, build('personalizado'))}>Descargar PDF</Button>
            <Button size="small" onClick={() => { const next = [...new Set([...templates, customTitle])]; setTemplates(next); localStorage.setItem('gestiarh_informes', JSON.stringify(next)); }}>Guardar plantilla</Button>
          </div>
          {templates.length > 0 && <Text size={200}>Plantillas guardadas: {templates.join(' · ')}</Text>}
        </Card>
      </div>
      <Card style={{ padding: 14 }}><Text size={400} weight="semibold">Vista previa (primera página)</Text>
        <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13 }}>{preview.join('\n') || 'Sin datos para este informe.'}</pre></Card>
    </div>
  );
}

interface Vacacion { id: string; ci: string; nombre: string; area: string; inicio: string; dias: number; estado: string; motivo: string }

export function VacacionesPage() {
  const ctx = useActiveWorkers();
  const [items, setItems] = useState<Vacacion[]>(() => loadJson('gestiarh_vacaciones', []));
  const [ingresos, setIngresos] = useState<Record<string, string>>(() => loadJson('gestiarh_ingresos', {}));
  const [ci, setCi] = useState(''); const [inicio, setInicio] = useState(''); const [dias, setDias] = useState('15'); const [estado, setEstado] = useState('Aprobado');
  const save = (next: Vacacion[]) => { setItems(next); localStorage.setItem('gestiarh_vacaciones', JSON.stringify(next)); };
  const worker = ctx.workers.find((w) => w.ci === ci);
  const saldo = (w: WorkerRecord) => {
    const ingreso = ingresos[w.ci] ? new Date(`${ingresos[w.ci]}T00:00:00`) : null;
    const meses = ingreso ? Math.max(0, (Date.now() - ingreso.getTime()) / (30.44 * 86400000)) : 11;
    const acumulado = Math.min(30, meses * 30 / 11);
    const disfrutado = items.filter((v) => v.ci === w.ci && v.estado === 'Disfrutado').reduce((s, v) => s + v.dias, 0);
    return { acumulado, disfrutado, saldo: acumulado - disfrutado, importe: Math.round(w.calculatedTotalCents * 0.0909 * Math.min(meses, 11)) };
  };
  const add = () => {
    if (!worker || !inicio) { ctx.pushBanner({ intent: 'warning', title: 'Faltan datos', body: 'Elija trabajador y fecha de inicio.' }); return; }
    const d = new Date(`${inicio}T00:00:00`);
    if (d.getDay() === 0) { ctx.pushBanner({ intent: 'warning', title: 'Inicio no laborable', body: 'Las vacaciones deben comenzar en día laborable.' }); return; }
    if (Number(dias) > saldo(worker).saldo + 0.01) { ctx.pushBanner({ intent: 'warning', title: 'Saldo insuficiente', body: `Saldo disponible: ${saldo(worker).saldo.toFixed(1)} días.` }); return; }
    save([...items, { id: `${Date.now()}`, ci: worker.ci, nombre: worker.nombre, area: worker.estamento, inicio, dias: Number(dias), estado, motivo: '' }]);
  };
  const proximas = items.filter((v) => { const diff = (new Date(`${v.inicio}T00:00:00`).getTime() - Date.now()) / 86400000; return diff >= 0 && diff <= 30; });
  return (
    <div style={pageStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div><Text size={600} weight="semibold" style={{ display: 'block' }}>Vacaciones</Text>
        <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>30 días naturales por cada 11 meses efectivos; acumulado al 9,09 %; periodos de 30, 20, 15, 10 o 7 días desde día laborable.</Text></div>
        <Button appearance="primary" disabled={!ctx.canExport} onClick={() => void downloadPdf(ctx, 'Plan de vacaciones', items.sort((a, b) => a.inicio.localeCompare(b.inicio)).map((v) => `${v.inicio} | ${v.nombre} | ${v.area} | ${v.dias} días | ${v.estado}`))}>Plan en PDF</Button>
      </div>
      {proximas.length > 0 && <Card style={{ padding: 12 }}><Text weight="semibold">Salen en los próximos 30 días: </Text>{proximas.map((v) => `${v.nombre} (${v.inicio})`).join(' · ')}</Card>}
      <Card style={{ padding: 14 }}>
        <Text size={400} weight="semibold" style={{ display: 'block' }}>Programar periodo</Text>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          <Dropdown size="small" aria-label="Trabajador" placeholder="Trabajador" selectedOptions={ci ? [ci] : []} onOptionSelect={(_, d) => setCi(String(d.optionValue ?? ''))} style={{ minWidth: 260 }}>
            {ctx.workers.filter((w) => w.ci).map((w) => <Option key={w.id} value={w.ci} text={w.nombre}>{w.nombre} · {w.estamento}</Option>)}
          </Dropdown>
          <Input size="small" type="date" aria-label="Fecha de inicio" value={inicio} onChange={(_, d) => setInicio(d.value)} />
          <Dropdown size="small" aria-label="Días" value={`${dias} días`} selectedOptions={[dias]} onOptionSelect={(_, d) => setDias(String(d.optionValue ?? '15'))}>
            {[30, 20, 15, 10, 7].map((n) => <Option key={n} value={String(n)} text={`${n} días`}>{n} días</Option>)}
          </Dropdown>
          <Dropdown size="small" aria-label="Estado" value={estado} selectedOptions={[estado]} onOptionSelect={(_, d) => setEstado(String(d.optionValue ?? 'Aprobado'))}>
            {['Solicitado', 'Aprobado', 'Disfrutado', 'Pospuesto'].map((s) => <Option key={s} value={s}>{s}</Option>)}
          </Dropdown>
          {worker && <Input size="small" type="date" aria-label="Fecha de ingreso" value={ingresos[worker.ci] ?? ''} onChange={(_, d) => { const next = { ...ingresos, [worker.ci]: d.value }; setIngresos(next); localStorage.setItem('gestiarh_ingresos', JSON.stringify(next)); }} />}
          <Button appearance="primary" disabled={!ctx.isAdmin} onClick={add}>Agregar</Button>
        </div>
        {worker && <Text size={200}>Acumulado {saldo(worker).acumulado.toFixed(1)} días · Disfrutado {saldo(worker).disfrutado} · Saldo {saldo(worker).saldo.toFixed(1)} días · Importe acumulado aprox. {formatCubanCents(saldo(worker).importe, true)} (9,09 %)</Text>}
      </Card>
      <div style={gridStyle}>
        {[...new Set(items.map((v) => v.area))].sort().map((area) => <Card key={area} style={{ padding: 14 }}>
          <Text size={400} weight="semibold">{area}</Text>
          {items.filter((v) => v.area === area).sort((a, b) => a.inicio.localeCompare(b.inicio)).map((v) => <div key={v.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '5px 0' }}>
            <span style={{ flex: 1 }}><strong>{v.nombre}</strong><br /><small>{v.inicio} · {v.dias} días · {v.estado}</small></span>
            <span aria-hidden style={{ height: 10, borderRadius: 5, background: tokens.colorBrandBackground, width: Math.max(28, v.dias * 4) }} />
            {ctx.isAdmin && <Button size="small" appearance="subtle" onClick={() => save(items.filter((x) => x.id !== v.id))}>Quitar</Button>}
          </div>)}
        </Card>)}
        {items.length === 0 && <Card style={{ padding: 14 }}>Todavía no hay periodos programados. Agregue el primero arriba.</Card>}
      </div>
    </div>
  );
}
