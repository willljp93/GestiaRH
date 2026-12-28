import { useEffect, useMemo, useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Button,
  Combobox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  makeStyles,
  MessageBar,
  MessageBarBody,
  Option,
  Switch,
  Text,
  Textarea,
  tokens,
} from '@fluentui/react-components';
import { AddRegular, SaveRegular } from '@fluentui/react-icons';
import type { CatalogItem, SalaryScale, SchemaColumn, WorkerRecord } from '../api/types';
import { formatCubanCents, isValidCi11, normalizeCi11, parseCubanMoneyToCents } from '../utils/format';
import { AvatarCropModal } from './AvatarCropModal';

const useStyles = makeStyles({
  sectionTitle: {
    display: 'block',
    marginBottom: '6px',
    marginTop: '6px',
    color: tokens.colorNeutralForeground2,
  },
  twoColCompact: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
    gap: '8px 16px',
    marginBottom: '10px',
  },
  hRow: {
    display: 'grid',
    gridTemplateColumns: '128px minmax(0, 1fr)',
    alignItems: 'center',
    gap: '8px',
  },
  hLabel: {
    fontSize: '12px',
    fontWeight: 500,
    color: tokens.colorNeutralForeground2,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'normal',
    lineHeight: '1.25',
  },
  fieldErr: {
    gridColumn: '2 / 3',
    fontSize: '11px',
    color: tokens.colorPaletteRedForeground1,
    marginTop: '-4px',
  },
  switchesBar: {
    display: 'flex',
    gap: '8px 12px',
    flexWrap: 'wrap',
    padding: '6px 8px',
    fontSize: '12px',
    borderRadius: '6px',
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    marginBottom: '10px',
  },
  gridMoney: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
    gap: '8px 14px',
    marginBottom: '10px',
  },
  totalStrip: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '9px 14px',
    borderRadius: '6px',
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    border: `1px solid ${tokens.colorBrandStroke2}`,
    marginTop: '8px',
  },
});

const workerSchema = z
  .object({
    nombre: z.string().trim(),
    idTarjetaText: z.string().trim(),
    ci: z
      .string()
      .trim()
      .refine((v) => v.length === 0 || isValidCi11(v), 'Si indica CI debe contener exactamente 11 dígitos.'),
    plaza: z.string().trim().min(1, 'Seleccione la plaza.'),
    categoria: z.string().min(1, 'Seleccione categoría.'),
    grupo: z.string().min(1, 'Seleccione la escala salarial.'),
    estamento: z.string().min(1, 'Seleccione Área.'),
    vinculo: z.enum(['Plantilla', 'Pluriempleo', 'Contrato Determinado', 'Misión']),
    cargo: z.string().min(2, 'Seleccione o escriba cargo.'),
    plazaOcupada: z.boolean(),
    enMision: z.boolean(),
    esCuadro: z.boolean(),
    certificadoMedico: z.boolean(),
    licenciaMaternidad: z.boolean(),
    direccion: z.string().trim(),
    movil1: z.string().trim(),
    movil2: z.string().trim(),
    telefonoFijo: z.string().trim(),
  })
  .superRefine((vals, ctx) => {
    if (vals.plazaOcupada && vals.nombre.trim().length < 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['nombre'],
        message: 'Ingrese nombre y apellidos (mín. 3 caracteres).',
      });
    }
    if (vals.idTarjetaText && !/^\d+$/.test(vals.idTarjetaText)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['idTarjetaText'],
        message: 'El ID de tarjeta debe ser un entero positivo.',
      });
    }
  });

type WorkerFormValues = z.infer<typeof workerSchema>;

interface WorkerModalProps {
  open: boolean;
  monthId: string;
  initialWorker: WorkerRecord | null;
  existingWorkers: WorkerRecord[];
  schema: SchemaColumn[];
  catalogs: CatalogItem[];
  scales: SalaryScale[];
  isAdmin: boolean;
  onCreateCatalogOption: (catalogKey: CatalogItem['catalogKey'], label: string) => Promise<void>;
  onClose: () => void;
  onSave: (worker: WorkerRecord) => Promise<void>;
}

const BASE_KEYS = new Set([
  'id_tarjeta',
  'nombre',
  'categoria',
  'grupo',
  'ci',
  'cargo',
  'estamento',
  'vinculo',
  'plaza',
  'es_cuadro',
  'certificado_medico',
  'licencia_maternidad',
  'total_calculado',
]);

