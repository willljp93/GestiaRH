import { Avatar, Button, makeStyles, Text, tokens, Tooltip } from '@fluentui/react-components';
import { KeyRegular, SignOutRegular } from '@fluentui/react-icons';
import { AppIcon } from '../AppIcon';
import { APP_BUILD, type UserAccount } from '../../api/types';
import { IS_TAURI_RUNTIME } from '../../api/adapter';
import { resolveAccentRgb, type AccentPreset } from '../../theme/fluentTheme';
import type { NavRoute } from '../../store/useAppStore';
import type { NavItem } from './navigation';

const useStyles = makeStyles({
  sidebar: {
    display: 'flex',
    flexDirection: 'column',
    borderRight: `1px solid ${tokens.colorNeutralStroke2}`,
    padding: '12px 10px',
    gap: '8px',
    flexShrink: 0,
    transition: 'width 160ms ease',
  },
  brandRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    padding: '4px 6px 10px 6px',
  },
  navList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    flex: 1,
  },
  navBtn: {
    justifyContent: 'flex-start',
    height: '36px',
    padding: '0 10px',
    borderRadius: '6px',
    whiteSpace: 'nowrap',
  },
  sidebarFooter: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    paddingTop: '10px',
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    fontSize: '12px',
  },
});

export interface AppSidebarProps {
  collapsed: boolean;
  backgroundColor: string;
  material: string;
  visibleNav: NavItem[];
  activeRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  accentPreset: AccentPreset;
  accentHex: string;
  effectiveMode: 'light' | 'dark';
  sessionUser: UserAccount;
  onOpenPasswordDialog: () => void;
  onLogout: () => void;
}

/** Panel lateral de navegación del shell. */
export function AppSidebar({
  collapsed: sidebarCollapsed,
  backgroundColor,
  material,
  visibleNav,
  activeRoute,
  onNavigate,
  accentPreset,
  accentHex,
  effectiveMode,
  sessionUser,
  onOpenPasswordDialog,
  onLogout,
}: AppSidebarProps) {
  const styles = useStyles();
  return (
    <aside
      className={styles.sidebar}
      style={{
        width: sidebarCollapsed ? '64px' : '232px',
        backgroundColor,
        backdropFilter: material === 'solido' ? undefined : 'blur(var(--material-blur)) saturate(140%)',
      }}
    >
      <div className={styles.brandRow}>
        <AppIcon size={sidebarCollapsed ? 32 : 38} />
        {!sidebarCollapsed && (
          <div style={{ overflow: 'hidden' }}>
            <Text weight="semibold" size={400} style={{ display: 'block', whiteSpace: 'nowrap' }}>
              GestiaRH
            </Text>
            <Text size={100} style={{ color: tokens.colorNeutralForeground3, display: 'block', whiteSpace: 'nowrap', fontSize: '10px' }}>
              {APP_BUILD}
            </Text>
          </div>
        )}
      </div>

      <nav className={styles.navList}>
        {visibleNav.map((item) => {
          const active = activeRoute === item.key;
          const btn = (
            <Button
              key={item.key}
              appearance={active ? 'subtle' : 'transparent'}
              icon={item.icon}
              className={styles.navBtn}
              onClick={() => onNavigate(item.key)}
              style={{
                backgroundColor: active ? `rgba(${resolveAccentRgb(accentPreset)}, ${effectiveMode === 'dark' ? 0.22 : 0.12})` : undefined,
                color: active ? tokens.colorBrandForeground1 : undefined,
                borderLeft: active ? `3px solid ${accentHex}` : '3px solid transparent',
                fontWeight: active ? 600 : 400,
                justifyContent: sidebarCollapsed ? 'center' : 'flex-start',
              }}
            >
              {!sidebarCollapsed && item.label}
            </Button>
          );
          return sidebarCollapsed ? (
            <Tooltip key={item.key} content={item.label} relationship="label" positioning="after">
              {btn}
            </Tooltip>
          ) : (
            btn
          );
        })}
      </nav>

      <div className={styles.sidebarFooter}>
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          title="Abrir Ajustes y perfil"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: sidebarCollapsed ? 'center' : 'flex-start',
            gap: '8px',
            padding: '4px 6px',
            borderRadius: '6px',
            border: 'none',
            background: 'transparent',
            color: 'inherit',
            cursor: 'pointer',
            textAlign: 'left',
            width: '100%',
          }}
        >
          <Avatar
            size={sidebarCollapsed ? 32 : 36}
            name={sessionUser.displayName || sessionUser.username}
            image={sessionUser.avatarData ? { src: sessionUser.avatarData } : undefined}
          />
          {!sidebarCollapsed && (
            <div style={{ overflow: 'hidden', flex: 1 }}>
              <Text
                size={200}
                weight="semibold"
                style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
              >
                {sessionUser.displayName}
              </Text>
              <Text size={100} style={{ color: tokens.colorNeutralForeground3, display: 'block', whiteSpace: 'nowrap', fontSize: '10px' }}>
                {sessionUser.role === 'admin'
                  ? 'Administrador'
                  : sessionUser.canExport
                    ? 'Lector (exportar sí)'
                    : 'Lector (sin exportar)'}
              </Text>
            </div>
          )}
        </button>
        {IS_TAURI_RUNTIME && (
          <Button
            size="small"
            appearance="subtle"
            icon={<KeyRegular />}
            onClick={onOpenPasswordDialog}
            style={{ justifyContent: sidebarCollapsed ? 'center' : 'flex-start' }}
          >
            {!sidebarCollapsed && 'Cambiar clave'}
          </Button>
        )}
        <Button
          size="small"
          appearance="subtle"
          icon={<SignOutRegular />}
          onClick={onLogout}
          style={{ justifyContent: sidebarCollapsed ? 'center' : 'flex-start' }}
        >
          {!sidebarCollapsed && 'Cerrar sesión'}
        </Button>
      </div>
    </aside>
  );
}
