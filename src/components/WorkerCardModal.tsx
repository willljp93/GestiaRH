import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Divider,
  makeStyles,
  Text,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowDownloadRegular,
  ArrowDownRegular,
  ArrowUpRegular,
  DismissRegular,
  SettingsRegular,
} from '@fluentui/react-icons';
import type { CatalogItem, SchemaColumn, WorkerRecord } from '../api/types';
import { formatCubanCents } from '../utils/format';
import { romanToInt } from '../utils/roman';
import { dataAdapter, IS_TAURI_RUNTIME } from '../api/adapter';
import { DEFAULT_WORKER_CARD_FIELDS, useAppStore } from '../store/useAppStore';
import { ageFromCi, birthDateFromCi, sexFromCi } from '../utils/ci';

interface WorkerCardModalProps {
  open: boolean;
  worker: WorkerRecord | null;
  institutionName?: string;
  monthLabel?: string;
  catalogs: CatalogItem[];
  schema: SchemaColumn[];
  onClose: () => void;
}

const useStyles = makeStyles({
  surface: {
    maxWidth: '510px',
    width: '94vw',
    overflowX: 'hidden',
  },
  card: {
    borderRadius: '12px',
    overflow: 'hidden',
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    backgroundColor: tokens.colorNeutralBackground1,
    boxShadow: tokens.shadow8,
  },
  cardHeader: {
    padding: '16px 18px',
    background: `linear-gradient(135deg, ${tokens.colorBrandBackground} 0%, ${tokens.colorBrandBackgroundPressed} 100%)`,
    color: tokens.colorNeutralForegroundOnBrand,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
  },
  cardBody: {
    padding: '18px',
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
  },
  heroRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '14px',
  },
  avatarCircle: {
    width: '68px',
    height: '68px',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '22px',
    fontWeight: 700,
    flexShrink: 0,
    backgroundColor: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground1,
    border: `2px solid ${tokens.colorBrandStroke1}`,
  },
  infoGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '10px 14px',
  },
  infoItem: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    minWidth: 0,
  },
  salaryBox: {
    padding: '10px 12px',
    borderRadius: '8px',
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  salaryRow: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: '12px',
    gap: '8px',
  },
  configBox: {
    borderRadius: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    padding: '12px',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  configList: {
    display: 'flex',
    flexDirection: 'column',
    maxHeight: '264px',
    overflowY: 'auto',
  },
  configRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '4px',
    minHeight: '32px',
  },
});

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

interface CardField {
  key: string;
  label: string;
  value: string;
  mono?: boolean;
}

/** Nombres llanos para columnas conocidas del esquema. */
const PLAIN_LABELS: Record<string, string> = {
  ci: 'Carné de identidad',
  estamento: 'Área',
  categoria: 'Categoría',
  grupo: 'Escala salarial',
  vinculo: 'Situación laboral',
  sexo: 'Sexo',
  id_tarjeta: 'Número de tarjeta',
  total_calculado: 'Total a pagar',
  sal_escala: 'Salario de la escala',
  antig_anios: 'Tiempo de servicio',
  antiguedad: 'Bonificación por años de servicio',
  vac_acumuladas: 'Vacaciones acumuladas (días)',
  es_cuadro: 'Cuadro',
};

/** Columnas eliminadas del esquema: no se muestran aunque un esquema viejo las traiga. */
const REMOVED_CARD_KEYS = new Set(['plaza', 'certificado_medico', 'licencia_maternidad']);

/** «Plantilla» ya no es una situación laboral: se muestra como sin situación. */
function vinculoDisplay(vinculo: string): string {
  const clean = (vinculo ?? '').trim();
  return !clean || clean.toLowerCase() === 'plantilla' ? '—' : clean;
}

function isCertificadoMedico(vinculo: string): boolean {
  const clean = (vinculo ?? '').trim().toLowerCase();
  return clean === 'cert. médico' || clean === 'certificado médico';
}

