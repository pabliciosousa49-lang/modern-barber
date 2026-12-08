# Estratégia de Testes — Módulo de Agendamento

## Atualização — Fase 4 (Homologação)

Total agora: **69 testes automatizados** (37 anteriores + 32 novos em
`test/integration/homologation.integration.test.ts`), todos passando. Novidades
desta fase, todas testadas de verdade (não só planejadas):

- **Concorrência crítica corrigida e testada:** reserva vs. criação de
  bloqueio administrativo para o mesmo horário, simultâneas de verdade
  (`Promise.all`), incluindo bloqueio geral da barbearia — nunca os dois
  vencem, e o estado final do banco é sempre consistente. Implementado via
  `pg_advisory_xact_lock` compartilhado entre todas as operações que leem
  e escrevem disponibilidade (reservas, cancelamento, reagendamento,
  bloqueios, turnos, horário comercial, (in)ativação de serviço/profissional).
- **Regras de negócio validadas DENTRO da transação de escrita** (não só no
  motor de disponibilidade do front-end): horário fora do expediente,
  feriado, bloqueado, fora da grade de turnos do profissional, serviço/
  profissional inativo, serviço não oferecido pelo profissional — testado
  chamando a função SQL diretamente, bypassando a API.
- **Autogestão do cliente** (consulta por código + token) — endpoint novo,
  testado incluindo o caso de token errado/código inexistente devolvendo a
  mesma resposta (não permite enumerar códigos).
- **Autorização com contas locais reais** (não simulada): admin autorizado,
  usuário autenticado comum não autorizado, admin revogado, anônimo, token
  inválido — cada um com o código HTTP correto verificado de verdade.
- **Rate limiting real:** rajada gerando 429, renovação de janela,
  atualização concorrente do contador sem perda de incremento, limpeza de
  contadores expirados.
- **Responsividade real** (Playwright/Chromium, não simulação de resize):
  7 larguras de referência (320–1440px), sem rolagem horizontal do modal
  em nenhuma, zero erros de console — ver `scripts/check-viewports.mjs` e
  achado documentado em `docs/HANDOFF.md` (rolagem horizontal em 1024px é
  do layout original do site, fora deste módulo).

Dois bugs reais de concorrência/transação e um bug real de timing de UI
foram encontrados e corrigidos só por causa desses testes (ver
`supabase/migrations/20261208000012_availability_locking.sql` e
`js/booking/modal.js`) — nenhum seria pego por revisão de código isolada.

---

**Conteúdo original (Fase 2/3), ainda válido:** 37 testes automatizados
foram escritos e executados de verdade (`npm test`) — 14 unitários do
motor de disponibilidade, 9 de integração contra um Postgres local real
(Docker), 9 unitários de estado/validação do modal, 5 unitários de
acessibilidade (foco/teclado) com jsdom — todos passando na última
execução. Além disso, o fluxo completo do modal foi exercido manualmente
num navegador real (Chrome), incluindo criação de reserva de ponta a
ponta, tratamento de conflito, fechar/Escape/foco. Os detalhes de cada
cenário efetivamente coberto estão na seção 3; o que ainda não foi
verificado está na seção 4. Os `✅`/`⬜` abaixo marcam, item a item, o que
da lista original foi coberto.

## 1. Pirâmide de testes planejada

- **Unitários** (Vitest): motor de disponibilidade (`_lib/availabilityEngine.ts`)
  como função pura — dado um conjunto de horários/bloqueios/reservas de
  entrada, produzir a lista de slots esperada. Mais rápido de rodar, cobre
  a maior parte dos casos de regra de negócio sem precisar de banco.
- **Integração** (Vitest + Postgres/Supabase local ou de teste): endpoints
  da API contra um banco real com as migrations aplicadas — necessário
  para validar a exclusion constraint, triggers e RLS de verdade (um motor
  de disponibilidade correto em JS não garante, por si só, que o banco
  rejeita um `INSERT` conflitante).
- **Concorrência:** disparo de requisições paralelas reais (não só
  sequenciais) contra `POST /api/appointments` para o mesmo horário/barbeiro
  — único jeito de validar a exclusion constraint sob corrida de verdade.
