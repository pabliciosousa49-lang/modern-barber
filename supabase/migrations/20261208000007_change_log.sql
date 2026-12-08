-- ============================================================================
-- 20261208000007_change_log.sql
-- FASE 1 — PLANEJAMENTO. Migration preliminar, NÃO aplicada em nenhum banco.
--
-- SIMPLIFICAÇÃO (correção de escopo): substitui a trilha de auditoria
-- genérica (audit_logs com jsonb before/after, pensada para um painel
-- administrativo completo) por um registro mínimo de alterações relevantes
-- de RESERVAS e DISPONIBILIDADE, conforme pedido explicitamente ("remover a
-- auditoria administrativa complexa, preservando registros essenciais de
-- alterações de reservas e disponibilidade").
--
-- Alterações de reserva (mudança de status) já são 100% cobertas por
-- appointment_status_history (migration 005) — não duplicadas aqui.
-- Esta tabela cobre o que appointment_status_history não cobre: alterações
-- administrativas em disponibilidade (horários, turnos, bloqueios) e no
-- catálogo (serviços, profissionais), sem o aparato genérico de diff.
-- ============================================================================

create table admin_change_log (
  id          uuid primary key default gen_random_uuid(),
  entity_type text not null,   -- 'business_hours' | 'barber_schedule' | 'availability_block' | 'service' | 'barber'
  entity_id   uuid,
  action      text not null,  -- 'create' | 'update' | 'deactivate' | 'delete'
  changed_by  uuid references admin_users (id) on delete set null,
  note        text,
  changed_at  timestamptz not null default now()
);

comment on table admin_change_log is
  'Registro mínimo e deliberadamente simples (sem jsonb de before/after) de alterações administrativas em '
  'disponibilidade e catálogo. Gravado pela própria Vercel Function administrativa a cada escrita, não por trigger '
  '— porque o "note" precisa de contexto de negócio (ex.: "folga solicitada por motivo X") que só a camada de '
  'aplicação possui.';

create index idx_admin_change_log_entity on admin_change_log (entity_type, entity_id, changed_at desc);
create index idx_admin_change_log_changed_at on admin_change_log (changed_at desc);