function isLicenciaMaternidad(vinculo: string): boolean {
  const clean = (vinculo ?? '').trim().toLowerCase();
  return clean === 'lic. maternidad' || clean === 'licencia de maternidad';
}

/** Sexo derivado del carné; si no hay carné válido, el valor F/M guardado. */
function sexoDisplay(worker: WorkerRecord): string {
  const fromCi = worker.plazaOcupada ? sexFromCi(worker.ci) : null;
  if (fromCi) return fromCi;
  const stored = worker.fields.sexo;
  if (stored === 'F') return 'Femenino';
  if (stored === 'M') return 'Masculino';
  return '—';
}

function yesNo(value: unknown): string {
  if (value === true || value === 1) return 'Sí';
  if (typeof value === 'string' && /^(sí|si|true|1)$/i.test(value.trim())) return 'Sí';
  return 'No';
}

function formatDateValue(value: unknown): string {
  if (typeof value !== 'string') return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value.trim() || '—';
}

function catalogDisplay(catalogs: CatalogItem[], catalogKey: string, code: string): string {
  const item = catalogs.find(
    (c) => c.catalogKey === catalogKey && c.code.toUpperCase() === code.toUpperCase()
  );
  return item?.label?.trim() || item?.altName?.trim() || code || '—';
}

function schemaFieldValue(
  col: SchemaColumn,
  worker: WorkerRecord,
  catalogs: CatalogItem[],
  categoriaDisplay: string,
  grupoDisplay: string
): string {
  switch (col.key) {
    case 'id_tarjeta':
      return worker.idTarjeta != null ? String(worker.idTarjeta) : '—';
    case 'ci':
      return worker.ci || '—';
    case 'categoria':
      return categoriaDisplay;
    case 'grupo':
      return grupoDisplay;
    case 'estamento':
      return worker.estamento || '—';
    case 'vinculo':
      return vinculoDisplay(worker.vinculo);
    case 'sexo':
      return sexoDisplay(worker);
    case 'es_cuadro':
      return yesNo(worker.esCuadro);
    case 'total_calculado':
      return formatCubanCents(worker.calculatedTotalCents, true);
    case 'antig_anios': {
      const raw = worker.fields[col.key];
      const m = typeof raw === 'string' ? /^(\d+)\.(\d{1,2})$/.exec(raw.trim()) : null;
      if (!m) return raw == null || raw === '' ? '—' : String(raw);
      const years = Number(m[1]);
      const months = Number(m[2]);
      const parts: string[] = [];
      if (years > 0) parts.push(`${years} ${years === 1 ? 'año' : 'años'}`);
      if (months > 0) parts.push(`${months} ${months === 1 ? 'mes' : 'meses'}`);
      return parts.length > 0 ? parts.join(' y ') : 'Menos de un mes';
    }
    default:
      break;
  }
  const raw = worker.fields[col.key];
  if (raw == null || raw === '') return '—';
  switch (col.fieldType) {
    case 'money':
    case 'calculated':
      return typeof raw === 'number' ? formatCubanCents(raw, true) : String(raw);
    case 'boolean':
      return yesNo(raw);
    case 'date':
      return formatDateValue(raw);
    case 'decimal_percent':
      return typeof raw === 'number' ? String(raw).replace('.', ',') : String(raw);
    case 'catalog':
      return col.catalogKey ? catalogDisplay(catalogs, col.catalogKey, String(raw)) : String(raw);
    default:
      return String(raw);
  }
}

/**
 * Todos los datos que se pueden mostrar en la tarjeta: las columnas del
 * esquema (menos nombre y cargo, que siempre van arriba) más la edad, el
 * sexo, la fecha de nacimiento y el contacto del perfil.
 */
