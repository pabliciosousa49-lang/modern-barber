# AGENTS.md

Mesmo contexto e mesmas regras de `CLAUDE.md` (mantidos sincronizados) —
leia-o primeiro. Resumo para qualquer agente/ferramenta que leia apenas este
arquivo:

- Projeto: site estático Pole Barber + módulo de agendamento online sendo
  construído em `feature/online-booking` (branch `main` intocada).
- Escopo do módulo: modal de agendamento, API e banco — nada de CRM,
  dashboard completo, SaaS multi-tenant, automações ou IA.
- Identidade visual definitiva e publicação são do parceiro do projeto
  (`docs/HANDOFF.md`).
- Documentação técnica completa em `docs/` — ver tabela em `CLAUDE.md`.
- Nunca commitar segredos; `.env.example` só tem nomes de variável.
- Nunca aplicar migrations, instalar dependências ou criar recursos externos
  sem autorização explícita.
