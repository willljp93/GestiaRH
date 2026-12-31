import { useEffect, useMemo, useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Badge,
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
  Tooltip,
  tokens,
} from '@fluentui/react-components';
import { AddRegular, DeleteRegular, EditRegular, SaveRegular } from '@fluentui/react-icons';
import { computePreviewRes17BonusCents } from '../api/adapter';
import {
  useDeleteWorkHistoryMutation,
  useSaveWorkHistoryMutation,
  useWorkHistorySummaryQuery,
} from '../api/hooks';
import type {
  CatalogItem,
  SalaryScale,
  SchemaColumn,
  WorkHistoryPeriod,
  WorkerRecord,
} from '../api/types';
import { formatCubanCents, isValidCi11, normalizeCi11, parseCubanMoneyToCents } from '../utils/format';
import { sexFromCi } from '../utils/ci';
import { AvatarCropModal } from './AvatarCropModal';

const useStyles = makeStyles({
  sectionTitle: {
    display: 'block',
    marginBottom: '4px',
    marginTop: '8px',
    color: tokens.colorNeutralForeground2,
  },
  twoColCompact: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))',
    gap: '5px 14px',
    marginBottom: '4px',
  },
  hRow: {
    display: 'grid',
    gridTemplateColumns: '118px minmax(0, 1fr)',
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
  topBar: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px 16px',
    flexWrap: 'wrap',
    padding: '5px 8px',
    fontSize: '12px',
    borderRadius: '6px',
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    marginBottom: '6px',
  },
  gridMoney: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
    gap: '3px 14px',
    marginBottom: '2px',
  },
  moneyGroupTitle: {
    display: 'block',
    marginTop: '6px',
    marginBottom: '3px',
    color: tokens.colorNeutralForeground3,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  moneyField: {
    display: 'grid',
    gridTemplateColumns: 'minmax(105px, 1fr) 132px',
    alignItems: 'center',
    gap: '2px 8px',
    minWidth: 0,
  },
  moneyLabel: {
    fontSize: '12px',
    fontWeight: 500,
    color: tokens.colorNeutralForeground2,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  historyCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: '7px',
    padding: '8px',
    borderRadius: '8px',
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    marginBottom: '4px',
  },
  historySummaryBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: '8px',
  },
  historyPeriodRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
    padding: '4px 8px',
    borderRadius: '6px',
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    flexWrap: 'wrap',
  },
  historyFormGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
    gap: '8px',
    alignItems: 'end',
    padding: '7px',
    borderRadius: '6px',
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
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
    categoria: z.string().min(1, 'Seleccione categoría.'),
    grupo: z.string().min(1, 'Seleccione la escala salarial.'),
    estamento: z.string().min(1, 'Seleccione Área.'),
    vinculo: z.string().trim(),
    cargo: z.string().min(2, 'Seleccione o escriba cargo.'),
    plazaOcupada: z.boolean(),
    enMision: z.boolean(),
    esCuadro: z.boolean(),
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

/** «Plantilla» ya no es una situación laboral: se trata como sin situación. */
function normalizeVinculo(value: string | null | undefined): string {
  const clean = (value ?? '').trim();
  return clean.toLowerCase() === 'plantilla' ? '' : clean;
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
  'sexo',
  'edad',
  // Columnas eliminadas del esquema: si un esquema viejo aún las trae, no se editan.
  'plaza',
  'es_cuadro',
  'en_mision',
  '__en_mision',
  '__plaza_ocupada',
  'certificado_medico',
  'licencia_maternidad',
  'total_calculado',
  'g_elec',
]);

/** Columnas que ya no se muestran ni se editan en el formulario. */
function isHiddenOtherColumn(col: SchemaColumn): boolean {
  const label = col.label.trim().toLowerCase().replace(/\s+/g, '');
  return (
    col.key === 'g_elec' ||
    label === 'g.elec' ||
    label === 'gelec' ||
    col.key === 'plaza' ||
    col.key === 'certificado_medico' ||
    col.key === 'licencia_maternidad' ||
    col.key === 'sexo'
  );
}

