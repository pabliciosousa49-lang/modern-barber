/**
 * Cria um administrador de TESTE, SÓ NO SUPABASE LOCAL (Docker desta
 * máquina) — nunca em produção/remoto. Usado para verificar manualmente o
 * fluxo administrativo durante o desenvolvimento. Ver docs/HANDOFF.md para
 * o runbook de criação do primeiro administrador REAL (processo diferente,
 * deliberadamente manual, feito pelo responsável do projeto).
 *
 * Uso: node scripts/create-local-admin.mjs <email> <senha>
 */
import { createClient } from '@supabase/supabase-js';
import { existsSync } from 'node:fs';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');

const [, , email, password] = process.argv;
if (!email || !password) {
  console.error('Uso: node scripts/create-local-admin.mjs <email> <senha>');
  process.exit(1);
}

const client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const { data: userData, error: userError } = await client.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
});
if (userError) {
  console.error('Erro ao criar usuário:', userError.message);
  process.exit(1);
}

const { error: adminError } = await client.from('admin_users').insert({
  id: userData.user.id,
  email,
  full_name: 'Administrador de Teste (local)',
});
if (adminError) {
  console.error('Erro ao conceder acesso administrativo:', adminError.message);
  process.exit(1);
}

console.log('Administrador local criado:', userData.user.id, email);