function buildAvailableCardFields(
  worker: WorkerRecord,
  schema: SchemaColumn[],
  catalogs: CatalogItem[],
  categoriaDisplay: string,
  grupoDisplay: string
): CardField[] {
  const sorted = [...schema].sort((a, b) => a.sortOrder - b.sortOrder);
  const byKey = new Map(sorted.map((c) => [c.key, c]));
  const used = new Set<string>();
  const out: CardField[] = [];

  const pushSchema = (key: string) => {
    const col = byKey.get(key);
    if (!col || used.has(key)) return;
    used.add(key);
    out.push({
      key,
      label: PLAIN_LABELS[key] ?? col.label,
      value: schemaFieldValue(col, worker, catalogs, categoriaDisplay, grupoDisplay),
      mono: col.fieldType === 'money' || col.fieldType === 'calculated' || key === 'ci',
    });
  };
  const pushExtra = (key: string, label: string, value: string, mono = false) => {
    out.push({ key: `extra:${key}`, label, value, mono });
  };
  // Dato básico: sale del esquema si la columna existe; si no, del registro.
  const pushBase = (key: string, label: string, value: string, mono = false) => {
    if (byKey.has(key)) pushSchema(key);
    else if (!used.has(key)) {
      used.add(key);
      out.push({ key, label, value, mono });
    }
  };

  pushBase('ci', 'Carné de identidad', worker.ci || '—', true);
  pushSchema('id_tarjeta');
  const age = ageFromCi(worker.ci);
  pushExtra('edad', 'Edad', age != null ? `${age} años` : '—');
  pushExtra('sexo', 'Sexo', sexoDisplay(worker));
  const birth = birthDateFromCi(worker.ci);
  pushExtra(
    'fecha_nacimiento',
    'Fecha de nacimiento',
    birth
      ? `${String(birth.getDate()).padStart(2, '0')}/${String(birth.getMonth() + 1).padStart(2, '0')}/${birth.getFullYear()}`
      : '—'
  );
  pushBase('estamento', 'Área', worker.estamento || '—');
  pushBase('categoria', 'Categoría', categoriaDisplay);
  pushBase('grupo', 'Escala salarial', grupoDisplay);
  pushBase('vinculo', 'Situación laboral', vinculoDisplay(worker.vinculo));
  pushExtra('direccion', 'Dirección', worker.direccion?.trim() || '—');
  pushExtra('movil1', 'Celular 1', worker.movil1?.trim() || '—', true);
  pushExtra('movil2', 'Celular 2', worker.movil2?.trim() || '—', true);
  pushExtra('telefono_fijo', 'Teléfono fijo', worker.telefonoFijo?.trim() || '—', true);
  pushExtra('estado_plaza', 'Estado de la plaza', worker.plazaOcupada ? 'Ocupada' : 'Vacante');
  pushExtra('en_mision', 'En misión', yesNo(worker.enMision));
  if (!byKey.has('es_cuadro')) pushExtra('es_cuadro', 'Cuadro', yesNo(worker.esCuadro));

  for (const col of sorted) {
    // Nombre y cargo van arriba; Sexo ya va como dato derivado y las
    // columnas eliminadas no vuelven a la tarjeta.
    if (col.key === 'nombre' || col.key === 'cargo' || col.key === 'sexo') continue;
    if (REMOVED_CARD_KEYS.has(col.key)) continue;
    pushSchema(col.key);
  }
  if (!byKey.has('total_calculado')) {
    pushExtra('total', 'Total a pagar', formatCubanCents(worker.calculatedTotalCents, true), true);
  }
  return out;
}

