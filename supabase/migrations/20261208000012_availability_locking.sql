-- ============================================================================
-- 20261208000012_availability_locking.sql
-- FASE 4 — HOMOLOGAÇÃO. Migration preliminar, aplicada SÓ no banco local
-- descartável desta fase (nunca em ambiente remoto/produção — ver HANDOFF.md).
--
-- CORREÇÃO CRÍTICA DE CONCORRÊNCIA (risco residual apontado na Fase 3): fecha
-- a corrida entre criar uma reserva e criar/alterar um bloqueio
-- administrativo (ou turno, horário comercial, ativação de serviço/
-- profissional) para o mesmo horário.
--
-- ESTRATÉGIA: um advisory lock transacional ÚNICO e FIXO
-- (`pg_advisory_xact_lock`), adquirido como a PRIMEIRA ação de toda função
-- que lê e depois escreve disponibilidade. Diferente de um `SELECT ... FOR
-- UPDATE` sobre `availability_blocks`, um advisory lock não depende de uma
-- linha já existir — é exatamente o motivo de ele ser necessário aqui: o
-- risco original era a corrida entre "criar uma reserva" (que não bloqueia
-- nada em `availability_blocks`, pois não lê essa tabela com FOR UPDATE) e
-- "criar um bloqueio" (que, antes desta migration, só conferia reservas
-- existentes numa consulta isolada, sem nenhum lock real).
--
-- Um único lock, para a barbearia inteira, é proposital e documentado:
-- "adequado ao modelo de uma única barbearia" — correto e simples. Serializa
-- (faz esperar, não falhar) operações concorrentes que mexem em
-- disponibilidade; não impede, só ordena. Num volume de reservas de uma
-- barbearia (não milhares por segundo), o custo de serialização é
-- desprezível frente à garantia de correção. Liberado automaticamente ao
-- fim da transação (xact lock), nunca precisa de "unlock" manual.
-- ============================================================================

create or replace function app_lock_availability()
returns void
language sql
set search_path = public
as $$
  -- 72176321: constante arbitrária fixa, só para identificar este lock
  -- especificamente (evita colisão acidental com outro advisory lock que
  -- alguma extensão decida usar). Não tem relação com nenhum id de linha.
  select pg_advisory_xact_lock(72176321);
$$;

revoke all on function app_lock_availability() from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- fn_is_slot_valid — ÚNICA fonte de verdade para "este horário pode
-- receber uma reserva deste barbeiro", chamada DENTRO da transação de
-- escrita (não apenas no motor de disponibilidade do front-end em
-- api/_lib/availabilityEngine.ts, que é só informativo). Reimplementa, em
-- SQL, as mesmas regras do motor — por design: o motor em TypeScript serve
-- para a UI responder rápido e mostrar bons horários; esta função é o
-- portão real, chamado no momento exato da escrita, sob o lock acima.
--
-- Verifica, nesta ordem: antecedência mínima, limite de agendamento
-- futuro, horário comercial do dia, turno do barbeiro cobrindo o horário,
-- ausência de bloqueio administrativo (geral ou do barbeiro). NÃO verifica
-- sobreposição com outra reserva — isso continua sendo papel exclusivo da
-- exclusion constraint (`appointments_no_overlap_per_barber`), que é mais
-- forte que qualquer checagem aqui (sobrevive mesmo a um bug nesta função).
-- ----------------------------------------------------------------------------
create or replace function fn_is_slot_valid(p_barber_id uuid, p_starts_at timestamptz, p_ends_at timestamptz)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  v_settings booking_settings;
  v_now timestamptz := now();
  v_local_start timestamp;
  v_weekday int;
  v_local_time time;
  v_local_end_time time;
  v_hours business_hours;
