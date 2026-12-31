import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Divider,
  Dropdown,
  Field,
  Input,
  makeStyles,
  Option,
  Slider,
  Switch,
  Text,
  tokens,
} from '@fluentui/react-components';
import {
  CameraRegular,
  CheckmarkRegular,
  ColorRegular,
  KeyRegular,
  PersonRegular,
  ShieldCheckmarkRegular,
} from '@fluentui/react-icons';
import { AvatarCropModal } from '../components/AvatarCropModal';
import { dataAdapter, IS_TAURI_RUNTIME } from '../api/adapter';
import {
  qk,
  useSaveSystemUiSettingsMutation,
  useSystemUiSettingsQuery,
} from '../api/hooks';
import type { SystemUiSettings } from '../api/types';
import {
  DEFAULT_TABLE_STYLE,
  useAppStore,
  type DashboardColorPreset,
  type WindowMaterial,
} from '../store/useAppStore';
import {
  ACCENT_LABELS,
  resolveAccentSwatch,
  type AccentPreset,
  type ThemeMode,
} from '../theme/fluentTheme';

const useStyles = makeStyles({
  page: {
    flex: 1,
    height: '100%',
    minHeight: 0,
    overflowY: 'auto',
    paddingRight: '8px',
    paddingBottom: '24px',
    boxSizing: 'border-box',
  },
  stack: {
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
  },
  gridTwo: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
    gap: '14px',
    alignItems: 'start',
  },
  card: {
    padding: '16px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  swatches: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
    gap: '6px',
  },
  previewShell: {
    padding: '12px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground2,
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  miniRow: {
    display: 'grid',
    gridTemplateColumns: '36px 1fr 78px',
    gap: '8px',
    padding: '5px 8px',
    borderRadius: '4px',
    fontSize: '12px',
    alignItems: 'center',
  },
});

interface SettingsPageProps {
  onOpenPasswordDialog: () => void;
}

const TIMEOUT_OPTIONS = [
  { value: '0', label: 'Manual (no cerrar automáticamente)' },
  { value: '4000', label: '4 segundos' },
  { value: '5000', label: '5 segundos' },
  { value: '8000', label: '8 segundos' },
  { value: '15000', label: '15 segundos' },
];

const DASHBOARD_PALETTE_OPTIONS: Array<{ value: DashboardColorPreset; label: string }> = [
  { value: 'accent', label: 'Seguir color de acento' },
  { value: 'clinical', label: 'Clínico' },
  { value: 'ocean', label: 'Océano Windows' },
  { value: 'contrast', label: 'Alto contraste' },
];

const TABLE_BG_PRESETS: Array<{ value: string; label: string; swatch?: string }> = [
  { value: '', label: 'Automático del sistema' },
  { value: '#0e7490', label: 'Verde azulado institucional', swatch: '#0e7490' },
  { value: '#0f6cbd', label: 'Azul clásico', swatch: '#0f6cbd' },
  { value: '#1e3a5f', label: 'Azul marino profundo', swatch: '#1e3a5f' },
  { value: '#166534', label: 'Verde clínico', swatch: '#166534' },
  { value: '#334155', label: 'Pizarra neutra', swatch: '#334155' },
  { value: '#1f2937', label: 'Carbón oscuro', swatch: '#1f2937' },
  { value: '#e8eef2', label: 'Gris hielo suave', swatch: '#e8eef2' },
  { value: '#eef2f5', label: 'Niebla clara', swatch: '#eef2f5' },
];

