import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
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
  MessageBarBody,
  MessageBarTitle,
  Spinner,
  tokens,
} from '@fluentui/react-components';
import { DismissRegular, EyeOffRegular, EyeRegular } from '@fluentui/react-icons';
import { AvisoCard } from './components/AvisoCard';
import { AuthGate } from './components/AuthGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppSidebar } from './components/shell/AppSidebar';
import { AppTopHeader } from './components/shell/AppTopHeader';
import { TextContextMenu } from './components/shell/TextContextMenu';
import { NAV_ITEMS } from './components/shell/navigation';
import {
  buildFluentTheme,
  resolveAccentRgb,
  resolveAccentSwatch,
  resolveEffectiveMode,
} from './theme/fluentTheme';
import { setBannerListener, useAppStore } from './store/useAppStore';
import { dataAdapter, IS_TAURI_RUNTIME } from './api/adapter';
import {
  qk,
  useClearNotificationsMutation,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  useNotificationsQuery,
} from './api/hooks';
import type { SessionInfo } from './api/types';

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
  mainCol: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    height: '100%',
  },
  bannersWrap: {
    position: 'fixed',
    right: '16px',
    bottom: '16px',
    zIndex: 1000,
    width: 'min(400px, calc(100vw - 32px))',
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
    pointerEvents: 'none',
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

function WorkspaceShell() {
  const styles = useStyles();
  const {
    sessionUser,
    setSession,
    themeMode,
    accentPreset,
    windowMaterial,
    materialIntensity,
    backupPrefs,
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

  const [systemReducedTransparency, setSystemReducedTransparency] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-transparency: reduce)').matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-reduced-transparency: reduce)');
    const onChange = (e: MediaQueryListEvent) => setSystemReducedTransparency(e.matches);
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

  // Asegurar que lector jamás permanezca en Administración
  useEffect(() => {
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

  // Windows puede pedir menos transparencias: se respeta como fondo sólido.
  const material = systemReducedTransparency ? 'solido' : (windowMaterial ?? 'mica');
  const baseShellClass =
    material === 'solido'
      ? effectiveMode === 'dark'
        ? 'app-solid-dark'
        : 'app-solid-light'
      : effectiveMode === 'dark'
        ? 'app-mica-dark'
        : 'app-mica-light';
  const shellClass = `${baseShellClass} material-${material}${material !== 'solido' ? ' material-on mica-glass-on' : ''}`;

  // Intensidad 0..100 -> opacidad de superficie 1..0.18 y desenfoque amplio,
  // para que el cambio se note de verdad en fondo, barra lateral y menús.
  const intensityT = Math.min(100, Math.max(0, materialIntensity ?? 60)) / 100;
  const surfaceOpacity = material === 'solido' ? 1 : 1 - intensityT * 0.82;
  const materialBlur =
    material === 'acrilico'
      ? 16 + intensityT * 28
      : material === 'desenfoque'
        ? 24 + intensityT * 40
        : material === 'mica'
          ? 10 + intensityT * 18
          : 0;

  const materialNoticeRef = useRef<string>('');
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--material-alpha', String(surfaceOpacity));
    root.style.setProperty('--material-blur', `${materialBlur}px`);
    root.classList.remove('material-solido', 'material-mica', 'material-acrilico', 'material-desenfoque', 'material-on');
    root.classList.add(`material-${material}`);
    if (material !== 'solido') root.classList.add('material-on');
    if (systemReducedTransparency && windowMaterial && windowMaterial !== 'solido') {
      const key = 'system-reduced-transparency';
      if (materialNoticeRef.current !== key) {
        materialNoticeRef.current = key;
        pushBanner({
          intent: 'info',
          title: 'Fondo sólido por ajuste de Windows',
          body: 'Windows tiene activado «reducir transparencias», así que GestiaRH usa fondo sólido aunque elija cristal en Ajustes.',
        });
      }
    }
  }, [material, surfaceOpacity, materialBlur, systemReducedTransparency, windowMaterial]);

  // El material nativo solo cambia con el material, no con la intensidad.
  useEffect(() => {
    if (IS_TAURI_RUNTIME) {
      void dataAdapter.setWindowMaterial(material).catch((err: unknown) => {
        const cause = err instanceof Error ? err.message : '';
        const key = `material-error:${material}:${cause}`;
        if (materialNoticeRef.current === key) return;
        materialNoticeRef.current = key;
        pushBanner({
          intent: 'warning',
          title: 'No se pudo aplicar el cristal',
          body: `Windows tiene las transparencias desactivadas o este equipo no admite ese material; se usa fondo sólido.${cause ? ` (${cause})` : ''}`,
        });
      });
    }
    // pushBanner es estable en la práctica; no debe re-disparar el efecto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [material]);

  // Copia automática configurable: al abrir (una vez por sesión) y cada cierto tiempo.
  const autoBackupDoneRef = useRef<string>('');
  useEffect(() => {
    if (!sessionUser || sessionUser.role !== 'admin' || !IS_TAURI_RUNTIME) return;
    const bp = backupPrefs ?? { autoOnOpen: true, intervalHours: 4, keepCount: 10 };
    const run = () => { void dataAdapter.createVerifiedBackupNow('automatica', bp.keepCount).catch(() => undefined); };
    if (bp.autoOnOpen && autoBackupDoneRef.current !== sessionUser.id) {
      autoBackupDoneRef.current = sessionUser.id;
      run();
    }
    if (!bp.intervalHours || bp.intervalHours <= 0) return;
    const t = window.setInterval(run, bp.intervalHours * 60 * 60 * 1000);
    return () => window.clearInterval(t);
  }, [sessionUser, backupPrefs]);
  const accentHex = resolveAccentSwatch(accentPreset);

  const sidebarBg = material === 'solido'
    ? tokens.colorNeutralBackground2
    : effectiveMode === 'dark'
      ? `rgba(24, 30, 36, ${surfaceOpacity})`
      : `rgba(255, 255, 255, ${surfaceOpacity})`;

  const topBarOpacity = Math.max(0.12, surfaceOpacity - 0.08);
  const topBarBg = material === 'solido'
    ? tokens.colorNeutralBackground1
    : effectiveMode === 'dark'
      ? `rgba(24, 30, 36, ${topBarOpacity})`
      : `rgba(255, 255, 255, ${topBarOpacity})`;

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
              <AppSidebar
                collapsed={sidebarCollapsed}
                backgroundColor={sidebarBg}
                material={material}
                visibleNav={visibleNav}
                activeRoute={activeRoute}
                onNavigate={setActiveRoute}
                accentPreset={accentPreset}
                accentHex={accentHex}
                effectiveMode={effectiveMode}
                sessionUser={sessionUser}
                onOpenPasswordDialog={() => {
                  setPwdError(null);
                  setNewRecovery(null);
                  setPwdDialogOpen(true);
                }}
                onLogout={handleLogout}
              />
            )}

            {/* Área principal */}
            <div className={styles.mainCol}>
              {!(activeRoute === 'plantilla' && plantillaFullscreen) && (
                <AppTopHeader
                  backgroundColor={topBarBg}
                  material={material}
                  activeRoute={activeRoute}
                  onToggleSidebar={toggleSidebar}
                  notifications={notifications}
                  unreadCount={unreadCount}
                  onMarkAllRead={() => markAllNotifsRead.mutate()}
                  markAllPending={markAllNotifsRead.isPending}
                  onClear={() => clearNotifs.mutate()}
                  clearPending={clearNotifs.isPending}
                  onMarkRead={(id) => markNotifRead.mutate(id)}
                />
              )}

              {banners.length > 0 && (
                <div className={styles.bannersWrap}>
                  {banners.map((b) => (
                    <div key={b.id} style={{ position: 'relative', pointerEvents: 'auto', boxShadow: tokens.shadow16, borderRadius: '10px' }}>
                      <AvisoCard intent={b.intent} title={b.title} body={b.body} />
                      <Button appearance="transparent" icon={<DismissRegular />} aria-label="Cerrar notificación"
                        onClick={() => dismissBanner(b.id)}
                        style={{ position: 'absolute', top: '4px', right: '4px', minWidth: '28px', width: '28px', padding: 0 }} />
                    </div>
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
                <ErrorBoundary>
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
                </ErrorBoundary>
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
