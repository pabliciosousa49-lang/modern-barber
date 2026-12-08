-- ============================================================================
-- 20261208000011_rate_limiting.sql
-- FASE 2/3 — IMPLEMENTAÇÃO. Aplicada só no banco local descartável desta fase.
--
-- Contador de rate limiting persistido em Postgres (ver docs/API.md): Vercel
-- Functions são efêmeras, então um contador em memória não sobreviveria
-- entre invocações. `fn_check_rate_limit` incrementa e verifica o limite
-- numa única operação atômica (INSERT ... ON CONFLICT), segura sob
-- concorrência.
-- ============================================================================

create table rate_limit_counters (
  key         text not null,
  window_start timestamptz not null,
  count        integer not null default 0,
  primary key (key, window_start)
);

create index idx_rate_limit_counters_window on rate_limit_counters (window_start);

create or replace function fn_check_rate_limit(p_key text, p_window_seconds int, p_max_count int)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  v_window_start timestamptz;
  v_count int;
begin
  -- Faxina oportunista de janelas antigas, mantendo a tabela pequena sem
  -- precisar de um job agendado separado (volume esperado é baixo).
  delete from rate_limit_counters where window_start < now() - interval '1 hour';

  v_window_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into rate_limit_counters (key, window_start, count)
  values (p_key, v_window_start, 1)
  on conflict (key, window_start) do update set count = rate_limit_counters.count + 1
  returning count into v_count;

  return v_count <= p_max_count;
end;
$$;

revoke all on rate_limit_counters from public, anon, authenticated;
revoke all on function fn_check_rate_limit(text, int, int) from public, anon, authenticated;
-- Só service_role chama: o rate limiting é decidido e aplicado pela Vercel
-- Function antes de processar a requisição pública, nunca pelo navegador.