begin
  select * into v_settings from booking_settings;
  if not found then
    return false;
  end if;

  if p_starts_at < v_now + (v_settings.min_lead_time_minutes || ' minutes')::interval then
    return false;
  end if;

  if (p_starts_at at time zone v_settings.timezone)::date >
     ((v_now at time zone v_settings.timezone)::date + v_settings.max_advance_days) then
    return false;
  end if;

  v_local_start := p_starts_at at time zone v_settings.timezone;
  v_weekday := extract(dow from v_local_start)::int;
  v_local_time := v_local_start::time;
  v_local_end_time := (p_ends_at at time zone v_settings.timezone)::time;

  -- Turno que cruza a meia-noite não é suportado pelo modelo atual (nem
  -- pelo motor de disponibilidade em TypeScript) — rejeitar explicitamente
  -- em vez de deixar a comparação de horários dar um resultado incoerente.
  if v_local_end_time <= v_local_time then
    return false;
  end if;

  select * into v_hours from business_hours where weekday = v_weekday;
  if not found or v_hours.is_closed or v_hours.opens_at is null or v_hours.closes_at is null then
    return false;
  end if;
  if v_local_time < v_hours.opens_at or v_local_end_time > v_hours.closes_at then
    return false;
  end if;

  if not exists (
    select 1 from barber_schedules
    where barber_id = p_barber_id
      and weekday = v_weekday
      and is_active
      and starts_at <= v_local_time
      and ends_at >= v_local_end_time
  ) then
    return false;
  end if;

  if exists (
    select 1 from availability_blocks
    where (barber_id is null or barber_id = p_barber_id)
      and starts_at < p_ends_at
      and ends_at > p_starts_at
  ) then
    return false;
  end if;

  return true;
end;
$$;

revoke all on function fn_is_slot_valid(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- fn_create_appointment — substitui a versão da migration 010: adquire o
-- lock compartilhado primeiro; usa fn_is_slot_valid (em vez da checagem
-- solta de "starts_at <= now()") para validar TODAS as regras de negócio
-- dentro da própria transação de escrita, por candidato a barbeiro.
-- ----------------------------------------------------------------------------
create or replace function fn_create_appointment(
  p_service_id uuid,
  p_barber_id uuid,
  p_starts_at timestamptz,
  p_customer_name text,
  p_customer_phone text,
  p_idempotency_key text,
  p_token_hash text,
  p_token_expires_at timestamptz,
  out appointment appointments,
  out replayed boolean
)
language plpgsql
set search_path = public, extensions
as $$
declare
  v_service services;
  v_customer customers;
  v_ends_at timestamptz;
  v_candidate record;
  v_reference text;
  v_existing appointments;
  v_constraint text;
  v_attempts_left int := 5;
begin
  perform app_lock_availability();

  select * into v_existing from appointments where idempotency_key = p_idempotency_key;
  if found then
    if v_existing.service_id is distinct from p_service_id
       or v_existing.starts_at is distinct from p_starts_at then
      raise exception using errcode = '22023', message = 'idempotency_key_conflict';
    end if;
    appointment := v_existing;
    replayed := true;
    return;
  end if;

  select * into v_service from services where id = p_service_id and is_active;
  if not found then
    raise exception using errcode = '22023', message = 'invalid_service';
  end if;

  v_ends_at := p_starts_at + (v_service.duration_minutes || ' minutes')::interval;

  select * into v_customer from customers where whatsapp_phone = p_customer_phone;
  if not found then
    insert into customers (full_name, whatsapp_phone)
    values (p_customer_name, p_customer_phone)
    returning * into v_customer;
  end if;

  v_reference := 'PB-' || upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));

  for v_candidate in
    select b.id, b.display_name
    from barbers b
    join barber_services bs on bs.barber_id = b.id and bs.is_active
    where b.is_active
      and bs.service_id = p_service_id
      and (p_barber_id is null or b.id = p_barber_id)
    order by b.id
  loop
    if not fn_is_slot_valid(v_candidate.id, p_starts_at, v_ends_at) then
      continue; -- regra de negócio violada para este candidato: tenta o próximo (se "qualquer disponível")
    end if;

    <<attempt>>
    loop
      begin
        insert into appointments (
          barber_id, service_id, customer_id, reference_code, starts_at, ends_at,
          price_cents_snapshot, duration_minutes_snapshot, service_name_snapshot, barber_name_snapshot,
          idempotency_key
        ) values (
          v_candidate.id, p_service_id, v_customer.id, v_reference, p_starts_at, v_ends_at,
          v_service.price_cents, v_service.duration_minutes, v_service.name, v_candidate.display_name,
          p_idempotency_key
        )
        returning * into appointment;

        insert into booking_access_tokens (appointment_id, token_hash, expires_at)
        values (appointment.id, p_token_hash, p_token_expires_at);

        replayed := false;
        return;
      exception
        when exclusion_violation then
          exit attempt;
        when deadlock_detected then
          exit attempt;
        when unique_violation then
          get stacked diagnostics v_constraint = constraint_name;
          if v_constraint = 'appointments_idempotency_key_unique' then
            select * into v_existing from appointments where idempotency_key = p_idempotency_key;
            appointment := v_existing;
            replayed := true;
            return;
          elsif v_constraint = 'appointments_reference_code_unique' then
            v_attempts_left := v_attempts_left - 1;
            if v_attempts_left <= 0 then
              raise exception using errcode = '22023', message = 'reference_code_generation_failed';
            end if;
            v_reference := 'PB-' || upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));
            continue attempt;
          else
            raise;
          end if;
      end;
    end loop attempt;
  end loop;

  raise exception using errcode = '22023', message = 'slot_unavailable';