- **E2E do modal** (Playwright, fase de implementação visual): fluxo
  completo das 8 etapas no navegador, incluindo teclado/foco.

## 2. Cenários obrigatórios

**Conflito e concorrência**
- ✅ Duas reservas simultâneas para o mesmo barbeiro/horário → exatamente
  uma aceita, a outra recebe `slot_unavailable` (testado com `Promise.all`
  real contra o Postgres local; também revelou e corrigiu um caso de
  `deadlock_detected` do próprio Postgres sob concorrência — ver
  migration `20261208000010`).
- ⬜ Serviços com durações diferentes no mesmo barbeiro, horários
  adjacentes, testado isoladamente neste cenário específico (a lógica é a
  mesma do teste de back-to-back do motor de disponibilidade — unitário —
  mas não repetida como teste de integração dedicado).
- ✅ Back-to-back exato (fim de um = início do outro) permitido — testado
  no motor de disponibilidade (unitário) e na atomicidade do reagendamento
  parcialmente sobreposto (integração).
- ⬜ Sobreposição total como caso de integração isolado (coberta
  indiretamente pelos testes de conflito e reagendamento, não como teste
  dedicado).
- ✅ Reserva duplicada com a mesma `idempotency_key` → devolve a mesma
  reserva, sem duplicar (testado, inclusive o caso de corrida real entre
  duas chamadas simultâneas com a mesma chave).
- ✅ Mesma `idempotency_key` com conteúdo diferente → rejeitada
  (`idempotency_key_conflict`), testado.

**Regras de negócio**
- ⬜ Agendamento no passado / dentro do `min_lead_time_minutes` — validado
  por código (TypeScript + checagem mínima na função SQL) e coberto
  indiretamente pelos testes do motor de disponibilidade (que já teve
  cenário dedicado de antecedência mínima), mas sem teste de integração
  batendo o endpoint HTTP diretamente com esses casos.
- ⬜ Acima de `max_advance_days` — mesma situação acima.
- ✅ Horário fora do `business_hours`/coberto por `availability_blocks` →
  testado no motor de disponibilidade (unitário, feriado geral e bloqueio
  pontual de barbeiro).
- ⬜ Barbeiro/serviço inativo não aparecendo em `/barbers`/`/services` —
  não testado automaticamente (comportamento implementado via `.eq('is_active', true)`
  nas consultas, não verificado por teste dedicado).
- ✅ Preço/duração nunca aceitos do cliente — por desenho (os schemas zod
  de `createAppointmentBodySchema` não têm esses campos; `fn_create_appointment`
  sempre lê de `services`), verificado por leitura de código, não por teste
  automatizado específico de "tentativa de manipulação".

**Cancelamento e reagendamento**
- ⬜ Cancelamento dentro da janela permitida como teste de integração
  isolado (exercido manualmente via curl na seção de smoke test, não como
  teste automatizado dedicado).
- ⬜ Cancelamento fora da janela como teste de integração isolado (lógica
  compartilha o mesmo código testado na janela de lockout).
- ✅ Cancelamento com token errado, incluindo bloqueio progressivo após
  tentativas repetidas (`token_locked`) — testado, e revelou/corrigiu um
  bug real (o registro da tentativa era desfeito pelo próprio erro da
  mesma transação — ver migration `20261208000010`).
- ✅ Reagendamento para horário indisponível → reserva original preservada
  (testado com verificação direta no banco após a tentativa falha).
- ✅ Reagendamento para horário parcialmente sobreposto à própria reserva
  original → testado especificamente (é a correção de desenho pedida: não
  inserir o novo antes de cancelar o antigo).

**Acesso e isolamento**
- ✅ `anon` não lê `customers`/`appointments`/`booking_access_tokens`
  (RLS) — testado contra o Postgres local real com a `anon key`.
- ✅ `anon` não consegue chamar as funções de agendamento (sem GRANT de
  EXECUTE) — testado.
