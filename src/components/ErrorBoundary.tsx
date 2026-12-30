import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode };
type State = { failed: boolean };

/**
 * Red de seguridad de la interfaz: si una vista falla al dibujarse, se
 * muestra un aviso claro en español con botón de recarga en vez de una
 * pantalla en blanco. El detalle técnico queda solo en la consola.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('GestiaRH: una vista no pudo mostrarse.', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        style={{
          minHeight: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          boxSizing: 'border-box',
          background: 'var(--colorNeutralBackground1, Canvas)',
          color: 'var(--colorNeutralForeground1, CanvasText)',
          fontFamily: 'var(--font-ui, system-ui, sans-serif)',
        }}
      >
        <div style={{ maxWidth: '440px', textAlign: 'center' }}>
          <h1 style={{ fontSize: '20px', margin: '0 0 8px' }}>Algo no se pudo mostrar</h1>
          <p style={{ margin: '0 0 20px', lineHeight: 1.5 }}>
            Esta parte de la aplicación tuvo un problema. Sus datos no se han perdido.
            Recargue la aplicación para seguir trabajando; si vuelve a pasar, cierre y
            abra GestiaRH de nuevo.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              minHeight: '44px',
              padding: '0 24px',
              borderRadius: '6px',
              border: 'none',
              background: 'var(--accent-hex, #0e7490)',
              color: '#fff',
              fontSize: '15px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Recargar la aplicación
          </button>
        </div>
      </div>
    );
  }
}
