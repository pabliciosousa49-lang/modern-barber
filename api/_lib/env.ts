/**
 * Leitura centralizada de variáveis de ambiente do servidor. Nunca importado
 * por nenhum código que rode no navegador (ver docs/SECURITY.md, seção 5).
 */

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`missing_env_var:${name}`);
  }
  return value;
}

export const env = {
  get supabaseUrl(): string {
    return required('SUPABASE_URL');
  },
  get supabaseServiceRoleKey(): string {
    return required('SUPABASE_SERVICE_ROLE_KEY');
  },
};
