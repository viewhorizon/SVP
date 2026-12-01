import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import useSWR from 'swr';
import { Link2, MailCheck, ShieldCheck } from 'lucide-react';
import { getFirebaseClientAuth, isFirebaseClientConfigured } from '../services/firebaseAuthClient';
import { getSupabaseClient, isSupabaseConfigured } from '../services/supabaseAuthClient';
import AuthCard, { type AuthMode, type ProfileFormValues } from './AuthCard';

type Profile = {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  businessName: string | null;
  originType: string | null;
  originValue: string | null;
  workPerformed: string | null;
  pointsBalance: number;
};

type ApiProfileResponse = { profile: Profile };
type ActiveIdentity =
  | { provider: 'firebase'; user: FirebaseUser; uid: string; email: string | null; emailVerified: boolean }
  | { provider: 'supabase'; user: SupabaseUser; uid: string; email: string | null; emailVerified: boolean };

function getApiError(body: unknown, fallback: string) {
  if (body && typeof body === 'object' && 'message' in body) {
    const message = (body as { message?: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.join(', ');
  }
  if (body && typeof body === 'object' && 'error' in body && typeof (body as { error?: unknown }).error === 'string') {
    return (body as { error: string }).error;
  }
  return fallback;
}

function getSupabaseErrorMessage(error: unknown, isSignIn = false) {
  const code = error && typeof error === 'object' && 'code' in error
    ? String((error as { code?: unknown }).code)
    : '';
  const status = error && typeof error === 'object' && 'status' in error
    ? Number((error as { status?: unknown }).status)
    : 0;

  if (isSignIn && ['invalid_credentials', 'invalid_grant', 'user_not_found'].includes(code)) {
    return 'El correo o la contraseña no son correctos.';
  }
  if (code === 'weak_password') return 'La contraseña debe tener al menos 8 caracteres.';
  if (code === 'email_not_confirmed') return 'Confirma tu correo antes de iniciar sesión.';
  if (code === 'over_email_send_rate_limit' || status === 429) return 'Se alcanzó el límite de intentos. Espera un momento y vuelve a intentarlo.';
  if (code === 'user_already_exists' || code === 'email_exists') {
    return 'No se pudo crear la cuenta. Si ya tienes una, inicia sesión con ella.';
  }
  if (error instanceof TypeError) return 'No se pudo conectar con el servicio de autenticación.';
  return 'No se pudo completar la solicitud. Inténtalo de nuevo.';
}

function getProfileFromMetadata(user: SupabaseUser): Partial<ProfileFormValues> | null {
  const raw = user.user_metadata?.profile;
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const originType = data.originType === 'location' || data.originType === 'business' ? data.originType : 'domain';
  return {
    username: typeof data.username === 'string' ? data.username.slice(0, 24) : '',
    fullName: typeof data.fullName === 'string' ? data.fullName.slice(0, 120) : '',
    businessName: typeof data.businessName === 'string' ? data.businessName.slice(0, 120) : '',
    originType,
    originValue: typeof data.originValue === 'string' ? data.originValue.slice(0, 190) : '',
    workPerformed: typeof data.workPerformed === 'string' ? data.workPerformed.slice(0, 500) : '',
  };
}

async function getIdentityToken(identity: ActiveIdentity) {
  if (identity.provider === 'firebase') return identity.user.getIdToken(true);
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (error || !data.session || data.session.user.id !== identity.uid) {
    throw new Error('Tu sesión de Supabase venció. Inicia sesión nuevamente.');
  }
  return data.session.access_token;
}

async function fetchProfile(identity: ActiveIdentity): Promise<Profile | null> {
  const token = await getIdentityToken(identity);
  const response = await fetch('/api/auth/profile', {
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Auth-Provider': identity.provider,
    },
  });
  if (response.status === 404) return null;

  const body = (await response.json().catch(() => null)) as ApiProfileResponse | unknown;
  if (!response.ok) throw new Error(getApiError(body, 'No se pudo cargar el perfil.'));
  return (body as ApiProfileResponse).profile;
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const firebaseConfigured = isFirebaseClientConfigured();
  const supabaseConfigured = isSupabaseConfigured();
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [supabaseUser, setSupabaseUser] = useState<SupabaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [mode, setMode] = useState<AuthMode>(() => supabaseConfigured ? 'sign-up' : 'sign-in');
  const [pendingProfile, setPendingProfile] = useState<Partial<ProfileFormValues> | null>(null);
  const [profileSetupOpen, setProfileSetupOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let firebaseReady = !firebaseConfigured;
    let supabaseReady = !supabaseConfigured;
    let firebaseUnsubscribe: (() => void) | undefined;
    let supabaseUnsubscribe: (() => void) | undefined;
    let disposed = false;

    const markReady = () => {
      if (!disposed && firebaseReady && supabaseReady) setAuthReady(true);
    };

    if (firebaseConfigured) {
      try {
        firebaseUnsubscribe = onAuthStateChanged(getFirebaseClientAuth(), (user) => {
          setFirebaseUser(user);
          firebaseReady = true;
          markReady();
        }, () => {
          setAuthError('No se pudo consultar la sesión de Firebase.');
          firebaseReady = true;
          markReady();
        });
      } catch {
        setAuthError('No se pudo iniciar Firebase Authentication.');
        firebaseReady = true;
        markReady();
      }
    }

    if (supabaseConfigured) {
      try {
        const { data } = getSupabaseClient().auth.onAuthStateChange((_event, session) => {
          const user = session?.user ?? null;
          setSupabaseUser(user);
          if (user) setPendingProfile(getProfileFromMetadata(user));
          supabaseReady = true;
          markReady();
        });
        supabaseUnsubscribe = () => data.subscription.unsubscribe();
      } catch {
        setAuthError('No se pudo iniciar Supabase Authentication.');
        supabaseReady = true;
        markReady();
      }
    }

    markReady();
    return () => {
      disposed = true;
      firebaseUnsubscribe?.();
      supabaseUnsubscribe?.();
    };
  }, [firebaseConfigured, supabaseConfigured]);

  const identity = useMemo<ActiveIdentity | null>(() => {
    if (supabaseUser) {
      return {
        provider: 'supabase',
        user: supabaseUser,
        uid: supabaseUser.id,
        email: supabaseUser.email ?? null,
        emailVerified: Boolean(supabaseUser.email_confirmed_at || supabaseUser.confirmed_at),
      };
    }
    if (firebaseUser) {
      return {
        provider: 'firebase',
        user: firebaseUser,
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        emailVerified: firebaseUser.emailVerified,
      };
    }
    return null;
  }, [firebaseUser, supabaseUser]);

  const profileKey = identity?.emailVerified ? ['spv-profile', identity.provider, identity.uid] : null;
  const {
    data: profile,
    error: profileError,
    isLoading: profileLoading,
    mutate: mutateProfile,
  } = useSWR<Profile | null>(profileKey, () => fetchProfile(identity!));

  const saveProfile = useCallback(async (values: ProfileFormValues) => {
    if (!identity || !identity.emailVerified) throw new Error('Verifica tu correo antes de guardar el perfil.');
    const token = await getIdentityToken(identity);
    const response = await fetch('/api/auth/profile', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Auth-Provider': identity.provider,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: identity.email, ...values }),
    });
    const body = (await response.json().catch(() => null)) as ApiProfileResponse | unknown;
    if (!response.ok) throw new Error(getApiError(body, 'No se pudo guardar el perfil.'));
    setPendingProfile(null);
    setProfileSetupOpen(false);
    await mutateProfile();
  }, [identity, mutateProfile]);

  const handleSignIn = async (email: string, password: string) => {
    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      const { error } = await getSupabaseClient().auth.signInWithPassword({ email, password });
      if (error) throw error;
    } catch (error) {
      throw new Error(getSupabaseErrorMessage(error, true));
    } finally {
      setBusy(false);
    }
  };

  const handleLegacySignIn = async (email: string, password: string) => {
    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      await signInWithEmailAndPassword(getFirebaseClientAuth(), email, password);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
      if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        throw new Error('El correo o la contraseña no son correctos.');
      }
      if (code === 'auth/too-many-requests') throw new Error('Demasiados intentos. Espera un momento y vuelve a intentarlo.');
      throw new Error('No se pudo iniciar sesión con la cuenta anterior.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignUp = async (email: string, password: string, values: ProfileFormValues) => {
    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      const redirectTo = import.meta.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL || `${window.location.origin}/auth/callback`;
      const { error } = await getSupabaseClient().auth.signUp({
        email,
        password,
        options: { emailRedirectTo: redirectTo, data: { profile: values } },
      });
      if (error) throw error;
      setPendingProfile(values);
      setStatusMessage('Te enviamos un correo de verificación. Confirma tu dirección para continuar con el perfil.');
    } catch (error) {
      throw new Error(getSupabaseErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const handleMigrate = async (email: string, password: string) => {
    const legacyEmail = firebaseUser?.email?.trim().toLowerCase();
    if (!firebaseUser || !firebaseUser.emailVerified || !legacyEmail || legacyEmail !== email.trim().toLowerCase()) {
      throw new Error('Inicia sesión con la cuenta Firebase verificada que quieras conservar.');
    }

    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      const redirectTo = import.meta.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL || `${window.location.origin}/auth/callback`;
      const { error } = await getSupabaseClient().auth.signUp({
        email: legacyEmail,
        password,
        options: { emailRedirectTo: redirectTo },
      });
      if (error) throw error;
      setStatusMessage('Confirma el correo de Supabase. Mantendremos tu cuenta anterior y sus puntos hasta completar la vinculación.');
    } catch (error) {
      throw new Error(getSupabaseErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const handleMigrateExisting = async (email: string, password: string) => {
    const legacyEmail = firebaseUser?.email?.trim().toLowerCase();
    if (!firebaseUser || !firebaseUser.emailVerified || !legacyEmail || legacyEmail !== email.trim().toLowerCase()) {
      throw new Error('Usa el mismo correo verificado de tu cuenta anterior.');
    }
    await handleSignIn(legacyEmail, password);
  };

  const handleResetPassword = async (email: string) => {
    setBusy(true);
    setAuthError(null);
    try {
      const redirectTo = import.meta.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL || `${window.location.origin}/auth/callback`;
      const { error } = await getSupabaseClient().auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw error;
      setStatusMessage('Si existe una cuenta para ese correo, recibirás instrucciones para restablecer la contraseña.');
    } catch (error) {
      throw new Error(getSupabaseErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const handleLegacyResetPassword = async (email: string) => {
    setBusy(true);
    setAuthError(null);
    try {
      await sendPasswordResetEmail(getFirebaseClientAuth(), email);
      setStatusMessage('Si existe una cuenta anterior para ese correo, recibirás instrucciones para restablecer la contraseña.');
    } catch {
      setStatusMessage('Si existe una cuenta anterior para ese correo, recibirás instrucciones para restablecer la contraseña.');
    } finally {
      setBusy(false);
    }
  };

  const verifyLegacyEmail = async () => {
    if (!firebaseUser) return;
    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      await reload(firebaseUser);
      await firebaseUser.getIdToken(true);
      if (firebaseUser.emailVerified) setStatusMessage('Correo verificado. Ya puedes continuar.');
      else setStatusMessage('Aún no vemos la verificación. Abre el enlace del correo y vuelve a comprobar.');
    } catch {
      setAuthError('No se pudo comprobar el correo. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    try {
      await Promise.allSettled([
        supabaseConfigured ? getSupabaseClient().auth.signOut() : Promise.resolve(),
        firebaseConfigured ? signOut(getFirebaseClientAuth()) : Promise.resolve(),
      ]);
    } finally {
      setPendingProfile(null);
      setProfileSetupOpen(false);
      setStatusMessage(null);
      setAuthError(null);
      setMode('sign-in');
      setBusy(false);
    }
  };

  const linkAccounts = async () => {
    if (!firebaseUser || !supabaseUser || !identity || identity.provider !== 'supabase') return;
    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      const [supabaseToken, firebaseToken] = await Promise.all([
        getIdentityToken(identity),
        firebaseUser.getIdToken(true),
      ]);
      const response = await fetch('/api/auth/link', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${supabaseToken}`,
          'X-Auth-Provider': 'supabase',
          'X-Firebase-Token': firebaseToken,
          'Content-Type': 'application/json',
        },
      });
      const body = (await response.json().catch(() => null)) as ApiProfileResponse | unknown;
      if (!response.ok) throw new Error(getApiError(body, 'No se pudo vincular la cuenta.'));
      await mutateProfile((body as ApiProfileResponse).profile, false);
      await signOut(getFirebaseClientAuth());
      setStatusMessage('Cuenta vinculada. Tu perfil y puntos existentes se conservaron.');
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'No se pudo completar la vinculación.');
    } finally {
      setBusy(false);
    }
  };

  if (!authReady || (identity?.emailVerified && profileLoading)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-sm font-medium text-slate-300" aria-live="polite">
        Cargando tu sesión…
      </main>
    );
  }

  if (firebaseUser && !firebaseUser.emailVerified && !supabaseUser) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
        <section className="w-full max-w-lg rounded-3xl border border-slate-700 bg-slate-900 p-7 text-white shadow-2xl sm:p-9" aria-labelledby="verify-title">
          <div className="mb-5 flex size-12 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-300"><MailCheck aria-hidden="true" size={21} /></div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-300">Kernel Quest · SPV</p>
          <h1 id="verify-title" className="mt-2 text-2xl font-bold">Verifica tu correo</h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">Enviamos un enlace a <strong className="text-white">{firebaseUser.email}</strong>. Verifica la dirección para continuar.</p>
          {statusMessage && <p className="mt-4 rounded-xl border border-blue-400/30 bg-blue-400/10 p-3 text-sm text-blue-100" role="status">{statusMessage}</p>}
          {authError && <p className="mt-4 rounded-xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-100" role="alert">{authError}</p>}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button type="button" onClick={verifyLegacyEmail} disabled={busy} className="min-h-11 flex-1 rounded-xl bg-blue-500 px-4 text-sm font-bold text-white hover:bg-blue-400 disabled:opacity-60">{busy ? 'Comprobando…' : 'Ya verifiqué mi correo'}</button>
            <button type="button" onClick={() => sendEmailVerification(firebaseUser).then(() => setStatusMessage('Enviamos otro enlace de verificación.')).catch(() => setAuthError('No se pudo reenviar el correo.'))} disabled={busy} className="min-h-11 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60">Reenviar correo</button>
          </div>
          <button type="button" onClick={logout} className="mt-5 text-sm font-semibold text-slate-400 underline underline-offset-4 hover:text-white">Cerrar sesión</button>
        </section>
      </main>
    );
  }

  if (identity && !identity.emailVerified) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
        <section className="w-full max-w-lg rounded-3xl border border-slate-700 bg-slate-900 p-7 text-white shadow-2xl sm:p-9">
          <h1 className="text-2xl font-bold">Verifica tu correo</h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">Confirma la dirección de tu cuenta antes de continuar.</p>
          <button type="button" onClick={logout} className="mt-6 text-sm font-semibold text-slate-400 underline underline-offset-4 hover:text-white">Cerrar sesión</button>
        </section>
      </main>
    );
  }

  const accountsMatch = Boolean(
    firebaseUser?.emailVerified && supabaseUser?.email_confirmed_at &&
    firebaseUser.email?.trim().toLowerCase() === supabaseUser.email?.trim().toLowerCase(),
  );
  const accountsDiffer = Boolean(firebaseUser && supabaseUser && !accountsMatch);

  if (accountsDiffer) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
        <section className="w-full max-w-lg rounded-3xl border border-slate-700 bg-slate-900 p-7 text-white shadow-2xl sm:p-9" aria-labelledby="account-mismatch-title">
          <h1 id="account-mismatch-title" className="text-2xl font-bold">Elige la cuenta que quieres usar</h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">Las cuentas de Firebase y Supabase tienen correos distintos. No las vincularemos automáticamente.</p>
          <div className="mt-6 flex flex-col gap-3">
            <button type="button" onClick={() => signOut(getFirebaseClientAuth())} className="min-h-11 rounded-xl bg-blue-500 px-4 text-sm font-bold text-white">Continuar con Supabase</button>
            <button type="button" onClick={() => getSupabaseClient().auth.signOut()} className="min-h-11 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-200">Continuar con Firebase</button>
          </div>
        </section>
      </main>
    );
  }

  if (accountsMatch && !profileSetupOpen) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 sm:px-6">
        <section className="w-full max-w-lg rounded-3xl border border-slate-700 bg-slate-900 p-7 text-white shadow-2xl sm:p-9" aria-labelledby="link-account-title">
          <div className="mb-5 flex size-12 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-300"><Link2 aria-hidden="true" size={21} /></div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-300">Migración segura</p>
          <h1 id="link-account-title" className="mt-2 text-2xl font-bold">Vincula tus cuentas</h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">Las dos identidades verificaron el mismo correo. Confirma para conservar el perfil y los puntos asociados a tu cuenta anterior.</p>
          {statusMessage && <p className="mt-4 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm text-emerald-100" role="status">{statusMessage}</p>}
          {authError && <p className="mt-4 rounded-xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-100" role="alert">{authError}</p>}
          <div className="mt-6 flex flex-col gap-3">
            <button type="button" onClick={linkAccounts} disabled={busy} className="min-h-11 rounded-xl bg-blue-500 px-4 text-sm font-bold text-white hover:bg-blue-400 disabled:opacity-60">{busy ? 'Vinculando…' : 'Vincular y conservar mi perfil'}</button>
            <button type="button" onClick={() => { setProfileSetupOpen(true); setMode('profile'); setAuthError(null); }} disabled={busy} className="min-h-11 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60">Completar un perfil nuevo primero</button>
            <button type="button" onClick={() => getSupabaseClient().auth.signOut()} className="self-center text-sm font-semibold text-slate-400 underline underline-offset-4 hover:text-white">Cancelar y cerrar la cuenta de Supabase</button>
          </div>
          <p className="mt-5 flex items-center gap-2 text-xs leading-5 text-slate-400"><ShieldCheck aria-hidden="true" size={15} className="shrink-0 text-emerald-400" />Se requiere una sesión válida en ambos proveedores; el correo por sí solo no vincula perfiles.</p>
        </section>
      </main>
    );
  }

  if (identity && profileError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
        <section className="w-full max-w-lg rounded-3xl border border-slate-700 bg-slate-900 p-7 text-white shadow-2xl sm:p-9">
          <h1 className="text-2xl font-bold">No pudimos cargar tu perfil</h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">{profileError instanceof Error ? profileError.message : 'Inténtalo de nuevo.'}</p>
          <button type="button" onClick={() => mutateProfile()} className="mt-6 min-h-11 rounded-xl bg-blue-500 px-4 text-sm font-bold text-white hover:bg-blue-400">Intentar de nuevo</button>
          <button type="button" onClick={logout} className="ml-4 text-sm font-semibold text-slate-400 underline underline-offset-4 hover:text-white">Cerrar sesión</button>
        </section>
      </main>
    );
  }

  if (identity && profile && !(identity.provider === 'firebase' && mode === 'migrate')) {
    return (
      <div className="min-h-screen">
        <div className="flex flex-wrap items-center justify-end gap-3 border-b border-slate-200 bg-white px-4 py-2 text-sm text-slate-600">
          <span>{profile.fullName} · @{profile.username}</span>
          {identity.provider === 'firebase' && supabaseConfigured && (
            <button type="button" onClick={() => { setMode('migrate'); setStatusMessage(null); setAuthError(null); }} className="font-semibold text-blue-700 hover:text-blue-900">Vincular con Supabase</button>
          )}
          <button type="button" onClick={logout} className="font-semibold text-blue-700 hover:text-blue-900">Cerrar sesión</button>
        </div>
        {children}
      </div>
    );
  }

  const cardMode: AuthMode = identity
    ? identity.provider === 'firebase' && mode === 'migrate'
      ? 'migrate'
      : 'profile'
    : mode;

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 sm:px-6">
      <div className="w-full max-w-xl">
        <AuthCard
          mode={cardMode}
          email={cardMode === 'migrate' ? firebaseUser?.email : identity?.email}
          configured={supabaseConfigured}
          legacyConfigured={firebaseConfigured}
          busy={busy}
          error={authError}
          initialProfile={pendingProfile}
          onModeChange={(nextMode) => { setMode(nextMode); setAuthError(null); setStatusMessage(null); }}
          onSignIn={handleSignIn}
          onLegacySignIn={firebaseConfigured ? handleLegacySignIn : undefined}
          onSignUp={handleSignUp}
          onCompleteProfile={saveProfile}
          onResetPassword={handleResetPassword}
          onLegacyResetPassword={firebaseConfigured ? handleLegacyResetPassword : undefined}
          onMigrate={handleMigrate}
          onMigrateExisting={handleMigrateExisting}
        />
        {statusMessage && <p className="mt-4 rounded-xl border border-blue-300 bg-blue-50 px-4 py-3 text-sm leading-5 text-blue-900" role="status">{statusMessage}</p>}
        {identity && <button type="button" onClick={logout} className="mt-4 text-sm font-semibold text-slate-300 underline underline-offset-4 hover:text-white">Cerrar sesión</button>}
      </div>
    </main>
  );
}
