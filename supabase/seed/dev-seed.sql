-- ============================================================================
-- dev-seed.sql
--
-- DADOS 100% FICTÍCIOS PARA TESTE LOCAL. NUNCA EXECUTAR EM AMBIENTE REMOTO
-- OU DE PRODUÇÃO. Não contém nomes reais de profissionais, horários oficiais
-- da barbearia, números de WhatsApp reais nem contas administrativas reais
-- — tudo aqui é placeholder, igual ao conteúdo de exemplo já presente no
-- index.html atual.
--
-- Este arquivo fica fora de supabase/migrations/ propositalmente: seed não é
-- schema, e não deve rodar automaticamente num pipeline de migration.
--
-- Nenhuma linha é inserida em admin_users: isso exigiria o UUID de um
-- usuário real do Supabase Auth, que não existe nesta fase (ver
-- docs/HANDOFF.md para o procedimento de criação do primeiro administrador).
-- ============================================================================

insert into booking_settings (
  timezone, whatsapp_phone, slot_interval_minutes, min_lead_time_minutes,
  max_advance_days, customer_cancel_window_minutes, auto_confirm, requires_payment
) values (
  'America/Fortaleza', null, 15, 30, 30, 120, true, false
);

-- Segunda a sábado 09:00–19:00 (sábado até 17:00), domingo fechado —
-- PROVISÓRIO, não confirmado com o cliente real.
insert into business_hours (weekday, opens_at, closes_at, is_closed)
values
  (0, null, null, true),
  (1, '09:00', '19:00', false),
  (2, '09:00', '19:00', false),
  (3, '09:00', '19:00', false),
  (4, '09:00', '19:00', false),
  (5, '09:00', '19:00', false),
  (6, '09:00', '17:00', false);

-- Serviços de demonstração — valores já usados no index.html atual.
insert into services (id, name, duration_minutes, price_cents, display_order)
values
  ('00000000-0000-0000-0000-000000000011', 'Corte de cabelo', 40, 5000, 1),
  ('00000000-0000-0000-0000-000000000012', 'Barba', 30, 3000, 2),
  ('00000000-0000-0000-0000-000000000013', 'Combo corte e barba', 60, 7300, 3),
  ('00000000-0000-0000-0000-000000000014', 'Sobrancelha', 15, 1000, 4);

-- Profissionais FICTÍCIOS — nomes claramente de demonstração. NUNCA usar
-- nomes reais sem autorização do cliente.
insert into barbers (id, display_name, bio)
values
  ('00000000-0000-0000-0000-000000000021', 'Profissional Demonstração A', 'Dado fictício para teste local.'),
  ('00000000-0000-0000-0000-000000000022', 'Profissional Demonstração B', 'Dado fictício para teste local.');

-- Ambos os profissionais de demonstração realizam todos os serviços de
-- demonstração.
insert into barber_services (barber_id, service_id)
select b.id, s.id from barbers b cross join services s;

-- Turno fictício: segunda a sábado, 09:00–19:00 (sem intervalo de almoço
-- modelado neste seed de teste).
insert into barber_schedules (barber_id, weekday, starts_at, ends_at)
select b.id, weekday, '09:00', '19:00'
from barbers b
cross join (select generate_series(1, 6) as weekday) w;

-- Cliente fictício para testes de disponibilidade/conflito.
insert into customers (id, full_name, whatsapp_phone)
values (
  '00000000-0000-0000-0000-000000000031',
  'Cliente de Teste',
  '+5585900000000'
);
