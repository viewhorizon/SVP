import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import useSWR from 'swr';
import { MailCheck } from 'lucide-react';
import { getFirebaseClientAuth, isFirebaseClientConfigured } from '../services/firebaseAuthClient';
import AuthCard, { type AuthMode, type ProfileFormValues } from './AuthCard';

type Profile = {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  businessName: string | null;
  pointsBalance: number;
};

type ApiProfileResponse = { profile: Profile };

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

async function fetchProfile(user: User): Promise<Profile | null> {
  const token = await user.getIdToken();
  const response = await fetch('/api/auth/profile', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (response.status === 404) return null;

  const body = (await response.json().catch(() => null)) as ApiProfileResponse | unknown;
  if (!response.ok) throw new Error(getApiError(body, 'No se pudo cargar el perfil.'));
  return (body as ApiProfileResponse).profile;
}

function getFirebaseErrorMessage(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') return 'El correo o la contraseña no son correctos.';
  if (code === 'auth/email-already-in-use') return 'Ya existe una cuenta con ese correo. Inicia sesión para completar tu perfil.';
  if (code === 'auth/weak-password') return 'La contraseña debe tener al menos 8 caracteres.';
  if (code === 'auth/too-many-requests') return 'Demasiados intentos. Espera un momento y vuelve a intentarlo.';
  if (error instanceof Error) return error.message;
  return 'No se pudo completar la solicitud.';
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [mode, setMode] = useState<AuthMode>('sign-up');
  const [pendingProfile, setPendingProfile] = useState<ProfileFormValues | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const configured = isFirebaseClientConfigured();

  useEffect(() => {
    if (!configured) {
      setAuthReady(true);
      return;
    }

    try {
      return onAuthStateChanged(getFirebaseClientAuth(), (user) => {
        setAuthUser(user);
        setEmailVerified(Boolean(user?.emailVerified));
        setAuthReady(true);
      }, () => {
        setAuthError('No se pudo consultar la sesión de Firebase.');
        setAuthReady(true);
      });
    } catch {
      setAuthError('No se pudo iniciar Firebase Authentication.');
      setAuthReady(true);
    }
  }, [configured]);

  const profileKey = authUser && emailVerified ? ['spv-profile', authUser.uid] : null;
  const {
    data: profile,
    error: profileError,
    isLoading: profileLoading,
    mutate: mutateProfile,
  } = useSWR<Profile | null>(profileKey, () => fetchProfile(authUser!));

  const saveProfile = useCallback(async (values: ProfileFormValues) => {
    if (!authUser || !emailVerified) throw new Error('Verifica tu correo antes de guardar el perfil.');
    const token = await authUser.getIdToken(true);
    const response = await fetch('/api/auth/profile', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: authUser.email,
        ...values,
      }),
    });
    const body = (await response.json().catch(() => null)) as ApiProfileResponse | unknown;
    if (!response.ok) throw new Error(getApiError(body, 'No se pudo guardar el perfil.'));
    setPendingProfile(null);
    await mutateProfile();
  }, [authUser, emailVerified, mutateProfile]);

  const handleSignIn = async (email: string, password: string) => {
    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      const credential = await signInWithEmailAndPassword(getFirebaseClientAuth(), email, password);
      setAuthUser(credential.user);
      setEmailVerified(credential.user.emailVerified);
    } catch (error) {
      throw new Error(getFirebaseErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const handleSignUp = async (email: string, password: string, values: ProfileFormValues) => {
    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      const credential = await createUserWithEmailAndPassword(getFirebaseClientAuth(), email, password);
      setAuthUser(credential.user);
      setEmailVerified(credential.user.emailVerified);
      setPendingProfile(values);
      await sendEmailVerification(credential.user);
      setStatusMessage('Te enviamos un correo de verificación. Confirma tu dirección para guardar el perfil.');
    } catch (error) {
      throw new Error(getFirebaseErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (email: string) => {
    setBusy(true);
    setAuthError(null);
    try {
      await sendPasswordResetEmail(getFirebaseClientAuth(), email);
      setStatusMessage('Si existe una cuenta para ese correo, recibirás instrucciones para restablecer la contraseña.');
    } catch (error) {
      throw new Error(getFirebaseErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const verifyEmail = async () => {
    if (!authUser) return;
    setBusy(true);
    setAuthError(null);
    setStatusMessage(null);
    try {
      await reload(authUser);
      await authUser.getIdToken(true);
      setEmailVerified(authUser.emailVerified);
      if (authUser.emailVerified) {
        setStatusMessage('Correo verificado. Ya puedes continuar.');
        if (pendingProfile) await saveProfile(pendingProfile);
      } else {
        setStatusMessage('Aún no vemos la verificación. Abre el enlace del correo y vuelve a comprobar.');
      }
    } catch (error) {
      setAuthError(getFirebaseErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const logout = async () => {
    await signOut(getFirebaseClientAuth());
    setPendingProfile(null);
    setStatusMessage(null);
    setAuthError(null);
    setMode('sign-in');
  };

  if (!authReady || (authUser && emailVerified && profileLoading)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-sm font-medium text-slate-300" aria-live="polite">
        Cargando tu sesión…
      </main>
    );
  }

  if (authUser && !emailVerified) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
        <section className="w-full max-w-lg rounded-3xl border border-slate-700 bg-slate-900 p-7 text-white shadow-2xl sm:p-9" aria-labelledby="verify-title">
          <div className="mb-5 flex size-12 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-300">
            <MailCheck aria-hidden="true" size={21} />
          </div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-blue-300">Kernel Quest · SPV</p>
          <h1 id="verify-title" className="mt-2 text-2xl font-bold">Verifica tu correo</h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">
            Enviamos un enlace a <strong className="text-white">{authUser.email}</strong>. Verifica la dirección para activar tu perfil y continuar.
          </p>
          {statusMessage && <p className="mt-4 rounded-xl border border-blue-400/30 bg-blue-400/10 p-3 text-sm text-blue-100" role="status">{statusMessage}</p>}
          {authError && <p className="mt-4 rounded-xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-100" role="alert">{authError}</p>}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <button type="button" onClick={verifyEmail} disabled={busy} className="min-h-11 flex-1 rounded-xl bg-blue-500 px-4 text-sm font-bold text-white hover:bg-blue-400 disabled:opacity-60">
              {busy ? 'Comprobando…' : 'Ya verifiqué mi correo'}
            </button>
            <button type="button" onClick={() => sendEmailVerification(authUser).then(() => setStatusMessage('Enviamos otro enlace de verificación.')).catch((error) => setAuthError(getFirebaseErrorMessage(error)))} disabled={busy} className="min-h-11 rounded-xl border border-slate-600 px-4 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60">
              Reenviar correo
            </button>
          </div>
          <button type="button" onClick={logout} className="mt-5 text-sm font-semibold text-slate-400 underline underline-offset-4 hover:text-white">Cerrar sesión</button>
        </section>
      </main>
    );
  }

  if (authUser && profileError) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
        <section className="w-full max-w-lg rounded-3xl border border-slate-700 bg-slate-900 p-7 text-white shadow-2xl sm:p-9">
          <h1 className="text-2xl font-bold">No pudimos cargar tu perfil</h1>
          <p className="mt-3 text-sm leading-6 text-slate-300">{getFirebaseErrorMessage(profileError)}</p>
          <button type="button" onClick={() => mutateProfile()} className="mt-6 min-h-11 rounded-xl bg-blue-500 px-4 text-sm font-bold text-white hover:bg-blue-400">Intentar de nuevo</button>
          <button type="button" onClick={logout} className="ml-4 text-sm font-semibold text-slate-400 underline underline-offset-4 hover:text-white">Cerrar sesión</button>
        </section>
      </main>
    );
  }

  if (!authUser || !profile) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 sm:px-6">
        <div className="w-full max-w-xl">
          <AuthCard
            mode={authUser ? 'profile' : mode}
            email={authUser?.email}
            configured={configured}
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
          {authUser && <button type="button" onClick={logout} className="mt-4 text-sm font-semibold text-slate-300 underline underline-offset-4 hover:text-white">Cerrar sesión</button>}
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen">
      <div className="flex items-center justify-end gap-3 border-b border-slate-200 bg-white px-4 py-2 text-sm text-slate-600">
        <span>{profile.fullName} · @{profile.username}</span>
        <button type="button" onClick={logout} className="font-semibold text-blue-700 hover:text-blue-900">Cerrar sesión</button>
      </div>
      {children}
    </div>
  );
}