end;
$$;

-- ----------------------------------------------------------------------------
-- fn_cancel_appointment — mesma lógica da migration 010, só acrescentando o
-- lock compartilhado (consistência pedida: cancelamento também serializa
-- com criação de reservas/bloqueios, mesmo não sendo o caso de corrida mais
-- crítico).
-- ----------------------------------------------------------------------------
create or replace function fn_cancel_appointment(
  p_appointment_id uuid,
  p_token_hash text,
  p_cancel_window_minutes int,
  out ok boolean,
  out error_code text,
  out appointment appointments
)
language plpgsql
set search_path = public, extensions
as $$
declare
  v_token booking_access_tokens;
begin
  ok := false;
  perform app_lock_availability();

  select * into v_token from booking_access_tokens
    where appointment_id = p_appointment_id
    for update;
  if not found then
    error_code := 'token_not_found';
    return;
  end if;

  if v_token.locked_until is not null and v_token.locked_until > now() then
    error_code := 'token_locked';
    return;
  end if;

  if v_token.revoked_at is not null or v_token.expires_at < now() then
    error_code := 'token_invalid';
    return;
  end if;

  if v_token.token_hash is distinct from p_token_hash then
    update booking_access_tokens
      set attempt_count = attempt_count + 1,
          locked_until = case when attempt_count + 1 >= 5 then now() + interval '15 minutes' else locked_until end
      where appointment_id = p_appointment_id;
    error_code := 'token_mismatch';
    return;
  end if;

  select * into appointment from appointments where id = p_appointment_id for update;
  if not found then
    error_code := 'appointment_not_found';
    return;
  end if;
  if appointment.status is distinct from 'confirmed' then
    error_code := 'not_cancellable';
    return;
  end if;
  if appointment.starts_at - now() < (p_cancel_window_minutes || ' minutes')::interval then
    error_code := 'outside_cancel_window';
    return;
  end if;

  update appointments
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'customer_cancelled'
    where id = p_appointment_id
    returning * into appointment;

  update booking_access_tokens set revoked_at = now() where appointment_id = p_appointment_id;

  ok := true;
end;
$$;

-- ----------------------------------------------------------------------------
-- fn_reschedule_appointment — mesma lógica da migration 010, com duas
-- mudanças: (1) adquire o lock compartilhado primeiro; (2) valida o NOVO
-- horário com fn_is_slot_valid ANTES de tocar na reserva antiga (não só a
-- exclusion constraint via tentativa de INSERT) — se o novo horário viola
-- uma regra de negócio (fora do expediente, bloqueado, fora da janela),
-- a função retorna erro sem jamais cancelar a reserva original.
-- ----------------------------------------------------------------------------
create or replace function fn_reschedule_appointment(
  p_appointment_id uuid,
  p_token_hash text,
  p_new_starts_at timestamptz,
  p_new_token_hash text,
  p_new_token_expires_at timestamptz,
  out ok boolean,
  out error_code text,
  out appointment appointments
)
language plpgsql
set search_path = public, extensions
as $$
declare
  v_token booking_access_tokens;
  v_old appointments;
  v_service services;
  v_barber barbers;
  v_new_ends timestamptz;
  v_reference text;
