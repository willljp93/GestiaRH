import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Card,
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
  Option,
  Text,
  tokens,
} from '@fluentui/react-components';
import {
  AddRegular,
  CopyRegular,
  DeleteRegular,
  LockClosedRegular,
  LockOpenRegular,
  StarRegular,
} from '@fluentui/react-icons';
import { dataAdapter } from '../api/adapter';
import { qk, useMonthsQuery } from '../api/hooks';
import type { MonthRecord } from '../api/types';
import { useAppStore } from '../store/useAppStore';
import { formatPeriodLabel } from '../utils/format';

const useStyles = makeStyles({
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
    overflowY: 'auto',
    height: '100%',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: '12px',
    flexWrap: 'wrap',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))',
    gap: '12px',
  },
  card: {
    padding: '16px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  emptyCard: {
    padding: '28px',
    borderRadius: '8px',
    border: `1px dashed ${tokens.colorNeutralStroke1}`,
    textAlign: 'center',
  },
});

const MONTH_NAMES_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

function splitPeriod(period: string): { month: number; year: string } {
  const [y, m] = period.split('-');
  return { month: Math.min(12, Math.max(1, Number(m) || 1)), year: y || String(new Date().getFullYear()) };
}

function nextPeriod(basePeriod?: string): string {
  const now = new Date();
  if (!basePeriod || !/^\d{4}-\d{2}$/.test(basePeriod)) {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
  const [yStr, mStr] = basePeriod.split('-');
  let y = Number(yStr);
  let m = Number(mStr) + 1;
  if (m > 12) {
    m = 1;
    y += 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function MesesPage() {
  const styles = useStyles();
  const qc = useQueryClient();
  const { sessionUser, activeMonthId, setActiveMonthId, pushBanner } = useAppStore();
  const isAdmin = sessionUser?.role === 'admin';
  const { data: months = [] } = useMonthsQuery();

  const [createOpen, setCreateOpen] = useState(false);
  const [copySource, setCopySource] = useState<MonthRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MonthRecord | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [selMonth, setSelMonth] = useState(() => splitPeriod(nextPeriod()).month);
  const [selYear, setSelYear] = useState(() => splitPeriod(nextPeriod()).year);
  const [label, setLabel] = useState(() => formatPeriodLabel(nextPeriod()));

  const yearNum = Number(selYear);
  const yearValid = /^\d{4}$/.test(selYear.trim()) && yearNum >= 2000 && yearNum <= 2100;
  // Periodo interno (no se muestra): se arma solo desde Mes y Año.
  const period = `${selYear.trim()}-${String(selMonth).padStart(2, '0')}`;

  const prepareNewMonth = (basePeriod?: string) => {
    const next = nextPeriod(basePeriod);
    const parts = splitPeriod(next);
    setSelMonth(parts.month);
    setSelYear(parts.year);
    setLabel(formatPeriodLabel(next));
  };

  const changeMonthYear = (month: number, year: string) => {
    setSelMonth(month);
    setSelYear(year);
    if (/^\d{4}$/.test(year.trim())) {
      setLabel(formatPeriodLabel(`${year.trim()}-${String(month).padStart(2, '0')}`));
    }
  };

  const refresh = () => {
    qc.invalidateQueries({ queryKey: qk.months });
    qc.invalidateQueries({ queryKey: ['workers'] });
    qc.invalidateQueries({ queryKey: ['dashboard-summary'] });
    qc.invalidateQueries({ queryKey: ['compare'] });
    qc.invalidateQueries({ queryKey: qk.backups });
  };

  return (
    <div className={styles.page}>
      {isAdmin && (
        <div className={styles.header}>
          <Button
            appearance="primary"
            size="small"
            icon={<AddRegular />}
            onClick={() => {
              prepareNewMonth(months[0]?.period);
              setCreateOpen(true);
            }}
          >
            Crear mes vacío
          </Button>
        </div>
      )}

      {months.length === 0 ? (
        <div className={styles.emptyCard}>
          <Text size={400} weight="semibold" style={{ display: 'block' }}>
            No hay meses creados todavía
          </Text>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            {isAdmin
              ? 'Cree un mes vacío con el botón superior o use el Asistente Excel desde Administración.'
              : 'Solicite a un administrador crear o importar un mes para consultar la nómina.'}
          </Text>
        </div>
      ) : (
        <div className={styles.grid}>
          {months.map((m) => {
            const isActive = m.monthId === activeMonthId;
            return (
              <Card key={m.monthId} className={styles.card}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <Text size={400} weight="semibold">
                      {m.label}
                    </Text>
                    <Text size={200} style={{ display: 'block', color: tokens.colorNeutralForeground3 }}>
                      {m.closed ? 'Cerrado (solo lectura)' : 'Abierto para trabajar'}
                    </Text>
                  </div>
                  {isActive && (
                    <Text size={200} weight="semibold" style={{ color: tokens.colorBrandForeground1 }}>
                      Activo
                    </Text>
                  )}
                </div>

                <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
                  {m.sourceNote}
                </Text>

                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                  <Button
                    size="small"
                    appearance={isActive ? 'secondary' : 'outline'}
                    icon={<StarRegular />}
                    onClick={() => setActiveMonthId(m.monthId)}
                  >
                    {isActive ? 'En uso' : 'Activar'}
                  </Button>
                  {isAdmin && (
                    <>
                      <Button
                        size="small"
                        appearance="outline"
                        icon={<CopyRegular />}
                        onClick={() => {
                          setCopySource(m);
                          prepareNewMonth(m.period);
                        }}
                      >
                        Copiar a nuevo mes
                      </Button>
                      <Button
                        size="small"
                        appearance="subtle"
                        icon={m.closed ? <LockOpenRegular /> : <LockClosedRegular />}
                        onClick={async () => {
                          try {
                            await dataAdapter.setMonthClosed(m.monthId, !m.closed);
                            refresh();
                            pushBanner({
                              intent: 'info',
                              title: m.closed ? 'Mes reabierto (auditado)' : 'Mes cerrado (solo lectura)',
                              body: `${m.label} quedó ${m.closed ? 'abierto para edición' : 'bloqueado contra cambios'}.`,
                            });
                          } catch (err) {
                            pushBanner({
                              intent: 'error',
                              title: 'No se pudo cambiar estado del mes',
                              body: err instanceof Error ? err.message : 'Error de estado mensual.',
                            });
                          }
                        }}
                      >
                        {m.closed ? 'Reabrir' : 'Cerrar'}
                      </Button>
                      <Button
                        size="small"
                        appearance="subtle"
                        disabled={m.closed}
                        title={m.closed ? 'Reabra el mes antes de eliminarlo' : 'Eliminar mes'}
                        icon={<DeleteRegular style={{ color: tokens.colorPaletteRedForeground1 }} />}
                        onClick={() => {
                          setDeleteConfirmText('');
                          setDeletePassword('');
                          setDeleteTarget(m);
                        }}
                        aria-label="Eliminar mes"
                      >
                        Eliminar
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Modal crear vacío o copiar */}
      <Dialog
        open={createOpen || Boolean(copySource)}
        onOpenChange={(_, d) => {
          if (!d.open) {
            setCreateOpen(false);
            setCopySource(null);
          }
        }}
      >
        <DialogSurface style={{ maxWidth: '420px' }}>
          <DialogBody>
            <DialogTitle>
              {copySource ? `Copiar ${copySource.label} a nuevo mes` : 'Crear mes vacío'}
            </DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                {copySource
                  ? `Se copiarán los trabajadores de ${copySource.label} al mes nuevo que elija.`
                  : 'El mes nuevo empieza vacío, listo para cargar trabajadores o importar un archivo.'}
              </Text>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: '10px' }}>
                <Field label="Mes">
                  <Dropdown
                    value={MONTH_NAMES_ES[selMonth - 1]}
                    selectedOptions={[String(selMonth)]}
                    onOptionSelect={(_, d) =>
                      d.optionValue && changeMonthYear(Number(d.optionValue), selYear)
                    }
                  >
                    {MONTH_NAMES_ES.map((name, idx) => (
                      <Option key={name} value={String(idx + 1)}>
                        {name}
                      </Option>
                    ))}
                  </Dropdown>
                </Field>
                <Field
                  label="Año"
                  validationState={yearValid ? 'none' : 'error'}
                  validationMessage={yearValid ? undefined : 'Escriba un año de 4 números.'}
                >
                  <Input
                    value={selYear}
                    inputMode="numeric"
                    maxLength={4}
                    onChange={(_, d) =>
                      changeMonthYear(selMonth, d.value.replace(/[^0-9]/g, '').slice(0, 4))
                    }
                    placeholder={String(new Date().getFullYear())}
                    className="mono-num"
                  />
                </Field>
              </div>
              <Field label="Nombre que se verá en las listas" hint="Se arma solo con el mes y el año; puede cambiarlo.">
                <Input value={label} onChange={(_, d) => setLabel(d.value)} placeholder="Abril 2025" />
              </Field>
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                onClick={() => {
                  setCreateOpen(false);
                  setCopySource(null);
                }}
              >
                Cancelar
              </Button>
              <Button
                appearance="primary"
                disabled={!yearValid || !label.trim()}
                onClick={async () => {
                  try {
                    const created = copySource
                      ? await dataAdapter.copyMonth(copySource.monthId, period, label)
                      : await dataAdapter.createEmptyMonth(period, label);
                    setActiveMonthId(created.monthId);
                    refresh();
                    pushBanner({
                      intent: 'success',
                      title: copySource ? 'Mes copiado correctamente' : 'Mes vacío creado',
                      body: `${created.label} quedó listo para trabajar.`,
                    });
                    setCreateOpen(false);
                    setCopySource(null);
                  } catch (err) {
                    pushBanner({
                      intent: 'error',
                      title: 'No se pudo completar la operación',
                      body: err instanceof Error ? err.message : 'Error desconocido.',
                    });
                  }
                }}
              >
                {copySource ? 'Copiar mes' : 'Crear mes'}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(_, d) => {
          if (!d.open) {
            setDeleteTarget(null);
            setDeleteConfirmText('');
            setDeletePassword('');
          }
        }}
      >
        <DialogSurface style={{ maxWidth: '440px' }}>
          <DialogBody>
            <DialogTitle>Eliminar mes {deleteTarget?.label}</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <Text size={200}>
                Se guardará una copia de seguridad completa antes de eliminar los registros de {deleteTarget?.label}.
              </Text>
              {deleteTarget?.closed ? (
                <Text size={200} style={{ color: tokens.colorPaletteRedForeground1 }}>
                  Este mes está cerrado. Debe reabrirlo antes de poder eliminarlo.
                </Text>
              ) : (
                <>
                  <Field label='Escriba exactamente "ELIMINAR MES" para confirmar'>
                    <Input
                      className="mono-num"
                      value={deleteConfirmText}
                      onChange={(_, d) => setDeleteConfirmText(d.value)}
                      placeholder="ELIMINAR MES"
                    />
                  </Field>
                  <Field label="Su contraseña actual de administrador *">
                    <Input
                      type="password"
                      value={deletePassword}
                      onChange={(_, d) => setDeletePassword(d.value)}
                      autoComplete="current-password"
                      placeholder="Confirme su contraseña"
                    />
                  </Field>
                </>
              )}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteConfirmText('');
                  setDeletePassword('');
                }}
              >
                Cancelar
              </Button>
              <Button
                appearance="primary"
                disabled={
                  Boolean(deleteTarget?.closed) ||
                  deleteConfirmText.trim() !== 'ELIMINAR MES' ||
                  !deletePassword
                }
                style={{ backgroundColor: tokens.colorPaletteRedBackground3 }}
                onClick={async () => {
                  if (!deleteTarget) return;
                  const pwd = deletePassword;
                  setDeletePassword('');
                  try {
                    const backup = await dataAdapter.deleteMonth(
                      deleteTarget.monthId,
                      deleteConfirmText.trim(),
                      pwd
                    );
                    refresh();
                    setDeleteTarget(null);
                    setDeleteConfirmText('');
                    pushBanner({
                      intent: 'warning',
                      title: 'Mes eliminado con copia de seguridad',
                      body: `Copia guardada en: ${backup.path}`,
                    });
                  } catch (err) {
                    pushBanner({
                      intent: 'error',
                      title: 'No se pudo eliminar el mes',
                      body: err instanceof Error ? err.message : 'Falló la verificación previa o el borrado.',
                    });
                  }
                }}
              >
                Eliminar mes
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
