import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  Avatar,
  Badge,
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  FluentProvider,
  Input,
  makeStyles,
  MessageBar,
  MessageBarActions,
  MessageBarBody,
  MessageBarTitle,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Spinner,
  Text,
  tokens,
  Tooltip,
} from '@fluentui/react-components';
import {
  AlertRegular,
  ArrowTrendingLinesRegular,
  BoardRegular,
  CalendarMonthRegular,
  CheckmarkCircleRegular,
  ClipboardPasteRegular,
  CopyRegular,
  CutRegular,
  DeleteRegular,
  DismissRegular,
  EyeOffRegular,
  EyeRegular,
  KeyRegular,
  NavigationRegular,
  SelectAllOnRegular,
  PeopleTeamRegular,
  SettingsRegular,
  ShieldCheckmarkRegular,
  SignOutRegular,
  WrenchRegular,
} from '@fluentui/react-icons';
import { AppIcon } from './components/AppIcon';
import { AuthGate } from './components/AuthGate';
import {
  buildFluentTheme,
  resolveAccentRgb,
  resolveAccentSwatch,
  resolveEffectiveMode,
} from './theme/fluentTheme';
import { setBannerListener, useAppStore, type NavRoute } from './store/useAppStore';
import { dataAdapter, IS_TAURI_RUNTIME } from './api/adapter';
import {
  qk,
  useClearNotificationsMutation,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  useNotificationsQuery,
} from './api/hooks';
import { APP_VERSION, type SessionInfo } from './api/types';

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const PlantillaPage = lazy(() =>
  import('./pages/PlantillaPage').then((m) => ({ default: m.PlantillaPage }))
);
const ComparativoPage = lazy(() =>
  import('./pages/ComparativoPage').then((m) => ({ default: m.ComparativoPage }))
);
const AuditoriaPage = lazy(() =>
  import('./pages/AuditoriaPage').then((m) => ({ default: m.AuditoriaPage }))
);
const MesesPage = lazy(() =>
  import('./pages/MesesPage').then((m) => ({ default: m.MesesPage }))
);
const AdminPage = lazy(() =>
  import('./pages/AdminPage').then((m) => ({ default: m.AdminPage }))
);
const InformesPage = lazy(() => import('./pages/NuevasVistas').then((m) => ({ default: m.InformesPage })));
const CumpleanosPage = lazy(() => import('./pages/NuevasVistas').then((m) => ({ default: m.CumpleanosPage })));
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 30,
      refetchOnWindowFocus: false,
    },
  },
});

const useStyles = makeStyles({
  shell: {
    display: 'flex',
    height: '100vh',
    width: '100vw',
    overflow: 'hidden',
  },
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
  mainCol: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    height: '100%',
  },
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
  bannersWrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    padding: '10px 16px 0 16px',
    flexShrink: 0,
  },
  content: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    padding: '14px 16px 16px 16px',
    overflow: 'hidden',
  },
  contentFullscreen: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    padding: '8px 12px',
    overflow: 'hidden',
  },
});

const NAV_ITEMS: Array<{ key: NavRoute; label: string; icon: React.ReactElement; adminOnly?: boolean }> = [
  { key: 'dashboard', label: 'Resumen', icon: <BoardRegular fontSize={18} /> },
  { key: 'plantilla', label: 'Plantilla', icon: <PeopleTeamRegular fontSize={18} /> },
  { key: 'comparativo', label: 'Comparativo', icon: <ArrowTrendingLinesRegular fontSize={18} /> },
  { key: 'auditoria', label: 'Auditoría', icon: <ShieldCheckmarkRegular fontSize={18} /> },
  { key: 'meses', label: 'Meses', icon: <CalendarMonthRegular fontSize={18} /> },
  { key: 'informes', label: 'Informes', icon: <BoardRegular fontSize={18} /> },
  { key: 'cumpleanos', label: 'Cumpleaños', icon: <PeopleTeamRegular fontSize={18} /> },
  { key: 'administracion', label: 'Administración', icon: <WrenchRegular fontSize={18} />, adminOnly: true },
  { key: 'settings', label: 'Ajustes', icon: <SettingsRegular fontSize={18} /> },
];