function previewContrastColor(hex: string): string | undefined {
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

export function SettingsPage({ onOpenPasswordDialog }: SettingsPageProps) {
  const styles = useStyles();
  const qc = useQueryClient();
  const {
    sessionUser,
    themeMode,
    setThemeMode,
    accentPreset,
    setAccentPreset,
    windowMaterial,
    setWindowMaterial,
    materialIntensity,
    setMaterialIntensity,
    zebraRows,
    setZebraRows,
    notificationTimeoutMs,
    setNotificationTimeoutMs,
    dashboardColorPreset,
    setDashboardColorPreset,
    tableStyle: tableStyleRaw,
    setTableStyle,
    pushBanner,
  } = useAppStore();

  const isAdmin = sessionUser?.role === 'admin';
  const [avatarOpen, setAvatarOpen] = useState(false);

  const { data: sysSettings } = useSystemUiSettingsQuery();
  const saveSystemSettings = useSaveSystemUiSettingsMutation();
  const [sysDraft, setSysDraft] = useState<SystemUiSettings>({
    loginPickerEnabled: true,
    showAvatarsInLogin: true,
    institutionName: 'Gestión Integral de Recursos Humanos',
  });

  useEffect(() => {
    if (sysSettings) setSysDraft(sysSettings);
  }, [sysSettings]);

  const systemReducedTransparency =
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-transparency: reduce)').matches
      : false;
  const accentHex = resolveAccentSwatch(accentPreset);
  const tableStyle = tableStyleRaw ?? DEFAULT_TABLE_STYLE;

  return (
    <div className={styles.page}>
      <div className={styles.stack}>
      <div className={styles.stack} style={{ gap: '12px' }}>
        {/* 1. Configuración institucional, inicio de sesión y tarjetas */}
        <Card className={styles.card} style={{ padding: '16px', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheckmarkRegular fontSize={20} style={{ color: tokens.colorBrandForeground1 }} />
            <Text size={400} weight="semibold">
              Configuración institucional, inicio de sesión y tarjetas
            </Text>
          </div>

          {isAdmin ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px', alignItems: 'end' }}>
                <Field label="Nombre visible de la institución">
                  <Input
                    value={sysDraft.institutionName}
                    onChange={(_, d) => setSysDraft((s) => ({ ...s, institutionName: d.value }))}
                  />
                </Field>
                <Field label="Estilo de pantalla de inicio de sesión">
                  <Dropdown
                    value={
                      sysDraft.loginPickerEnabled
                        ? 'Inicio estilo Windows (tarjetas de perfiles)'
                        : 'Inicio clásico (usuario y contraseña)'
                    }
                    selectedOptions={[sysDraft.loginPickerEnabled ? 'windows' : 'classic']}
                    onOptionSelect={(_, d) =>
                      d.optionValue &&
                      setSysDraft((s) => ({
                        ...s,
                        loginPickerEnabled: d.optionValue === 'windows',
                      }))
                    }
                  >
                    <Option value="classic">Inicio clásico (usuario y contraseña)</Option>
                    <Option value="windows">Inicio estilo Windows (tarjetas de perfiles)</Option>
                  </Dropdown>
                </Field>
                <Switch
                  checked={sysDraft.showAvatarsInLogin}
                  disabled={!sysDraft.loginPickerEnabled}
                  label="Mostrar fotos circulares al iniciar sesión"
                  onChange={(_, d) =>
                    setSysDraft((s) => ({ ...s, showAvatarsInLogin: d.checked }))
                  }
                />
              </div>

              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                <Button
                  appearance="primary"
                  size="small"
                  icon={<CheckmarkRegular />}
                  disabled={saveSystemSettings.isPending}
                  onClick={async () => {
                    try {
                      await saveSystemSettings.mutateAsync(sysDraft);
                      pushBanner({
                        intent: 'success',
                        title: 'Configuración institucional guardada',
                        body: 'Los ajustes de acceso e institución se aplicaron correctamente.',
                      });
                    } catch (err) {
                      pushBanner({
                        intent: 'error',
                        title: 'Error guardando ajustes',
                        body: err instanceof Error ? err.message : 'No se pudieron guardar los ajustes.',
                      });
                    }
                  }}
                >
                  Guardar configuración de acceso
                </Button>
              </div>
            </>
          ) : (
            <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
              Institución activa: <strong>{sysDraft.institutionName}</strong>. Solo el administrador puede cambiar el nombre del centro o el estilo de acceso.
            </Text>
          )}
        </Card>

        {/* 2. Apariencia y notificaciones */}
        <Card className={styles.card} style={{ padding: '16px', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ColorRegular fontSize={20} style={{ color: tokens.colorBrandForeground1 }} />
            <Text size={400} weight="semibold">
              Apariencia y notificaciones
            </Text>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
            <Field label="Tema visual">
              <Dropdown
                size="small"
                value={themeMode === 'system' ? 'Sistema' : themeMode === 'light' ? 'Claro' : 'Oscuro'}
                selectedOptions={[themeMode]}
                onOptionSelect={(_, d) => d.optionValue && setThemeMode(d.optionValue as ThemeMode)}
              >
                <Option value="system">Sistema</Option>
                <Option value="light">Claro</Option>
                <Option value="dark">Oscuro</Option>
              </Dropdown>
            </Field>

            <Field label="Cierre de avisos">
              <Dropdown
                size="small"
                value={
                  TIMEOUT_OPTIONS.find((o) => Number(o.value) === notificationTimeoutMs)?.label ??
                  '5 segundos'
                }
                selectedOptions={[String(notificationTimeoutMs)]}
                onOptionSelect={(_, d) =>
                  d.optionValue !== undefined && setNotificationTimeoutMs(Number(d.optionValue))
                }
              >
                {TIMEOUT_OPTIONS.map((opt) => (
                  <Option key={opt.value} value={opt.value}>
                    {opt.label}
                  </Option>
                ))}
              </Dropdown>
            </Field>

            <Field label="Paleta de colores del Resumen">
              <Dropdown
                size="small"
                value={
                  DASHBOARD_PALETTE_OPTIONS.find((o) => o.value === dashboardColorPreset)?.label ??
                  'Seguir color de acento'
                }
                selectedOptions={[dashboardColorPreset]}
                onOptionSelect={(_, d) =>
                  d.optionValue && setDashboardColorPreset(d.optionValue as DashboardColorPreset)
                }
              >
                {DASHBOARD_PALETTE_OPTIONS.map((o) => (
                  <Option key={o.value} value={o.value}>
                    {o.label}
                  </Option>
                ))}
              </Dropdown>
            </Field>
          </div>

          <Field label="Color principal">
            <div className={styles.swatches}>
              {(Object.keys(ACCENT_LABELS) as AccentPreset[]).map((preset) => (
                <Button
                  key={preset}
                  size="small"
                  appearance={accentPreset === preset ? 'primary' : 'outline'}
                  onClick={() => setAccentPreset(preset)}
                >
                  <span
                    style={{
                      width: '10px',
                      height: '10px',
                      borderRadius: '50%',
                      backgroundColor: ACCENT_LABELS[preset].swatch,
                      display: 'inline-block',
                      marginRight: '6px',
                      border: '1px solid rgba(255,255,255,0.4)',
                    }}
                  />
                  {ACCENT_LABELS[preset].label}
                </Button>
              ))}
            </div>
          </Field>

          <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
            <Switch
              checked={zebraRows}
              label="Filas alternadas"
              onChange={(_, d) => setZebraRows(d.checked)}
            />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', alignItems: 'center' }}>
            <Field label="Material del fondo y los menús">
              <Dropdown size="small" disabled={systemReducedTransparency} aria-label="Material del fondo y los menús"
                value={{ mica: 'Cristal suave (recomendado)', acrilico: 'Cristal marcado', desenfoque: 'Desenfocado', solido: 'Sólido' }[windowMaterial ?? 'mica']}
                selectedOptions={[windowMaterial ?? 'mica']}
                onOptionSelect={(_, d) => d.optionValue && setWindowMaterial(d.optionValue as WindowMaterial)}>
                <Option value="mica">Cristal suave (recomendado)</Option>
                <Option value="acrilico">Cristal marcado</Option>
                <Option value="desenfoque">Desenfocado</Option>
                <Option value="solido">Sólido</Option>
              </Dropdown>
            </Field>
            <Field label={`Intensidad del cristal (${materialIntensity ?? 60}%)`}>
              <Slider size="small" min={0} max={100} step={1} disabled={systemReducedTransparency || windowMaterial === 'solido'}
                aria-label="Intensidad del cristal" value={materialIntensity ?? 60}
                onChange={(_, d) => setMaterialIntensity(d.value)} />
            </Field>
          </div>
          <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
            {systemReducedTransparency
              ? 'Windows tiene activado «reducir transparencias», así que se usa fondo sólido aunque elija cristal aquí. Para ver el cristal, desactive esa opción en Windows.'
              : 'El cristal se aplica al fondo, la barra lateral, la barra superior y los menús desplegables. Con intensidad baja casi no se nota; con intensidad alta se ve muy transparente. Si Windows tiene las transparencias desactivadas, se usa fondo sólido y se le avisa.'}
          </Text>

          <Divider />
          <Text size={200} weight="semibold" style={{ color: tokens.colorNeutralForeground3 }}>
            Encabezado y pie de las tablas
          </Text>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', alignItems: 'center' }}>
            <Field label="Fondo del encabezado">
              <Dropdown
                size="small"
                aria-label="Fondo del encabezado"
                value={
                  TABLE_BG_PRESETS.find(
                    (p) => p.value.toLowerCase() === (tableStyle.headerBackground || '').toLowerCase()
                  )?.label ?? 'Automático del sistema'
                }
                selectedOptions={[tableStyle.headerBackground || '']}
                onOptionSelect={(_, d) =>
                  d.optionValue !== undefined &&
                  setTableStyle({ headerBackground: d.optionValue })
                }
              >
                {TABLE_BG_PRESETS.map((preset) => (
                  <Option key={`hdr-${preset.value || 'auto'}`} value={preset.value} text={preset.label}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                      <span
                        style={{
                          width: '12px',
                          height: '12px',
                          borderRadius: '3px',
                          backgroundColor: preset.swatch ?? accentHex,
                          border: `1px solid ${tokens.colorNeutralStroke1}`,
                          display: 'inline-block',
                          flexShrink: 0,
                        }}
                      />
                      <span>{preset.label}</span>
                    </span>
                  </Option>
                ))}
              </Dropdown>
            </Field>
            <Field label={`Texto del encabezado (tamaño ${tableStyle.headerFontSize})`}>
              <Slider
                size="small"
                min={11}
                max={18}
                step={1}
                aria-label="Tamaño de texto del encabezado"
                value={tableStyle.headerFontSize}
                onChange={(_, d) => setTableStyle({ headerFontSize: d.value })}
              />
            </Field>
            <Field label="Fondo del pie">
              <Dropdown
                size="small"
                aria-label="Fondo del pie"
                value={
                  TABLE_BG_PRESETS.find(
                    (p) => p.value.toLowerCase() === (tableStyle.footerBackground || '').toLowerCase()
                  )?.label ?? 'Automático del sistema'
                }
                selectedOptions={[tableStyle.footerBackground || '']}
                onOptionSelect={(_, d) =>
                  d.optionValue !== undefined &&
                  setTableStyle({ footerBackground: d.optionValue })
                }
              >
                {TABLE_BG_PRESETS.map((preset) => (
                  <Option key={`ftr-${preset.value || 'auto'}`} value={preset.value} text={preset.label}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                      <span
                        style={{
                          width: '12px',
                          height: '12px',
                          borderRadius: '3px',
                          backgroundColor: preset.swatch ?? tokens.colorNeutralBackground2,
                          border: `1px solid ${tokens.colorNeutralStroke1}`,
                          display: 'inline-block',
                          flexShrink: 0,
                        }}
                      />
                      <span>{preset.label}</span>
                    </span>
                  </Option>
                ))}
              </Dropdown>
            </Field>
            <Field label={`Texto del pie (tamaño ${tableStyle.footerFontSize})`}>
              <Slider
                size="small"
                min={11}
                max={18}
                step={1}
                aria-label="Tamaño de texto del pie"
                value={tableStyle.footerFontSize}
                onChange={(_, d) => setTableStyle({ footerFontSize: d.value })}
              />
            </Field>
          </div>
          <div style={{ display: 'flex', gap: '12px 20px', flexWrap: 'wrap' }}>
            <Switch checked={tableStyle.headerBold} label="Encabezado en negrita" onChange={(_, d) => setTableStyle({ headerBold: d.checked })} />
            <Switch checked={tableStyle.headerItalic} label="Encabezado en cursiva" onChange={(_, d) => setTableStyle({ headerItalic: d.checked })} />
            <Switch checked={tableStyle.footerBold} label="Pie en negrita" onChange={(_, d) => setTableStyle({ footerBold: d.checked })} />
            <Switch checked={tableStyle.footerItalic} label="Pie en cursiva" onChange={(_, d) => setTableStyle({ footerItalic: d.checked })} />
            <Switch checked={tableStyle.showFooterCount} label="Conteo en el pie" onChange={(_, d) => setTableStyle({ showFooterCount: d.checked })} />
            <Switch checked={tableStyle.showFooterTotal} label="Total en el pie" onChange={(_, d) => setTableStyle({ showFooterTotal: d.checked })} />
          </div>
          <Button size="small" appearance="subtle" style={{ width: 'fit-content' }} onClick={() => setTableStyle({ ...DEFAULT_TABLE_STYLE })}>
            Restablecer estilo de tablas
          </Button>

          <Divider />
          <Text size={200} weight="semibold" style={{ color: tokens.colorNeutralForeground3 }}>
            Vista previa en vivo
          </Text>
          <div className={styles.previewShell}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text size={200} weight="semibold" style={{ color: accentHex }}>
                Área · Médicos (Ejemplo)
              </Text>
              <Badge size="small" color="brand">
                Cuadro
              </Badge>
            </div>
            <div
              className={styles.miniRow}
              style={{
                backgroundColor: tableStyle.headerBackground || tokens.colorBrandBackground,
                color: tableStyle.headerBackground
                  ? previewContrastColor(tableStyle.headerBackground)
                  : tokens.colorNeutralForegroundOnBrand,
                fontSize: `${tableStyle.headerFontSize}px`,
                fontWeight: tableStyle.headerBold ? 700 : 400,
                fontStyle: tableStyle.headerItalic ? 'italic' : 'normal',
              }}
            >
              <span>ID</span>
              <span>Nombre y apellidos</span>
              <span style={{ textAlign: 'right' }}>Total</span>
            </div>
            {[
              { id: '1', name: 'Dra. Elena Ríos', val: '8.450,00' },
              { id: '2', name: 'Dr. Carlos Mena', val: '7.900,00' },
              { id: '3', name: 'Vacante', val: '0,00', muted: true },
            ].map((row, idx) => (
              <div
                key={row.id}
                className={styles.miniRow}
                style={{
                  backgroundColor: row.muted
                    ? tokens.colorNeutralBackground3
                    : zebraRows && idx % 2 === 1
                      ? tokens.colorNeutralBackground1Hover
                      : tokens.colorNeutralBackground1,
                  color: row.muted ? tokens.colorNeutralForeground3 : undefined,
                  fontStyle: row.muted ? 'italic' : 'normal',
                }}
              >
                <span className="mono-num">#{row.id}</span>
                <span>{row.name}</span>
                <span className="mono-num" style={{ textAlign: 'right' }}>
                  {row.val}
                </span>
              </div>
            ))}
            {(tableStyle.showFooterCount || tableStyle.showFooterTotal) && (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '5px 8px',
                  borderRadius: '4px',
                  backgroundColor: tableStyle.footerBackground || tokens.colorNeutralBackground1,
                  color: tableStyle.footerBackground
                    ? previewContrastColor(tableStyle.footerBackground)
                    : tokens.colorNeutralForeground2,
                  fontSize: `${tableStyle.footerFontSize}px`,
                  fontWeight: tableStyle.footerBold ? 700 : 400,
                  fontStyle: tableStyle.footerItalic ? 'italic' : 'normal',
                }}
              >
                <span>{tableStyle.showFooterCount ? 'Mostrando 3 registros' : ''}</span>
                <span className="mono-num">{tableStyle.showFooterTotal ? '16.350,00 CUP' : ''}</span>
              </div>
            )}
          </div>
        </Card>

        {/* 3. Mi perfil y cuenta */}
        <Card className={styles.card} style={{ padding: '16px', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <PersonRegular fontSize={20} style={{ color: tokens.colorBrandForeground1 }} />
            <Text size={400} weight="semibold">
              Mi perfil y cuenta
            </Text>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <Avatar
                size={56}
                name={sessionUser?.displayName || sessionUser?.username || 'Usuario'}
                image={sessionUser?.avatarData ? { src: sessionUser.avatarData } : undefined}
              />
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <Text size={400} weight="semibold">
                  {sessionUser?.displayName}
                </Text>
                <Text size={200} className="mono-num" style={{ color: tokens.colorNeutralForeground3 }}>
                  @{sessionUser?.username}
                </Text>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <Badge appearance="tint" color={isAdmin ? 'brand' : 'subtle'}>
                    {isAdmin ? 'Administrador' : 'Solo lectura'}
                  </Badge>
                  {!isAdmin && (
                    <Badge appearance="outline" color={sessionUser?.canExport ? 'success' : 'subtle'}>
                      {sessionUser?.canExport ? 'Exportación permitida' : 'Sin exportación'}
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <Button
                size="small"
                appearance="primary"
                icon={<CameraRegular />}
                onClick={() => setAvatarOpen(true)}
              >
                Cambiar foto circular…
              </Button>
              {IS_TAURI_RUNTIME && (
                <Button
                  size="small"
                  appearance="outline"
                  icon={<KeyRegular />}
                  onClick={onOpenPasswordDialog}
                >
                  Cambiar mi contraseña
                </Button>
              )}
            </div>
          </div>
        </Card>
      </div>

      <AvatarCropModal
        open={avatarOpen}
        initialAvatar={sessionUser?.avatarData ?? null}
        displayName={sessionUser?.displayName || sessionUser?.username || 'Usuario'}
        onClose={() => setAvatarOpen(false)}
        onConfirm={async (dataUrl) => {
          await dataAdapter.updateOwnAvatar(dataUrl);
          qc.invalidateQueries({ queryKey: qk.loginProfiles });
          qc.invalidateQueries({ queryKey: qk.users });
          pushBanner({
            intent: 'success',
            title: 'Foto de perfil actualizada',
            body: dataUrl
              ? 'Su foto circular se guardó correctamente.'
              : 'Se restableció el círculo con sus iniciales.',
          });
        }}
      />
      </div>
    </div>
  );
}
