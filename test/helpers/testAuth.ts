import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Cria contas EXCLUSIVAMENTE no Supabase local (Docker desta máquina) para
 * testar autenticação/autorização de verdade — nunca em ambiente remoto.
 * Usado só por testes; não é o runbook de criação de administrador real
 * (ver docs/SECURITY.md, seção 3, e docs/HANDOFF.md, seção 6).
 */

function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@teste.local`;
}

// ANON_KEY local — mesmo valor público e fixo do Supabase CLI usado nos
// testes de integração (ver test/integration/*.test.ts). Usado aqui SÓ
// para abrir um client dedicado e descartável para o login; nunca para
// autorização real.
const LOCAL_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

export async function createAuthenticatedUser(
  serviceClient: SupabaseClient,
  password = 'SenhaTesteHomologacao123!',
): Promise<{ id: string; email: string; jwt: string }> {
  const email = uniqueEmail('usuario-teste');
  const { data, error } = await serviceClient.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`Falha ao criar usuário de teste: ${error?.message}`);

  // IMPORTANTE: o login usa um client NOVO e descartável, nunca o
  // `serviceClient` compartilhado — fazer signInWithPassword no client de
  // service role substituiria a sessão interna dele pela do usuário comum,
  // contaminando todas as chamadas seguintes feitas com esse mesmo client
  // (foi exatamente isso que causou um "permission denied" espúrio ao
  // escrever estes testes — bug da infraestrutura de teste, não do
  // produto, corrigido aqui).
  const loginClient = createClient(process.env.SUPABASE_URL!, LOCAL_ANON_KEY);
  const { data: session, error: signInError } = await loginClient.auth.signInWithPassword({ email, password });
  if (signInError || !session.session) throw new Error(`Falha ao autenticar usuário de teste: ${signInError?.message}`);

  return { id: data.user.id, email, jwt: session.session.access_token };
}

export async function createLocalAdmin(
  serviceClient: SupabaseClient,
): Promise<{ id: string; email: string; jwt: string }> {
  const user = await createAuthenticatedUser(serviceClient);
  const { error } = await serviceClient
    .from('admin_users')
    .insert({ id: user.id, email: user.email, full_name: 'Admin de Teste (homologação)' });
  if (error) throw new Error(`Falha ao conceder acesso administrativo de teste: ${error.message}`);
  return user;
}

export async function revokeAdmin(serviceClient: SupabaseClient, adminId: string): Promise<void> {
  const { error } = await serviceClient
    .from('admin_users')
    .update({ revoked_at: new Date().toISOString(), is_active: false })
    .eq('id', adminId);
  if (error) throw new Error(`Falha ao revogar administrador de teste: ${error.message}`);
}
