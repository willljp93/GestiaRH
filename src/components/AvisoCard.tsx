import type { ReactNode } from 'react';
import { Text, tokens } from '@fluentui/react-components';
import { CheckmarkCircleRegular, ErrorCircleRegular, InfoRegular, WarningRegular } from '@fluentui/react-icons';

export type AvisoIntent = 'success' | 'warning' | 'error' | 'info';

const INTENT_STYLE: Record<AvisoIntent, { bg: string; fg: string; accent: string; Icon: typeof InfoRegular }> = {
  success: { bg: tokens.colorPaletteGreenBackground2, fg: tokens.colorNeutralForeground1, accent: tokens.colorPaletteGreenForeground1, Icon: CheckmarkCircleRegular },
  warning: { bg: tokens.colorPaletteYellowBackground2, fg: tokens.colorNeutralForeground1, accent: tokens.colorPaletteDarkOrangeForeground1, Icon: WarningRegular },
  error: { bg: tokens.colorPaletteRedBackground2, fg: tokens.colorNeutralForeground1, accent: tokens.colorPaletteRedForeground1, Icon: ErrorCircleRegular },
  info: { bg: tokens.colorNeutralBackground2, fg: tokens.colorNeutralForeground1, accent: tokens.colorBrandForeground1, Icon: InfoRegular },
};

/** Pasa mensajes técnicos guardados a lenguaje llano para el personal. */
export function textoLlano(value: ReactNode): ReactNode {
  if (typeof value !== 'string') return value;
  return value
    .replace(/Conflicto de integridad:\s*/gi, 'No se pudo guardar porque ese dato ya existe o choca con otro registro: ')
    .replace(/Error de base de datos SQLite:\s*/gi, 'No se pudieron guardar los datos: ')
    .replace(/Verificación de respaldo fallida:\s*/gi, 'La copia de seguridad no pasó la comprobación: ')
    .replace(/Validación fallida:\s*/gi, 'Revise los datos: ')
    .replace(/\bSQLite\b/g, 'los datos')
    .replace(/\bSHA-256\b/g, 'código de comprobación');
}

/** Único componente para avisos en toda la app. Altura automática y texto completo. */
export function AvisoCard({ intent = 'info', title, body, hora, leido, onClick, children }: {
  intent?: AvisoIntent; title?: ReactNode; body?: ReactNode; hora?: string; leido?: boolean;
  onClick?: () => void; children?: ReactNode;
}) {
  const s = INTENT_STYLE[intent];
  const Icon = s.Icon;
  const content = (
    <div role="status" style={{
      display: 'flex', gap: '10px', alignItems: 'flex-start', width: '100%', height: 'auto',
      flexShrink: 0, boxSizing: 'border-box', padding: '10px 12px', borderRadius: '8px',
      backgroundColor: `color-mix(in srgb, ${s.bg} 38%, transparent)`, color: s.fg, border: `1px solid ${tokens.colorNeutralStroke2}`,
      borderLeft: `4px solid color-mix(in srgb, ${s.accent} 65%, transparent)`, opacity: leido ? 0.78 : 1, textAlign: 'left',
    }}>
      <Icon fontSize={20} style={{ color: s.accent, flexShrink: 0, marginTop: '1px' }} />
      <div style={{ flex: 1, minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.45 }}>
        {title ? <Text weight="semibold" size={300} style={{ display: 'block', color: s.fg }}>{textoLlano(title)}</Text> : null}
        {body ? <Text size={200} style={{ display: 'block', color: s.fg }}>{textoLlano(body)}</Text> : null}
        {children}
        {hora ? <Text size={100} style={{ display: 'block', color: tokens.colorNeutralForeground2, marginTop: '3px' }}>{hora}</Text> : null}
      </div>
    </div>
  );
  // Misma tarjeta y altura leída o sin leer: solo cambia la intensidad del color.
  if (!onClick) return content;
  return (
    <div role="button" tabIndex={0} onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      style={{ display: 'block', width: '100%', height: 'auto', flexShrink: 0, cursor: 'pointer' }}>
      {content}
    </div>
  );
}