begin
  ok := false;
  perform app_lock_availability();

  select * into v_token from booking_access_tokens
    where appointment_id = p_appointment_id
    for update;
  if not found then
    error_code := 'token_not_found';
    return;
  end if;
  if v_token.locked_until is not null and v_token.locked_until > now() then
    error_code := 'token_locked';
    return;
  end if;
  if v_token.revoked_at is not null or v_token.expires_at < now() then
    error_code := 'token_invalid';
    return;
  end if;
  if v_token.token_hash is distinct from p_token_hash then
    update booking_access_tokens
      set attempt_count = attempt_count + 1,
          locked_until = case when attempt_count + 1 >= 5 then now() + interval '15 minutes' else locked_until end
      where appointment_id = p_appointment_id;
    error_code := 'token_mismatch';
    return;
  end if;

  select * into v_old from appointments where id = p_appointment_id for update;
  if not found then
    error_code := 'appointment_not_found';
    return;
  end if;
  if v_old.status is distinct from 'confirmed' then
    error_code := 'not_reschedulable';
    return;
  end if;

  select * into v_barber from barbers where id = v_old.barber_id and is_active;
  if not found then
    error_code := 'barber_inactive';
    return;
  end if;
  select * into v_service from services where id = v_old.service_id and is_active;
  if not found then
    error_code := 'service_inactive';
    return;
  end if;

  v_new_ends := p_new_starts_at + (v_service.duration_minutes || ' minutes')::interval;

  -- Validação completa das regras de negócio ANTES de qualquer escrita —
  -- a reserva antiga só é tocada depois desta linha.
  if not fn_is_slot_valid(v_old.barber_id, p_new_starts_at, v_new_ends) then
    error_code := 'slot_unavailable';
    return;
  end if;

  v_reference := 'PB-' || upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));

  update appointments
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'rescheduled'
    where id = v_old.id;

  begin
    insert into appointments (
      barber_id, service_id, customer_id, reference_code, starts_at, ends_at,
      price_cents_snapshot, duration_minutes_snapshot, service_name_snapshot, barber_name_snapshot,
      reschedule_of_appointment_id
    ) values (
      v_old.barber_id, v_old.service_id, v_old.customer_id, v_reference,
      p_new_starts_at, v_new_ends,
      v_service.price_cents, v_service.duration_minutes, v_service.name, v_barber.display_name,
      v_old.id
    )
    returning * into appointment;
  exception
    when exclusion_violation or deadlock_detected then
      raise exception using errcode = '22023', message = 'slot_unavailable';
  end;

  insert into booking_access_tokens (appointment_id, token_hash, expires_at)
  values (appointment.id, p_new_token_hash, p_new_token_expires_at);

  update booking_access_tokens set revoked_at = now() where appointment_id = v_old.id;

  ok := true;
end;
$$;

