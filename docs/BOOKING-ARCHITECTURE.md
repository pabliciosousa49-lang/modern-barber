# Arquitetura do Módulo de Agendamento

> Escopo exclusivo: modal de agendamento + API + banco de dados. Identidade
> visual definitiva e publicação são responsabilidade do parceiro do projeto
> — ver `HANDOFF.md`.

## 1. Decisão de arquitetura

**Adotado:** preservar o site estático (HTML5/CSS3/JS vanilla, sem build) e
acrescentar:

- JavaScript modular próprio para o fluxo do modal (sem framework de UI).
- Backend em **Vercel Functions** (Node.js + TypeScript) sob `api/*`.
- **Supabase** (PostgreSQL + Auth) como banco de dados e autenticação
  administrativa.

**Rejeitado:** migração integral para Next.js/React.

**Motivo da rejeição:** decisão de negócio do responsável pelo projeto — o
site atual já está pronto, funcional e com identidade visual aprovada;
reconstruí-lo traria risco de regressão visual/funcional sem benefício
proporcional para um módulo que é, em essência, um formulário + uma consulta
de disponibilidade. Vercel Functions permite adicionar backend ao mesmo
projeto/repositório/domínio sem tocar no HTML/CSS/JS existente além da
integração pontual do modal.

**Impedimento técnico verificado:** nenhum. O repositório não contém
`vercel.json` nem qualquer configuração de projeto Vercel (confirmado por
varredura completa na Fase 0) — ou seja, não há nenhuma configuração
existente que colida com a adição de uma pasta `api/`. A convenção padrão da
Vercel (funções detectadas automaticamente em `api/*.ts` na raiz do
projeto) funciona sem configuração adicional para um projeto estático.
**Esta verificação é estática (leitura do repositório)** — a compatibilidade
real com o projeto Vercel já publicado (plano, região, variáveis de
ambiente existentes) só pode ser confirmada no painel da Vercel, fora do
alcance desta fase (ver `HANDOFF.md`).

## 2. Diagrama (textual)

```
Navegador (index.html + js/main.js + js/booking/*.js)
      │
      │  fetch() — mesma origem, JSON
      ▼
Vercel Functions  (api/services.ts, api/barbers.ts, api/availability.ts,
                    api/appointments/*.ts, api/admin/*.ts)
      │
      │  @supabase/supabase-js com SUPABASE_SERVICE_ROLE_KEY
      │  (chave só existe aqui — nunca no navegador)
      ▼
Supabase Postgres  (RLS habilitado em toda tabela de negócio)
```

Não existe, em nenhum ponto deste desenho, uma chamada do navegador
diretamente ao Supabase. Isso é deliberado (ver `SECURITY.md`, seção
"Por que nenhuma chave de Supabase vai ao navegador"): simplifica o modelo
de ameaça, evita decidir "o que o anon key pode ler" e concentra toda
validação de negócio (disponibilidade, janela de cancelamento, etc.) num
único lugar.

A única excecão prevista para o futuro (fora desta fase): se um dia existir
uma tela administrativa com múltiplos usuários concorrentes, ela também
chamará `api/admin/*`, nunca o Supabase client-side diretamente — mantendo o
mesmo modelo.

## 3. Estrutura de pastas (implementada)

A estrutura abaixo foi implementada e testada nesta fase — `js/booking/`
tem um módulo a mais (`state.js`) em relação ao plano original, separando
estado/validação da orquestração (`modal.js`), para ficar testável sem DOM
completo.

```
api/
  services.ts                  GET  /api/services
  barbers.ts                   GET  /api/barbers
  availability.ts               GET  /api/availability
  appointments/
    index.ts                   POST /api/appointments
    cancel.ts                  POST /api/appointments/cancel
    reschedule.ts              POST /api/appointments/reschedule
  admin/
    appointments.ts            GET/PATCH /api/admin/appointments
    services.ts                 CRUD /api/admin/services
    barbers.ts                  CRUD /api/admin/barbers
    availability.ts              CRUD /api/admin/business-hours|schedules|blocks
  _lib/
    env.ts                        leitura centralizada de variáveis de ambiente
    supabaseClient.ts            cliente service-role, instanciado uma vez
    http.ts                        ApiError, respostas padronizadas, guarda de tamanho/método
    validation.ts                 schemas zod compartilhados
    crypto.ts                      geração/hash do token de gestão de reserva
    availabilityEngine.ts         lógica pura (sem I/O) de cálculo de horários
    auth.ts                        verificação de sessão + app_is_admin()
    rateLimit.ts                    contador baseado em Postgres (ver API.md)

js/
  main.js                       inalterado
  booking/
    modal.js                     controlador do modal (abrir/fechar, foco, renderização das 6 etapas)
    state.js                      estado inicial, validação de nome/WhatsApp, chave de idempotência
    api.js                        wrapper fetch() para os endpoints públicos
    a11y.js                        focus trap, Escape, devolução de foco

css/
  style.css                     inalterado
  booking.css                    NOVO — classes com prefixo pb-agendamento__*,
                                  variáveis CSS próprias (ver seção 5)
```

## 4. Motor de disponibilidade

