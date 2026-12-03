import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound, ShieldCheck, UserRound } from 'lucide-react';

export type AuthMode = 'sign-in' | 'sign-up' | 'profile';

export type ProfileFormValues = {
  username: string;
  fullName: string;
  businessName: string;
  originType: 'domain' | 'location' | 'business';
  originValue: string;
  workPerformed: string;
  termsAccepted: true;
};

type AuthCardProps = {
  mode: AuthMode;
  email?: string | null;
  configured: boolean;
  firebaseConfigured?: boolean;
  busy?: boolean;
  error?: string | null;
  initialProfile?: Partial<ProfileFormValues> | null;
  onModeChange: (mode: AuthMode) => void;
  onSignIn: (email: string, password: string) => Promise<void>;
  onFirebaseSignIn?: (email: string, password: string) => Promise<void>;
  onSignUp: (email: string, password: string, profile: ProfileFormValues) => Promise<void>;
  onCompleteProfile: (profile: ProfileFormValues) => Promise<void>;
  onResetPassword: (email: string) => Promise<void>;
  onFirebaseResetPassword?: (email: string) => Promise<void>;
};

const defaultProfile: ProfileFormValues = {
  username: '',
  fullName: '',
  businessName: '',
  originType: 'domain',
  originValue: '',
  workPerformed: '',
  termsAccepted: true,
};

const inputClassName = 'min-h-11 rounded-xl border border-slate-300 bg-white px-3.5 font-normal text-slate-950 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:bg-slate-100';