-- ----------------------------------------------------------------------------
-- Funções administrativas de disponibilidade — mesma estratégia de lock,
-- chamadas pelos endpoints /api/admin/* em vez de .insert()/.update()
-- diretos do cliente Supabase (que não compartilhariam o lock nem o
-- conflito-check na mesma transação).
-- ----------------------------------------------------------------------------
create or replace function fn_admin_create_availability_block(
  p_barber_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_reason text,
  p_created_by uuid,
  out ok boolean,
  out error_code text,
  out availability_block availability_blocks
)
language plpgsql
set search_path = public
as $$
begin
  ok := false;
  perform app_lock_availability();

  if exists (
    select 1 from appointments
    where status in ('confirmed', 'in_progress')
      and starts_at < p_ends_at
      and ends_at > p_starts_at
      and (p_barber_id is null or barber_id = p_barber_id)
  ) then
    error_code := 'blocks_existing_appointment';
    return;
  end if;

  insert into availability_blocks (barber_id, starts_at, ends_at, reason, created_by)
  values (p_barber_id, p_starts_at, p_ends_at, p_reason, p_created_by)
  returning * into availability_block;

  ok := true;
end;
$$;

create or replace function fn_admin_create_barber_schedule(
  p_barber_id uuid,
  p_weekday int,
  p_starts_at time,
  p_ends_at time,
  out barber_schedule barber_schedules
)
language plpgsql
set search_path = public
as $$
begin
  perform app_lock_availability();
  insert into barber_schedules (barber_id, weekday, starts_at, ends_at)
  values (p_barber_id, p_weekday, p_starts_at, p_ends_at)
  returning * into barber_schedule;
end;
$$;

create or replace function fn_admin_delete_availability_entity(p_kind text, p_id uuid)
returns void
language plpgsql
set search_path = public
as $$
begin
  perform app_lock_availability();
  if p_kind = 'barber_schedule' then
    delete from barber_schedules where id = p_id;
  elsif p_kind = 'availability_block' then
    delete from availability_blocks where id = p_id;
  else
    raise exception using errcode = '22023', message = 'invalid_body';
  end if;
end;
$$;

create or replace function fn_admin_set_business_hours(
  p_weekday int,
  p_opens_at time,
  p_closes_at time,
  p_is_closed boolean,
  out business_hour business_hours
)
language plpgsql
set search_path = public
as $$
begin
  perform app_lock_availability();
  update business_hours
    set opens_at = p_opens_at, closes_at = p_closes_at, is_closed = p_is_closed
    where weekday = p_weekday
    returning * into business_hour;
end;
$$;

create or replace function fn_admin_set_service_active(p_service_id uuid, p_is_active boolean, out service services)
language plpgsql
set search_path = public
as $$
begin
  perform app_lock_availability();
  update services set is_active = p_is_active where id = p_service_id returning * into service;
end;
$$;

create or replace function fn_admin_set_barber_active(p_barber_id uuid, p_is_active boolean, out barber barbers)
language plpgsql
set search_path = public
as $$
begin
  perform app_lock_availability();
  update barbers set is_active = p_is_active where id = p_barber_id returning * into barber;
end;
$$;

-- ----------------------------------------------------------------------------
-- fn_admin_update_appointment_status — fecha outra lacuna apontada na
-- homologação: antes, o endpoint administrativo fazia o UPDATE de status
-- numa chamada e, numa SEGUNDA chamada separada, tentava descobrir e
-- marcar "quem fez a alteração" na linha de histórico mais recente — duas
-- viagens de rede distintas, sujeitas a uma alteração concorrente se
-- intrometer entre as duas. Agora tudo acontece numa única função: o
-- UPDATE e a atribuição de autoria à linha de histórico recém-criada pelo
-- trigger (migration 005) saem na MESMA transação.
-- ----------------------------------------------------------------------------
create or replace function fn_admin_update_appointment_status(
  p_appointment_id uuid,
  p_new_status appointment_status,
  p_note text,
  p_admin_id uuid,
  out ok boolean,
  out error_code text,
  out appointment appointments
)
language plpgsql
set search_path = public
as $$
declare
  v_history_id uuid;
begin
  ok := false;
  perform app_lock_availability();

  select * into appointment from appointments where id = p_appointment_id for update;
  if not found then
    error_code := 'appointment_not_found';
    return;
  end if;

  -- Mesma matriz de app_guard_appointment_status_transition (migration 005)
  -- — checada aqui também para devolver um erro de domínio limpo em vez de
  -- deixar o trigger abortar a transação com uma exceção genérica.
  if not (
    (appointment.status = 'confirmed' and p_new_status in ('in_progress', 'cancelled', 'no_show'))
    or (appointment.status = 'in_progress' and p_new_status in ('completed', 'cancelled'))
  ) then
    error_code := 'invalid_status_transition';
    return;
  end if;

  update appointments
    set status = p_new_status,
        cancel_reason = case when p_new_status = 'cancelled' then coalesce(p_note, 'admin_cancelled') else cancel_reason end,
        cancelled_at = case when p_new_status = 'cancelled' then now() else cancelled_at end
    where id = p_appointment_id
    returning * into appointment;

  select id into v_history_id from appointment_status_history
    where appointment_id = p_appointment_id
    order by changed_at desc
    limit 1;
  if v_history_id is not null then
    update appointment_status_history set changed_by = p_admin_id where id = v_history_id;
  end if;

  ok := true;
end;
$$;

-- ----------------------------------------------------------------------------
-- Privilégios: só service_role chama qualquer uma destas (mesmo raciocínio
-- da migration 010 — nenhuma é SECURITY DEFINER, nenhuma precisa ser,
-- porque a única chamadora legítima já tem privilégio pleno).
-- ----------------------------------------------------------------------------
revoke all on function fn_create_appointment(uuid, uuid, timestamptz, text, text, text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function fn_cancel_appointment(uuid, text, int)
  from public, anon, authenticated;
revoke all on function fn_reschedule_appointment(uuid, text, timestamptz, text, timestamptz)
  from public, anon, authenticated;
revoke all on function fn_admin_create_availability_block(uuid, timestamptz, timestamptz, text, uuid)
  from public, anon, authenticated;
revoke all on function fn_admin_create_barber_schedule(uuid, int, time, time)
  from public, anon, authenticated;
revoke all on function fn_admin_delete_availability_entity(text, uuid)
  from public, anon, authenticated;
revoke all on function fn_admin_set_business_hours(int, time, time, boolean)
  from public, anon, authenticated;
revoke all on function fn_admin_set_service_active(uuid, boolean)
  from public, anon, authenticated;
revoke all on function fn_admin_set_barber_active(uuid, boolean)
  from public, anon, authenticated;
revoke all on function fn_admin_update_appointment_status(uuid, appointment_status, text, uuid)
  from public, anon, authenticated;
