-- ============================================================================
-- 20261208000010_booking_functions.sql
-- FASE 2/3 — IMPLEMENTAÇÃO. Migration preliminar, aplicada SÓ no banco local
-- descartável desta fase (nunca em ambiente remoto/produção — ver HANDOFF.md).
--
-- Operações sensíveis de agendamento como FUNÇÕES TRANSACIONAIS ÚNICAS,
-- chamadas via `supabase.rpc(...)` a partir das Vercel Functions — e não
-- como várias chamadas independentes de .insert()/.update() pelo cliente
-- JS/TS do Supabase (PostgREST não garante atomicidade entre chamadas
-- separadas; uma função PL/pgSQL, sim, porque todo o corpo roda numa única
-- transação de banco).
--
-- Nenhuma das três funções abaixo é SECURITY DEFINER: a única chamadora
-- legítima é a service role (que já tem privilégio pleno e ignora RLS/GRANT
-- por natureza) — adicionar SECURITY DEFINER aqui seria uma escalação de
-- privilégio desnecessária (diferente de app_is_admin()/
-- app_log_appointment_status_change(), onde SECURITY DEFINER resolve uma
-- necessidade real — ver migrations 002 e 005). EXECUTE é explicitamente
-- revogado de "public"/"anon"/"authenticated" no final deste arquivo.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- fn_create_appointment
--
-- Resolve "qualquer profissional disponível" de forma DETERMINÍSTICA E
-- SEGURA DENTRO DA PRÓPRIA OPERAÇÃO: percorre os barbeiros elegíveis em
-- ordem estável (por id) e tenta o INSERT de cada um; a exclusion
-- constraint (migration 005) é o árbitro real de "está livre ou não" — não
-- há uma consulta de disponibilidade separada cujo resultado possa ficar
-- obsoleto entre a checagem e a escrita.
-- ----------------------------------------------------------------------------
create or replace function fn_create_appointment(
  p_service_id uuid,
  p_barber_id uuid,              -- NULL = "qualquer profissional disponível"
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
-- "extensions" é necessário além de "public": no Supabase, pgcrypto (e suas
-- funções, como gen_random_bytes) é instalado no schema "extensions", não em
-- "public" — confirmado ao rodar de fato contra o Postgres local (ver
-- docs/TESTING.md). Mantido explícito em vez de confiar no search_path
-- padrão da sessão, pela mesma razão de segurança das demais funções deste
-- projeto (search_path fixo e previsível).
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
  if p_starts_at <= now() then
    raise exception using errcode = '22023', message = 'starts_at_in_past';
  end if;

  -- Idempotência: mesma chave, mesmo conteúdo relevante -> devolve o que já
  -- existe, sem duplicar. Mesma chave, conteúdo diferente -> rejeitado (não
  -- é "a mesma reserva", é uma reutilização indevida da chave).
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

  -- Upsert do cliente por telefone (mesmo telefone = mesmo registro de
  -- cliente; NÃO atualiza o nome de um cadastro existente a partir de um
  -- telefone repetido, para que um cliente não possa sobrescrever o nome de
  -- outro apenas informando o telefone dele — ver docs/SECURITY.md, seção 8
  -- do pedido original).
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
          -- Este barbeiro já está ocupado nesse horário: tenta o próximo
          -- candidato da lista (sai do loop interno, segue o "for").
          exit attempt;
        when deadlock_detected then
          -- Observado ao testar concorrência real (duas requisições
          -- simultâneas para o MESMO barbeiro/horário): o detector de
          -- deadlock do Postgres pode escolher abortar esta tentativa em
          -- vez de retornar exclusion_violation diretamente — são
          -- semanticamente equivalentes aqui (nenhuma reserva é criada em
          -- nenhum dos dois casos), então tratamos igual.
          exit attempt;
        when unique_violation then
          get stacked diagnostics v_constraint = constraint_name;
          if v_constraint = 'appointments_idempotency_key_unique' then
            -- Corrida genuína: outra execução concorrente com a MESMA chave
            -- terminou primeiro. Devolve o resultado dela em vez de falhar.
            select * into v_existing from appointments where idempotency_key = p_idempotency_key;
            appointment := v_existing;
            replayed := true;
            return;
          elsif v_constraint = 'appointments_reference_code_unique' then
            -- Colisão de código curto (extremamente improvável): gera outro
            -- e tenta de novo, sem avançar para o próximo barbeiro.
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
-- fn_cancel_appointment
--
-- CORREÇÃO encontrada ao executar os testes de integração contra o Postgres
-- local (não um defeito só teórico): a versão original gravava a tentativa
-- com token errado via UPDATE e, na mesma chamada, levantava uma EXCEPTION
-- para comunicar o erro ao chamador. Como RAISE EXCEPTION sem captura
-- desfaz TODA a transação da chamada — inclusive o UPDATE que acabou de
-- registrar a tentativa —, o contador de tentativas nunca persistia e o
-- bloqueio por tentativa repetida nunca entrava em vigor. Corrigido para
-- NUNCA levantar exceção nos casos onde um efeito precisa sobreviver ao
-- retorno de erro: a função agora usa (ok, error_code) e retorna
-- normalmente em todo caminho de validação — um RETURN normal confirma os
-- efeitos já executados na mesma chamada; só uma exceção não capturada os
-- desfaria.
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
    return; -- RETURN normal: o UPDATE acima é confirmado junto com esta chamada.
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
-- fn_reschedule_appointment
--
-- CORREÇÃO DE DESENHO em relação ao planejamento da Fase 1: em vez de
-- "inserir o novo primeiro, cancelar o antigo depois", este fluxo CANCELA
-- o agendamento antigo PRIMEIRO e só então tenta inserir o novo — ambos
-- dentro da MESMA chamada de função (= mesma transação). Isso evita que um
-- novo horário parcialmente sobreposto ao antigo (ex.: só estende o fim em
-- 20 minutos, mesmo barbeiro) seja rejeitado pela exclusion constraint
-- "contra si mesmo", já que o antigo deixa de contar como `confirmed`/
-- `in_progress` antes da tentativa de inserção.
--
-- Se o INSERT do novo horário falhar (conflito real com OUTRO agendamento),
-- a exceção não é absorvida silenciosamente: ela é relançada como
-- 'slot_unavailable' e propaga para fora da função sem ser capturada ali,
-- o que faz o Postgres desfazer AUTOMATICAMENTE toda a transação — inclusive
-- o cancelamento do agendamento antigo feito alguns comandos antes. O
-- chamador (Vercel Function) nunca precisa, e não deve, tentar "desfazer"
-- nada manualmente: ou a função retorna com sucesso e ambos os efeitos
-- (cancelar o antigo + criar o novo) estão persistidos, ou ela levanta uma
-- exceção e NENHUM dos dois efeitos existe — a reserva original permanece
-- exatamente como estava.
-- ----------------------------------------------------------------------------
-- CORREÇÃO (mesma causa do fn_cancel_appointment, encontrada ao testar de
-- verdade): a fase de VALIDAÇÃO (token/agendamento/barbeiro/serviço), que
-- pode precisar registrar uma tentativa com token errado, agora usa
-- (ok, error_code) e RETURN normal — nunca RAISE EXCEPTION — para que esse
-- registro sobreviva ao retorno de erro. Só a fase de ESCRITA (cancelar o
-- antigo + inserir o novo), que precisa do rollback automático de toda a
-- transação quando o novo horário está ocupado, continua usando RAISE
-- EXCEPTION de propósito — ver nota de correção de desenho abaixo.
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

  if p_new_starts_at <= now() then
    error_code := 'starts_at_in_past';
    return;
  end if;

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
    return; -- RETURN normal: o UPDATE acima é confirmado junto com esta chamada.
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
  v_reference := 'PB-' || upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));

  -- Passo 1: liberar o horário antigo ANTES de tentar o novo (ver nota de
  -- correção de desenho acima da definição desta função).
  update appointments
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'rescheduled'
    where id = v_old.id;

  -- Passo 2: tentar o novo horário. Falha aqui (RAISE, não capturado fora
  -- deste bloco) desfaz automaticamente TODA a transação desta chamada —
  -- inclusive o passo 1 — porque, a partir daqui, não há mais nenhum efeito
  -- que precisássemos preservar através de um erro.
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
-- Privilégios: só service_role chama estas três funções (ver nota no topo
-- deste arquivo sobre por que nenhuma delas é SECURITY DEFINER).
-- ----------------------------------------------------------------------------
revoke all on function fn_create_appointment(uuid, uuid, timestamptz, text, text, text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function fn_cancel_appointment(uuid, text, int)
  from public, anon, authenticated;
revoke all on function fn_reschedule_appointment(uuid, text, timestamptz, text, timestamptz)
  from public, anon, authenticated;