const VIEW_META: Record<NavRoute, { label: string; subtext: string }> = {
  dashboard: { label: 'Resumen', subtext: 'Plantilla, vacantes y nómina del mes en un vistazo' },
  plantilla: { label: 'Plantilla', subtext: 'Trabajadores del mes, plazas cubiertas y vacantes' },
  comparativo: { label: 'Comparativo', subtext: 'Cambios de plantilla y nómina entre meses' },
  auditoria: { label: 'Auditoría', subtext: 'Avisos y diferencias por revisar en los datos' },
  meses: { label: 'Meses', subtext: 'Periodos de trabajo, apertura y cierre de meses' },
  informes: { label: 'Informes', subtext: 'Reportes y documentos para imprimir o guardar' },
  cumpleanos: { label: 'Cumpleaños', subtext: 'Cumpleaños de los trabajadores por fecha' },
  administracion: { label: 'Administración', subtext: 'Catálogos, plazas aprobadas, esquema, usuarios e importación' },
  settings: { label: 'Ajustes', subtext: 'Apariencia, perfil y preferencias de la aplicación' },
};

type TextMenuState = {
  x: number;
  y: number;
  target: HTMLElement;
  editable: HTMLInputElement | HTMLTextAreaElement | HTMLElement | null;
  canEdit: boolean;
  isPassword: boolean;
  selectedText: string;
};

function replaceInputSelection(
  el: HTMLInputElement | HTMLTextAreaElement,
  text: string
) {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, next);
  else el.value = next;
  const caret = start + text.length;
  try {
    el.setSelectionRange(caret, caret);
  } catch {
    // Algunos tipos de campo no admiten selección programática.
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Menú contextual propio: solo aparece sobre texto seleccionado o formularios. */
function TextContextMenu() {
  const [menu, setMenu] = useState<TextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const close = () => setMenu(null);
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      const editable = target.closest(
        'input, textarea, [contenteditable="true"]'
      ) as TextMenuState['editable'];
      const selectionText = window.getSelection()?.toString() ?? '';
      if (!editable && !selectionText.trim()) {
        // Fuera de texto/formularios no se muestra ningún menú contextual.
        e.preventDefault();
        setMenu(null);
        return;
      }
      e.preventDefault();
      let canEdit = false;
      let isPassword = false;
      let selectedText = selectionText;
      if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) {
        isPassword = editable instanceof HTMLInputElement && editable.type === 'password';
        const textLike =
          editable instanceof HTMLTextAreaElement ||
          ['text', 'search', 'url', 'tel', 'email', 'password', 'number', ''].includes(
            editable.type
          );
        canEdit = textLike && !editable.disabled && !editable.readOnly;
        const start = editable.selectionStart;
        const end = editable.selectionEnd;
        if (start != null && end != null && end > start) {
          selectedText = editable.value.slice(start, end);
        } else if (document.activeElement === editable) {
          selectedText = '';
        }
      } else if (editable) {
        canEdit = true;
      }
      setMenu({
        x: Math.min(e.clientX, window.innerWidth - 216),
        y: Math.min(e.clientY, window.innerHeight - 196),
        target,
        editable,
        canEdit,
        isPassword,
        selectedText,
      });
    };
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    document.addEventListener('scroll', close, true);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      document.removeEventListener('scroll', close, true);
    };
  }, []);

  if (!menu) return null;
  const hasSelection = menu.selectedText.length > 0;

  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(menu.selectedText);
    } catch {
      document.execCommand('copy');
    }
    setMenu(null);
  };
  const doCut = async () => {
    await doCopy();
    if (menu.editable instanceof HTMLInputElement || menu.editable instanceof HTMLTextAreaElement) {
      menu.editable.focus();
      replaceInputSelection(menu.editable, '');
    } else if (menu.editable) {
      menu.editable.focus();
      document.execCommand('delete');
    }
  };
  const doPaste = async () => {
    setMenu(null);
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      return;
    }
    if (!text) return;
    if (menu.editable instanceof HTMLInputElement || menu.editable instanceof HTMLTextAreaElement) {
      menu.editable.focus();
      replaceInputSelection(menu.editable, text);
    } else if (menu.editable) {
      menu.editable.focus();
      document.execCommand('insertText', false, text);
    }
  };
  const doSelectAll = () => {
    setMenu(null);
    if (menu.editable instanceof HTMLInputElement || menu.editable instanceof HTMLTextAreaElement) {
      menu.editable.focus();
      menu.editable.select();
      return;
    }
    // Texto suelto: seleccionar el bloque de texto más cercano, no toda la ventana.
    let node: HTMLElement | null = menu.editable ?? menu.target;
    while (
      node?.parentElement &&
      (node.parentElement.textContent?.length ?? 0) <= 1000 &&
      node.parentElement !== document.body
    ) {
      node = node.parentElement;
    }
    if (node) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  };

  const item = (
    label: string,
    icon: React.ReactElement,
    onClick: () => void,
    disabled: boolean
  ) => (
    <button
      type="button"
      role="menuitem"
      className="gestiarh-context-menu-item"
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Menú de texto"
      className="gestiarh-context-menu"
      style={{ left: Math.max(4, menu.x), top: Math.max(4, menu.y) }}
    >
      {item('Copiar', <CopyRegular fontSize={16} />, doCopy, !hasSelection || menu.isPassword)}
      {item('Cortar', <CutRegular fontSize={16} />, doCut, !hasSelection || !menu.canEdit || menu.isPassword)}
      {item('Pegar', <ClipboardPasteRegular fontSize={16} />, doPaste, !menu.canEdit)}
      <div className="gestiarh-context-menu-sep" />
      {item('Seleccionar todo', <SelectAllOnRegular fontSize={16} />, doSelectAll, false)}
    </div>
  );
}

