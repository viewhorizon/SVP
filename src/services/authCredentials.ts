import { getFirebaseClientAuth, isFirebaseClientConfigured } from './firebaseAuthClient';
import { getSupabaseClient, isSupabaseConfigured } from './supabaseAuthClient';

export type AuthProvider = 'firebase' | 'supabase';

export type AuthCredential = {
  provider: AuthProvider;
  token: string;
};

export async function getAuthCredential(): Promise<AuthCredential | null> {
  if (isSupabaseConfigured()) {
    const { data, error } = await getSupabaseClient().auth.getSession();
    if (!error && data.session?.access_token) {
      return { provider: 'supabase', token: data.session.access_token };
    }
  }

  if (isFirebaseClientConfigured()) {
    const user = getFirebaseClientAuth().currentUser;
    if (user) return { provider: 'firebase', token: await user.getIdToken() };
  }

  if (import.meta.env.DEV) {
    try {
      const token = localStorage.getItem('auth.token');
      if (token?.startsWith('dev:')) return { provider: 'firebase', token };
    } catch {
      return null;
    }
  }

  return null;
}
