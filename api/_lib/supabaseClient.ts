import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from './env.js';

let client: SupabaseClient | undefined;

/**
 * Cliente com a service role key — existe SOMENTE no servidor (Vercel
 * Functions). Nunca importar este módulo em código servido ao navegador.
 * Instanciado uma única vez por processo (reaproveitado entre invocações
 * "quentes" da função serverless).
 */
export function getServiceClient(): SupabaseClient {
  if (!client) {
    client = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}
