import { getServiceClient } from './supabaseClient.js';
import { ApiError } from './http.js';

/**
 * Chama fn_check_rate_limit (migration 011) — contador atômico persistido
 * em Postgres, necessário porque Vercel Functions são efêmeras (um contador
 * em memória do processo não sobreviveria entre invocações).
 */
export async function enforceRateLimit(key: string, windowSeconds: number, maxCount: number): Promise<void> {
  const { data, error } = await getServiceClient().rpc('fn_check_rate_limit', {
    p_key: key,
    p_window_seconds: windowSeconds,
    p_max_count: maxCount,
  });

  if (error) {
    // Falha ao verificar rate limit não deve, por si só, travar a operação
    // para todos os usuários (risco de indisponibilidade maior que o risco
    // de abuso pontual) — mas é logada para investigação.
    console.error('rate_limit_check_failed', error.message);
    return;
  }

  if (data === false) {
    throw new ApiError(429, 'rate_limited');
  }
}
