-- ============================================================================
-- 20261208000002_admin_identity.sql
-- FASE 1 — PLANEJAMENTO. Migration preliminar, NÃO aplicada em nenhum banco.
--
-- Substitui a identidade multi-tenant (barbershops/profiles/memberships)
-- descartada na correção de escopo. Modelo adotado:
--
--   "Supabase Auth com e-mail e senha + lista explícita de administradores
--    autorizados, vinculada ao UUID de auth.users."
--
-- Não há papéis/hierarquia (owner/admin/barbeiro) — qualquer linha ativa em
-- admin_users é um administrador com privilégio igual. Não há tabela
-- "profiles": como o único uso de identidade aqui é a autorização
-- administrativa (não há login de cliente nem de barbeiro), não existe
-- necessidade real de espelhar auth.users além desta lista de autorização
-- (ver gate de necessidade da Skill n7-works-database: "evitar duplicação
-- desnecessária").
-- ============================================================================

create table admin_users (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text not null,         -- cópia de leitura/auditoria; auth.users permanece a fonte de verdade da credencial
  full_name   text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid references admin_users (id) on delete set null,
  revoked_at  timestamptz,
  revoked_by  uuid references admin_users (id) on delete set null,
  notes       text,
  constraint admin_users_revoked_consistency check (
    (revoked_at is null and revoked_by is null)
    or (revoked_at is not null)
  )
);

comment on table admin_users is
  'Lista explícita de administradores autorizados. Inserir uma linha aqui é o único ato que concede acesso administrativo — '
  'criar um usuário em auth.users por si só NÃO concede nenhum privilégio. Ver docs/SECURITY.md para o runbook de '
  'concessão/revogação/transferência de acesso. NENHUMA linha real deve existir nesta fase (ver docs/HANDOFF.md).';
comment on column admin_users.created_by is
  'Quem concedeu este acesso (outro admin_users.id), para trilha de responsabilidade. Nulo = concedido diretamente via SQL/service role (ex.: primeiro administrador).';

create index idx_admin_users_active on admin_users (id) where is_active and revoked_at is null;

-- ----------------------------------------------------------------------------
-- app_is_admin() — único predicado de autorização usado por todas as demais
-- policies deste projeto. SECURITY DEFINER para poder ler admin_users sem
-- depender da própria policy de admin_users (evita recursão).
-- ----------------------------------------------------------------------------
create or replace function app_is_admin()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.admin_users a
    where a.id = auth.uid()
      and a.is_active
      and a.revoked_at is null
  );
$$;

comment on function app_is_admin() is
  'Verdadeiro somente se auth.uid() for uma linha ATIVA e NÃO REVOGADA em admin_users. '
  'Nunca deduzir privilégio administrativo de "usuário autenticado" isoladamente.';

-- ----------------------------------------------------------------------------
-- RLS de admin_users: a parte mais sensível do modelo.
--
-- - Qualquer admin ativo pode LER a lista (para saber quem mais tem acesso).
-- - NENHUMA policy de INSERT/UPDATE/DELETE é criada para os papéis
--   "authenticated"/"anon". Ou seja: um usuário autenticado — mesmo já
--   sendo admin — NÃO PODE conceder, revogar ou alterar acesso de ninguém,
--   nem de si mesmo, através da API do Supabase. Essa é a garantia concreta
--   do requisito "não permitir que usuários concedam privilégios a si
--   próprios": a ausência de policy, combinada com RLS habilitado, nega a
--   operação por padrão para todo papel exceto service_role.
-- - Conceder/revogar/transferir acesso é, portanto, sempre uma ação manual
--   feita com a service role key (SQL editor do Supabase ou script
--   administrativo rodado fora do navegador) — nunca pela aplicação.
--   Runbook completo em docs/SECURITY.md.
-- ----------------------------------------------------------------------------
alter table admin_users enable row level security;

create policy admin_users_select_admins on admin_users
  for select
  using (app_is_admin());
