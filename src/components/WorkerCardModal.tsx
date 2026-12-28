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
import { ArrowDownloadRegular, DismissRegular } from '@fluentui/react-icons';
import type { CatalogItem, SchemaColumn, WorkerRecord } from '../api/types';
import { formatCubanCents } from '../utils/format';
import { romanToInt } from '../utils/roman';
import { dataAdapter, IS_TAURI_RUNTIME } from '../api/adapter';
import { useAppStore } from '../store/useAppStore';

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
  const [includeSalary, setIncludeSalary] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!open) {
      setIncludeSalary(false);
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

  const handleDownloadPng = async () => {
    const W = 720;
    const fields: Array<[string, string]> = [
      ['Carné de identidad', worker.ci || '—'],
      ['Área', worker.estamento || '—'],
      ['Categoría', categoriaDisplay],
      ['Escala salarial', grupoDisplay],
      ['Plaza', worker.plaza || '—'],
      ['Situación laboral', worker.vinculo || '—'],
    ];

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
      ctx.fillText(label.toUpperCase(), colX, rowY);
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
          <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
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
                      {worker.certificadoMedico && (
                        <Badge size="small" color="warning">Cert. médico</Badge>
                      )}
                      {worker.licenciaMaternidad && (
                        <Badge size="small" color="severe">Lic. maternidad</Badge>
                      )}
                    </div>
                  </div>
                </div>

                <Divider />

                <div className={styles.infoGrid}>
                  <div className={styles.infoItem}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                      Carné de identidad
                    </Text>
                    <Text size={300} weight="medium" className="mono-num">
                      {worker.ci || '—'}
                    </Text>
                  </div>
                  <div className={styles.infoItem}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                      Área
                    </Text>
                    <Text size={300} weight="medium">
                      {worker.estamento || '—'}
                    </Text>
                  </div>
                  <div className={styles.infoItem}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                      Categoría
                    </Text>
                    <Text size={300} weight="medium">
                      {categoriaDisplay}
                    </Text>
                  </div>
                  <div className={styles.infoItem}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                      Escala salarial
                    </Text>
                    <Text size={300} weight="medium">
                      {grupoDisplay}
                    </Text>
                  </div>
                  <div className={styles.infoItem}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                      Plaza
                    </Text>
                    <Text size={300} weight="medium">
                      {worker.plaza || '—'}
                    </Text>
                  </div>
                  <div className={styles.infoItem}>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                      Situación laboral
                    </Text>
                    <Text size={300} weight="medium">
                      {worker.vinculo || '—'}
                    </Text>
                  </div>
                </div>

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