Entrada: serviço escolhido, data, barbeiro escolhido (ou "qualquer
disponível").

1. Carregar `booking_settings` (timezone, `slot_interval_minutes`,
   `min_lead_time_minutes`, `max_advance_days`).
2. Rejeitar datas fora de `[hoje, hoje + max_advance_days]` (calculado no
   fuso da barbearia, não no fuso do servidor/navegador).
3. Consultar `business_hours` do dia da semana; se `is_closed`, não há
   horários.
4. Para cada barbeiro candidato (o escolhido, ou todos os ativos que
   atendem o serviço via `barber_services`):
   a. Consultar `barber_schedules` do dia da semana (turnos).
   b. Subtrair `availability_blocks` que sobrepõem o dia (do barbeiro ou
      gerais da barbearia).
   c. Subtrair `appointments` existentes com `status in (confirmed,
      in_progress)` daquele barbeiro naquele dia.
   d. Gerar horários candidatos a cada `slot_interval_minutes`, mantendo
      apenas os que cabem inteiramente numa janela livre (duração do
      serviço incluída) — comparação de intervalo semiaberto
      `[inicio, fim)`, igual à restrição do banco.
   e. Descartar horários mais próximos que `min_lead_time_minutes` do
      instante atual.
5. "Qualquer profissional disponível": unir os horários de todos os
   candidatos; a atribuição do barbeiro específico só acontece no momento
   da escrita (passo 6), não na consulta.
6. **A disponibilidade calculada aqui é só informativa.** A fonte de
   verdade definitiva é a tentativa de `INSERT` em `appointments` — ver
   seção 5 "Concorrência".

## 5. Concorrência, atomicidade e idempotência

- **Nunca confiar na disponibilidade do navegador como garantia de
  reserva** (requisito explícito). `POST /api/appointments` sempre
  recalcula a disponibilidade no servidor e tenta o `INSERT`; se a
  `exclusion constraint` (`appointments_no_overlap_per_barber`,
  `DATABASE.md`) rejeitar por conflito, a função responde `409
  slot_unavailable` — o Postgres é o árbitro final, não o código da
  aplicação.
- **Reagendamento atômico:** dentro de uma única transação, insere o novo
  agendamento (`reschedule_of_appointment_id` apontando para o antigo); só
  se o insert tiver sucesso, atualiza o antigo para `cancelled` com
  `cancel_reason = 'rescheduled'`. Se o novo horário estiver indisponível,
  a transação inteira é revertida e **a reserva original permanece
  intacta**, exatamente como exigido.
- **Idempotência:** o cliente (JS do modal) gera um `idempotency_key`
  (`crypto.randomUUID()`) uma única vez por tentativa de reserva, antes do
  primeiro `POST`, e reenvia a mesma chave em qualquer retry (duplo clique,
  timeout, reenvio de rede). O servidor trata `idempotency_key` repetido
  como "devolver o agendamento já criado", nunca como uma nova reserva —
  `appointments.idempotency_key` é `unique`.
- **Bloqueios administrativos vs. reservas:** um bloqueio de disponibilidade
  (`availability_blocks`) não precisa de exclusion constraint própria
  porque não concorre entre si da mesma forma; a proteção real é que o
  motor de disponibilidade (passo 4.b acima) sempre consulta os bloqueios
  antes de oferecer um horário, e a tentativa de `INSERT` de uma reserva
  não verifica bloqueios diretamente — isso é uma decisão pendente
  registrada em `TESTING.md`/riscos: recomenda-se adicionar, na
  implementação funcional, uma verificação server-side explícita contra
  `availability_blocks` dentro da mesma transação do `INSERT`, já que a
  exclusion constraint do banco só conhece `appointments`.

## 6. Ambientes

- **Desenvolvimento:** projeto Supabase separado (ou instância local via
  Supabase CLI, fora do alcance desta fase), `.env.local` nunca versionado.
- **Homologação/Produção:** variáveis configuradas no painel da Vercel por
  ambiente (Production/Preview/Development), nunca no repositório.
- Nenhum destes ambientes foi criado ou configurado nesta fase.

## 7. Riscos de arquitetura

| Risco | Mitigação |
|---|---|
| Vercel Functions são stateless — rate limiting em memória não funciona entre invocações | ✅ Implementado: contador persistido em Postgres (`fn_check_rate_limit`, migration 011) |
| Um bloqueio administrativo (`availability_blocks`) criado sobre uma reserva já confirmada | ✅ Implementado: `POST /api/admin/availability` rejeita a criação do bloqueio se já houver reserva confirmada/em andamento no período |
| **Risco ainda aberto:** uma reserva criada pelo cliente exatamente quando um bloqueio está sendo cadastrado para o mesmo horário (corrida entre as duas operações) | `fn_create_appointment` só verifica conflito contra outras *reservas* (exclusion constraint) — **não** verifica `availability_blocks` dentro da mesma transação. Na prática o motor de disponibilidade já esconde o horário bloqueado da listagem, reduzindo bastante a chance, mas uma corrida teórica entre as duas escritas não está fechada no banco. Mitigação recomendada antes de produção: adicionar ao `fn_create_appointment` uma verificação de `availability_blocks` sob `FOR UPDATE`/lock apropriado, ou aceitar o risco residual dado o baixo volume esperado do MVP. |
| `js/booking/*.js` cresce e aumenta o peso da página pública | Carregar os módulos do modal com `defer`/sob demanda (só ao abrir o modal), não no carregamento inicial da página |