export default function AuthCard({
  mode,
  email: emailProp,
  configured,
  firebaseConfigured = false,
  busy = false,
  error,
  initialProfile,
  onModeChange,
  onSignIn,
  onFirebaseSignIn,
  onSignUp,
  onCompleteProfile,
  onResetPassword,
  onFirebaseResetPassword,
}: AuthCardProps) {
  const [email, setEmail] = useState(emailProp ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [profile, setProfile] = useState<ProfileFormValues>({
    ...defaultProfile,
    ...initialProfile,
    termsAccepted: true,
  });
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (emailProp) setEmail(emailProp);
  }, [emailProp]);

  useEffect(() => {
    if (initialProfile) {
      setProfile({ ...defaultProfile, ...initialProfile, termsAccepted: true });
    }
  }, [initialProfile]);

  const updateProfile = <K extends keyof ProfileFormValues>(key: K, value: ProfileFormValues[K]) => {
    setProfile((current) => ({ ...current, [key]: value }));
  };

  const isProfileMode = mode === 'sign-up' || mode === 'profile';
  const profileEnabled = configured;
  const formEnabled = isProfileMode ? profileEnabled : configured;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError(null);

    if (mode === 'profile' ? !profileEnabled : !configured) {
      setLocalError(mode === 'profile' ? 'No hay una sesión verificada disponible.' : 'Supabase Auth no está configurado para este entorno.');
      return;
    }

    try {
      if (mode === 'sign-in') {
        await onSignIn(email.trim(), password);
        return;
      }

      if (!termsAccepted && mode === 'sign-up') {
        setLocalError('Debes confirmar la aceptación de los términos para continuar.');
        return;
      }

      if (mode === 'sign-up') {
        if (password.length < 8) {
          setLocalError('La contraseña debe tener al menos 8 caracteres.');
          return;
        }
        if (password !== confirmPassword) {
          setLocalError('Las contraseñas no coinciden.');
          return;
        }
        await onSignUp(email.trim(), password, profile);
        return;
      }

      if (!termsAccepted) {
        setLocalError('Debes confirmar la aceptación de los términos para continuar.');
        return;
      }
      await onCompleteProfile(profile);
    } catch (caught) {
      setLocalError(caught instanceof Error ? caught.message : 'No se pudo completar la solicitud.');
    }
  };

  const title = mode === 'sign-in'
    ? 'Qué bueno verte de nuevo'
    : mode === 'sign-up'
      ? 'Crea tu cuenta'
      : 'Completa tu perfil';
  const description = mode === 'sign-in'
    ? firebaseConfigured
      ? 'Inicia sesión con Supabase o con tu cuenta de Firebase.'
      : 'Inicia sesión con tu cuenta de Supabase.'
    : 'Tus datos conectan tu perfil con el trabajo y los puntos que generes.';

  return (
    <section className="w-full max-w-xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/10">
      <div className="border-b border-slate-100 bg-slate-50/80 px-6 py-6 sm:px-8">
        <div className="mb-5 flex size-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-600/20">
          {mode === 'sign-in' ? <KeyRound aria-hidden="true" size={21} /> : <UserRound aria-hidden="true" size={21} />}
        </div>
        <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-blue-700">Kernel Quest · SPV</p>
        <h1 className="text-2xl font-bold tracking-tight text-slate-950">{title}</h1>
        <p className="mt-2 max-w-md text-sm leading-6 text-slate-600">{description}</p>
      </div>

      <form onSubmit={submit} className="flex flex-col gap-5 px-6 py-6 sm:px-8">
        {!formEnabled && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-5 text-amber-900" role="status">
            Supabase Auth no está configurado para este entorno.
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-2 text-sm font-semibold text-slate-700 sm:col-span-2" htmlFor="auth-email">
            Correo electrónico
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              disabled={busy || mode === 'profile'}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={inputClassName}
            />
          </label>

          {mode !== 'profile' && (
            <label className="flex flex-col gap-2 text-sm font-semibold text-slate-700 sm:col-span-2" htmlFor="auth-password">
              Contraseña
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
                minLength={8}
                required
                disabled={busy || !formEnabled}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={inputClassName}
              />
            </label>
          )}

          {mode === 'sign-up' && (
            <label className="flex flex-col gap-2 text-sm font-semibold text-slate-700 sm:col-span-2" htmlFor="auth-confirm-password">
              Confirma tu contraseña
              <input
                id="auth-confirm-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                disabled={busy || !formEnabled}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className={inputClassName}
              />
            </label>
          )}

          {isProfileMode && (
            <>
              <label className="flex flex-col gap-2 text-sm font-semibold text-slate-700" htmlFor="profile-name">
                Nombre completo
                <input
                  id="profile-name"
                  type="text"
                  autoComplete="name"
                  minLength={2}
                  maxLength={120}
                  required
                  disabled={busy || !formEnabled}
                  value={profile.fullName}
                  onChange={(event) => updateProfile('fullName', event.target.value)}
                  className={inputClassName}
                />
              </label>
              <label className="flex flex-col gap-2 text-sm font-semibold text-slate-700" htmlFor="profile-username">
                Nombre de usuario
                <input
                  id="profile-username"
                  type="text"
                  autoComplete="username"
                  minLength={3}
                  maxLength={24}
                  pattern="[A-Za-z0-9_]+"
                  required
                  disabled={busy || !formEnabled}
                  value={profile.username}
                  onChange={(event) => updateProfile('username', event.target.value.toLowerCase())}
                  className={inputClassName}
                />
              </label>
              <label className="flex flex-col gap-2 text-sm font-semibold text-slate-700 sm:col-span-2" htmlFor="profile-business">
                Local o negocio
                <input
                  id="profile-business"
                  type="text"
                  autoComplete="organization"
                  minLength={2}
                  maxLength={120}
                  required
                  disabled={busy || !formEnabled}
                  value={profile.businessName}
                  onChange={(event) => updateProfile('businessName', event.target.value)}
                  className={inputClassName}
                />
              </label>
              <label className="flex flex-col gap-2 text-sm font-semibold text-slate-700" htmlFor="profile-origin-type">
                Tipo de origen
                <select
                  id="profile-origin-type"
                  required
                  disabled={busy || !formEnabled}
                  value={profile.originType}
                  onChange={(event) => updateProfile('originType', event.target.value as ProfileFormValues['originType'])}
                  className={inputClassName}
                >
                  <option value="domain">Dominio</option>
                  <option value="location">Ubicación</option>
                  <option value="business">Negocio</option>
                </select>
              </label>
              <label className="flex flex-col gap-2 text-sm font-semibold text-slate-700" htmlFor="profile-origin-value">
                Dominio, ubicación o negocio
                <input
                  id="profile-origin-value"
                  type="text"
                  minLength={2}
                  maxLength={190}
                  required
                  disabled={busy || !formEnabled}
                  value={profile.originValue}
                  onChange={(event) => updateProfile('originValue', event.target.value)}
                  className={inputClassName}
                />
              </label>
              <label className="flex flex-col gap-2 text-sm font-semibold text-slate-700 sm:col-span-2" htmlFor="profile-work">
                Trabajo que realizas
                <textarea
                  id="profile-work"
                  minLength={3}
                  maxLength={500}
                  required
                  rows={3}
                  disabled={busy || !formEnabled}
                  value={profile.workPerformed}
                  onChange={(event) => updateProfile('workPerformed', event.target.value)}
                  className="resize-y rounded-xl border border-slate-300 px-3.5 py-3 font-normal leading-5 text-slate-950 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:bg-slate-100"
                  aria-describedby="profile-work-help"
                />
                <span id="profile-work-help" className="font-normal text-slate-500">
                  Este resumen identifica tu perfil; los puntos siguen las reglas de actividad y validación vigentes.
                </span>
              </label>
              <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-5 text-slate-700 sm:col-span-2">
                <input
                  type="checkbox"
                  required
                  disabled={busy || !formEnabled}
                  checked={termsAccepted}
                  onChange={(event) => setTermsAccepted(event.target.checked)}
                  className="mt-0.5 size-4 accent-blue-600"
                />
                <span>He leído y acepto los términos de uso y la política de privacidad.</span>
              </label>
            </>
          )}
        </div>

        {(localError || error) && (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm leading-5 text-rose-800" role="alert">
            {localError ?? error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || !formEnabled}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-bold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-700 focus:outline-none focus:ring-4 focus:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Procesando…' : mode === 'sign-in' ? 'Iniciar sesión' : mode === 'sign-up' ? 'Crear cuenta' : 'Guardar perfil'}
          {!busy && <ArrowRight aria-hidden="true" size={17} />}
        </button>

        {mode === 'sign-in' ? (
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button type="button" onClick={() => onModeChange('sign-up')} className="font-semibold text-blue-700 hover:text-blue-900">
                Crear una cuenta
              </button>
              <button type="button" onClick={() => { setLocalError(null); onResetPassword(email.trim()).catch((caught) => setLocalError(caught instanceof Error ? caught.message : 'No se pudo enviar el enlace.')); }} disabled={!configured || !email.trim()} className="font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50">
                Restablecer contraseña de Supabase
              </button>
            </div>
            {firebaseConfigured && onFirebaseSignIn && (
              <button
                type="button"
                onClick={() => { setLocalError(null); onFirebaseSignIn(email.trim(), password).catch((caught) => setLocalError(caught instanceof Error ? caught.message : 'No se pudo iniciar sesión.')); }}
                disabled={busy || !email.trim() || !password}
                className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Iniciar sesión con Firebase
              </button>
            )}
            {firebaseConfigured && onFirebaseResetPassword && (
              <button
                type="button"
                onClick={() => { setLocalError(null); onFirebaseResetPassword(email.trim()).catch((caught) => setLocalError(caught instanceof Error ? caught.message : 'No se pudo enviar el enlace.')); }}
                disabled={busy || !email.trim()}
                className="self-start font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50"
              >
                Restablecer contraseña de Firebase
              </button>
            )}
          </div>
        ) : mode === 'sign-up' ? (
          <p className="text-center text-sm text-slate-600">
            ¿Ya tienes cuenta?{' '}
            <button type="button" onClick={() => onModeChange('sign-in')} className="font-semibold text-blue-700 hover:text-blue-900">
              Inicia sesión
            </button>
          </p>
        ) : (
          <div className="flex items-center gap-2 text-xs leading-5 text-slate-500">
            <ShieldCheck aria-hidden="true" size={16} className="shrink-0 text-emerald-600" />
            El perfil se vincula a tu identidad verificada de acceso.
          </div>
        )}
      </form>
    </section>
  );
}
