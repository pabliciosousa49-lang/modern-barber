import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    setupFiles: ['./test/setupEnv.ts'],
    // Testes de integração batem num Postgres local real (ver
    // docs/TESTING.md) — mais lentos que testes unitários puros.
    testTimeout: 15000,
    hookTimeout: 30000,
    // Arquivos de teste rodando em paralelo (padrão do vitest) competem
    // pela MESMA stack local (Kong + PostgREST + Postgres) — descoberto
    // na homologação: essa stack local específica não é robusta o
    // suficiente sob chamadas HTTP concorrentes vindas de processos
    // distintos ao mesmo tempo (ver nota em
    // test/integration/homologation.integration.test.ts). Rodar os
    // arquivos em sequência evita isso e é, de toda forma, o comportamento
    // correto para testes de integração que compartilham um único banco.
    fileParallelism: false,
  },
});
