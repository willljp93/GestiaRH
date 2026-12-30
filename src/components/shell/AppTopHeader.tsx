import {
  Badge,
  Button,
  makeStyles,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Text,
  tokens,
} from '@fluentui/react-components';
import {
  AlertRegular,
  CheckmarkCircleRegular,
  DeleteRegular,
  NavigationRegular,
} from '@fluentui/react-icons';
import { AvisoCard } from '../AvisoCard';
import type { UserNotification } from '../../api/types';
import type { NavRoute } from '../../store/useAppStore';
import { VIEW_META } from './navigation';

const useStyles = makeStyles({
  topHeader: {
    height: '48px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 16px',
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    flexShrink: 0,
    gap: '12px',
  },
});

export interface AppTopHeaderProps {
  backgroundColor: string;
  material: string;
  activeRoute: NavRoute;
  onToggleSidebar: () => void;
  notifications: UserNotification[];
  unreadCount: number;
  onMarkAllRead: () => void;
  markAllPending: boolean;
  onClear: () => void;
  clearPending: boolean;
  onMarkRead: (id: string) => void;
}

/** Barra superior del shell: título de la vista y avisos. */
export function AppTopHeader({
  backgroundColor,
  material,
  activeRoute,
  onToggleSidebar,
  notifications,
  unreadCount,
  onMarkAllRead,
  markAllPending,
  onClear,
  clearPending,
  onMarkRead,
}: AppTopHeaderProps) {
  const styles = useStyles();
  return (
    <header
      className={styles.topHeader}
      style={{
        backgroundColor,
        backdropFilter: material === 'solido' ? undefined : 'blur(var(--material-blur)) saturate(140%)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <Button
          size="small"
          appearance="subtle"
          icon={<NavigationRegular />}
          onClick={onToggleSidebar}
          aria-label="Contraer menú"
        />
        <div style={{ minWidth: 0, lineHeight: 1.2 }}>
          <Text weight="semibold" size={300} style={{ display: 'block', whiteSpace: 'nowrap' }}>
            {VIEW_META[activeRoute].label}
          </Text>
          <Text
            size={100}
            style={{
              display: 'block',
              color: tokens.colorNeutralForeground3,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {VIEW_META[activeRoute].subtext}
          </Text>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <Popover positioning="below-end" withArrow>
          <PopoverTrigger disableButtonEnhancement>
            <Button
              size="small"
              appearance="subtle"
              aria-label={unreadCount > 0 ? `Avisos (${unreadCount} sin leer)` : 'Avisos'}
              style={{
                position: 'relative',
                minWidth: '38px',
                height: '34px',
                overflow: 'visible',
              }}
              icon={<AlertRegular fontSize={20} />}
            >
              {unreadCount > 0 && (
                <Badge
                  size="small"
                  color="danger"
                  appearance="filled"
                  style={{
                    position: 'absolute',
                    top: '-3px',
                    right: '-4px',
                    minWidth: '18px',
                    height: '18px',
                    padding: '0 5px',
                    fontSize: '11px',
                    lineHeight: '18px',
                    fontWeight: 700,
                    borderRadius: '999px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: 'none',
                    boxShadow: `0 0 0 2px ${tokens.colorNeutralBackground1}`,
                  }}
                >
                  {unreadCount > 99 ? '99+' : unreadCount}
                </Badge>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverSurface style={{ width: 'min(420px, 94vw)', maxWidth: '94vw', padding: '12px', boxSizing: 'border-box' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', gap: '8px' }}>
              <Text weight="semibold" size={300}>
                Avisos recientes ({notifications.length})
              </Text>
              <div style={{ display: 'flex', gap: '4px' }}>
                {unreadCount > 0 && (
                  <Button
                    size="small"
                    appearance="subtle"
                    icon={<CheckmarkCircleRegular />}
                    onClick={onMarkAllRead}
                    disabled={markAllPending}
                  >
                    Leídas
                  </Button>
                )}
                {notifications.length > 0 && (
                  <Button
                    size="small"
                    appearance="subtle"
                    icon={<DeleteRegular />}
                    onClick={onClear}
                    disabled={clearPending}
                    aria-label="Limpiar avisos"
                  >
                    Limpiar
                  </Button>
                )}
              </div>
            </div>
            {notifications.length === 0 ? (
              <Text size={200} style={{ color: tokens.colorNeutralForeground3, display: 'block', padding: '14px 4px', textAlign: 'center' }}>
                No hay avisos en el historial.
              </Text>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: 'min(360px, 60vh)', overflowY: 'auto', overflowX: 'hidden', paddingRight: '4px' }}>
                {notifications.map((n) => {
                  const isRead = Boolean(n.readAt);
                  return (
                    <AvisoCard
                      key={n.id}
                      intent={n.intent}
                      title={n.title}
                      body={n.body}
                      hora={new Date(n.createdAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
                      leido={isRead}
                      onClick={isRead ? undefined : () => onMarkRead(n.id)}
                    />
                  );
                })}
              </div>
            )}
          </PopoverSurface>
        </Popover>
      </div>
    </header>
  );
}
