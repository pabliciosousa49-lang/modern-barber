-- ============================================================================
-- 20261208000001_extensions_and_helpers.sql
--
-- FASE 1 — PLANEJAMENTO. Migration preliminar, NÃO aplicada em nenhum banco.
--
-- Extensões necessárias e utilitários compartilhados por todas as migrations
-- seguintes (geração de UUID, exclusion constraint por intervalo, trigger
-- genérico de updated_at).
-- ============================================================================

-- gen_random_uuid() para chaves primárias.
create extension if not exists pgcrypto;

-- Necessária para a exclusion constraint (GiST) sobre tstzrange combinada
-- com igualdade de uuid em appointments (barber_id) — ver migration 005.
create extension if not exists btree_gist;

-- ----------------------------------------------------------------------------
-- Trigger genérico: mantém updated_at sempre coerente em qualquer UPDATE.
-- Evita duplicar o mesmo trigger function em cada tabela.
-- ----------------------------------------------------------------------------
create or replace function app_set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

comment on function app_set_updated_at() is
  'Define updated_at = now() antes de qualquer UPDATE. Aplicado via trigger em todas as tabelas mutáveis.';
