import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import useSWR from 'swr';
import { MailCheck } from 'lucide-react';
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

const redirectUrl = () =>
  import.meta.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL || `${window.location.origin}/auth/callback`;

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

async function getAccessToken(userId: string) {
  const { data, error } = await getSupabaseClient().auth.getSession();
  if (error || !data.session || data.session.user.id !== userId) {
    throw new Error('Tu sesión venció. Inicia sesión nuevamente.');
  }
  return data.session.access_token;
}

async function fetchProfile(userId: string): Promise<Profile | null> {
  const token = await getAccessToken(userId);
  const response = await fetch('/api/auth/profile', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 404) return null;

  const body = (await response.json().catch(() => null)) as ApiProfileResponse | unknown;
  if (!response.ok) throw new Error(getApiError(body, 'No se pudo cargar el perfil.'));
  return (body as ApiProfileResponse).profile;
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const supabaseConfigured = isSupabaseConfigured();
  const [supabaseUser, setSupabaseUser] = useState<SupabaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [mode, setMode] = useState<AuthMode>('sign-in');
  const [pendingProfile, setPendingProfile] = useState<Partial<ProfileFormValues> | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabaseConfigured) {
      setAuthReady(true);
      return;
    }

    let unsubscribe: (() => void) | undefined;
    try {
      const { data } = getSupabaseClient().auth.onAuthStateChange((_event, session) => {
        const user = session?.user ?? null;
        setSupabaseUser(user);
        if (user) setPendingProfile(getProfileFromMetadata(user));
        setAuthReady(true);
      });
      unsubscribe = () => data.subscription.unsubscribe();
    } catch {
      setAuthError('No se pudo iniciar Supabase Authentication.');
      setAuthReady(true);
    }

    return () => unsubscribe?.();
  }, [supabaseConfigured]);

  const uid = supabaseUser?.id ?? null;
  const email = supabaseUser?.email ?? null;
  const emailVerified = Boolean(supabaseUser?.email_confirmed_at || supabaseUser?.confirmed_at);

  const profileKey = uid && emailVerified ? ['spv-profile', uid] : null;
  const {
    data: profile,
    error: profileError,
    isLoading: profileLoading,
    mutate: mutateProfile,
  } = useSWR<Profile | null>(profileKey, () => fetchProfile(uid!));

  const saveProfile = useCallback(async (values: ProfileFormValues) => {
    if (!uid || !email || !emailVerified) throw new Error('Verifica tu correo antes de guardar el perfil.');
    const token = await getAccessToken(uid);
    const response = await fetch('/api/auth/profile', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, ...values }),
    });
    const body = (await response.json().catch(() => null)) as ApiProfileResponse | unknown;
    if (!response.ok) throw new Error(getApiError(body, 'No se pudo guardar el perfil.'));
    setPendingProfile(null);
    await mutateProfile();
  }, [uid, email, emailVerified, mutateProfile]);

  const handleSignIn = async (signInEmail: string, password: string) => {
    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      const { error } = await getSupabaseClient().auth.signInWithPassword({ email: signInEmail, password });
      if (error) throw error;
    } catch (error) {
      throw new Error(getSupabaseErrorMessage(error, true));
    } finally {
      setBusy(false);
    }
  };

  const handleSignUp = async (signUpEmail: string, password: string, values: ProfileFormValues) => {
    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      const { error } = await getSupabaseClient().auth.signUp({
        email: signUpEmail,
        password,
        options: { emailRedirectTo: redirectUrl(), data: { profile: values } },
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

  const handleResetPassword = async (resetEmail: string) => {
    setBusy(true);
    setAuthError(null);
    try {
      const { error } = await getSupabaseClient().auth.resetPasswordForEmail(resetEmail, { redirectTo: redirectUrl() });
      if (error) throw error;
      setStatusMessage('Si existe una cuenta para ese correo, recibirás instrucciones para restablecer la contraseña.');
    } catch (error) {
      throw new Error(getSupabaseErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    setBusy(true);
    try {
      await getSupabaseClient().auth.signOut();
      setPendingProfile(null);
      setStatusMessage(null);
      setAuthError(null);
      setMode('sign-in');
    } catch {
      setAuthError('No se pudo cerrar la sesión. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  if (!authReady || (uid && emailVerified && profileLoading)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-sm font-medium text-slate-300" aria-live="polite">
        Cargando tu sesión…
      </main>
    );
  }

  if (supabaseUser && !emailVerified) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
        <section className="w-full max-w-lg rounded-3xl border border-slate-700 bg-slate-900 p-7 text-white shadow-2xl sm:p-9" aria-labelledby="verify-title">
          <div className="mb-5 flex size-12 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-300"><MailCheck aria-hidden="true" size={21} /></div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-300">Kernel Quest · SPV</p>
          <h1 id="verify-title" className="mt-2 text-2xl font-bold">Verifica tu correo</h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">Enviamos un enlace a <strong className="text-white">{email}</strong>. Verifica la dirección para continuar.</p>
          {statusMessage && <p className="mt-4 rounded-xl border border-blue-400/30 bg-blue-400/10 p-3 text-sm text-blue-100" role="status">{statusMessage}</p>}
          <button type="button" onClick={logout} disabled={busy} className="mt-6 text-sm font-semibold text-slate-400 underline underline-offset-4 hover:text-white disabled:opacity-60">Cerrar sesión</button>
        </section>
      </main>
    );
  }

  if (supabaseUser && profileError) {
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

  if (supabaseUser && profile) {
    return (
      <div className="min-h-screen">
        <div className="flex flex-wrap items-center justify-end gap-3 border-b border-slate-200 bg-white px-4 py-2 text-sm text-slate-600">
          <span>{profile.fullName} · @{profile.username}</span>
          <button type="button" onClick={logout} className="font-semibold text-blue-700 hover:text-blue-900">Cerrar sesión</button>
        </div>
        {children}
      </div>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 sm:px-6">
      <div className="w-full max-w-xl">
        <AuthCard
          mode={supabaseUser ? 'profile' : mode}
          email={email}
          configured={supabaseConfigured}
          busy={busy}
          error={authError}
          initialProfile={pendingProfile}
          onModeChange={(nextMode) => { setMode(nextMode); setAuthError(null); setStatusMessage(null); }}
          onSignIn={handleSignIn}
          onSignUp={handleSignUp}
          onCompleteProfile={saveProfile}
          onResetPassword={handleResetPassword}
        />
        {statusMessage && <p className="mt-4 rounded-xl border border-blue-300 bg-blue-50 px-4 py-3 text-sm leading-5 text-blue-900" role="status">{statusMessage}</p>}
        {supabaseUser && <button type="button" onClick={logout} className="mt-4 text-sm font-semibold text-slate-300 underline underline-offset-4 hover:text-white">Cerrar sesión</button>}
      </div>
    </main>
  );
}
