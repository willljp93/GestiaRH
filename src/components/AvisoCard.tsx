import type { ReactNode } from 'react';
import { MessageBar, MessageBarBody, MessageBarTitle, Text, tokens } from '@fluentui/react-components';

export type AvisoIntent = 'success' | 'warning' | 'error' | 'info';

/** Único componente para avisos en toda la app. No dibujar avisos a mano. */
export function AvisoCard({
  intent = 'info',
  title,
  body,
  hora,
  leido,
  onClick,
  children,
}: {
  intent?: AvisoIntent;
  title?: ReactNode;
  body?: ReactNode;
  hora?: string;
  leido?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}) {
  const content = (
    <MessageBar
      intent={intent}
      layout="multiline"
      style={{
        width: '100%',
        height: 'auto',
        minHeight: 'unset',
        opacity: leido ? 0.75 : 1,
        textAlign: 'left',
      }}
    >
      <MessageBarBody style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', height: 'auto' }}>
        {title ? <MessageBarTitle>{title}</MessageBarTitle> : null}
        {body}
        {children}
        {hora ? (
          <Text size={200} style={{ display: 'block', color: tokens.colorNeutralForeground3, marginTop: 2 }}>
            {hora}
          </Text>
        ) : null}
      </MessageBarBody>
    </MessageBar>
  );
  if (!onClick) return content;
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ display: 'block', width: '100%', padding: 0, border: 'none', background: 'transparent', cursor: 'pointer', height: 'auto' }}
    >
      {content}
    </button>
  );
}
