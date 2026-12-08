# CLAUDE.md

Contexto para o Claude Code (e qualquer agente) trabalhar neste repositório.

## O que é este projeto

Site estático da barbearia **Pole Barber** (HTML5/CSS3/JS vanilla, sem build,
hospedado na Vercel) — ver `README.md`. Está em andamento a adição de um
**módulo de agendamento online** (`feature/online-booking`), escopo
**exclusivamente**: modal de agendamento, API pública/administrativa mínima e
banco de dados. Identidade visual definitiva, publicação e demais
funcionalidades são responsabilidade do parceiro do projeto — ver
`docs/HANDOFF.md`.

## Regras fixas deste repositório

- Nunca modificar `index.html`, `css/style.css` ou `js/main.js` fora do
  necessário para integrar o modal (e, quando necessário, preservando a
  identidade visual existente).
- `main` nunca é tocada diretamente; todo trabalho do módulo de agendamento
  ocorre em `feature/online-booking`.
- Sem CRM, sem dashboard administrativo completo, sem multi-tenant/SaaS, sem
  automações de WhatsApp, sem IA — fora de escopo deste módulo.
- Nenhuma credencial real, chave ou segredo neste repositório. `.env.example`
  só tem nomes de variável.
- Nunca aplicar migrations ou criar recursos externos sem autorização
  explícita do responsável pelo projeto.

## Onde encontrar cada detalhe

| Assunto | Documento |
|---|---|
| Decisões de arquitetura e motor de disponibilidade | `docs/BOOKING-ARCHITECTURE.md` |
| Modelo de dados e migrations | `docs/DATABASE.md` |
| Contratos de API (pública e administrativa) | `docs/API.md` |
| Autenticação, RLS, LGPD, runbook de acesso admin | `docs/SECURITY.md` |
| Estratégia e cenários de teste | `docs/TESTING.md` |
| Passo a passo para o parceiro (configurar/personalizar/publicar) | `docs/HANDOFF.md` |

Este arquivo é intencionalmente curto — qualquer detalhe técnico vive nos
documentos acima, não aqui.
