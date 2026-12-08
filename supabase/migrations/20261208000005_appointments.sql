-- ============================================================================
-- 20261208000005_appointments.sql
-- FASE 1 — PLANEJAMENTO. Migration preliminar, NÃO aplicada em nenhum banco.
--
-- Núcleo do sistema. Contém a defesa definitiva contra sobreposição de
-- horários (exclusion constraint), independente de qualquer validação feita
-- em JavaScript/TypeScript — ver docs/BOOKING-ARCHITECTURE.md, seção "Motor
-- de disponibilidade".
--
-- SIMPLIFICAÇÃO (correção de escopo): removido barbershop_id e chaves
-- estrangeiras compostas; changed_by em appointment_status_history agora
-- referencia admin_users (não existe mais "profiles").
-- ============================================================================

create type appointment_status as enum (
  'confirmed',
  'in_progress',
  'completed',
  'cancelled',
  'no_show'
);

create table appointments (
  id          uuid primary key default gen_random_uuid(),
  barber_id   uuid not null references barbers (id) on delete restrict,
  service_id  uuid not null references services (id) on delete restrict,
  customer_id uuid not null references customers (id) on delete restrict,

  -- Código curto, não secreto, mostrado ao cliente/WhatsApp como referência
  -- humana da reserva (ex.: "PB-4K9X2"). NÃO serve como credencial de acesso
  -- — isso é papel exclusivo de booking_access_tokens.
  reference_code text not null,

  starts_at timestamptz not null,
  ends_at   timestamptz not null,
  status    appointment_status not null default 'confirmed',

  -- Snapshot no momento da reserva: o agendamento NUNCA deve mudar de preço
  -- ou duração retroativamente se o catálogo for editado depois.
  price_cents_snapshot      integer not null,
  duration_minutes_snapshot integer not null,
  service_name_snapshot     text not null,
  barber_name_snapshot      text not null,

  notes         text,
  cancelled_at  timestamptz,
  cancel_reason text,
  reschedule_of_appointment_id uuid references appointments (id) on delete set null,

  -- Idempotência: o cliente (ou o próprio navegador, em retry) envia uma
  -- chave única gerada no início do fluxo; reenvios com a mesma chave devem
  -- retornar o agendamento já criado, nunca duplicar.
  idempotency_key text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint appointments_range_consistent check (starts_at < ends_at),
  constraint appointments_price_non_negative check (price_cents_snapshot >= 0),
  constraint appointments_duration_positive check (duration_minutes_snapshot > 0),
  -- Nomeadas explicitamente (em vez de "unique" inline) porque
  -- fn_create_appointment (migration 010) precisa identificar a violação
  -- por nome via GET STACKED DIAGNOSTICS, para diferenciar "chave de
  -- idempotência repetida" de "colisão de reference_code" na mesma tentativa.
  constraint appointments_idempotency_key_unique unique (idempotency_key),
  constraint appointments_reference_code_unique unique (reference_code)
);

comment on column appointments.reschedule_of_appointment_id is
  'Quando este agendamento nasceu de um reagendamento, aponta para o agendamento original (que foi marcado cancelled/cancel_reason=''rescheduled'').';
comment on table appointments is
  'Nunca excluir fisicamente (requisito de produto). Cancelamento é sempre update de status.';

-- ----------------------------------------------------------------------------
-- RESTRIÇÃO DE EXCLUSÃO — a garantia real contra sobreposição, inclusive sob
-- requisições concorrentes. Intervalo semiaberto [starts_at, ends_at): um
-- atendimento pode terminar exatamente quando outro começa, sem conflito.
-- Só considera status que efetivamente ocupam a agenda do barbeiro;
-- completed/cancelled/no_show liberam o horário.
-- ----------------------------------------------------------------------------
alter table appointments
  add constraint appointments_no_overlap_per_barber
  exclude using gist (
    barber_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  )
  where (status in ('confirmed', 'in_progress'));

