-- ============================================================================
-- 20261208000004_customers.sql
-- FASE 1 — PLANEJAMENTO. Migration preliminar, NÃO aplicada em nenhum banco.
--
-- Cliente final. NÃO é um usuário do Supabase Auth — não há conta
-- obrigatória para o cliente. A identificação do cliente em ações futuras
-- (cancelar/reagendar) é feita via booking_access_tokens, nunca pelo
-- customer_id isolado.
--
-- SIMPLIFICAÇÃO (correção de escopo): removido barbershop_id (única
-- barbearia).
-- ============================================================================

create table customers (
  id               uuid primary key default gen_random_uuid(),
  full_name        text not null,
  whatsapp_phone   text not null unique,   -- E.164
  marketing_opt_in boolean not null default false,
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint customers_phone_format check (whatsapp_phone ~ '^\+[1-9][0-9]{7,14}$')
);

comment on table customers is
  'Dado pessoal (LGPD). Ver docs/SECURITY.md para política de retenção/anonimização. '
  'Nunca excluir fisicamente um cliente com agendamentos — anonimizar em vez disso, '
  'preservando o histórico de negócio (appointments.customer_id usa ON DELETE RESTRICT).';

create trigger trg_customers_updated_at
  before update on customers
  for each row execute function app_set_updated_at();
