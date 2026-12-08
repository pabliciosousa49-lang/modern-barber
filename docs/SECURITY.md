# Segurança — Módulo de Agendamento

Nada neste documento foi aplicado a nenhum ambiente real nesta fase — é
planejamento, para implementação e revisão posteriores.

## 1. Modelo de autenticação e autorização administrativa

**Adotado:** Supabase Auth (e-mail e senha) + lista explícita de
administradores autorizados (`admin_users`, vinculada por `id = auth.users.id`).
Sem hierarquia de papéis — qualquer linha ativa em `admin_users` tem o
mesmo privilégio. Não existe conta de cliente nem conta de barbeiro com
login nesta fase.

**Por que não "qualquer usuário autenticado é admin":** criar uma conta no
Supabase Auth (signup) é, por si só, uma ação disponível a qualquer
visitante se o cadastro público estiver habilitado. Tratar "autenticado"
como "autorizado" tornaria a aplicação vulnerável a qualquer pessoa que se
cadastre. A autorização real é **estar listado em `admin_users`**, uma
tabela que nenhum usuário comum consegue escrever (ver seção 3).

**Validação obrigatória, sempre no servidor:** toda Vercel Function sob
`/api/admin/*` deve (a) extrair o JWT do header `Authorization`, (b)
resolver o usuário via Supabase Auth (`supabase.auth.getUser(jwt)`), (c)
consultar explicitamente se esse `id` está ativo em `admin_users` (mesma
regra que `app_is_admin()` no banco) antes de executar qualquer operação.
Nunca confiar em um campo "role" vindo do corpo da requisição ou de um
claim não verificado.

## 2. Configuração definitiva do projeto Supabase (checklist para antes de ir ao ar)

Nada disto foi configurado nesta fase (não há projeto Supabase conectado).
Checklist a aplicar manualmente no painel, antes da publicação real:

- [ ] Desabilitar **cadastro público** (sign-up) no provedor de e-mail/senha
      — administradores são criados manualmente (seção 3), nunca via
      formulário público.
- [ ] Desabilitar **autenticação anônima** (`anon sign-in`).
- [ ] Confirmar que a `service_role key` só existe em variáveis de ambiente
      da Vercel (Production/Preview/Development), nunca em código ou no
      navegador.
- [ ] Confirmar RLS habilitado em 100% das tabelas de negócio (as
      migrations já fazem isso — apenas confirmar que nenhuma foi alterada
      manualmente no painel sem RLS).

## 3. Runbook: conceder, revogar e transferir acesso administrativo

Toda operação abaixo exige a `service_role key` (SQL editor do Supabase ou
script administrativo executado fora do navegador) — **nunca** pela
aplicação, porque não existe (e não deve existir) nenhuma rota de API ou
policy de RLS que permita a um usuário autenticado alterar `admin_users`
(nem a própria linha, nem a de terceiros). Isso é o mecanismo concreto que
impede um usuário de se autoconceder privilégio.

**Conceder:**
1. Criar o usuário no Supabase Auth (painel → Authentication → Add user,
   ou API administrativa), com e-mail e senha definidos pelo responsável.
2. Com a `service_role key`, inserir uma linha em `admin_users` com o
   `id` igual ao UUID desse usuário, preenchendo `email`, `full_name`, e
   `created_by` (o `id` de quem está concedendo — nulo apenas para o
   primeiro administrador).

**Revogar:**
1. `UPDATE admin_users SET is_active = false, revoked_at = now(),
   revoked_by = '<id de quem revogou>' WHERE id = '<id revogado>';`
2. Opcionalmente, desabilitar o usuário também no Supabase Auth
   (impede login, não só acesso administrativo).

**Transferir** (ex.: trocar o e-mail/acesso de um sócio para outra pessoa):
revogar o acesso antigo (passo "Revogar") e conceder um novo (passo
"Conceder"), registrando o motivo em `admin_users.notes`. Não existe
"transferência" como operação única — é deliberadamente duas ações
auditáveis separadas.

**Nenhuma conta real foi criada nesta fase** — nem em Auth, nem em
`admin_users` (o seed de desenvolvimento, `dev-seed.sql`, não insere nenhum
administrador, exatamente por não existir um UUID real do Auth para
referenciar).

## 4. RLS — resumo do modelo

Ver SQL completo em `supabase/migrations/20261208000008_rls_policies.sql`.
Princípio único: `app_is_admin()` — verdadeiro apenas para um UUID ativo e
não revogado em `admin_users`. Toda tabela de negócio exige essa função
para qualquer leitura/escrita administrativa; nenhuma tabela tem policy
para o papel `anon`. `booking_access_tokens` não tem **nenhuma** policy
(nem para admin) — só a `service_role` toca essa tabela.

