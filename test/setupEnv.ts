import { existsSync } from 'node:fs';

/**
 * Carrega variáveis do .env.local (Supabase local, nunca versionado) para
 * os testes de integração. Nos testes unitários puros (ex.: motor de
 * disponibilidade), isso é um no-op inofensivo.
 */
if (existsSync('.env.local')) {
  process.loadEnvFile('.env.local');
}
