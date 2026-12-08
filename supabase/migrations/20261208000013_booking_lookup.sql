-- ============================================================================
-- 20261208000013_booking_lookup.sql
-- FASE 4 — HOMOLOGAÇÃO. Migration preliminar, aplicada SÓ no banco local
-- descartável desta fase (nunca em ambiente remoto/produção — ver HANDOFF.md).
--
-- Suporte à interface mínima de autogestão do cliente no próprio modal
-- (seção 5 da homologação): o cliente só tem, em mãos, o `reference_code`
-- (mostrado na confirmação) e o `management_token` (texto puro, entregue
-- uma única vez) — nunca o `appointment_id` (uuid interno). Esta função
-- resolve "tenho um código e um token, me mostre a reserva" de forma
-- segura, SEM mutar nada, reaproveitando o MESMO mecanismo de
-- tentativa/bloqueio de fn_cancel_appointment/fn_reschedule_appointment
-- (as três leem e escrevem a mesma linha de booking_access_tokens — um
-- brute-force não consegue "resetar" a tentativa trocando de endpoint).
-- ----------------------------------------------------------------------------
create or replace function fn_lookup_appointment_by_reference(
  p_reference_code text,
  p_token_hash text,
  out ok boolean,
  out error_code text,
  out appointment appointments
)
language plpgsql
set search_path = public
as $$
declare
  v_appointment_id uuid;
  v_token booking_access_tokens;
begin
  ok := false;

  -- Resposta idêntica ("token_not_found") tanto para "esse código não
  -- existe" quanto para "não há token para essa reserva" — não diferenciar
  -- evita que a própria mensagem de erro sirva para enumerar códigos de
  -- referência válidos.
  select id into v_appointment_id from appointments where reference_code = p_reference_code;
  if v_appointment_id is null then
    error_code := 'token_not_found';
    return;
  end if;

  select * into v_token from booking_access_tokens where appointment_id = v_appointment_id for update;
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
      where appointment_id = v_appointment_id;
    error_code := 'token_mismatch';
    return;
  end if;

  select * into appointment from appointments where id = v_appointment_id;
  ok := true;
end;
$$;

revoke all on function fn_lookup_appointment_by_reference(text, text) from public, anon, authenticated;