## 5. Por que nenhuma chave de Supabase vai ao navegador

O fluxo público (cliente final) nunca chama o Supabase diretamente — só as
Vercel Functions, com a `service_role key` (que nunca é enviada ao
navegador, nem mesmo ofuscada). O fluxo administrativo usa o JWT de sessão
do próprio usuário autenticado (não uma chave de API), enviado via
`Authorization: Bearer`. Resultado: **nenhuma chave privilegiada de
Supabase precisa, em nenhum momento, ser servida ao navegador** — nem a
`service_role`, nem (pela decisão de arquitetura) nenhum uso direto da
`anon key` no cliente público.

## 6. Tokens de autogestão do cliente (`booking_access_tokens`)

- Gerados no servidor com fonte criptográfica seria (ex.
  `crypto.randomBytes(32)`), nunca `Math.random()`.
- Só o **hash** (sha256) é persistido; o valor em texto puro é devolvido ao
  cliente uma única vez, na resposta de criação da reserva.
- **Expiração ligada ao próprio agendamento** (implementado em
  `api/_lib/crypto.ts`, `managementTokenExpiryFor` — corrigido na
  homologação: a versão anterior usava um TTL fixo de 60 minutos,
  desconectado de quando a reserva realmente acontece, o que inviabilizaria
  gerenciar uma reserva feita com dias ou semanas de antecedência). O token
  vale até o **horário da própria reserva** (depois disso não há mais nada
  a autogerenciar), com uma folga mínima de 2h a partir da criação, para
  que mesmo uma reserva feita em cima da antecedência mínima (30min) dê
  tempo real de uso. Um reagendamento emite um token novo com a mesma
  regra, calculado a partir do NOVO horário.
- **Revogação:** `revoked_at` preenchido ao ser substituído por um novo
  token (reagendamento) ou manualmente pelo admin.
- **Proteção contra adivinhação:** `attempt_count`/`locked_until` —
  implementado com N=5 tentativas e bloqueio de 15 minutos (ver
  `fn_cancel_appointment`/`fn_reschedule_appointment`,
  `supabase/migrations/20261208000012_availability_locking.sql`),
  verificado por teste real de bloqueio progressivo
  (`docs/TESTING.md`).
- **Nunca em URL:** o token é sempre transmitido no CORPO de uma requisição
  `POST` (nunca em query string/URL), evitando que fique em logs de acesso,
  histórico do navegador ou ferramentas de analytics que capturam URLs.

## 7. OWASP — mapeamento de proteções planejadas

| Risco | Proteção |
|---|---|
| **SQL Injection** | Exclusivamente client/query builder do `@supabase/supabase-js` ou RPC parametrizada — nunca concatenação de SQL nas Vercel Functions. |
| **XSS** | Toda entrada de cliente (`full_name`, `notes`) validada por schema (zod) e exibida sempre via `textContent`/escaping no futuro painel — nunca `innerHTML` com dado do usuário. |
| **CSRF** | Endpoints não dependem de cookie de sessão (ver `API.md`) — token de gestão e Bearer JWT reduzem a superfície por natureza. |
| **IDOR** | `appointment_id` isolado nunca é suficiente para ler/alterar uma reserva — sempre exige `management_token` correspondente (fluxo público) ou `app_is_admin()` (fluxo administrativo). RLS reforça isso mesmo que uma rota futura use o client Supabase diretamente. |
| **Abuso de endpoint público / scraping de disponibilidade** | Rate limiting persistido em Postgres (ver `API.md`), chaveado por IP (e por telefone em `POST /appointments`). |
| **Exposição de dado interno em erro** | Respostas de erro padronizadas (`code`/`message`), nunca stack trace ou nome de tabela/coluna. |
| **Exposição de PII em log** | Logs das Vercel Functions não devem registrar `whatsapp_phone`/`full_name` em texto livre — apenas IDs (`appointment_id`, `customer_id`) para correlação; decisão a reforçar em code review na implementação. |

## 8. LGPD

Ver `DATABASE.md`, seção 5 (retenção/anonimização). Resumo: dado pessoal
coletado é mínimo (nome + WhatsApp, só o necessário para contato sobre a
reserva); exclusão real do cliente nunca é física enquanto houver
agendamentos — é anonimização, preservando o histórico de negócio sem
identificar a pessoa. Prazo de retenção definitivo é decisão comercial
pendente (ver relatório de entrega desta fase).
