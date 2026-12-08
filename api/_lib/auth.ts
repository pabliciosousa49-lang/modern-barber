import type { VercelRequest } from '@vercel/node';
import { getServiceClient } from './supabaseClient.js';
import { ApiError } from './http.js';

/**
 * Autorização administrativa — SEMPRE verificada no servidor, nunca
 * confiando em nenhum claim vindo do cliente (ver docs/SECURITY.md, seção
 * 1). Dois passos obrigatórios, nessa ordem:
 *   1) o JWT é válido e corresponde a um usuário real do Supabase Auth;
 *   2) esse usuário está, agora, ATIVO e NÃO REVOGADO em admin_users —
 *      "autenticado" não é o mesmo que "autorizado".
 */
export async function requireAdmin(req: VercelRequest): Promise<{ adminId: string }> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    throw new ApiError(401, 'unauthorized');
  }
  const jwt = authHeader.slice('Bearer '.length).trim();

  const client = getServiceClient();
  const { data: userData, error: userError } = await client.auth.getUser(jwt);
  if (userError || !userData?.user) {
    throw new ApiError(401, 'unauthorized');
  }

  const { data: adminRow, error: adminError } = await client
    .from('admin_users')
    .select('id, is_active, revoked_at')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (adminError) {
    console.error('admin_lookup_failed', adminError.message);
    throw new ApiError(500, 'internal_error');
  }

  if (!adminRow || !adminRow.is_active || adminRow.revoked_at !== null) {
    throw new ApiError(403, 'forbidden');
  }

  return { adminId: adminRow.id as string };
}
