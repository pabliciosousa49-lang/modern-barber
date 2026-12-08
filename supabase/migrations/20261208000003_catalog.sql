-- ============================================================================
-- 20261208000003_catalog.sql
-- FASE 1 — PLANEJAMENTO. Migration preliminar, NÃO aplicada em nenhum banco.
--
-- Entidades: barbers, services, barber_services, business_hours,
--            barber_schedules, availability_blocks, booking_settings.
--
-- SIMPLIFICAÇÃO (correção de escopo): removida toda a estrutura multi-tenant
-- (barbershop_id + chaves estrangeiras compostas). Esta é uma única
-- barbearia; não há isolamento entre estabelecimentos para planejar.
-- "barbers" também perdeu profile_id — não existe login de barbeiro neste
-- escopo; o barbeiro é só um dado de catálogo (nome, foto, bio) usado na
-- seleção pública e na agenda administrativa.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- barbers
-- ----------------------------------------------------------------------------
create table barbers (
  id           uuid primary key default gen_random_uuid(),
  display_name text not null,
  bio          text,
  photo_url    text,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

comment on table barbers is
  'Dados fictícios de demonstração até validação comercial — ver docs/HANDOFF.md.';

create index idx_barbers_active on barbers (id) where is_active;

create trigger trg_barbers_updated_at
  before update on barbers
  for each row execute function app_set_updated_at();

-- ----------------------------------------------------------------------------
-- services
-- ----------------------------------------------------------------------------
create table services (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  description      text,
  duration_minutes integer not null,
  price_cents      integer not null,
  display_order    integer not null default 0,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint services_duration_positive check (duration_minutes > 0),
  constraint services_price_non_negative check (price_cents >= 0)
);

comment on column services.price_cents is 'Valor em centavos (BRL). R$ 50,00 = 5000.';
comment on column services.duration_minutes is 'Duração padrão do serviço, usada no motor de disponibilidade.';
comment on table services is
  'Valores de demonstração provisórios (corte/barba/combo/sobrancelha) — ver docs/HANDOFF.md.';

create index idx_services_active on services (id) where is_active;

create trigger trg_services_updated_at
  before update on services
  for each row execute function app_set_updated_at();

-- ----------------------------------------------------------------------------
-- barber_services — quais barbeiros realizam quais serviços.
-- ----------------------------------------------------------------------------
create table barber_services (
  barber_id   uuid not null references barbers (id) on delete cascade,
  service_id  uuid not null references services (id) on delete cascade,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (barber_id, service_id)
);

create index idx_barber_services_service on barber_services (service_id) where is_active;

create trigger trg_barber_services_updated_at
  before update on barber_services
  for each row execute function app_set_updated_at();

-- ----------------------------------------------------------------------------
-- business_hours — horário de funcionamento por dia da semana.
-- is_closed = true representa um dia de fechamento semanal fixo.
-- ----------------------------------------------------------------------------
create table business_hours (
  weekday    smallint primary key,  -- 0 = domingo ... 6 = sábado (convenção ISO/JS Date#getDay)
  opens_at   time,
  closes_at  time,
  is_closed  boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint business_hours_weekday_range check (weekday between 0 and 6),
  constraint business_hours_times_consistent check (
    is_closed or (opens_at is not null and closes_at is not null and opens_at < closes_at)
  )
);

create trigger trg_business_hours_updated_at
  before update on business_hours
  for each row execute function app_set_updated_at();

-- ----------------------------------------------------------------------------
-- barber_schedules — turnos recorrentes do barbeiro. Múltiplas linhas por
-- (barber_id, weekday) permitem turnos partidos (ex.: manhã + tarde com
-- intervalo de almoço no meio).
-- ----------------------------------------------------------------------------
create table barber_schedules (
  id         uuid primary key default gen_random_uuid(),
  barber_id  uuid not null references barbers (id) on delete cascade,
  weekday    smallint not null,
  starts_at  time not null,
  ends_at    time not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint barber_schedules_weekday_range check (weekday between 0 and 6),
  constraint barber_schedules_times_consistent check (starts_at < ends_at)
);

create index idx_barber_schedules_barber on barber_schedules (barber_id, weekday) where is_active;

create trigger trg_barber_schedules_updated_at
  before update on barber_schedules
  for each row execute function app_set_updated_at();

-- ----------------------------------------------------------------------------
-- availability_blocks — exceções pontuais: folga de um barbeiro específico
-- (barber_id preenchido) ou feriado/fechamento geral (barber_id nulo).
-- Guardado em timestamptz (instante absoluto); a conversão de fuso usa o
-- fuso fixo da barbearia definido em booking_settings.
-- ----------------------------------------------------------------------------
create table availability_blocks (
  id         uuid primary key default gen_random_uuid(),
  barber_id  uuid references barbers (id) on delete cascade,
  starts_at  timestamptz not null,
  ends_at    timestamptz not null,
  reason     text,
  created_by uuid references admin_users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint availability_blocks_range_consistent check (starts_at < ends_at)
);

create index idx_availability_blocks_barber on availability_blocks (barber_id, starts_at, ends_at);
create index idx_availability_blocks_shop on availability_blocks (starts_at, ends_at) where barber_id is null;

-- ----------------------------------------------------------------------------
-- booking_settings — política de agendamento. Singleton: só pode existir
-- UMA linha (id boolean fixo em "true" — uma segunda inserção viola a PK).
-- Valores PROVISÓRIOS DE DESENVOLVIMENTO — ver docs/HANDOFF.md.
-- ----------------------------------------------------------------------------
create table booking_settings (
  id                              boolean primary key default true,
  timezone                        text not null default 'America/Fortaleza',
  whatsapp_phone                  text,
  slot_interval_minutes           integer not null default 15,
  min_lead_time_minutes           integer not null default 30,
  max_advance_days                integer not null default 30,
  customer_cancel_window_minutes  integer not null default 120,
  auto_confirm                    boolean not null default true,
  requires_payment                boolean not null default false,
  updated_at                      timestamptz not null default now(),
  constraint booking_settings_single_row check (id),
  constraint booking_settings_positive_values check (
    slot_interval_minutes > 0 and min_lead_time_minutes >= 0
    and max_advance_days > 0 and customer_cancel_window_minutes >= 0
  )
);

comment on table booking_settings is
  'Singleton (uma única linha). whatsapp_phone permanece NULL até validação comercial — nunca inventar valor.';

create trigger trg_booking_settings_updated_at
  before update on booking_settings
  for each row execute function app_set_updated_at();