function WorkspaceShell() {
  const styles = useStyles();
  const {
    sessionUser,
    setSession,
    themeMode,
    accentPreset,
    reduceTransparency,
    notificationTimeoutMs,
    activeRoute,
    setActiveRoute,
    sidebarCollapsed,
    toggleSidebar,
    banners,
    dismissBanner,
    pushBanner,
    plantillaFullscreen,
  } = useAppStore();

  const currentUserId = sessionUser?.id;
  const { data: notifications = [] } = useNotificationsQuery(currentUserId);
  const markNotifRead = useMarkNotificationReadMutation(currentUserId);
  const markAllNotifsRead = useMarkAllNotificationsReadMutation(currentUserId);
  const clearNotifs = useClearNotificationsMutation(currentUserId);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.readAt).length,
    [notifications]
  );

  useEffect(() => {
    if (!currentUserId) {
      setBannerListener(null);
      return;
    }
    setBannerListener((notice) => {
      dataAdapter
        .pushNotification(notice.intent, notice.title, notice.body)
        .then((next) => {
          queryClient.setQueryData(qk.notifications(currentUserId), next);
        })
        .catch(() => {
          // No interrumpir la interfaz si no se pudo persistir el aviso
        });
    });
    return () => setBannerListener(null);
  }, [currentUserId]);

  const [prefersDark, setPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );

  // Cambio de contraseña propia desde el menú de sesión
  const [pwdDialogOpen, setPwdDialogOpen] = useState(false);
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [showCurPwd, setShowCurPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [newRecovery, setNewRecovery] = useState<string | null>(null);
  const [savingPwd, setSavingPwd] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setPrefersDark(e.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const effectiveMode = useMemo(
    () => resolveEffectiveMode(themeMode, prefersDark),
    [themeMode, prefersDark]
  );
  const fluentTheme = useMemo(
    () => buildFluentTheme(effectiveMode, accentPreset),
    [effectiveMode, accentPreset]
  );

  // Sincronizar color de acento global en variables CSS (tablas, barras, Mica y scrollbars)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.style.setProperty('--accent-hex', resolveAccentSwatch(accentPreset));
    document.documentElement.style.setProperty('--accent-rgb', resolveAccentRgb(accentPreset));
  }, [accentPreset]);

  // Auto-ocultado configurable de notificaciones no persistentes
  useEffect(() => {
    if (!notificationTimeoutMs || notificationTimeoutMs <= 0) return;
    const timers: number[] = [];
    for (const b of banners) {
      if (b.persistent) continue;
      const t = window.setTimeout(() => {
        dismissBanner(b.id);
      }, notificationTimeoutMs);
      timers.push(t);
    }
    return () => {
      for (const t of timers) window.clearTimeout(t);
    };
  }, [banners, notificationTimeoutMs, dismissBanner]);

  // Asegurar que lector jamás permanezca en Administración ni permanezca en ruta retirada
  useEffect(() => {
    if ((activeRoute as string) === 'vacaciones') {
      setActiveRoute('dashboard');
      return;
    }
    if (sessionUser?.role === 'reader' && activeRoute === 'administracion') {
      setActiveRoute('dashboard');
    }
  }, [sessionUser, activeRoute, setActiveRoute]);

  const handleAuthenticated = (session: SessionInfo) => {
    setSession(session);
    queryClient.invalidateQueries();
  };

  const handleLogout = async () => {
    try {
      await dataAdapter.logout();
    } catch {
      // Asegurar cierre local aunque falle la llamada remota
    } finally {
      setSession(null);
      queryClient.clear();
    }
  };

  const handleChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    if (!curPwd || newPwd.length < 8) {
      setPwdError('Ingrese la clave actual y una nueva de al menos 8 caracteres.');
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdError('Las contraseñas nuevas no coinciden.');
      return;
    }
    setSavingPwd(true);
    try {
      const res = await dataAdapter.changePassword(curPwd, newPwd);
      setNewRecovery(res.newRecoveryCode);
      setCurPwd('');
      setNewPwd('');
      setConfirmPwd('');
      pushBanner({
        intent: 'success',
        title: 'Contraseña actualizada',
        body: 'Se cerraron las demás sesiones activas y se generó un nuevo código de recuperación.',
      });
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.');
    } finally {
      setSavingPwd(false);
    }
  };

  const baseShellClass = reduceTransparency
    ? effectiveMode === 'dark'
      ? 'app-solid-dark'
      : 'app-solid-light'
    : effectiveMode === 'dark'
      ? 'app-mica-dark'
      : 'app-mica-light';
  const shellClass = reduceTransparency ? baseShellClass : `${baseShellClass} mica-glass-on`;
  const accentHex = resolveAccentSwatch(accentPreset);

  const sidebarBg = reduceTransparency
    ? tokens.colorNeutralBackground2
    : effectiveMode === 'dark'
      ? 'rgba(24, 30, 36, 0.72)'
      : 'rgba(255, 255, 255, 0.68)';

  const topBarBg = reduceTransparency
    ? tokens.colorNeutralBackground1
    : effectiveMode === 'dark'
      ? 'rgba(24, 30, 36, 0.65)'
      : 'rgba(255, 255, 255, 0.62)';

  const visibleNav = NAV_ITEMS.filter((n) => !n.adminOnly || sessionUser?.role === 'admin');

  return (
    <FluentProvider theme={fluentTheme} style={{ height: '100%' }}>
      <div className={shellClass} style={{ height: '100vh', width: '100vw' }}>
        {!sessionUser || sessionUser.mustChangePassword ? (
          <AuthGate
            onAuthenticated={handleAuthenticated}
            forceChangeSession={sessionUser?.mustChangePassword ? { user: sessionUser, token: useAppStore.getState().sessionToken ?? '', expiresAt: '' } : null}
            onLogout={handleLogout}
          />
        ) : (
          <div className={styles.shell}>
            {/* Panel lateral */}
            {!(activeRoute === 'plantilla' && plantillaFullscreen) && (
            <aside
              className={styles.sidebar}
              style={{
                width: sidebarCollapsed ? '64px' : '232px',
                backgroundColor: sidebarBg,
                backdropFilter: reduceTransparency ? undefined : 'blur(20px)',
              }}
            >
              <div className={styles.brandRow}>
                <AppIcon size={sidebarCollapsed ? 32 : 38} />
                {!sidebarCollapsed && (
                  <div style={{ overflow: 'hidden' }}>
                    <Text weight="semibold" size={400} style={{ display: 'block', whiteSpace: 'nowrap' }}>
                      GestiaRH
                    </Text>
                    <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                      Versión {APP_VERSION}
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
                      onClick={() => setActiveRoute(item.key)}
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
                  onClick={() => setActiveRoute('settings')}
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
                      <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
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
                    onClick={() => {
                      setPwdError(null);
                      setNewRecovery(null);
                      setPwdDialogOpen(true);
                    }}
                    style={{ justifyContent: sidebarCollapsed ? 'center' : 'flex-start' }}
                  >
                    {!sidebarCollapsed && 'Cambiar clave'}
                  </Button>
                )}
                <Button
                  size="small"
                  appearance="subtle"
                  icon={<SignOutRegular />}
                  onClick={handleLogout}
                  style={{ justifyContent: sidebarCollapsed ? 'center' : 'flex-start' }}
                >
                  {!sidebarCollapsed && 'Cerrar sesión'}
                </Button>
              </div>
            </aside>
            )}

            {/* Área principal */}
            <div className={styles.mainCol}>
              {!(activeRoute === 'plantilla' && plantillaFullscreen) && (
              <header
                className={styles.topHeader}
                style={{
                  backgroundColor: topBarBg,
                  backdropFilter: reduceTransparency ? undefined : 'blur(18px)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Button
                    size="small"
                    appearance="subtle"
                    icon={<NavigationRegular />}
                    onClick={toggleSidebar}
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
                              onClick={() => markAllNotifsRead.mutate()}
                              disabled={markAllNotifsRead.isPending}
                            >
                              Leídas
                            </Button>
                          )}
                          {notifications.length > 0 && (
                            <Button
                              size="small"
                              appearance="subtle"
                              icon={<DeleteRegular />}
                              onClick={() => clearNotifs.mutate()}
                              disabled={clearNotifs.isPending}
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
                              <button
                                key={n.id}
                                type="button"
                                onClick={() => !isRead && markNotifRead.mutate(n.id)}
                                style={{
                                  width: '100%',
                                  minWidth: 0,
                                  boxSizing: 'border-box',
                                  textAlign: 'left',
                                  border: `1px solid ${tokens.colorNeutralStroke2}`,
                                  borderLeft: `3px solid ${
                                    n.intent === 'error'
                                      ? tokens.colorPaletteRedBackground3
                                      : n.intent === 'warning'
                                        ? tokens.colorPaletteYellowBackground3
                                        : n.intent === 'success'
                                          ? tokens.colorPaletteGreenBackground3
                                          : accentHex
                                  }`,
                                  borderRadius: '6px',
                                  padding: '8px 12px',
                                  backgroundColor: isRead
                                    ? tokens.colorNeutralBackground1
                                    : tokens.colorSubtleBackgroundSelected,
                                  color: 'inherit',
                                  cursor: 'pointer',
                                  display: 'flex',
                                  flexDirection: 'column',
                                  gap: '4px',
                                  whiteSpace: 'normal',
                                  overflowWrap: 'anywhere',
                                  wordBreak: 'break-word',
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', width: '100%', minWidth: 0 }}>
                                  <Text
                                    size={200}
                                    weight={isRead ? 'regular' : 'semibold'}
                                    style={{ flex: 1, minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.35 }}
                                  >
                                    {n.title}
                                  </Text>
                                  <Text size={100} style={{ color: tokens.colorNeutralForeground3, whiteSpace: 'nowrap', flexShrink: 0, paddingTop: '2px' }}>
                                    {new Date(n.createdAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
                                  </Text>
                                </div>
                                <Text
                                  size={200}
                                  style={{ color: tokens.colorNeutralForeground2, whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.4, width: '100%' }}
                                >
                                  {n.body}
                                </Text>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </PopoverSurface>
                  </Popover>
                </div>
              </header>
              )}

              {!(activeRoute === 'plantilla' && plantillaFullscreen) && banners.length > 0 && (
                <div className={styles.bannersWrap}>
                  {banners.map((b) => (
                    <MessageBar key={b.id} intent={b.intent}>
                      <MessageBarBody>
                        <MessageBarTitle>{b.title}</MessageBarTitle>
                        {b.body}
                      </MessageBarBody>
                      <MessageBarActions
                        containerAction={
                          <Button
                            appearance="transparent"
                            icon={<DismissRegular />}
                            aria-label="Cerrar notificación"
                            onClick={() => dismissBanner(b.id)}
                          />
                        }
                      />
                    </MessageBar>
                  ))}
                </div>
              )}

              <main
                className={
                  activeRoute === 'plantilla' && plantillaFullscreen
                    ? styles.contentFullscreen
                    : styles.content
                }
              >
                <Suspense
                  fallback={
                    <div
                      style={{
                        flex: 1,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Spinner size="medium" label="Cargando vista…" />
                    </div>
                  }
                >
                  {activeRoute === 'dashboard' && <DashboardPage effectiveMode={effectiveMode} />}
                  {activeRoute === 'plantilla' && <PlantillaPage />}
                  {activeRoute === 'comparativo' && <ComparativoPage />}
                  {activeRoute === 'auditoria' && <AuditoriaPage />}
                  {activeRoute === 'meses' && <MesesPage />}
                  {activeRoute === 'informes' && <InformesPage />}
                  {activeRoute === 'cumpleanos' && <CumpleanosPage />}
                  {activeRoute === 'administracion' && sessionUser.role === 'admin' && <AdminPage />}
                  {activeRoute === 'settings' && (
                    <SettingsPage
                      onOpenPasswordDialog={() => {
                        setPwdError(null);
                        setNewRecovery(null);
                        setPwdDialogOpen(true);
                      }}
                    />
                  )}
                </Suspense>
              </main>
            </div>
          </div>
        )}
      </div>

      <Dialog open={pwdDialogOpen} onOpenChange={(_, d) => !d.open && setPwdDialogOpen(false)}>
        <DialogSurface style={{ maxWidth: '420px' }}>
          <form onSubmit={handleChangeOwnPassword}>
            <DialogBody>
              <DialogTitle>Cambiar contraseña</DialogTitle>
              <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {pwdError && (
                  <MessageBar intent="error">
                    <MessageBarBody>{pwdError}</MessageBarBody>
                  </MessageBar>
                )}
                {newRecovery ? (
                  <MessageBar intent="success" layout="multiline">
                    <MessageBarBody>
                      <MessageBarTitle>Nuevo código de recuperación (única vista)</MessageBarTitle>
                      Guarde este código: <strong className="mono-num">{newRecovery}</strong>
                    </MessageBarBody>
                  </MessageBar>
                ) : (
                  <>
                    <Field label="Contraseña actual *">
                      <Input
                        type={showCurPwd ? 'text' : 'password'}
                        contentAfter={
                          <Button
                            type="button"
                            size="small"
                            appearance="transparent"
                            icon={showCurPwd ? <EyeOffRegular /> : <EyeRegular />}
                            aria-label={showCurPwd ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setShowCurPwd((v) => !v)}
                          />
                        }
                        value={curPwd}
                        onChange={(_, d) => setCurPwd(d.value)}
                        autoComplete="current-password"
                      />
                    </Field>
                    <Field label="Nueva contraseña (mín. 8 caracteres) *">
                      <Input
                        type={showNewPwd ? 'text' : 'password'}
                        contentAfter={
                          <Button
                            type="button"
                            size="small"
                            appearance="transparent"
                            icon={showNewPwd ? <EyeOffRegular /> : <EyeRegular />}
                            aria-label={showNewPwd ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setShowNewPwd((v) => !v)}
                          />
                        }
                        value={newPwd}
                        onChange={(_, d) => setNewPwd(d.value)}
                        autoComplete="new-password"
                      />
                    </Field>
                    <Field label="Confirmar nueva contraseña *">
                      <Input
                        type={showConfirmPwd ? 'text' : 'password'}
                        contentAfter={
                          <Button
                            type="button"
                            size="small"
                            appearance="transparent"
                            icon={showConfirmPwd ? <EyeOffRegular /> : <EyeRegular />}
                            aria-label={showConfirmPwd ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setShowConfirmPwd((v) => !v)}
                          />
                        }
                        value={confirmPwd}
                        onChange={(_, d) => setConfirmPwd(d.value)}
                        autoComplete="new-password"
                      />
                    </Field>
                  </>
                )}
              </DialogContent>
              <DialogActions>
                <Button appearance="secondary" onClick={() => setPwdDialogOpen(false)}>
                  {newRecovery ? 'Cerrar' : 'Cancelar'}
                </Button>
                {!newRecovery && (
                  <Button type="submit" appearance="primary" disabled={savingPwd}>
                    {savingPwd ? 'Guardando…' : 'Actualizar'}
                  </Button>
                )}
              </DialogActions>
            </DialogBody>
          </form>
        </DialogSurface>
      </Dialog>
      <TextContextMenu />
    </FluentProvider>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <WorkspaceShell />
    </QueryClientProvider>
  );
}
