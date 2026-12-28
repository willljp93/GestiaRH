import { useEffect, useState } from 'react';
import {
  Avatar,
  Button,
  Card,
  Divider,
  Field,
  Input,
  makeStyles,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  Text,
  tokens,
} from '@fluentui/react-components';
import {
  ArrowLeftRegular,
  CheckmarkCircleRegular,
  CopyRegular,
  EyeOffRegular,
  EyeRegular,
  KeyResetRegular,
  KeyRegular,
  PersonAddRegular,
  PersonRegular,
  ShieldLockRegular,
  SignOutRegular,
} from '@fluentui/react-icons';
import { useQueryClient } from '@tanstack/react-query';
import { AppIcon } from './AppIcon';
import { dataAdapter, IS_TAURI_RUNTIME } from '../api/adapter';
import { qk, useLoginProfilesQuery, useSystemUiSettingsQuery } from '../api/hooks';
import { APP_VERSION, type LoginUserProfile, type SessionInfo } from '../api/types';
import { useAppStore } from '../store/useAppStore';

const useStyles = makeStyles({
  backdrop: {
    height: '100vh',
    width: '100vw',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px',
  },
  card: {
    width: '100%',
    maxWidth: '600px',
    padding: '28px',
    display: 'flex',
    flexDirection: 'column',
    gap: '16px',
    borderRadius: '10px',
    boxShadow: tokens.shadow28,
    backdropFilter: 'blur(22px) saturate(135%)',
  },
  brandHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: '14px',
  },
  brandTitles: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
  },
  profileGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
    gap: '10px',
  },
  profileTile: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '6px',
    padding: '14px 10px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    backgroundColor: tokens.colorNeutralBackground1,
    color: 'inherit',
    cursor: 'pointer',
    textAlign: 'center',
    transition: 'transform 140ms ease, border-color 140ms ease, box-shadow 140ms ease',
    ':hover': {
      borderTopColor: tokens.colorBrandStroke1,
      borderRightColor: tokens.colorBrandStroke1,
      borderBottomColor: tokens.colorBrandStroke1,
      borderLeftColor: tokens.colorBrandStroke1,
      transform: 'translateY(-1px)',
      boxShadow: tokens.shadow8,
    },
  },
  selectedHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '10px',
    padding: '10px 12px',
    borderRadius: '8px',
    border: `1px solid ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorSubtleBackgroundSelected,
  },
  previewRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  previewButtons: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: '8px',
  },
  recoveryBox: {
    padding: '12px',
    borderRadius: '6px',
    border: `1px solid ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorSubtleBackgroundSelected,
    display: 'flex',
    flexDirection: 'column',
    gap: '8px',
  },
  metaFooter: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: '12px',
    color: tokens.colorNeutralForeground3,
    paddingTop: '4px',
  },
});

interface AuthGateProps {
  onAuthenticated: (session: SessionInfo) => void;
  forceChangeSession?: SessionInfo | null;
  onLogout?: () => void;
}

type AuthMode =
  | 'checking'
  | 'bootstrap'
  | 'institution_setup'
  | 'login'
  | 'recover'
  | 'force_change'
  | 'show_recovery_once';