create index idx_appointments_barber_time on appointments (barber_id, starts_at);
create index idx_appointments_customer on appointments (customer_id);
create index idx_appointments_status on appointments (status);

create trigger trg_appointments_updated_at
  before update on appointments
  for each row execute function app_set_updated_at();

-- ----------------------------------------------------------------------------
-- appointment_status_history — toda transição de status é registrada por
-- trigger, em qualquer camada que fizer o UPDATE (defesa em profundidade:
-- não depende do código da aplicação lembrar de gravar o histórico).
-- changed_by nulo = ação do próprio cliente (via token) ou do sistema.
-- ----------------------------------------------------------------------------
create table appointment_status_history (
  id              uuid primary key default gen_random_uuid(),
  appointment_id  uuid not null references appointments (id) on delete cascade,
  previous_status appointment_status,
  new_status      appointment_status not null,
  changed_by      uuid references admin_users (id) on delete set null,
  note            text,
  changed_at      timestamptz not null default now()
);

create index idx_appointment_status_history_appointment on appointment_status_history (appointment_id, changed_at);

-- SECURITY DEFINER é necessário aqui (caso genuíno, não gratuito): quando um
-- admin autenticado faz UPDATE em appointments via appointments_admin_update,
-- este trigger AFTER roda, por padrão, com o papel do próprio admin
-- ("authenticated") — que NÃO tem policy de INSERT em
-- appointment_status_history (só SELECT). Sem SECURITY DEFINER, a gravação
-- do histórico seria silenciosamente bloqueada pelo RLS sempre que a
-- alteração viesse do painel administrativo, quebrando a garantia de
-- "toda transição é registrada, independente da camada que a fez".
create or replace function app_log_appointment_status_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (tg_op = 'INSERT') then
    insert into public.appointment_status_history (appointment_id, previous_status, new_status)
    values (new.id, null, new.status);
  elsif (tg_op = 'UPDATE' and new.status is distinct from old.status) then
    insert into public.appointment_status_history (appointment_id, previous_status, new_status, note)
    values (new.id, old.status, new.status, new.cancel_reason);
  end if;
  return new;
end;
$$;

comment on function app_log_appointment_status_change() is
  'SECURITY DEFINER: grava o histórico independentemente do papel que alterou appointments (service role ou admin '
  'autenticado), já que nenhum dos dois tem policy de INSERT direta em appointment_status_history. '
  'changed_by não é preenchido automaticamente aqui — a Vercel Function grava o autor via UPDATE adicional, quando aplicável.';

create trigger trg_appointments_log_status
  after insert or update on appointments
  for each row execute function app_log_appointment_status_change();

-- ----------------------------------------------------------------------------
-- Guard de transição de status — defesa em profundidade no próprio banco,
-- para que um acesso direto ao Supabase (contornando a API) não consiga
-- forçar uma transição de status inválida (requisito: "impedir que acessos
-- diretos pelo Supabase contornem regras de negócio implementadas pela
-- API"). Não precisa de SECURITY DEFINER: só lê NEW/OLD, não acessa outra
-- tabela.
-- ----------------------------------------------------------------------------
create or replace function app_guard_appointment_status_transition()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = old.status then
    return new;  -- não é uma transição (ex.: só atualizando "notes")
  end if;

  if old.status = 'confirmed' and new.status in ('in_progress', 'cancelled', 'no_show') then
    return new;
  elsif old.status = 'in_progress' and new.status in ('completed', 'cancelled') then
    return new;
  else
    -- completed/cancelled/no_show são terminais; qualquer outra combinação é inválida.
    raise exception 'invalid_appointment_status_transition: % -> %', old.status, new.status
      using errcode = '22023';  -- invalid_parameter_value
  end if;
end;
$$;

create trigger trg_appointments_guard_status_transition
  before update on appointments
  for each row execute function app_guard_appointment_status_transition();