/** Agrupa los importes por conceptos parecidos para leerlos de un vistazo. */
const MONEY_GROUPS: { title: string; keys: string[] }[] = [
  { title: 'Salario base y antigüedad', keys: ['sal_escala', 'antiguedad'] },
  {
    title: 'Condiciones',
    keys: [
      'antig_1',
      'antig_2',
      'antig_3',
      'antig_4',
      'cond_laborables',
      'cond_especiales',
      'ptes_hosp_x',
      'c_espc',
    ],
  },
  {
    title: 'Docencia y superación',
    keys: ['maestria', 'cat_docente', 'cat_docente_b', 'cat_docente_c', 'as_doc'],
  },
  { title: 'Otros importes', keys: ['sium', 'pac_hosp', 'guayabo', 'prov_r', 'prov_s'] },
];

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
  const [editingPeriodId, setEditingPeriodId] = useState<string>('');
  const [histInicio, setHistInicio] = useState('');
  const [histFin, setHistFin] = useState('');
  const [histEntidad, setHistEntidad] = useState('');
  const [histCargo, setHistCargo] = useState('');
  const [histError, setHistError] = useState<string | null>(null);

  const moneyColumns = useMemo(
    () =>
      schema
        .filter((c) => c.fieldType === 'money' && !isHiddenOtherColumn(c))
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [schema]
  );

  const moneyGroups = useMemo(() => {
    const byKey = new Map(moneyColumns.map((c) => [c.key, c] as const));
    const used = new Set<string>();
    const groups: { title: string; columns: SchemaColumn[] }[] = [];
    for (const group of MONEY_GROUPS) {
      const columns = group.keys
        .map((key) => byKey.get(key))
        .filter((c): c is SchemaColumn => Boolean(c));
      columns.forEach((c) => used.add(c.key));
      if (columns.length > 0) groups.push({ title: group.title, columns });
    }
    const rest = moneyColumns.filter((c) => !used.has(c.key));
    if (rest.length > 0) {
      const otros = groups.find((g) => g.title === 'Otros importes');
      if (otros) otros.columns.push(...rest);
      else groups.push({ title: 'Otros importes', columns: rest });
    }
    return groups;
  }, [moneyColumns]);

  const extraColumns = useMemo(
    () =>
      schema
        .filter(
          (c) =>
            !BASE_KEYS.has(c.key) &&
            !isHiddenOtherColumn(c) &&
            c.fieldType !== 'money' &&
            // Una columna base que repite la etiqueta de un importe ya se ve
            // en Importes; una personalizada nueva se muestra siempre.
            (!c.lockedBase ||
              !schema.some(
                (m) =>
                  m.fieldType === 'money' &&
                  m.label.trim().toLowerCase() === c.label.trim().toLowerCase()
              ))
        )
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
      categoria: '',
      grupo: '',
      estamento: '',
      vinculo: '',
      cargo: '',
      plazaOcupada: true,
      enMision: false,
      esCuadro: false,
      direccion: '', movil1: '', movil2: '', telefonoFijo: '',
    },
  });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setPhotoData(initialWorker?.photoData ?? null);
    setMoneyErrors({});
    setDynamicErrors({});
    setEditingPeriodId('');
    setHistInicio('');
    setHistFin('');
    setHistEntidad('');
    setHistCargo('');
    setHistError(null);
    if (initialWorker) {
      reset({
        nombre: initialWorker.nombre,
        idTarjetaText: initialWorker.idTarjeta != null ? String(initialWorker.idTarjeta) : '',
        ci: initialWorker.ci,
        categoria: initialWorker.categoria,
        grupo: initialWorker.grupo,
        estamento: initialWorker.estamento === 'Cuadros' ? '' : initialWorker.estamento,
        vinculo: normalizeVinculo(initialWorker.vinculo),
        cargo: initialWorker.cargo,
        plazaOcupada: initialWorker.plazaOcupada,
        enMision: initialWorker.enMision,
        esCuadro: initialWorker.esCuadro,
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
        categoria: '',
        grupo: '',
        estamento: '',
        vinculo: '',
        cargo: '',
        plazaOcupada: true,
        enMision: false,
        esCuadro: false,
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
  const watchedCi = watch('ci');
  const watchedVinculo = watch('vinculo');
  const watchedCategoria = watch('categoria');
  const watchedEstamento = watch('estamento');
  const cleanWatchedCi = plazaOcupada && isValidCi11(watchedCi) ? normalizeCi11(watchedCi) : '';
  const { data: workHistorySummary } = useWorkHistorySummaryQuery(cleanWatchedCi);
  const saveWorkHistory = useSaveWorkHistoryMutation();
  const deleteWorkHistory = useDeleteWorkHistoryMutation();

  useEffect(() => {
    if (!open || !workHistorySummary || workHistorySummary.periods.length === 0) return;
    setDynamicInputs((prev) =>
      prev.antig_anios === workHistorySummary.formattedYearsMonths
        ? prev
        : { ...prev, antig_anios: workHistorySummary.formattedYearsMonths }
    );
  }, [open, workHistorySummary]);

  const idTarjetaText = watch('idTarjetaText');
  const idTarjetaNum = /^\d+$/.test(idTarjetaText.trim()) ? Number(idTarjetaText.trim()) : null;
  const idTarjetaOwner =
    plazaOcupada && idTarjetaNum !== null
      ? existingWorkers.find((w) => w.idTarjeta === idTarjetaNum && w.id !== initialWorker?.id)
      : undefined;
  const ciDupSameArea =
    cleanWatchedCi && watchedEstamento.trim()
      ? existingWorkers.find(
          (w) =>
            w.id !== initialWorker?.id &&
            w.ci.trim() !== '' &&
            normalizeCi11(w.ci) === cleanWatchedCi &&
            w.estamento.trim().toLowerCase() === watchedEstamento.trim().toLowerCase()
        )
      : undefined;
  const ciOtherArea =
    cleanWatchedCi && !ciDupSameArea
      ? existingWorkers.find(
          (w) =>
            w.id !== initialWorker?.id &&
            w.ci.trim() !== '' &&
            normalizeCi11(w.ci) === cleanWatchedCi &&
            w.estamento.trim().toLowerCase() !== watchedEstamento.trim().toLowerCase()
        )
      : undefined;
  const sexoDerivado = plazaOcupada ? sexFromCi(watchedCi.trim()) : null;
  const sexoDisplay = sexoDerivado
    ? `${sexoDerivado === 'Femenino' ? 'F' : 'M'} · ${sexoDerivado}`
    : '—';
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
  const vinculoOpts = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const defaults = [
      'Pluriempleo',
      'Contrato Determinado',
      'Misión',
      'Cert. médico',
      'Lic. maternidad',
      'Prestación Económica',
      'Prestación Social',
      'Subsidio',
      'Peritaje',
      'Licencia sin Sueldo',
    ];
    for (const c of catalogs.filter((x) => x.catalogKey === 'vinculos' && x.active)) {
      const lbl = normalizeVinculo(c.label);
      if (lbl && !seen.has(lbl.toLowerCase())) {
        seen.add(lbl.toLowerCase());
        list.push(lbl);
      }
    }
    for (const lbl of defaults) {
      if (!seen.has(lbl.toLowerCase())) {
        seen.add(lbl.toLowerCase());
        list.push(lbl);
      }
    }
    return list;
  }, [catalogs]);
  const cargoOpts = catalogs.filter((c) => c.catalogKey === 'cargos' && c.active);

  const suggestedBonusCents = useMemo(() => {
    if (!workHistorySummary || workHistorySummary.periods.length === 0) return null;
    const draft: WorkerRecord = {
      id: initialWorker?.id ?? '',
      monthId,
      rowOrder: 0,
      idTarjeta: null,
      nombre: '',
      ci: cleanWatchedCi,
      categoria: watchedCategoria,
      grupo: selectedGrupo,
      estamento: watchedEstamento,
      vinculo: normalizeVinculo(watchedVinculo),
      cargo: '',
      plazaOcupada,
      enMision: false,
      esCuadro: false,
      excelTotalCents: null,
      fields: {},
      calculatedTotalCents: 0,
      updatedAt: '',
    };
    return computePreviewRes17BonusCents(draft, workHistorySummary.totalYears);
  }, [
    workHistorySummary,
    initialWorker?.id,
    monthId,
    cleanWatchedCi,
    watchedCategoria,
    selectedGrupo,
    watchedEstamento,
    watchedVinculo,
    plazaOcupada,
  ]);

  const manualAntigParsed = parseCubanMoneyToCents((moneyInputs.antiguedad ?? '').trim() || '0');
  const manualAntigCents = manualAntigParsed.ok ? manualAntigParsed.cents : 0;
  const hasAntigDiff =
    suggestedBonusCents !== null && manualAntigParsed.ok && suggestedBonusCents !== manualAntigCents;

  const handleSavePeriod = async () => {
    setHistError(null);
    if (!cleanWatchedCi) {
      setHistError('Ingrese un carné de 11 dígitos antes de registrar períodos.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(histInicio.trim())) {
      setHistError('Seleccione una fecha de inicio válida.');
      return;
    }
    const cleanFin = histFin.trim() || null;
    if (cleanFin) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanFin)) {
        setHistError('La fecha de fin debe tener un formato válido.');
        return;
      }
      if (cleanFin < histInicio.trim()) {
        setHistError('La fecha de fin no puede ser anterior a la fecha de inicio.');
        return;
      }
    }
    // Sin campo Entidad/centro en pantalla: se conserva el valor ya guardado
    // al editar un período y se envía vacío en los períodos nuevos.
    const payload: WorkHistoryPeriod = {
      id: editingPeriodId,
      ci: cleanWatchedCi,
      fechaInicio: histInicio.trim(),
      fechaFin: cleanFin,
      entidad: histEntidad.trim(),
      cargo: histCargo.trim(),
    };
    try {
      const summary = await saveWorkHistory.mutateAsync(payload);
      setDynamicInputs((prev) => ({ ...prev, antig_anios: summary.formattedYearsMonths }));
      setEditingPeriodId('');
      setHistInicio('');
      setHistFin('');
      setHistEntidad('');
      setHistCargo('');
    } catch (err) {
      setHistError(err instanceof Error ? err.message : 'No se pudo guardar el período laboral.');
    }
  };

  const onSubmit = async (vals: WorkerFormValues) => {
    setFormError(null);
    const cleanCi = vals.plazaOcupada && vals.ci.trim() ? normalizeCi11(vals.ci) : '';
    const parsedCardId =
      vals.plazaOcupada && vals.idTarjetaText.trim()
        ? Number.parseInt(vals.idTarjetaText.trim(), 10)
        : null;

    if (cleanCi) {
      // El mismo carné en otra área es pluriempleo y se permite; en la misma
      // área sería la misma persona registrada dos veces.
      const dup = existingWorkers.find(
        (w) =>
          w.ci.trim() !== '' &&
          normalizeCi11(w.ci) === cleanCi &&
          w.estamento.trim().toLowerCase() === vals.estamento.trim().toLowerCase() &&
          w.id !== initialWorker?.id
      );
      if (dup) {
        setFormError(
          `Ya existe una persona con el carné ${cleanCi} en el área «${vals.estamento}» (${dup.nombre}). Si trabaja también en otra área (pluriempleo), regístrela en esa otra área.`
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
        else {
          const parsedInt = Number.parseInt(raw, 10);
          if (col.key === 'vac_acumuladas' && parsedInt < 0) {
            nextDynErrors[col.key] = 'Debe ser un entero mayor o igual que 0.';
          } else {
            nextFields[col.key] = parsedInt;
          }
        }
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

    // Sexo se deriva del carné (F/M) y no se edita a mano; las columnas
    // eliminadas no vuelven a guardarse aunque el registro viejo las traiga.
    const sexo = cleanCi ? sexFromCi(cleanCi) : null;
    nextFields.sexo = sexo ? (sexo === 'Femenino' ? 'F' : 'M') : null;
    delete nextFields.plaza;
    delete nextFields.certificado_medico;
    delete nextFields.licencia_maternidad;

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
        categoria: vals.categoria,
        grupo: vals.grupo,
        estamento: vals.estamento,
        vinculo: normalizeVinculo(vals.vinculo),
        cargo: vals.cargo,
        plazaOcupada: vals.plazaOcupada,
        enMision: vals.plazaOcupada && (vals.enMision || vals.vinculo === 'Misión'),
        esCuadro: vals.plazaOcupada && vals.esCuadro,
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
        <DialogSurface style={{ maxWidth: '980px', width: '94vw' }}>
        <form onSubmit={handleSubmit(onSubmit)}>
          <DialogBody>
            <DialogTitle>{initialWorker ? 'Editar trabajador' : 'Nuevo trabajador'}</DialogTitle>
            <DialogContent style={{ overflowX: 'hidden', maxHeight: '80vh' }}>
              {formError && (
                <MessageBar intent="error" style={{ marginBottom: '10px' }}>
                  <MessageBarBody>{formError}</MessageBarBody>
                </MessageBar>
              )}

              <Text size={300} weight="semibold" className={styles.sectionTitle}>1 · Persona</Text>
              <div className={styles.topBar}>
                {photoData ? (
                  <img
                    src={photoData}
                    alt="Foto del trabajador"
                    style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: '50%',
                      objectFit: 'cover',
                      border: `2px solid ${tokens.colorBrandStroke1}`,
                    }}
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: '50%',
                      backgroundColor: tokens.colorNeutralBackground3,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '10px',
                      color: tokens.colorNeutralForeground3,
                      border: `1px solid ${tokens.colorNeutralStroke2}`,
                    }}
                  >
                    Sin foto
                  </span>
                )}
                <span style={{ display: 'inline-flex', gap: '2px', alignItems: 'center' }}>
                  <Button
                    type="button"
                    size="small"
                    appearance="secondary"
                    disabled={!plazaOcupada}
                    onClick={() => setPhotoCropOpen(true)}
                  >
                    {photoData ? 'Cambiar foto' : 'Agregar foto'}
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
                </span>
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
                      label="Dirigente / cuadro"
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
                      <label className={styles.hLabel} htmlFor="wm-nombre">{plazaOcupada ? 'Nombre *' : 'Etiqueta de la vacante'}</label>
                      <Input
                        id="wm-nombre"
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
                      <label className={styles.hLabel} htmlFor="wm-tarjeta">N.º de tarjeta</label>
                      <Input
                        id="wm-tarjeta"
                        size="small"
                        className="mono-num"
                        inputMode="numeric"
                        disabled={!plazaOcupada}
                        {...field}
                        placeholder={plazaOcupada ? 'Vacío = siguiente' : 'No aplica'}
                        style={{ maxWidth: '150px' }}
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
                      <label className={styles.hLabel} htmlFor="wm-ci">Carné (11 dígitos)</label>
                      <Input
                        id="wm-ci"
                        size="small"
                        maxLength={11}
                        className="mono-num"
                        inputMode="numeric"
                        disabled={!plazaOcupada}
                        {...field}
                        placeholder={plazaOcupada ? 'Puede quedar vacío' : 'Vacante sin carné'}
                        style={{ maxWidth: '175px' }}
                      />
                      {errors.ci && <span className={styles.fieldErr}>{errors.ci.message}</span>}
                      {!errors.ci && ciDupSameArea && (
                        <span className={styles.fieldErr} role="alert">
                          Ese carné ya está en esta área ({ciDupSameArea.nombre}). En otra área sí se permite (pluriempleo).
                        </span>
                      )}
                      {!errors.ci && !ciDupSameArea && ciOtherArea && (
                        <span style={{ gridColumn: '2 / 3', fontSize: '11px', color: tokens.colorNeutralForeground3 }}>
                          Ese carné ya está en el área «{ciOtherArea.estamento}»: quedará como pluriempleo.
                        </span>
                      )}
                    </div>
                  )}
                />

                <div className={styles.hRow}>
                  <label className={styles.hLabel} htmlFor="wm-sexo">Sexo</label>
                  <Input
                    id="wm-sexo"
                    size="small"
                    readOnly
                    value={sexoDisplay}
                    title="Se calcula desde el carné de identidad"
                    aria-label="Sexo, calculado desde el carné"
                    style={{ maxWidth: '150px' }}
                  />
                </div>

                <Controller
                  name="cargo"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <label className={styles.hLabel} htmlFor="wm-cargo">Cargo actual *</label>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <Combobox
                          id="wm-cargo"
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
                      <label className={styles.hLabel} htmlFor="wm-area">Área *</label>
                      <Combobox
                        id="wm-area"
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
                      <label className={styles.hLabel} htmlFor="wm-vinculo">Situación laboral</label>
                      <Combobox
                        id="wm-vinculo"
                        size="small"
                        value={field.value || 'Sin situación'}
                        placeholder="Sin situación"
                        style={{ maxWidth: '240px' }}
                        onOptionSelect={(_, d) => {
                          if (d.optionValue === undefined) return;
                          const next = d.optionValue === '__sin_situacion__' ? '' : d.optionValue;
                          field.onChange(next);
                          setValue('enMision', next === 'Misión');
                        }}
                      >
                        <Option value="__sin_situacion__" text="Sin situación">
                          Sin situación
                        </Option>
                        {vinculoOpts.map((v) => (
                          <Option key={v} value={v}>
                            {v}
                          </Option>
                        ))}
                      </Combobox>
                    </div>
                  )}
                />

                <Controller
                  name="categoria"
                  control={control}
                  render={({ field }) => (
                    <div className={styles.hRow}>
                      <label className={styles.hLabel} htmlFor="wm-categoria">Categoría *</label>
                      <Combobox
                        id="wm-categoria"
                        size="small"
                        value={field.value}
                        onOptionSelect={(_, d) => d.optionValue && field.onChange(d.optionValue)}
                        placeholder="Seleccione"
                        style={{ maxWidth: '210px' }}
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
                      <label className={styles.hLabel} htmlFor="wm-grupo">Escala salarial *</label>
                      <Combobox
                        id="wm-grupo"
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
                        style={{ maxWidth: '200px' }}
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

              </div>

              <Text size={200} weight="semibold" className={styles.sectionTitle}>
                2 · Contacto
              </Text>
              <div className={styles.twoColCompact}>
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
                        <label className={styles.hLabel} htmlFor={`wm-${name}`}>{label}</label>
                        <Input id={`wm-${name}`} size="small" {...field} disabled={!plazaOcupada} placeholder={ph} style={name === 'direccion' ? undefined : { maxWidth: '200px' }} />
                      </div>
                    )}
                  />
                ))}
              </div>

              <Text size={200} weight="semibold" className={styles.sectionTitle}>
                3 · Importes (en pesos)
              </Text>
              {moneyGroups.map((group) => (
                <div key={group.title}>
                  <Text size={100} weight="semibold" className={styles.moneyGroupTitle}>
                    {group.title}
                  </Text>
                  <div className={styles.gridMoney}>
                    {group.columns.map((col) => (
                      <div key={col.key} className={styles.moneyField}>
                        <label className={styles.moneyLabel} htmlFor={`wm-money-${col.key}`} title={col.label}>
                          {col.label}
                          {!col.visible ? ' (oculto)' : ''}
                        </label>
                        <Input
                          id={`wm-money-${col.key}`}
                          size="small"
                          inputMode="decimal"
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
                          style={{ width: '100%' }}
                          contentAfter={
                            <span style={{ fontSize: '10.5px', color: tokens.colorNeutralForeground3 }}>
                              CUP
                            </span>
                          }
                        />
                        {moneyErrors[col.key] && (
                          <span style={{ gridColumn: '2 / 3', fontSize: '11px', color: tokens.colorPaletteRedForeground1 }}>
                            {moneyErrors[col.key]}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              <Text size={200} weight="semibold" className={styles.sectionTitle}>
                4 · Historial laboral
              </Text>
              <div className={styles.historyCard}>
                {!cleanWatchedCi ? (
                  <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                    Ingrese un carné de identidad válido de 11 dígitos para consultar o registrar períodos laborales y calcular los años y meses acumulados.
                  </Text>
                ) : (
                  <>
                    <div className={styles.historySummaryBar}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <Text size={200} weight="semibold">
                          Total acumulado:
                        </Text>
                        <Tooltip
                          content={workHistorySummary?.tooltip ?? 'Sin períodos laborales registrados'}
                          relationship="description"
                        >
                          <Badge appearance="tint" color="brand" className="mono-num">
                            {workHistorySummary?.formattedYearsMonths ?? '0.00'} (años.meses)
                          </Badge>
                        </Tooltip>
                        {suggestedBonusCents !== null && (
                          <Badge appearance="tint" color={hasAntigDiff ? 'warning' : 'success'}>
                            Bonificación calculada: {formatCubanCents(suggestedBonusCents, true)}
                          </Badge>
                        )}
                      </div>

                      {hasAntigDiff && suggestedBonusCents !== null && (
                        <Button
                          type="button"
                          size="small"
                          appearance="outline"
                          onClick={() =>
                            setMoneyInputs((prev) => ({
                              ...prev,
                              antiguedad:
                                suggestedBonusCents === 0 ? '' : formatCubanCents(suggestedBonusCents),
                            }))
                          }
                        >
                          Aplicar cálculo sugerido
                        </Button>
                      )}
                    </div>

                    {hasAntigDiff && (
                      <MessageBar intent="warning">
                        <MessageBarBody>
                          El monto ingresado en Antigüedad difiere de la bonificación calculada para este cargo y vínculo. Se conservará su valor manual al guardar y la diferencia quedará señalada en Auditoría.
                        </MessageBarBody>
                      </MessageBar>
                    )}

                    {histError && (
                      <MessageBar intent="error">
                        <MessageBarBody>{histError}</MessageBarBody>
                      </MessageBar>
                    )}

                    <div className={styles.historyFormGrid}>
                      <div>
                        <label htmlFor="wm-hist-inicio" style={{ display: 'block', marginBottom: '3px', fontSize: '12px' }}>
                          Fecha de inicio *
                        </label>
                        <Input
                          id="wm-hist-inicio"
                          size="small"
                          type="date"
                          value={histInicio}
                          onChange={(_, d) => setHistInicio(d.value)}
                          style={{ width: '100%' }}
                        />
                      </div>
                      <div>
                        <label htmlFor="wm-hist-fin" style={{ display: 'block', marginBottom: '3px', fontSize: '12px' }}>
                          Fecha de fin (vacío si continúa)
                        </label>
                        <Input
                          id="wm-hist-fin"
                          size="small"
                          type="date"
                          value={histFin}
                          onChange={(_, d) => setHistFin(d.value)}
                          style={{ width: '100%' }}
                        />
                      </div>
                      <div>
                        <label htmlFor="wm-hist-cargo" style={{ display: 'block', marginBottom: '3px', fontSize: '12px' }}>
                          Cargo (opcional)
                        </label>
                        <Input
                          id="wm-hist-cargo"
                          size="small"
                          value={histCargo}
                          onChange={(_, d) => setHistCargo(d.value)}
                          placeholder="Opcional"
                          style={{ width: '100%' }}
                        />
                      </div>
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <Button
                          type="button"
                          size="small"
                          appearance="secondary"
                          icon={<AddRegular />}
                          disabled={saveWorkHistory.isPending}
                          onClick={handleSavePeriod}
                        >
                          {editingPeriodId ? 'Actualizar' : 'Añadir'}
                        </Button>
                        {editingPeriodId && (
                          <Button
                            type="button"
                            size="small"
                            appearance="subtle"
                            onClick={() => {
                              setEditingPeriodId('');
                              setHistInicio('');
                              setHistFin('');
                              setHistEntidad('');
                              setHistCargo('');
                              setHistError(null);
                            }}
                          >
                            Cancelar
                          </Button>
                        )}
                      </div>
                    </div>

                    {(workHistorySummary?.periods.length ?? 0) > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        {workHistorySummary!.periods.map((p) => (
                          <div key={p.id} className={styles.historyPeriodRow}>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <Text size={200} weight="semibold" className="mono-num" style={{ display: 'block' }}>
                                {p.fechaInicio} → {p.fechaFin ? p.fechaFin : 'Continúa actualmente'}
                              </Text>
                              {p.cargo && (
                                <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                                  {p.cargo}
                                </Text>
                              )}
                            </div>
                            <div style={{ display: 'flex', gap: '4px' }}>
                              <Button
                                type="button"
                                size="small"
                                appearance="subtle"
                                icon={<EditRegular />}
                                aria-label={`Editar período desde ${p.fechaInicio}`}
                                onClick={() => {
                                  setEditingPeriodId(p.id);
                                  setHistInicio(p.fechaInicio);
                                  setHistFin(p.fechaFin ?? '');
                                  setHistEntidad(p.entidad);
                                  setHistCargo(p.cargo);
                                  setHistError(null);
                                }}
                              />
                              <Button
                                type="button"
                                size="small"
                                appearance="subtle"
                                icon={<DeleteRegular />}
                                aria-label={`Eliminar período desde ${p.fechaInicio}`}
                                onClick={async () => {
                                  try {
                                    const res = await deleteWorkHistory.mutateAsync({
                                      id: p.id,
                                      ci: cleanWatchedCi,
                                    });
                                    setDynamicInputs((prev) => ({
                                      ...prev,
                                      antig_anios: res.formattedYearsMonths,
                                    }));
                                  } catch (err) {
                                    setHistError(
                                      err instanceof Error
                                        ? err.message
                                        : 'No se pudo eliminar el período.'
                                    );
                                  }
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                  </>
                )}
              </div>

              {extraColumns.length > 0 && (
                <>
                  <Text size={200} weight="semibold" className={styles.sectionTitle}>
                    5 · Otros datos
                  </Text>
                  <div className={styles.twoColCompact}>
                    {extraColumns.map((col) => {
                      if (col.fieldType === 'boolean') {
                        return (
                          <div key={col.key}>
                            <Switch
                              label={col.label}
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
                            <label className={styles.hLabel} htmlFor={`wm-extra-${col.key}`}>
                              {col.label}
                              {col.required ? ' *' : ''}
                            </label>
                            <Textarea
                              id={`wm-extra-${col.key}`}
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
                            <label className={styles.hLabel} htmlFor={`wm-extra-${col.key}`}>
                              {col.label}
                              {col.required ? ' *' : ''}
                            </label>
                            <Combobox
                              id={`wm-extra-${col.key}`}
                              size="small"
                              freeform
                              style={{ maxWidth: '240px' }}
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
                            <label className={styles.hLabel} htmlFor={`wm-extra-${col.key}`}>{col.label}</label>
                            <Input id={`wm-extra-${col.key}`} size="small" readOnly value={String(dynamicInputs[col.key] ?? '')} style={{ maxWidth: '200px' }} />
                          </div>
                        );
                      }
                      if (col.key === 'antig_anios') {
                        const hasHistory = Boolean(
                          workHistorySummary && workHistorySummary.periods.length > 0
                        );
                        return (
                          <div key={col.key} className={styles.hRow}>
                            <label className={styles.hLabel} htmlFor={`wm-extra-${col.key}`}>{col.label}</label>
                            <Tooltip
                              content={
                                workHistorySummary?.tooltip ??
                                'Formato años.meses (se calcula automáticamente al agregar historial laboral)'
                              }
                              relationship="description"
                            >
                              <Input
                                id={`wm-extra-${col.key}`}
                                size="small"
                                readOnly={hasHistory}
                                className="mono-num"
                                style={{ maxWidth: '150px' }}
                                placeholder="0.00"
                                value={
                                  hasHistory
                                    ? workHistorySummary!.formattedYearsMonths
                                    : String(dynamicInputs[col.key] ?? '')
                                }
                                onChange={(_, d) => {
                                  if (hasHistory) return;
                                  setDynamicInputs((prev) => ({ ...prev, [col.key]: d.value }));
                                }}
                              />
                            </Tooltip>
                          </div>
                        );
                      }
                      return (
                        <div key={col.key} className={styles.hRow}>
                          <label className={styles.hLabel} htmlFor={`wm-extra-${col.key}`}>
                            {col.label}
                            {col.required ? ' *' : ''}
                          </label>
                          <Input
                            id={`wm-extra-${col.key}`}
                            size="small"
                            type={col.fieldType === 'date' ? 'date' : 'text'}
                            inputMode={
                              col.fieldType === 'integer'
                                ? 'numeric'
                                : col.fieldType === 'decimal_percent'
                                  ? 'decimal'
                                  : undefined
                            }
                            style={
                              col.fieldType === 'text'
                                ? undefined
                                : { maxWidth: col.fieldType === 'date' ? '180px' : '160px' }
                            }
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
