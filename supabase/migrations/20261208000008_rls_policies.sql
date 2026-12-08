-- ============================================================================
-- 20261208000008_rls_policies.sql
-- FASE 1 — PLANEJAMENTO. Migration preliminar, NÃO aplicada em nenhum banco.
--
-- MODELO DE ACESSO (reescrito após a correção de escopo — ver docs/SECURITY.md):
--
-- 1) O fluxo PÚBLICO (cliente sem conta: ver serviços/barbeiros/disponibi-
--    lidade, criar/cancelar/reagendar reserva) NUNCA fala diretamente com o
--    Supabase a partir do navegador. Passa exclusivamente pelas Vercel
--    Functions, que usam a service role key (bypassa RLS) e fazem a própria
--    validação/autorização em código (ex.: conferir hash do
--    booking_access_token). RLS não é a defesa do cliente final — é a
--    ausência de qualquer chamada direta do navegador ao banco.
--
-- 2) O RLS abaixo protege a camada ADMINISTRATIVA: só um UUID presente e
--    ativo em admin_users (app_is_admin() — migration 002) pode ler/escrever
--    qualquer uma destas tabelas. Não há papéis — todo admin tem o mesmo
--    privilégio, conforme definido na correção de escopo.
--
-- 3) RLS habilitado + nenhuma policy para "anon" em nenhuma tabela de
--    negócio = acesso anônimo negado por padrão em todas elas. O cliente
--    final não é "anon" acessando o banco; ele é atendido pela Vercel
--    Function com a service role.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- services / barbers / barber_services / business_hours / barber_schedules
-- / availability_blocks / booking_settings / admin_change_log
-- Padrão idêntico: só administrador autenticado e autorizado lê e escreve.
-- ----------------------------------------------------------------------------
alter table services enable row level security;
create policy services_admin_all on services
  for all using (app_is_admin()) with check (app_is_admin());

alter table barbers enable row level security;
create policy barbers_admin_all on barbers
  for all using (app_is_admin()) with check (app_is_admin());

alter table barber_services enable row level security;
create policy barber_services_admin_all on barber_services
  for all using (app_is_admin()) with check (app_is_admin());

alter table business_hours enable row level security;
create policy business_hours_admin_all on business_hours
  for all using (app_is_admin()) with check (app_is_admin());

alter table barber_schedules enable row level security;
create policy barber_schedules_admin_all on barber_schedules
  for all using (app_is_admin()) with check (app_is_admin());

alter table availability_blocks enable row level security;
create policy availability_blocks_admin_all on availability_blocks
  for all using (app_is_admin()) with check (app_is_admin());

alter table booking_settings enable row level security;
create policy booking_settings_admin_all on booking_settings
  for all using (app_is_admin()) with check (app_is_admin());

alter table admin_change_log enable row level security;
create policy admin_change_log_admin_read on admin_change_log
  for select using (app_is_admin());
-- Sem policy de insert/update/delete para authenticated: o registro é
-- gravado exclusivamente pela Vercel Function via service role, nunca
-- editável depois de criado (é um log).

-- ----------------------------------------------------------------------------
-- customers — nunca acessível a anon. Administrador autenticado pode ler e
-- atualizar (ex.: corrigir um nome digitado errado), mas NUNCA excluir
-- fisicamente (sem policy de delete — exclusão física é proibida por
-- padrão; ver docs/SECURITY.md, anonimização).
-- ----------------------------------------------------------------------------
alter table customers enable row level security;

create policy customers_admin_select on customers
  for select using (app_is_admin());

create policy customers_admin_insert on customers
  for insert with check (app_is_admin());

create policy customers_admin_update on customers
  for update using (app_is_admin());

-- ----------------------------------------------------------------------------
-- appointments — consulta e alteração de status pelo administrador.
-- Criação pelo cliente final NUNCA passa por aqui (sem policy de insert
-- para authenticated/anon: só a Vercel Function, via service role, cria
-- reservas). Sem policy de delete: agendamento nunca é excluído fisicamente.
-- ----------------------------------------------------------------------------
alter table appointments enable row level security;

create policy appointments_admin_select on appointments
  for select using (app_is_admin());

create policy appointments_admin_update on appointments
  for update using (app_is_admin()) with check (app_is_admin());

-- ----------------------------------------------------------------------------
-- appointment_status_history — somente leitura para o administrador; a
-- escrita é exclusivamente via trigger (dispara com os privilégios de quem
-- fez o UPDATE em appointments — a service role, nas operações do cliente
-- final, ou o próprio admin autenticado, nas alterações administrativas).
-- ----------------------------------------------------------------------------
alter table appointment_status_history enable row level security;

create policy appointment_status_history_admin_select on appointment_status_history
  for select using (app_is_admin());

-- ----------------------------------------------------------------------------
-- booking_access_tokens — NENHUMA policy para anon/authenticated, inclusive
-- para o administrador. Tabela acessível apenas via service role. É a
-- credencial do cliente sem conta; nem mesmo o painel administrativo
-- deveria conseguir ler o hash ou reemitir um token por essa via — a
-- Vercel Function administrativa, se precisar invalidar uma reserva, atua
-- sobre "appointments"/"revoked_at", não sobre o token em si.
-- ----------------------------------------------------------------------------
alter table booking_access_tokens enable row level security;
-- (sem create policy — RLS habilitado e sem policies = acesso negado para
-- todo papel exceto service_role, que sempre bypassa RLS no Supabase.)