export function WorkerModal({
  open,
  monthId,
  initialWorker,
  existingWorkers,
  schema,
  catalogs,
  scales,
  isAdmin,
  onCreateCatalogOption,
  onClose,
  onSave,
}: WorkerModalProps) {
  const styles = useStyles();
  const [moneyInputs, setMoneyInputs] = useState<Record<string, string>>({});
  const [moneyErrors, setMoneyErrors] = useState<Record<string, string>>({});
  const [dynamicInputs, setDynamicInputs] = useState<Record<string, string | boolean>>({});
  const [dynamicErrors, setDynamicErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [photoData, setPhotoData] = useState<string | null>(null);
  const [photoCropOpen, setPhotoCropOpen] = useState(false);

  const moneyColumns = useMemo(
    () =>
      schema
        .filter((c) => c.fieldType === 'money')
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [schema]
  );

  const extraColumns = useMemo(
    () =>
      schema
        .filter((c) => !BASE_KEYS.has(c.key) && c.fieldType !== 'money' && !schema.some((m) => m.fieldType === 'money' && m.label.trim().toLowerCase() === c.label.trim().toLowerCase()))
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [schema]
  );

  const {
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<WorkerFormValues>({
    resolver: zodResolver(workerSchema),
    defaultValues: {
      nombre: '',
      idTarjetaText: '',
      ci: '',
      plaza: 'Plantilla',
      categoria: '',
      grupo: '',
      estamento: '',
      vinculo: 'Plantilla',
      cargo: '',
      plazaOcupada: true,
      enMision: false,
      esCuadro: false,
      certificadoMedico: false,
      licenciaMaternidad: false,
      direccion: '', movil1: '', movil2: '', telefonoFijo: '',
    },
  });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setPhotoData(initialWorker?.photoData ?? null);
    setMoneyErrors({});
    setDynamicErrors({});
    if (initialWorker) {
      reset({
        nombre: initialWorker.nombre,
        idTarjetaText: initialWorker.idTarjeta != null ? String(initialWorker.idTarjeta) : '',
        ci: initialWorker.ci,
        plaza:
          initialWorker.plaza ||
          (initialWorker.vinculo === 'Pluriempleo' ? 'Pluriempleo' : 'Plantilla'),
        categoria: initialWorker.categoria,
        grupo: initialWorker.grupo,
        estamento: initialWorker.estamento === 'Cuadros' ? '' : initialWorker.estamento,
        vinculo: initialWorker.vinculo,
        cargo: initialWorker.cargo,
        plazaOcupada: initialWorker.plazaOcupada,
        enMision: initialWorker.enMision,
        esCuadro: initialWorker.esCuadro,
        certificadoMedico: initialWorker.certificadoMedico,
        licenciaMaternidad: initialWorker.licenciaMaternidad,
        direccion: initialWorker.direccion ?? '',
        movil1: initialWorker.movil1 ?? '',
        movil2: initialWorker.movil2 ?? '',
        telefonoFijo: initialWorker.telefonoFijo ?? '',
      });
      const initialMoney: Record<string, string> = {};
      for (const col of moneyColumns) {
        const cents =
          typeof initialWorker.fields[col.key] === 'number'
            ? (initialWorker.fields[col.key] as number)
            : 0;
        initialMoney[col.key] = cents === 0 ? '' : formatCubanCents(cents);
      }
      setMoneyInputs(initialMoney);
      const initialDyn: Record<string, string | boolean> = {};
      for (const col of extraColumns) {
        const v = initialWorker.fields[col.key];
        initialDyn[col.key] =
          col.fieldType === 'boolean' ? Boolean(v) : v === null || v === undefined ? '' : String(v);
      }
      setDynamicInputs(initialDyn);
    } else {
      reset({
        nombre: '',
        idTarjetaText: '',
        ci: '',
        plaza: 'Plantilla',
        categoria: '',
        grupo: '',
        estamento: '',
        vinculo: 'Plantilla',
        cargo: '',
        plazaOcupada: true,
        enMision: false,
        esCuadro: false,
        certificadoMedico: false,
        licenciaMaternidad: false,
        direccion: '', movil1: '', movil2: '', telefonoFijo: '',
      });
      setMoneyInputs({});
      const defaults: Record<string, string | boolean> = {};
      for (const col of extraColumns) {
        defaults[col.key] =
          col.fieldType === 'boolean'
            ? col.defaultValue === 'true' || col.defaultValue === '1'
            : col.defaultValue ?? '';
      }
      setDynamicInputs(defaults);
    }
  }, [open, initialWorker, moneyColumns, extraColumns, reset]);

  const liveTotalCents = useMemo(() => {
    let sum = 0;
    for (const col of moneyColumns) {
      if (!col.sumsToTotal) continue;
      const raw = (moneyInputs[col.key] ?? '').trim();
      if (!raw) continue;
      const parsed = parseCubanMoneyToCents(raw);
      if (parsed.ok) sum += parsed.cents;
    }
    return sum;
  }, [moneyInputs, moneyColumns]);

  const selectedGrupo = watch('grupo');
  const plazaOcupada = watch('plazaOcupada');
  const idTarjetaText = watch('idTarjetaText');
  const idTarjetaNum = /^\d+$/.test(idTarjetaText.trim()) ? Number(idTarjetaText.trim()) : null;
  const idTarjetaOwner =
    plazaOcupada && idTarjetaNum !== null
      ? existingWorkers.find((w) => w.idTarjeta === idTarjetaNum && w.id !== initialWorker?.id)
      : undefined;
  useEffect(() => {
    if (!open || !selectedGrupo) return;
    const scale = scales.find((s) => s.grupo === selectedGrupo);
    if (scale && !moneyInputs.sal_escala) {
      setMoneyInputs((prev) => ({
        ...prev,
        sal_escala: formatCubanCents(scale.salarioEscalaCents),
      }));
    }
  }, [selectedGrupo, scales, open, moneyInputs.sal_escala]);

  const areaOpts = catalogs.filter(
    (c) => c.catalogKey === 'estamentos' && c.active && c.label.toLowerCase() !== 'cuadros'
  );
  const categoriaOpts = Array.from(
    new Map(
      catalogs
        .filter((c) => c.catalogKey === 'categorias' && c.active)
        .map((c) => [c.code.trim().toUpperCase(), c] as const)
    ).values()
  );
  const plazaOpts = catalogs.filter((c) => c.catalogKey === 'plazas' && c.active);
  const cargoOpts = catalogs.filter((c) => c.catalogKey === 'cargos' && c.active);

  const onSubmit = async (vals: WorkerFormValues) => {
    setFormError(null);
    const cleanCi = vals.plazaOcupada && vals.ci.trim() ? normalizeCi11(vals.ci) : '';
    const cleanPlaza = vals.plaza.trim();
    const parsedCardId =
      vals.plazaOcupada && vals.idTarjetaText.trim()
        ? Number.parseInt(vals.idTarjetaText.trim(), 10)
        : null;

    if (cleanCi) {
      const dup = existingWorkers.find(
        (w) =>
          w.ci === cleanCi &&
          (w.plaza || 'Plantilla').trim().toLowerCase() === cleanPlaza.toLowerCase() &&
          w.id !== initialWorker?.id
      );
      if (dup) {
        setFormError(
          `Ya existe el CI ${cleanCi} en la plaza "${cleanPlaza}" (${dup.nombre}). Para pluriempleo cambie el nombre de plaza.`
        );
        return;
      }
    }

    const nextFields: Record<string, number | string | boolean | null> = {
      ...(initialWorker?.fields ?? {}),
    };
    const nextMoneyErrors: Record<string, string> = {};

    for (const col of moneyColumns) {
      const raw = (moneyInputs[col.key] ?? '').trim();
      if (!raw) {
        nextFields[col.key] = 0;
        continue;
      }
      const parsed = parseCubanMoneyToCents(raw);
      if (parsed.ok === false) nextMoneyErrors[col.key] = parsed.error;
      else nextFields[col.key] = parsed.cents;
    }

    const nextDynErrors: Record<string, string> = {};
    for (const col of extraColumns) {
      if (col.fieldType === 'calculated') continue;
      if (col.fieldType === 'boolean') {
        nextFields[col.key] = Boolean(dynamicInputs[col.key]);
        continue;
      }
      const raw = String(dynamicInputs[col.key] ?? '').trim();
      if (!raw) {
        if (col.required) nextDynErrors[col.key] = `El campo '${col.label}' es obligatorio.`;
        else if (
          initialWorker &&
          col.key in initialWorker.fields &&
          initialWorker.fields[col.key] !== null
        ) {
          nextFields[col.key] = null;
        }
        continue;
      }
      if (col.fieldType === 'integer') {
        if (!/^-?\d+$/.test(raw)) nextDynErrors[col.key] = 'Ingrese un número entero.';
        else nextFields[col.key] = Number.parseInt(raw, 10);
      } else if (col.fieldType === 'decimal_percent') {
        const num = Number(raw.replace(',', '.'));
        if (!Number.isFinite(num)) nextDynErrors[col.key] = 'Ingrese un número decimal válido.';
        else nextFields[col.key] = num;
      } else if (col.fieldType === 'date') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) nextDynErrors[col.key] = 'Use el formato AAAA-MM-DD.';
        else nextFields[col.key] = raw;
      } else if (col.fieldType === 'ci11') {
        if (!isValidCi11(raw)) nextDynErrors[col.key] = 'Debe contener exactamente 11 dígitos.';
        else nextFields[col.key] = normalizeCi11(raw);
      } else {
        nextFields[col.key] = raw;
      }
    }

    if (Object.keys(nextMoneyErrors).length > 0 || Object.keys(nextDynErrors).length > 0) {
      setMoneyErrors(nextMoneyErrors);
      setDynamicErrors(nextDynErrors);
      setFormError('Corrija los campos inválidos antes de guardar.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        id: initialWorker?.id ?? '',
        monthId,
        rowOrder: initialWorker?.rowOrder ?? existingWorkers.length + 1,
        idTarjeta: parsedCardId,
        nombre: vals.plazaOcupada ? vals.nombre.trim() : vals.nombre.trim() || 'Vacante',
        ci: cleanCi,
        plaza: cleanPlaza,
        categoria: vals.categoria,
        grupo: vals.grupo,
        estamento: vals.estamento,
        vinculo: vals.vinculo,
        cargo: vals.cargo,
        plazaOcupada: vals.plazaOcupada,
        enMision: vals.plazaOcupada && (vals.enMision || vals.vinculo === 'Misión'),
        esCuadro: vals.plazaOcupada && vals.esCuadro,
        certificadoMedico: vals.plazaOcupada && vals.certificadoMedico,
        licenciaMaternidad: vals.plazaOcupada && vals.licenciaMaternidad,
        photoData: vals.plazaOcupada || vals.vinculo === 'Pluriempleo' ? photoData : null,
        direccion: vals.plazaOcupada ? vals.direccion : '',
        movil1: vals.plazaOcupada ? vals.movil1 : '',
        movil2: vals.plazaOcupada ? vals.movil2 : '',
        telefonoFijo: vals.plazaOcupada ? vals.telefonoFijo : '',
        excelTotalCents: initialWorker?.excelTotalCents ?? null,
        fields: nextFields,
        calculatedTotalCents: liveTotalCents,
        updatedAt: new Date().toISOString(),
      });
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'No se pudo guardar el registro.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(_, d) => !d.open && onClose()}>
        <DialogSurface style={{ maxWidth: '920px', width: '94vw' }}>
        <form onSubmit={handleSubmit(onSubmit)}>
          <DialogBody>
            <DialogTitle>{initialWorker ? 'Editar plaza / trabajador' : 'Nueva plaza / trabajador'}</DialogTitle>
            <DialogContent style={{ overflowX: 'hidden', maxHeight: '76vh' }}>
              {formError && (
                <MessageBar intent="error" style={{ marginBottom: '10px' }}>
                  <MessageBarBody>{formError}</MessageBarBody>
                </MessageBar>
              )}

              <Text size={300} weight="semibold" className={styles.sectionTitle}>1 · Persona y plaza</Text>
              <div className={styles.switchesBar}>
                <Controller
                  name="plazaOcupada"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      checked={field.value}
                      onChange={(_, d) => {
                        field.onChange(d.checked);
                        if (!d.checked) {
                          setValue('ci', '');
                          setValue('idTarjetaText', '');
                          setValue('enMision', false);
                          setValue('esCuadro', false);
                          setValue('certificadoMedico', false);
                          setValue('licenciaMaternidad', false);
                          setPhotoData(null);
                          if (!watch('nombre').trim()) setValue('nombre', 'Vacante');
                        } else if (watch('nombre') === 'Vacante') {
                          setValue('nombre', '');
                        }
                      }}
                      label="Plaza cubierta"
                    />
                  )}
                />
                <Controller
                  name="esCuadro"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      checked={field.value}
                      onChange={(_, d) => field.onChange(d.checked)}
                      disabled={!plazaOcupada}
                      label="Cuadro (dirigente)"
                    />
                  )}
                />
                <Controller
                  name="enMision"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      checked={field.value}
                      onChange={(_, d) => field.onChange(d.checked)}
                      disabled={!plazaOcupada}
                      label="En misión"
                    />
                  )}
                />
                <Controller
                  name="certificadoMedico"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      checked={field.value}
                      onChange={(_, d) => field.onChange(d.checked)}
                      disabled={!plazaOcupada}
                      label="Certificado médico"
                    />
                  )}
                />
                <Controller
                  name="licenciaMaternidad"
                  control={control}
                  render={({ field }) => (
                    <Switch
                      checked={field.value}
                      onChange={(_, d) => field.onChange(d.checked)}
                      disabled={!plazaOcupada}
                      label="Licencia de maternidad"
                    />
                  )}
                />
              </div>

              <div className={styles.twoColCompact}>
                <Controller
                  name="nombre"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <span className={styles.hLabel}>{plazaOcupada ? 'Nombre *' : 'Etiqueta plaza'}</span>
                      <Input
                        size="small"
                        {...field}
                        placeholder={plazaOcupada ? 'Nombre y apellidos' : 'Vacante'}
                      />
                      {errors.nombre && <span className={styles.fieldErr}>{errors.nombre.message}</span>}
                    </div>
                  )}
                />

                <Controller
                  name="idTarjetaText"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <span className={styles.hLabel}>N.º de tarjeta</span>
                      <Input
                        size="small"
                        className="mono-num"
                        disabled={!plazaOcupada}
                        {...field}
                        placeholder={plazaOcupada ? 'Vacío = siguiente número' : 'No aplica en vacante'}
                        style={{ maxWidth: '170px' }}
                      />
                      {errors.idTarjetaText && (
                        <span className={styles.fieldErr}>{errors.idTarjetaText.message}</span>
                      )}
                      {!errors.idTarjetaText && idTarjetaOwner && (
                        <span className={styles.fieldErr} role="alert">
                          Ese número ya lo usa {idTarjetaOwner.nombre}. Elija otro.
                        </span>
                      )}
                      {!errors.idTarjetaText && !idTarjetaOwner && idTarjetaNum !== null && plazaOcupada && (
                        <span style={{ gridColumn: '2 / 3', fontSize: '11px', color: tokens.colorPaletteGreenForeground1 }}>
                          Número libre en los registros cargados.
                        </span>
                      )}
                    </div>
                  )}
                />

                <Controller
                  name="ci"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <span className={styles.hLabel}>Carné (11 dígitos)</span>
                      <Input
                        size="small"
                        maxLength={11}
                        className="mono-num"
                        disabled={!plazaOcupada}
                        {...field}
                        placeholder={plazaOcupada ? 'Puede quedar vacío' : 'Vacante sin carné'}
                        style={{ maxWidth: '180px' }}
                      />
                      {errors.ci && <span className={styles.fieldErr}>{errors.ci.message}</span>}
                    </div>
                  )}
                />

                <Controller
                  name="cargo"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <span className={styles.hLabel}>Cargo actual *</span>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <Combobox
                          size="small"
                          freeform
                          value={field.value}
                          onOptionSelect={(_, d) => d.optionValue && field.onChange(d.optionValue)}
                          onInput={(e) => field.onChange((e.target as HTMLInputElement).value)}
                          placeholder="Buscar o crear cargo"
                        >
                          {cargoOpts.map((opt) => (
                            <Option key={opt.id} value={opt.label}>
                              {opt.label}
                            </Option>
                          ))}
                        </Combobox>
                        {isAdmin &&
                          field.value.trim().length > 2 &&
                          !cargoOpts.some((c) => c.label === field.value.trim()) && (
                            <Button
                              size="small"
                              appearance="subtle"
                              icon={<AddRegular />}
                              onClick={() => onCreateCatalogOption('cargos', field.value.trim())}
                              style={{ width: 'fit-content' }}
                            >
                              Agregar "{field.value.trim()}" al catálogo
                            </Button>
                          )}
                      </div>
                      {errors.cargo && <span className={styles.fieldErr}>{errors.cargo.message}</span>}
                    </div>
                  )}
                />

                <Controller
                  name="estamento"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <span className={styles.hLabel}>Área *</span>
                      <Combobox
                        size="small"
                        value={field.value}
                        onOptionSelect={(_, d) => d.optionValue && field.onChange(d.optionValue)}
                        placeholder="Seleccionar Área real"
                      >
                        {areaOpts.map((e) => (
                          <Option key={e.id} value={e.label}>
                            {e.label}
                          </Option>
                        ))}
                      </Combobox>
                      {errors.estamento && (
                        <span className={styles.fieldErr}>{errors.estamento.message}</span>
                      )}
                    </div>
                  )}
                />

                <Controller
                  name="vinculo"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <span className={styles.hLabel}>Situación laboral *</span>
                      <Combobox
                        size="small"
                        value={field.value}
                        onOptionSelect={(_, d) => {
                          if (d.optionValue) {
                            field.onChange(d.optionValue);
                            if (d.optionValue === 'Misión') setValue('enMision', true);
                            if (d.optionValue === 'Pluriempleo' && watch('plaza') === 'Plantilla') {
                              setValue('plaza', 'Pluriempleo');
                            } else if (
                              d.optionValue === 'Plantilla' &&
                              watch('plaza') === 'Pluriempleo'
                            ) {
                              setValue('plaza', 'Plantilla');
                            }
                          }
                        }}
                      >
                        <Option value="Plantilla">Plantilla</Option>
                        <Option value="Pluriempleo">Pluriempleo</Option>
                        <Option value="Contrato Determinado">Contrato Determinado</Option>
                        <Option value="Misión">Misión</Option>
                      </Combobox>
                    </div>
                  )}
                />

                <Controller
                  name="categoria"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <span className={styles.hLabel}>Categoría *</span>
                      <Combobox
                        size="small"
                        value={field.value}
                        onOptionSelect={(_, d) => d.optionValue && field.onChange(d.optionValue)}
                        placeholder="Seleccione la categoría"
                        style={{ maxWidth: '240px' }}
                      >
                        {categoriaOpts.map((c) => (
                          <Option key={c.id} value={c.code} text={c.altName?.trim() || c.label}>
                            {c.altName?.trim() || c.label}
                          </Option>
                        ))}
                      </Combobox>
                      {errors.categoria && (
                        <span className={styles.fieldErr}>{errors.categoria.message}</span>
                      )}
                    </div>
                  )}
                />

                <Controller
                  name="grupo"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <span className={styles.hLabel}>Escala salarial *</span>
                      <Combobox
                        size="small"
                        value={field.value}
                        onOptionSelect={(_, d) => {
                          if (!d.optionValue) return;
                          field.onChange(d.optionValue);
                          const sc = scales.find((s) => s.grupo === d.optionValue);
                          if (sc) {
                            setMoneyInputs((prev) => ({
                              ...prev,
                              sal_escala: formatCubanCents(sc.salarioEscalaCents),
                            }));
                          }
                        }}
                        placeholder="Seleccione"
                        style={{ maxWidth: '210px' }}
                      >
                        {scales.map((s) => (
                          <Option key={s.grupo} value={s.grupo} text={s.grupo}>
                            {s.grupo} · {formatCubanCents(s.salarioEscalaCents, true)}
                          </Option>
                        ))}
                      </Combobox>
                      {errors.grupo && <span className={styles.fieldErr}>{errors.grupo.message}</span>}
                    </div>
                  )}
                />

                <Controller
                  name="plaza"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <span className={styles.hLabel}>Plaza *</span>
                      <Combobox
                        size="small"
                        freeform
                        disabled={!plazaOcupada}
                        value={field.value}
                        onOptionSelect={(_, d) => d.optionValue && field.onChange(d.optionValue)}
                        onInput={(e) => field.onChange((e.target as HTMLInputElement).value)}
                        placeholder="Seleccione la plaza"
                        style={{ maxWidth: '240px' }}
                      >
                        {plazaOpts.map((o) => (
                          <Option key={o.id} value={o.label}>{o.label}</Option>
                        ))}
                        {plazaOpts.length === 0 && <Option value="Plantilla">Plantilla</Option>}
                        {plazaOpts.length === 0 && <Option value="Pluriempleo">Pluriempleo</Option>}
                      </Combobox>
                      {errors.plaza && <span className={styles.fieldErr}>{errors.plaza.message}</span>}
                    </div>
                  )}
                />
              </div>

              <Text size={200} weight="semibold" className={styles.sectionTitle}>
                2 · Foto y datos de contacto
              </Text>
              <div className={styles.twoColCompact}>
                <div className={styles.hRow}>
                  <span className={styles.hLabel}>Foto</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    {photoData ? (
                      <img
                        src={photoData}
                        alt="Foto del trabajador"
                        style={{
                          width: '44px',
                          height: '44px',
                          borderRadius: '50%',
                          objectFit: 'cover',
                          border: `2px solid ${tokens.colorBrandStroke1}`,
                        }}
                      />
                    ) : (
                      <span
                        style={{
                          width: '44px',
                          height: '44px',
                          borderRadius: '50%',
                          backgroundColor: tokens.colorNeutralBackground3,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '11px',
                          color: tokens.colorNeutralForeground3,
                          border: `1px solid ${tokens.colorNeutralStroke2}`,
                        }}
                      >
                        Sin foto
                      </span>
                    )}
                    <Button
                      type="button"
                      size="small"
                      appearance="secondary"
                      disabled={!plazaOcupada}
                      onClick={() => setPhotoCropOpen(true)}
                    >
                      {photoData ? 'Cambiar / recortar foto' : 'Agregar foto'}
                    </Button>
                    {photoData && (
                      <Button
                        type="button"
                        size="small"
                        appearance="subtle"
                        disabled={!plazaOcupada}
                        onClick={() => setPhotoData(null)}
                      >
                        Quitar
                      </Button>
                    )}
                  </div>
                </div>
                {([
                  ['direccion', 'Dirección', 'Calle, número, reparto y municipio'],
                  ['movil1', 'Celular 1', 'Primer número celular'],
                  ['movil2', 'Celular 2', 'Segundo número celular (si tiene)'],
                  ['telefonoFijo', 'Teléfono fijo', 'Número fijo (si tiene)'],
                ] as const).map(([name, label, ph]) => (
                  <Controller
                    key={name}
                    name={name}
                    control={control}
                    render={({ field }) => (
                      <div className={styles.hRow}>
                        <span className={styles.hLabel}>{label}</span>
                        <Input size="small" {...field} disabled={!plazaOcupada} placeholder={ph} style={name === 'direccion' ? undefined : { maxWidth: '220px' }} />
                      </div>
                    )}
                  />
                ))}
              </div>

              <Text size={200} weight="semibold" className={styles.sectionTitle}>
                3 · Importes del salario (en pesos)
              </Text>
              <div className={styles.gridMoney}>
                {moneyColumns.map((col) => (
                  <div key={col.key} className={styles.hRow}>
                    <span className={styles.hLabel} title={col.label}>
                      {col.label}
                      {!col.visible ? ' (oculto)' : ''}
                    </span>
                    <Input
                      size="small"
                      value={moneyInputs[col.key] ?? ''}
                      onChange={(_, d) => {
                        setMoneyInputs((prev) => ({ ...prev, [col.key]: d.value }));
                        setMoneyErrors((prev) => {
                          const next = { ...prev };
                          delete next[col.key];
                          return next;
                        });
                      }}
                      placeholder="0,00"
                      className="mono-num"
                      contentAfter={
                        <span style={{ fontSize: '10.5px', color: tokens.colorNeutralForeground3 }}>
                          CUP
                        </span>
                      }
                    />
                    {moneyErrors[col.key] && (
                      <span className={styles.fieldErr}>{moneyErrors[col.key]}</span>
                    )}
                  </div>
                ))}
              </div>

              {extraColumns.length > 0 && (
                <>
                  <Text size={200} weight="semibold" className={styles.sectionTitle}>
                    Otros datos
                  </Text>
                  <div className={styles.twoColCompact}>
                    {extraColumns.map((col) => {
                      if (col.fieldType === 'boolean') {
                        return (
                          <div key={col.key} className={styles.hRow}>
                            <span className={styles.hLabel}>{col.label}</span>
                            <Switch
                              checked={Boolean(dynamicInputs[col.key])}
                              onChange={(_, d) =>
                                setDynamicInputs((prev) => ({ ...prev, [col.key]: d.checked }))
                              }
                            />
                          </div>
                        );
                      }
                      if (col.fieldType === 'long_text') {
                        return (
                          <div key={col.key} className={styles.hRow} style={{ gridColumn: '1 / -1' }}>
                            <span className={styles.hLabel}>
                              {col.label}
                              {col.required ? ' *' : ''}
                            </span>
                            <Textarea
                              size="small"
                              value={String(dynamicInputs[col.key] ?? '')}
                              onChange={(_, d) => {
                                setDynamicInputs((prev) => ({ ...prev, [col.key]: d.value }));
                                setDynamicErrors((prev) => {
                                  const next = { ...prev };
                                  delete next[col.key];
                                  return next;
                                });
                              }}
                              rows={2}
                            />
                            {dynamicErrors[col.key] && (
                              <span className={styles.fieldErr}>{dynamicErrors[col.key]}</span>
                            )}
                          </div>
                        );
                      }
                      if (col.fieldType === 'catalog') {
                        const opts = catalogs.filter(
                          (c) => c.catalogKey === col.catalogKey && c.active
                        );
                        return (
                          <div key={col.key} className={styles.hRow}>
                            <span className={styles.hLabel}>
                              {col.label}
                              {col.required ? ' *' : ''}
                            </span>
                            <Combobox
                              size="small"
                              freeform
                              value={String(dynamicInputs[col.key] ?? '')}
                              onOptionSelect={(_, d) =>
                                d.optionValue &&
                                setDynamicInputs((prev) => ({
                                  ...prev,
                                  [col.key]: d.optionValue ?? '',
                                }))
                              }
                              onInput={(e) =>
                                setDynamicInputs((prev) => ({
                                  ...prev,
                                  [col.key]: (e.target as HTMLInputElement).value,
                                }))
                              }
                            >
                              {opts.map((o) => (
                                <Option key={o.id} value={o.label}>
                                  {o.label}
                                </Option>
                              ))}
                            </Combobox>
                            {dynamicErrors[col.key] && (
                              <span className={styles.fieldErr}>{dynamicErrors[col.key]}</span>
                            )}
                          </div>
                        );
                      }
                      if (col.fieldType === 'calculated') {
                        return (
                          <div key={col.key} className={styles.hRow}>
                            <span className={styles.hLabel}>{col.label}</span>
                            <Input size="small" readOnly value={String(dynamicInputs[col.key] ?? '')} />
                          </div>
                        );
                      }
                      return (
                        <div key={col.key} className={styles.hRow}>
                          <span className={styles.hLabel}>
                            {col.label}
                            {col.required ? ' *' : ''}
                          </span>
                          <Input
                            size="small"
                            type={col.fieldType === 'date' ? 'date' : 'text'}
                            maxLength={col.fieldType === 'ci11' ? 11 : undefined}
                            className={
                              col.fieldType === 'integer' ||
                              col.fieldType === 'decimal_percent' ||
                              col.fieldType === 'ci11'
                                ? 'mono-num'
                                : undefined
                            }
                            value={String(dynamicInputs[col.key] ?? '')}
                            onChange={(_, d) => {
                              setDynamicInputs((prev) => ({ ...prev, [col.key]: d.value }));
                              setDynamicErrors((prev) => {
                                const next = { ...prev };
                                delete next[col.key];
                                return next;
                              });
                            }}
                          />
                          {dynamicErrors[col.key] && (
                            <span className={styles.fieldErr}>{dynamicErrors[col.key]}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

            </DialogContent>
            <DialogActions style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <span aria-live="polite" style={{ fontSize: '13px' }}>Total en vivo: <strong className="mono-num">{formatCubanCents(liveTotalCents, true)}</strong></span>
              <span style={{ display: 'flex', gap: '8px' }}>
              <Button appearance="secondary" onClick={onClose} disabled={saving}>
                Cancelar
              </Button>
              <Button type="submit" appearance="primary" icon={<SaveRegular />} disabled={saving}>
                {saving ? 'Guardando…' : 'Guardar registro'}
              </Button>
              </span>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
      </Dialog>
      <AvatarCropModal
        open={photoCropOpen}
        initialAvatar={photoData}
        displayName={initialWorker?.nombre || 'Trabajador'}
        onClose={() => setPhotoCropOpen(false)}
        onConfirm={(dataUrl) => {
          setPhotoData(dataUrl);
          setPhotoCropOpen(false);
        }}
      />
    </>
  );
}
