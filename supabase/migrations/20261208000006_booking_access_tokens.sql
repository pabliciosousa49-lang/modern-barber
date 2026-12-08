-- ============================================================================
-- 20261208000006_booking_access_tokens.sql
-- FASE 1 — PLANEJAMENTO. Migration preliminar, NÃO aplicada em nenhum banco.
--
-- Credencial de autogestão da reserva para um cliente SEM conta. O valor em
-- texto puro do token é gerado pela Vercel Function (ex.: 32 bytes
-- criptograficamente aleatórios, base64url) e devolvido ao cliente UMA
-- ÚNICA VEZ, na resposta de criação da reserva. O banco armazena apenas o
-- hash (sha256) — nunca o valor original. Isso significa que, se este banco
-- for comprometido, nenhum token existente pode ser reutilizado por um
-- atacante (requisito: "armazenamento apenas do hash dos tokens").
-- ============================================================================

create table booking_access_tokens (
  id               uuid primary key default gen_random_uuid(),
  appointment_id   uuid not null unique references appointments (id) on delete cascade,
  token_hash       text not null unique,     -- sha256(token), hex ou base64 — decidido na Fase 2
  expires_at       timestamptz not null,
  revoked_at       timestamptz,
  used_at          timestamptz,              -- preenchido quando o token é consumido num reagendamento (gera um novo)
  attempt_count    integer not null default 0,
  locked_until     timestamptz,
  created_at       timestamptz not null default now(),
  constraint booking_access_tokens_attempt_count_non_negative check (attempt_count >= 0)
);

comment on table booking_access_tokens is
  'Um token ativo por agendamento. Verificação de posse = comparar sha256(token recebido) com token_hash. '
  'attempt_count/locked_until implementam bloqueio progressivo contra tentativa de adivinhação (ver docs/SECURITY.md).';
comment on column booking_access_tokens.expires_at is
  'Expiração curta (proposta: 1h após emissão, renovável a cada reabertura do link de gestão) — decisão a confirmar na Fase 2.';

create index idx_booking_access_tokens_expires on booking_access_tokens (expires_at);