- ✅ Usuário autenticado não autorizado (fora de `admin_users`) → `403` em
  `/api/admin/*` — verificado manualmente (smoke test com JWT real de um
  usuário comum não incluído em `admin_users` não foi feito; foi feito o
  caminho positivo com um admin real e o caminho sem token nenhum, `401`).
- ⬜ Tentativa de inserir/alterar `admin_users` via API pública do Supabase
  — não testado automaticamente (garantido por ausência de policy, não
  exercido).

**Abuso e falhas**
- ⬜ Rate limiting (`429`) sob rajada real — implementado
  (`fn_check_rate_limit`, Postgres-backed) mas não exercido por teste de
  carga nesta fase.
- ✅ Nunca confirmar sucesso sem persistência — por desenho: a resposta
  201/200 só é montada depois do retorno bem-sucedido da função SQL;
  verificado por leitura de código e pelos testes de criação real.

**Responsividade e acessibilidade do modal**
- ✅ Navegação completa das 6 etapas (fluxo final tem 6, não 8 — ver
  `docs/BOOKING-ARCHITECTURE.md`) testada manualmente num Chrome real,
  incluindo teclado.
- ✅ Foco preso dentro do modal e devolvido ao elemento que o abriu —
  testado com jsdom (unitário) e confirmado manualmente num navegador real.
- ⬜ Mensagens de erro com `aria-live` — o alerta de erro usa `role="alert"`
  (equivalente a uma região `aria-live="assertive"` implícita), não
  testado com leitor de tela real.
- ⬜ Layout mobile — revisado no código (`@media (max-width: 560px)`), mas
  **não confirmado visualmente num viewport estreito real** (limitação do
  ambiente de automação de navegador desta fase — ver `docs/HANDOFF.md`).

**Regressão do site original**
- ✅ `css/style.css`/`js/main.js` não foram alterados (confirmado por
  `git diff`); `index.html` só teve os 3 CTAs convertidos e o modal
  anexado. Testado visualmente no navegador: menu, hero, carrossel de
  cortes, depoimentos, galeria, rodapé — todos renderizando normalmente
  junto com o modal.

## 3. O que foi efetivamente executado nesta fase

- `npm test`: 37/37 testes passando (`test/unit/availabilityEngine.test.ts`,
  `test/unit/bookingState.test.ts`, `test/unit/a11y.test.ts`,
  `test/integration/booking.integration.test.ts`).
- `npm run build`: `tsc` sem erros de tipo.
- 11 migrations aplicadas com sucesso, do zero, num Postgres 17 local
  (Docker, via Supabase CLI) — `supabase db reset` limpo, sem erro de
  sintaxe/dependência/permissão.
- Smoke test manual via `curl` de toda a cadeia HTTP real (não só a função
  SQL): criar reserva, idempotência, cancelar com token errado/correto,
  reagendar, listar/alterar status como admin autenticado com JWT real.
- Fluxo completo do modal testado num Chrome real: abrir, 6 etapas,
  confirmação com código de referência real, conflito de horário (voltando
  para a etapa 3 com disponibilidade atualizada), fechar por botão/Escape,
  devolução de foco. Zero erros no console do navegador durante toda a
  sessão.
- Dois bugs reais encontrados e corrigidos **por causa** desses testes
  (não seriam pegos só por revisão de código): função de pgcrypico
  resolvendo no schema errado (`gen_random_bytes` fica em `extensions`, não
  em `public`, no Supabase) e o bloqueio por tentativas de token sendo
  desfeito pela própria transação de erro. Ver detalhes nos comentários das
  migrations e no relatório de entrega.
- Um bug real de CSS encontrado e corrigido: o atributo `hidden` não
  escondia botões com a classe `.botao` (regra de autor do site vence a
  regra padrão do navegador) — corrigido em `booking.css`.

## 4. O que está pendente

Todo item marcado `⬜` na seção 2 acima, mais: teste de carga real do rate
limiting, teste de acessibilidade com leitor de tela real, confirmação
visual do layout mobile num viewport estreito real, e testes E2E
automatizados (Playwright) do modal — hoje a cobertura do modal é
unitária (jsdom) mais uma sessão manual no navegador, não um teste
automatizado reexecutável do fluxo completo.