export function AuthGate({ onAuthenticated, forceChangeSession, onLogout }: AuthGateProps) {
  const styles = useStyles();
  const qc = useQueryClient();
  const [mode, setMode] = useState<AuthMode>(
    forceChangeSession ? 'force_change' : IS_TAURI_RUNTIME ? 'checking' : 'login'
  );
  const [institutionDraft, setInstitutionDraft] = useState('');

  const [username, setUsername] = useState(forceChangeSession?.user.username ?? '');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [needsCurrentPasswordInput, setNeedsCurrentPasswordInput] = useState(
    Boolean(forceChangeSession)
  );

  const [pendingSession, setPendingSession] = useState<SessionInfo | null>(
    forceChangeSession ?? null
  );
  const [oneTimeRecoveryCode, setOneTimeRecoveryCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const { data: profiles = [] } = useLoginProfilesQuery();
  const { data: sysUiSettings } = useSystemUiSettingsQuery();

  const [selectedProfile, setSelectedProfile] = useState<LoginUserProfile | null>(null);
  const [manualMode, setManualMode] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);

  const pickerEnabled = (sysUiSettings?.loginPickerEnabled ?? true) && profiles.length > 0;
  const showAvatars = sysUiSettings?.showAvatarsInLogin ?? true;
  const institutionSubtitle =
    sysUiSettings?.institutionName?.trim() || 'Gestión Integral de Recursos Humanos';

  useEffect(() => {
    if (forceChangeSession) {
      setPendingSession(forceChangeSession);
      setUsername(forceChangeSession.user.username);
      setMode((prev) => (prev === 'show_recovery_once' ? prev : 'force_change'));
      return;
    }
    if (!IS_TAURI_RUNTIME) return;
    let active = true;
    dataAdapter
      .checkFirstRun()
      .then((needsSetup) => {
        if (active) setMode(needsSetup ? 'bootstrap' : 'login');
      })
      .catch((err) => {
        if (active) {
          setMode('login');
          setError(err instanceof Error ? err.message : 'Error comprobando estado inicial.');
        }
      });
    return () => {
      active = false;
    };
  }, [forceChangeSession]);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !displayName.trim()) {
      setError('Complete usuario y nombre visible del administrador inicial.');
      return;
    }
    if (password.length < 8) {
      setError('La contraseña inicial debe tener al menos 8 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setLoading(true);
    try {
      const res = await dataAdapter.bootstrapAdmin(username.trim(), displayName.trim(), password);
      setPendingSession(res.session);
      setOneTimeRecoveryCode(res.recoveryCode);
      setCopiedCode(false);
      setPassword('');
      setConfirmPassword('');
      setInstitutionDraft(sysUiSettings?.institutionName?.trim() || '');
      setMode('institution_setup');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear el administrador inicial.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveInstitutionSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanName = institutionDraft.trim();
    if (!cleanName) {
      setError('Indique el nombre del centro o institución para continuar.');
      return;
    }
    if (!pendingSession) {
      setMode('login');
      return;
    }
    setLoading(true);
    const prevToken = useAppStore.getState().sessionToken;
    try {
      useAppStore.setState({ sessionToken: pendingSession.token });
      const saved = await dataAdapter.saveSystemUiSettings({
        loginPickerEnabled: sysUiSettings?.loginPickerEnabled ?? true,
        showAvatarsInLogin: sysUiSettings?.showAvatarsInLogin ?? true,
        institutionName: cleanName,
      });
      qc.setQueryData(qk.systemUiSettings, saved);
      setMode('show_recovery_once');
    } catch (err) {
      useAppStore.setState({ sessionToken: prevToken });
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar el nombre del centro.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent, explicitUsername?: string) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    const targetUser = (explicitUsername ?? username).trim();
    if (!targetUser) {
      setError('Seleccione una cuenta o ingrese el nombre de usuario.');
      return;
    }
    if (!IS_TAURI_RUNTIME && selectedProfile && !manualMode) {
      setLoading(true);
      try {
        const user = await dataAdapter.previewLoginByUsername(selectedProfile.username);
        onAuthenticated({
          user,
          token: `preview-${user.id}`,
          expiresAt: new Date(Date.now() + 12 * 3600 * 1000).toISOString(),
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error al iniciar vista previa.');
      } finally {
        setLoading(false);
      }
      return;
    }
    if (!password) {
      setError('Ingrese su contraseña de la aplicación.');
      return;
    }
    setLoading(true);
    try {
      const session = await dataAdapter.login(targetUser, password);
      if (session.user.mustChangePassword) {
        const { useAppStore } = await import('../store/useAppStore');
        useAppStore.getState().setSession(session);
        setUsername(targetUser);
        setPendingSession(session);
        setNeedsCurrentPasswordInput(false);
        setRecoveryInput('');
        setConfirmPassword('');
        setMode('force_change');
      } else {
        onAuthenticated(session);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setLoading(false);
    }
  };

  const handleForceChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!pendingSession) {
      setMode('login');
      return;
    }
    if (!password) {
      setError('Ingrese su contraseña actual o temporal.');
      return;
    }
    const newPwd = recoveryInput;
    if (newPwd.length < 8) {
      setError('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (newPwd === password) {
      setError('La nueva contraseña debe ser diferente a la actual o temporal.');
      return;
    }
    if (newPwd !== confirmPassword) {
      setError('La confirmación de nueva contraseña no coincide.');
      return;
    }
    setLoading(true);
    try {
      const res = await dataAdapter.changePassword(password, newPwd);
      const updatedUser = await dataAdapter.validateSession();
      setPendingSession({ ...pendingSession, user: updatedUser });
      setOneTimeRecoveryCode(res.newRecoveryCode);
      setCopiedCode(false);
      setPassword('');
      setRecoveryInput('');
      setConfirmPassword('');
      setNeedsCurrentPasswordInput(false);
      setMode('show_recovery_once');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !recoveryInput.trim()) {
      setError('Ingrese usuario y código de recuperación.');
      return;
    }
    if (password.length < 8) {
      setError('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setLoading(true);
    try {
      const res = await dataAdapter.recoverPassword(
        username.trim(),
        recoveryInput.trim(),
        password
      );
      setPendingSession(null);
      setOneTimeRecoveryCode(res.newRecoveryCode);
      setCopiedCode(false);
      setPassword('');
      setConfirmPassword('');
      setRecoveryInput('');
      setInfoMsg(
        'Contraseña restablecida. El código anterior quedó invalidado y se generó un nuevo código de recuperación de un solo uso.'
      );
      setMode('show_recovery_once');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Código de recuperación inválido.');
    } finally {
      setLoading(false);
    }
  };

  const handlePreviewEnter = async (role: 'admin' | 'reader', canExport = true) => {
    setError(null);
    setLoading(true);
    try {
      const user = await dataAdapter.previewLoginByRole(role, canExport);
      onAuthenticated({
        user,
        token: `preview-${user.id}`,
        expiresAt: new Date(Date.now() + 12 * 3600 * 1000).toISOString(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al iniciar vista previa.');
    } finally {
      setLoading(false);
    }
  };

  const copyRecovery = async () => {
    if (!oneTimeRecoveryCode) return;
    try {
      await navigator.clipboard.writeText(oneTimeRecoveryCode);
      setCopiedCode(true);
    } catch {
      setCopiedCode(false);
    }
  };

  return (
    <div className={styles.backdrop}>
      <Card className={styles.card}>
        <div className={styles.brandHeader}>
          <AppIcon size={58} />
          <div className={styles.brandTitles}>
            <Text size={600} weight="semibold">
              GestiaRH
            </Text>
            <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
              {institutionSubtitle}
            </Text>
          </div>
        </div>

        {!IS_TAURI_RUNTIME && (
          <MessageBar intent="info" layout="multiline">
            <MessageBarBody>
              <MessageBarTitle>Vista de prueba</MessageBarTitle>
              Pantalla de revisión con datos de ejemplo. No contiene información real de personal.
            </MessageBarBody>
          </MessageBar>
        )}

        {error && (
          <MessageBar intent="error" layout="multiline">
            <MessageBarBody>{error}</MessageBarBody>
          </MessageBar>
        )}

        {infoMsg && (
          <MessageBar intent="success" layout="multiline">
            <MessageBarBody>{infoMsg}</MessageBarBody>
          </MessageBar>
        )}

        {mode === 'checking' && (
          <Text size={300}>Preparando el sistema…</Text>
        )}

        {mode === 'bootstrap' && (
          <form className={styles.form} onSubmit={handleBootstrap}>
            <MessageBar intent="warning" layout="multiline">
              <MessageBarBody>
                <MessageBarTitle>Primer uso — Crear cuenta administradora</MessageBarTitle>
                Aún no hay usuarios registrados. Cree su usuario administrador y guarde el código de recuperación que se mostrará al final.
              </MessageBarBody>
            </MessageBar>
            <Field label="Usuario administrador *">
              <Input
                contentBefore={<PersonAddRegular />}
                value={username}
                onChange={(_, d) => setUsername(d.value)}
                placeholder="Ej. admin.hospital"
                autoComplete="username"
              />
            </Field>
            <Field label="Nombre visible *">
              <Input
                value={displayName}
                onChange={(_, d) => setDisplayName(d.value)}
                placeholder="Ej. Lic. Recursos Humanos"
              />
            </Field>
            <Field label="Contraseña (mín. 8 caracteres) *">
              <Input
                type={showPwd ? 'text' : 'password'}
                contentBefore={<KeyRegular />}
                contentAfter={
                  <Button
                    type="button"
                    size="small"
                    appearance="transparent"
                    icon={showPwd ? <EyeOffRegular /> : <EyeRegular />}
                    aria-label={showPwd ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowPwd((v) => !v)}
                  />
                }
                value={password}
                onChange={(_, d) => setPassword(d.value)}
                autoComplete="new-password"
              />
            </Field>
            <Field label="Confirmar contraseña *">
              <Input
                type={showConfirmPwd ? 'text' : 'password'}
                contentBefore={<KeyRegular />}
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
                value={confirmPassword}
                onChange={(_, d) => setConfirmPassword(d.value)}
                autoComplete="new-password"
              />
            </Field>
            <Button type="submit" appearance="primary" disabled={loading} icon={<ShieldLockRegular />}>
              {loading ? 'Creando cuenta…' : 'Crear administrador inicial'}
            </Button>
          </form>
        )}

        {mode === 'institution_setup' && (
          <form className={styles.form} onSubmit={handleSaveInstitutionSetup}>
            <MessageBar intent="info" layout="multiline">
              <MessageBarBody>
                <MessageBarTitle>Paso 2 — Nombre de su centro o institución</MessageBarTitle>
                Este nombre aparecerá en la pantalla de acceso y en cada Tarjeta del trabajador. Podrá ajustarlo después desde Ajustes.
              </MessageBarBody>
            </MessageBar>
            <Field label="Nombre visible del centro *">
              <Input
                autoFocus
                value={institutionDraft}
                onChange={(_, d) => setInstitutionDraft(d.value)}
                placeholder="Ej. Policlínico Docente / Hospital General"
              />
            </Field>
            <Button type="submit" appearance="primary" disabled={loading}>
              {loading ? 'Guardando…' : 'Guardar nombre y continuar'}
            </Button>
          </form>
        )}

        {mode === 'login' && pickerEnabled && !manualMode && (
          <div className={styles.form}>
            {!selectedProfile ? (
              <>
                <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
                  Seleccione su cuenta de la aplicación para continuar:
                </Text>
                <div className={styles.profileGrid}>
                  {profiles.map((profile) => (
                    <button
                      key={profile.id}
                      type="button"
                      className={styles.profileTile}
                      onClick={() => {
                        setError(null);
                        setInfoMsg(null);
                        setPassword('');
                        setSelectedProfile(profile);
                      }}
                    >
                      <Avatar
                        size={56}
                        name={profile.displayName || profile.username}
                        image={
                          showAvatars && profile.avatarData
                            ? { src: profile.avatarData }
                            : undefined
                        }
                      />
                      <Text
                        size={200}
                        weight="semibold"
                        style={{
                          maxWidth: '100%',
                          lineHeight: '1.25',
                          whiteSpace: 'normal',
                          wordBreak: 'break-word',
                        }}
                      >
                        {profile.displayName}
                      </Text>
                      <Text
                        size={100}
                        className="mono-num"
                        style={{ color: tokens.colorNeutralForeground3 }}
                      >
                        @{profile.username}
                      </Text>
                      <Text size={100} style={{ color: tokens.colorNeutralForeground3 }}>
                        {profile.role === 'admin' ? 'Administrador' : 'Solo lectura'}
                      </Text>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <form
                key={selectedProfile.id}
                className={`${styles.form} login-pwd-reveal`}
                onSubmit={(e) => handleLogin(e, selectedProfile.username)}
              >
                <div className={styles.selectedHeader}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                    <Avatar
                      size={48}
                      name={selectedProfile.displayName || selectedProfile.username}
                      image={
                        showAvatars && selectedProfile.avatarData
                          ? { src: selectedProfile.avatarData }
                          : undefined
                      }
                    />
                    <div style={{ minWidth: 0 }}>
                      <Text
                        size={300}
                        weight="semibold"
                        style={{
                          display: 'block',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {selectedProfile.displayName}
                      </Text>
                      <Text
                        size={100}
                        className="mono-num"
                        style={{ color: tokens.colorNeutralForeground3 }}
                      >
                        @{selectedProfile.username} ·{' '}
                        {selectedProfile.role === 'admin' ? 'Administrador' : 'Solo lectura'}
                      </Text>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="small"
                    appearance="subtle"
                    icon={<ArrowLeftRegular />}
                    onClick={() => {
                      setSelectedProfile(null);
                      setPassword('');
                      setError(null);
                    }}
                  >
                    Cambiar
                  </Button>
                </div>

                {IS_TAURI_RUNTIME ? (
                  <Field label="Contraseña">
                    <Input
                      type={showPwd ? 'text' : 'password'}
                      autoFocus
                      contentBefore={<KeyRegular />}
                      contentAfter={
                        <Button
                          type="button"
                          size="small"
                          appearance="transparent"
                          icon={showPwd ? <EyeOffRegular /> : <EyeRegular />}
                          aria-label={showPwd ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setShowPwd((v) => !v)}
                        />
                      }
                      value={password}
                      onChange={(_, d) => setPassword(d.value)}
                      placeholder="Escriba su contraseña"
                      autoComplete="current-password"
                    />
                  </Field>
                ) : (
                  <Text size={200} style={{ color: tokens.colorNeutralForeground3 }}>
                    Vista de prueba: entre directamente para revisar esta cuenta con datos de ejemplo.
                  </Text>
                )}

                <Button
                  type="submit"
                  appearance="primary"
                  disabled={loading}
                  icon={<ShieldLockRegular />}
                >
                  {loading ? 'Verificando…' : 'Entrar'}
                </Button>
              </form>
            )}

            <Text size={100} style={{ color: tokens.colorNeutralForeground3, textAlign: 'center' }}>
              Elija su cuenta del sistema para ingresar.
            </Text>

            <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <Button
                type="button"
                appearance="subtle"
                size="small"
                icon={<PersonRegular />}
                onClick={() => {
                  setError(null);
                  setSelectedProfile(null);
                  setPassword('');
                  setManualMode(true);
                }}
              >
                Usar otro usuario manualmente
              </Button>
              {IS_TAURI_RUNTIME && (
                <Button
                  type="button"
                  appearance="subtle"
                  size="small"
                  icon={<KeyResetRegular />}
                  onClick={() => {
                    setError(null);
                    setInfoMsg(null);
                    setPassword('');
                    setConfirmPassword('');
                    setRecoveryInput('');
                    setUsername(selectedProfile?.username ?? '');
                    setMode('recover');
                  }}
                >
                  Usar código de recuperación
                </Button>
              )}
            </div>
          </div>
        )}

        {mode === 'login' && (!pickerEnabled || manualMode) && (
          <form className={styles.form} onSubmit={(e) => handleLogin(e)}>
            <Field label="Usuario">
              <Input
                contentBefore={<PersonRegular />}
                value={username}
                onChange={(_, d) => setUsername(d.value)}
                placeholder="Ej. usuario.institucional"
                autoComplete="username"
              />
            </Field>
            <Field label="Contraseña">
              <Input
                type={showPwd ? 'text' : 'password'}
                contentBefore={<KeyRegular />}
                contentAfter={
                  <Button
                    type="button"
                    size="small"
                    appearance="transparent"
                    icon={showPwd ? <EyeOffRegular /> : <EyeRegular />}
                    aria-label={showPwd ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowPwd((v) => !v)}
                  />
                }
                value={password}
                onChange={(_, d) => setPassword(d.value)}
                placeholder="Escriba su contraseña"
                autoComplete="current-password"
              />
            </Field>
            <Button type="submit" appearance="primary" disabled={loading} icon={<ShieldLockRegular />}>
              {loading ? 'Verificando…' : 'Iniciar sesión'}
            </Button>
            {pickerEnabled && manualMode && (
              <Button
                type="button"
                appearance="subtle"
                size="small"
                icon={<ArrowLeftRegular />}
                onClick={() => {
                  setError(null);
                  setManualMode(false);
                }}
              >
                Volver a las tarjetas de cuentas
              </Button>
            )}
            {IS_TAURI_RUNTIME && (
              <Button
                type="button"
                appearance="subtle"
                size="small"
                icon={<KeyResetRegular />}
                onClick={() => {
                  setError(null);
                  setInfoMsg(null);
                  setPassword('');
                  setConfirmPassword('');
                  setRecoveryInput('');
                  setMode('recover');
                }}
              >
                Usar código de recuperación de un solo uso
              </Button>
            )}
          </form>
        )}

        {mode === 'recover' && (
          <form className={styles.form} onSubmit={handleRecover}>
            <MessageBar intent="info" layout="multiline">
              <MessageBarBody>
                <MessageBarTitle>Recuperación local sin correo</MessageBarTitle>
                Introduzca el código de recuperación entregado al crear la cuenta. Se consumirá y se emitirá uno nuevo.
              </MessageBarBody>
            </MessageBar>
            <Field label="Usuario *">
              <Input
                contentBefore={<PersonRegular />}
                value={username}
                onChange={(_, d) => setUsername(d.value)}
                autoComplete="username"
              />
            </Field>
            <Field label="Código de recuperación *">
              <Input
                className="mono-num"
                value={recoveryInput}
                onChange={(_, d) => setRecoveryInput(d.value)}
                placeholder="RH-XXXX-XXXX-XXXX"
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
                value={password}
                onChange={(_, d) => setPassword(d.value)}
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
                value={confirmPassword}
                onChange={(_, d) => setConfirmPassword(d.value)}
                autoComplete="new-password"
              />
            </Field>
            <Button type="submit" appearance="primary" disabled={loading} icon={<KeyResetRegular />}>
              {loading ? 'Validando…' : 'Restablecer contraseña'}
            </Button>
            <Button
              type="button"
              appearance="subtle"
              size="small"
              onClick={() => {
                setError(null);
                setMode('login');
              }}
            >
              Volver a iniciar sesión
            </Button>
          </form>
        )}

        {mode === 'force_change' && (
          <form className={styles.form} onSubmit={handleForceChange}>
            <MessageBar intent="warning" layout="multiline">
              <MessageBarBody>
                <MessageBarTitle>Cambio obligatorio de contraseña</MessageBarTitle>
                Su cuenta ({username}) requiere definir una contraseña personal antes de acceder.
              </MessageBarBody>
            </MessageBar>
            {needsCurrentPasswordInput && (
              <Field label="Contraseña actual o temporal *">
                <Input
                  type={showPwd ? 'text' : 'password'}
                  contentAfter={
                    <Button
                      type="button"
                      size="small"
                      appearance="transparent"
                      icon={showPwd ? <EyeOffRegular /> : <EyeRegular />}
                      aria-label={showPwd ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setShowPwd((v) => !v)}
                    />
                  }
                  value={password}
                  onChange={(_, d) => setPassword(d.value)}
                  autoComplete="current-password"
                />
              </Field>
            )}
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
                value={recoveryInput}
                onChange={(_, d) => setRecoveryInput(d.value)}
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
                value={confirmPassword}
                onChange={(_, d) => setConfirmPassword(d.value)}
                autoComplete="new-password"
              />
            </Field>
            <Button type="submit" appearance="primary" disabled={loading} icon={<ShieldLockRegular />}>
              {loading ? 'Guardando…' : 'Actualizar contraseña y continuar'}
            </Button>
            <Button
              type="button"
              appearance="subtle"
              size="small"
              icon={<SignOutRegular />}
              onClick={() => {
                setPendingSession(null);
                setPassword('');
                setRecoveryInput('');
                setConfirmPassword('');
                setError(null);
                setMode('login');
                onLogout?.();
              }}
            >
              Cerrar sesión
            </Button>
          </form>
        )}

        {mode === 'show_recovery_once' && oneTimeRecoveryCode && (
          <div className={styles.recoveryBox}>
            <Text weight="semibold" size={400}>
              Código de recuperación (se muestra una sola vez)
            </Text>
            <Text size={200} style={{ color: tokens.colorNeutralForeground2 }}>
              Guarde este código en un lugar seguro. Se protege de forma cifrada y le permitirá recuperar el acceso si olvida su contraseña.
            </Text>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <Input
                readOnly
                className="mono-num"
                value={oneTimeRecoveryCode}
                style={{ flex: 1, fontWeight: 600 }}
              />
              <Button
                appearance="outline"
                icon={copiedCode ? <CheckmarkCircleRegular /> : <CopyRegular />}
                onClick={copyRecovery}
              >
                {copiedCode ? 'Copiado' : 'Copiar'}
              </Button>
            </div>
            <Button
              appearance="primary"
              onClick={() => {
                if (pendingSession) {
                  onAuthenticated(pendingSession);
                } else {
                  setOneTimeRecoveryCode(null);
                  setMode('login');
                }
              }}
            >
              {pendingSession ? 'Entrar al sistema' : 'Ir a iniciar sesión'}
            </Button>
          </div>
        )}

        {!IS_TAURI_RUNTIME && mode === 'login' && (
          <>
            <Divider>Acceso rápido de prueba</Divider>
            <div className={styles.previewRow}>
              <div className={styles.previewButtons}>
                <Button
                  appearance="outline"
                  disabled={loading}
                  onClick={() => handlePreviewEnter('admin', true)}
                >
                  Administrador
                </Button>
                <Button
                  appearance="outline"
                  disabled={loading}
                  onClick={() => handlePreviewEnter('reader', true)}
                >
                  Solo lectura
                </Button>
              </div>
              <Button
                appearance="subtle"
                size="small"
                icon={<SignOutRegular />}
                disabled={loading}
                onClick={() => handlePreviewEnter('reader', false)}
              >
                Lector sin permiso de exportación
              </Button>
            </div>
          </>
        )}

        <div className={styles.metaFooter}>
          <span>GestiaRH · Versión {APP_VERSION}</span>
          <span>Datos guardados en este equipo</span>
        </div>
      </Card>
    </div>
  );
}
