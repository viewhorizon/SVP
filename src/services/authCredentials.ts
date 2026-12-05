import { getSupabaseClient, isSupabaseConfigured } from './supabaseAuthClient';

export type AuthCredential = {
  token: string;
};

export async function getAuthCredential(): Promise<AuthCredential | null> {
  if (isSupabaseConfigured()) {
    const { data, error } = await getSupabaseClient().auth.getSession();
    if (!error && data.session?.access_token) {
      return { token: data.session.access_token };
    }
  }

  if (import.meta.env.DEV) {
    try {
      const token = localStorage.getItem('auth.token');
      if (token?.startsWith('dev:')) return { token };
    } catch {
      return null;
    }
  }

  return null;
}
