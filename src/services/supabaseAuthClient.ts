import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;

function readSupabaseConfig() {
  const url = import.meta.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  return url && publishableKey ? { url, publishableKey } : null;
}

export function isSupabaseConfigured() {
  return readSupabaseConfig() !== null;
}

export function getSupabaseClient() {
  if (client) return client;

  const config = readSupabaseConfig();
  if (!config) throw new Error('Supabase Auth no está configurado para este entorno.');

  client = createClient(config.url, config.publishableKey, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: true,
      persistSession: true,
      flowType: 'pkce',
    },
  });

  return client;
}