export function WorkerCardModal({
  open,
  worker,
  institutionName = 'Gestión Integral de Recursos Humanos',
  monthLabel,
  catalogs,
  schema,
  onClose,
}: WorkerCardModalProps) {
  const styles = useStyles();
  const pushBanner = useAppStore((s) => s.pushBanner);
  const storedCardFields = useAppStore((s) => s.workerCardFields);
  const setWorkerCardFields = useAppStore((s) => s.setWorkerCardFields);
  const [includeSalary, setIncludeSalary] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!open) {
      setIncludeSalary(false);
      setShowConfig(false);
      return;
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!worker) return null;

  const catItem = catalogs.find(
    (c) => c.catalogKey === 'categorias' && c.code.toUpperCase() === worker.categoria.toUpperCase()
  );
  const grupoItem = catalogs.find(
    (c) => c.catalogKey === 'grupos' && c.code.toUpperCase() === worker.grupo.toUpperCase()
  );
  const grupoNum = romanToInt(worker.grupo);
  const categoriaDisplay = catItem?.altName?.trim() || catItem?.label?.trim() || worker.categoria || '—';
  const grupoDisplay = grupoNum ? `Grupo ${grupoNum}` : grupoItem?.label?.trim() || worker.grupo || '—';

  const salaryLines = schema
    .filter((c) => c.fieldType === 'money' && c.key !== 'total_calculado')
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((c) => ({
      label: c.label,
      cents: typeof worker.fields[c.key] === 'number' ? (worker.fields[c.key] as number) : 0,
    }))
    .filter((line) => line.cents !== 0);

  const availableFields = buildAvailableCardFields(
    worker,
    schema,
    catalogs,
    categoriaDisplay,
    grupoDisplay
  );
  const availableByKey = new Map(availableFields.map((f) => [f.key, f]));
  // Preferencia guardada, limpia de claves que ya no existen; sin preferencia, la de siempre.
  const selectedKeys = [
    ...new Set(
      (Array.isArray(storedCardFields) ? storedCardFields : DEFAULT_WORKER_CARD_FIELDS).filter(
        (k) => availableByKey.has(k)
      )
    ),
  ];
  const selectedFields = selectedKeys
    .map((k) => availableByKey.get(k))
    .filter((f): f is CardField => Boolean(f));
  const unselectedFields = availableFields.filter((f) => !selectedKeys.includes(f.key));

  const toggleField = (key: string, checked: boolean) => {
    setWorkerCardFields(
      checked ? [...selectedKeys, key] : selectedKeys.filter((k) => k !== key)
    );
  };
  const moveField = (key: string, direction: -1 | 1) => {
    const idx = selectedKeys.indexOf(key);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= selectedKeys.length) return;
    const next = [...selectedKeys];
    [next[idx], next[target]] = [next[target], next[idx]];
    setWorkerCardFields(next);
  };

  const handleDownloadPng = async () => {
    const W = 720;
    const fields: Array<[string, string]> = selectedFields.map((f) => [f.label, f.value]);

    const fieldStartY = 286;
    const rowStep = 50;
    const fieldRows = Math.ceil(fields.length / 2);
    const fieldsBottomY = fieldStartY + (fieldRows - 1) * rowStep + 26;
    const salaryTopY = fieldsBottomY + 22;
    const salaryBoxHeight = includeSalary ? 56 + Math.max(1, salaryLines.length) * 26 + 34 : 0;
    const H = includeSalary ? salaryTopY + salaryBoxHeight + 48 : fieldsBottomY + 56;

    // Carga previa de la foto (si existe) para dibujarla nítida dentro del avatar circular.
    let loadedPhoto: HTMLImageElement | null = null;
    if (worker.photoData) {
      try {
        loadedPhoto = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('photo load failed'));
          img.src = worker.photoData!;
        });
      } catch {
        loadedPhoto = null;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Fondo limpio
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, W, H);

    // Tarjeta principal
    ctx.save();
    drawRoundedRect(ctx, 24, 24, W - 48, H - 48, 18);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#cbd5e1';
    ctx.stroke();
    ctx.clip();

    // Cabecera institucional
    const grad = ctx.createLinearGradient(24, 24, W - 24, 128);
    grad.addColorStop(0, '#0f766e');
    grad.addColorStop(1, '#115e59');
    ctx.fillStyle = grad;
    ctx.fillRect(24, 24, W - 48, 102);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(institutionName, 52, 68);
    ctx.font = '14px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.fillText(monthLabel ? `Mes ${monthLabel}` : 'Tarjeta del trabajador', 52, 96);

    const cardTag = worker.idTarjeta != null ? `Tarjeta #${worker.idTarjeta}` : 'Sin tarjeta';
    ctx.font = 'bold 15px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(cardTag, W - 52, 78);
    ctx.textAlign = 'left';

    // Avatar circular con foto real o iniciales
    ctx.save();
    ctx.beginPath();
    ctx.arc(98, 186, 46, 0, Math.PI * 2);
    ctx.fillStyle = '#ccfbf1';
    ctx.fill();
    ctx.clip();
    if (loadedPhoto) {
      const side = Math.min(loadedPhoto.width, loadedPhoto.height);
      const sx = (loadedPhoto.width - side) / 2;
      const sy = (loadedPhoto.height - side) / 2;
      ctx.drawImage(loadedPhoto, sx, sy, side, side, 52, 140, 92, 92);
    } else {
      ctx.fillStyle = '#0f766e';
      ctx.font = 'bold 30px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(getInitials(worker.plazaOcupada ? worker.nombre : 'VA'), 98, 188);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(98, 186, 46, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0f766e';
    ctx.stroke();

    // Nombre y cargo
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 26px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(worker.plazaOcupada ? worker.nombre : 'Plaza vacante', 168, 178, W - 210);
    ctx.fillStyle = '#475569';
    ctx.font = '17px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(worker.cargo || 'Sin cargo especificado', 168, 206, W - 210);

    // Línea divisoria
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(52, 250);
    ctx.lineTo(W - 52, 250);
    ctx.stroke();

    // Datos estructurados
    let rowY = fieldStartY;
    fields.forEach(([label, val], idx) => {
      const colX = idx % 2 === 0 ? 52 : 382;
      if (idx > 0 && idx % 2 === 0) rowY += rowStep;
      ctx.fillStyle = '#64748b';
      ctx.font = '12px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(label.toUpperCase(), colX, rowY, 300);
      ctx.fillStyle = '#0f172a';
      ctx.font = '600 15px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(val, colX, rowY + 21, 300);
    });

    // Desglose salarial opcional
    if (includeSalary) {
      let sy = salaryTopY;
      ctx.fillStyle = '#f1f5f9';
      drawRoundedRect(ctx, 52, sy, W - 104, salaryBoxHeight, 10);
      ctx.fill();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.stroke();

      sy += 26;
      ctx.fillStyle = '#0f766e';
      ctx.font = 'bold 13px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('DESGLOSE SALARIAL (CUP)', 68, sy);
      sy += 24;

      if (salaryLines.length === 0) {
        ctx.fillStyle = '#64748b';
        ctx.font = '13px "Segoe UI", system-ui, sans-serif';
        ctx.fillText('Sin partidas salariales distintas de cero', 68, sy);
        sy += 26;
      } else {
        for (const line of salaryLines) {
          ctx.fillStyle = '#334155';
          ctx.font = '13px "Segoe UI", system-ui, sans-serif';
          ctx.fillText(line.label, 68, sy);
          ctx.textAlign = 'right';
          ctx.fillStyle = '#0f172a';
          ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
          ctx.fillText(formatCubanCents(line.cents, true), W - 68, sy);
          ctx.textAlign = 'left';
          sy += 26;
        }
      }

      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(68, sy - 8);
      ctx.lineTo(W - 68, sy - 8);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 15px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('Total a pagar', 68, sy + 12);
      ctx.textAlign = 'right';
      ctx.fillText(formatCubanCents(worker.calculatedTotalCents, true), W - 68, sy + 12);
      ctx.textAlign = 'left';
    }

    ctx.restore();

    const safeName = (worker.plazaOcupada ? worker.nombre : 'vacante')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 32);
    const fileName = `tarjeta_${worker.idTarjeta ?? 'sin_id'}_${safeName || 'trabajador'}.png`;

    setExporting(true);
    canvas.toBlob(async (blob) => {
      try {
        if (!blob) {
          throw new Error('No se pudo generar la imagen PNG de la tarjeta.');
        }
        if (IS_TAURI_RUNTIME) {
          const buffer = await blob.arrayBuffer();
          const saved = await dataAdapter.saveWorkerCardPng(fileName, new Uint8Array(buffer));
          if (saved) {
            pushBanner({
              intent: 'success',
              title: 'Tarjeta exportada',
              body: `La imagen "${fileName}" se guardó correctamente.`,
            });
          }
        } else {
          const url = URL.createObjectURL(blob);
          try {
            const link = document.createElement('a');
            link.download = fileName;
            link.href = url;
            document.body.appendChild(link);
            link.click();
            link.remove();
            pushBanner({
              intent: 'success',
              title: 'Tarjeta descargada',
              body: `Se inició la descarga de "${fileName}".`,
            });
          } finally {
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
        }
      } catch (err) {
        pushBanner({
          intent: 'error',
          title: 'No se pudo exportar la tarjeta',
          body: err instanceof Error ? err.message : 'Intente elegir otra carpeta de destino.',
        });
      } finally {
        setExporting(false);
      }
    }, 'image/png');
  };

  return (
    <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface className={styles.surface}>
        <DialogBody>
          <DialogTitle
            action={
              <Button
                appearance="subtle"
                size="small"
                aria-label="Cerrar tarjeta"
                icon={<DismissRegular />}
                onClick={onClose}
              />
            }
          >
            Tarjeta del trabajador
          </DialogTitle>
          <DialogContent
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                maxHeight: '76vh',
                overflowY: 'auto',
              }}
            >
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <div style={{ minWidth: 0 }}>
                  <Text weight="semibold" size={400} style={{ display: 'block', color: 'inherit' }}>
                    {institutionName}
                  </Text>
                  <Text size={100} style={{ color: 'rgba(255,255,255,0.85)' }}>
                    {monthLabel ? `Mes ${monthLabel}` : 'Tarjeta del trabajador'}
                  </Text>
                </div>
                <Badge appearance="filled" color="informative">
                  {worker.idTarjeta != null ? `Tarjeta #${worker.idTarjeta}` : 'Sin tarjeta'}
                </Badge>
              </div>

              <div className={styles.cardBody}>
                <div className={styles.heroRow}>
                  <div className={styles.avatarCircle} style={{ overflow: 'hidden' }}>
                    {worker.photoData ? (
                      <img src={worker.photoData} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      getInitials(worker.plazaOcupada ? worker.nombre : 'VA')
                    )}
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <Text size={500} weight="semibold" style={{ display: 'block' }}>
                      {worker.plazaOcupada ? worker.nombre : 'Plaza vacante'}
                    </Text>
                    <Text size={300} style={{ color: tokens.colorNeutralForeground2, display: 'block' }}>
                      {worker.cargo || 'Sin cargo especificado'}
                    </Text>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
                      {!worker.plazaOcupada && (
                        <Badge size="small" color="subtle">Vacante</Badge>
                      )}
                      {worker.esCuadro && (
                        <Badge size="small" color="brand">Cuadro</Badge>
                      )}
                      {(worker.enMision || worker.vinculo === 'Misión') && (
                        <Badge size="small" color="informative">En misión</Badge>
                      )}
                      {isCertificadoMedico(worker.vinculo) && (
                        <Badge size="small" color="warning">Cert. médico</Badge>
                      )}
                      {isLicenciaMaternidad(worker.vinculo) && (
                        <Badge size="small" color="severe">Lic. maternidad</Badge>
                      )}
                    </div>
                  </div>
                </div>

                <Divider />

                {selectedFields.length > 0 ? (
                  <div className={styles.infoGrid}>
                    {selectedFields.map((field) => (
                      <div key={field.key} className={styles.infoItem}>
                        <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                          {field.label}
                        </Text>
                        <Text
                          size={300}
                          weight="medium"
                          className={field.mono ? 'mono-num' : undefined}
                          style={{ overflowWrap: 'anywhere' }}
                        >
                          {field.value}
                        </Text>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Text size={300} style={{ color: tokens.colorNeutralForeground2 }}>
                    No hay datos elegidos para mostrar. Toque «Configurar tarjeta» para elegir
                    qué datos se ven.
                  </Text>
                )}

                {includeSalary && (
                  <div className={styles.salaryBox}>
                    <Text size={100} weight="semibold" style={{ color: tokens.colorBrandForeground1 }}>
                      Desglose salarial (CUP)
                    </Text>
                    {salaryLines.map((line) => (
                      <div key={line.label} className={styles.salaryRow}>
                        <span>{line.label}</span>
                        <span className="mono-num">{formatCubanCents(line.cents, true)}</span>
                      </div>
                    ))}
                    <Divider />
                    <div className={styles.salaryRow}>
                      <strong>Total a pagar</strong>
                      <strong className="mono-num">
                        {formatCubanCents(worker.calculatedTotalCents, true)}
                      </strong>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
              <Button
                appearance="secondary"
                icon={<SettingsRegular />}
                aria-expanded={showConfig}
                onClick={() => setShowConfig((v) => !v)}
              >
                Configurar tarjeta
              </Button>
            </div>

            {showConfig && (
              <div className={styles.configBox}>
                <Text size={300} weight="semibold">
                  Datos que se muestran en la tarjeta
                </Text>
                <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
                  Marque los datos que quiere ver y use las flechas para cambiar el orden. La
                  tarjeta de arriba se actualiza al momento y la elección queda guardada. El
                  nombre y el cargo siempre se muestran arriba.
                </Text>
                <div className={styles.configList}>
                  {selectedFields.map((field, idx) => (
                    <div key={field.key} className={styles.configRow}>
                      <Checkbox
                        checked
                        onChange={(_, d) => toggleField(field.key, Boolean(d.checked))}
                        label={field.label}
                        style={{ flex: 1, minWidth: 0 }}
                      />
                      <Button
                        appearance="subtle"
                        size="small"
                        icon={<ArrowUpRegular />}
                        aria-label={`Subir ${field.label}`}
                        disabled={idx === 0}
                        onClick={() => moveField(field.key, -1)}
                      />
                      <Button
                        appearance="subtle"
                        size="small"
                        icon={<ArrowDownRegular />}
                        aria-label={`Bajar ${field.label}`}
                        disabled={idx === selectedFields.length - 1}
                        onClick={() => moveField(field.key, 1)}
                      />
                    </div>
                  ))}
                  {unselectedFields.length > 0 && (
                    <>
                      <Divider style={{ margin: '6px 0' }} />
                      <Text
                        size={100}
                        weight="semibold"
                        style={{ color: tokens.colorNeutralForeground3, padding: '2px 0 4px' }}
                      >
                        Otros datos disponibles
                      </Text>
                      {unselectedFields.map((field) => (
                        <div key={field.key} className={styles.configRow}>
                          <Checkbox
                            checked={false}
                            onChange={(_, d) => toggleField(field.key, Boolean(d.checked))}
                            label={field.label}
                            style={{ flex: 1, minWidth: 0 }}
                          />
                        </div>
                      ))}
                    </>
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    appearance="subtle"
                    size="small"
                    onClick={() => setWorkerCardFields([...DEFAULT_WORKER_CARD_FIELDS])}
                  >
                    Restablecer los datos de siempre
                  </Button>
                </div>
              </div>
            )}

            <Checkbox
              checked={includeSalary}
              onChange={(_, d) => setIncludeSalary(Boolean(d.checked))}
              label="Incluir desglose salarial al exportar la imagen"
            />
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onClose}>
              Cerrar
            </Button>
            <Button
              appearance="primary"
              icon={<ArrowDownloadRegular />}
              onClick={handleDownloadPng}
              disabled={exporting}
              style={{ whiteSpace: 'nowrap' }}
            >
              {exporting ? 'Exportando…' : 'Exportar imagen'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
