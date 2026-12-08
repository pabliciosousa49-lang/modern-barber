-- ============================================================================
-- 20261208000009_privileges.sql
-- FASE 2/3 — PLANEJAMENTO/IMPLEMENTAÇÃO. Migration preliminar, NÃO aplicada
-- em nenhum banco ainda (só aplicada ao banco local descartável desta fase,
-- quando `supabase start`/`db reset` forem executados — ver docs/HANDOFF.md).
--
-- Higiene explícita de privilégios (requisito: "revogar privilégios
-- desnecessários de PUBLIC, anon e authenticated"). O Supabase concede, por
-- padrão, GRANTs amplos de tabela a "anon"/"authenticated" via ALTER
-- DEFAULT PRIVILEGES do schema "public" — RLS já bloqueia o acesso linha a
-- linha, mas esta migration remove também o privilégio de TABELA em si,
-- como segunda camada de defesa (um erro de policy não é suficiente, por
-- si só, para expor uma tabela se o GRANT de tabela também não existir).
-- ============================================================================

revoke all on
  admin_users, services, barbers, barber_services, business_hours,
  barber_schedules, availability_blocks, booking_settings, customers,
  appointments, appointment_status_history, booking_access_tokens,
  admin_change_log
from public, anon, authenticated;

-- "anon" nunca recebe grant de volta em nenhuma tabela: o cliente final não
-- é atendido como "anon" do Supabase — é atendido pela Vercel Function via
-- service role (ver docs/BOOKING-ARCHITECTURE.md). Isso é verdade mesmo
-- para o catálogo público (services/barbers): embora pareça "dado público",
-- expor leitura a "anon" criaria um segundo caminho de acesso que passa a
-- precisar de manutenção de segurança própria, sem benefício real.

-- "authenticated" recebe só o necessário para operar junto das policies de
-- RLS (que continuam sendo a defesa real linha a linha; estes GRANTs apenas
-- habilitam a operação a nível de tabela).
grant select on admin_users to authenticated;

grant select, insert, update, delete on
  services, barbers, barber_services, business_hours, barber_schedules,
  availability_blocks, booking_settings
to authenticated;

grant select, insert, update on customers to authenticated;   -- sem delete: exclusão física proibida (ver DATABASE.md)
grant select, update on appointments to authenticated;         -- sem insert: criação é só via service role/RPC
grant select on appointment_status_history to authenticated;   -- escrita só via trigger SECURITY DEFINER
grant select on admin_change_log to authenticated;              -- escrita só via service role

-- booking_access_tokens: NENHUM grant para authenticated/anon, nem mesmo
-- select — condiz com a ausência total de policy de RLS nesta tabela
-- (migration 008). Só service_role (que não é afetada por estes REVOKEs)
-- acessa.

-- ----------------------------------------------------------------------------
-- Funções: revogar EXECUTE amplo e conceder só ao papel que realmente deve
-- chamar cada uma.
-- ----------------------------------------------------------------------------
revoke all on function app_set_updated_at() from public, anon, authenticated;
revoke all on function app_log_appointment_status_change() from public, anon, authenticated;
revoke all on function app_guard_appointment_status_transition() from public, anon, authenticated;
-- As três acima só são chamadas por trigger, nunca por `select fn()` direto
-- de nenhum papel — não precisam de EXECUTE concedido a ninguém.

revoke all on function app_is_admin() from public, anon;
grant execute on function app_is_admin() to authenticated;
-- app_is_admin() PRECISA ser executável por "authenticated": é chamada
-- dentro das próprias policies de RLS quando um admin autenticado lê/escreve
-- qualquer tabela de negócio.
