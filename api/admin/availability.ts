import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { getServiceClient } from '../_lib/supabaseClient.js';
import { sendError, sendJson, ApiError, assertBodySize } from '../_lib/http.js';
import { requireAdmin } from '../_lib/auth.js';

const businessHoursPatchSchema = z.object({
  weekday: z.number().int().min(0).max(6),
  opens_at: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  closes_at: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  is_closed: z.boolean(),
});

const scheduleCreateSchema = z.object({
  kind: z.literal('barber_schedule'),
  barber_id: z.string().uuid(),
  weekday: z.number().int().min(0).max(6),
  starts_at: z.string().regex(/^\d{2}:\d{2}$/),
  ends_at: z.string().regex(/^\d{2}:\d{2}$/),
});

const blockCreateSchema = z.object({
  kind: z.literal('availability_block'),
  barber_id: z.string().uuid().nullable(),
  starts_at: z.string().datetime(),
  ends_at: z.string().datetime(),
  reason: z.string().max(200).optional(),
});

const createSchema = z.discriminatedUnion('kind', [scheduleCreateSchema, blockCreateSchema]);

/**
 * GET    /api/admin/availability                         — horários, turnos e bloqueios
 * PATCH  /api/admin/availability (body: business hours)   — horário de funcionamento
 * POST   /api/admin/availability (body.kind)               — novo turno ou bloqueio
 * DELETE /api/admin/availability?kind=&id=                 — remove turno ou bloqueio
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const { adminId } = await requireAdmin(req);
    const client = getServiceClient();

    if (req.method === 'GET') {
      const [hours, schedules, blocks] = await Promise.all([
        client.from('business_hours').select('*').order('weekday'),
        client.from('barber_schedules').select('*').order('weekday'),
        client.from('availability_blocks').select('*').order('starts_at'),
      ]);
      if (hours.error) throw hours.error;
      if (schedules.error) throw schedules.error;
      if (blocks.error) throw blocks.error;

      sendJson(res, 200, {
        business_hours: hours.data ?? [],
        barber_schedules: schedules.data ?? [],
        availability_blocks: blocks.data ?? [],
      });
      return;
    }

    if (req.method === 'PATCH') {
      assertBodySize(req);
      const parsed = businessHoursPatchSchema.safeParse(req.body);
      if (!parsed.success) throw new ApiError(422, 'invalid_body');

      // Via RPC (fn_admin_set_business_hours — migration 012): adquire o
      // lock de disponibilidade compartilhado com reservas/bloqueios, em
      // vez de um .update() direto do cliente Supabase.
      const { data, error } = await client.rpc('fn_admin_set_business_hours', {
        p_weekday: parsed.data.weekday,
        p_opens_at: parsed.data.opens_at,
        p_closes_at: parsed.data.closes_at,
        p_is_closed: parsed.data.is_closed,
      });
      if (error) throw new ApiError(500, 'internal_error', error.message);

      await client
        .from('admin_change_log')
        .insert({ entity_type: 'business_hours', action: 'update', changed_by: adminId });

      const result = Array.isArray(data) ? data[0] : data;
      sendJson(res, 200, { business_hours: result.business_hour });
      return;
    }

    if (req.method === 'POST') {
      assertBodySize(req);
      const parsed = createSchema.safeParse(req.body);
      if (!parsed.success) throw new ApiError(422, 'invalid_body');

      if (parsed.data.kind === 'barber_schedule') {
        const { data, error } = await client.rpc('fn_admin_create_barber_schedule', {
          p_barber_id: parsed.data.barber_id,
          p_weekday: parsed.data.weekday,
          p_starts_at: parsed.data.starts_at,
          p_ends_at: parsed.data.ends_at,
        });
        if (error) throw new ApiError(500, 'internal_error', error.message);

        const result = Array.isArray(data) ? data[0] : data;
        await client.from('admin_change_log').insert({
          entity_type: 'barber_schedule',
          entity_id: result.barber_schedule.id,
          action: 'create',
          changed_by: adminId,
        });

        sendJson(res, 201, { barber_schedule: result.barber_schedule });
        return;
      }

      // availability_block: via RPC (fn_admin_create_availability_block —
      // migration 012). O conflito com reservas existentes e o lock de
      // disponibilidade compartilhado agora acontecem NA MESMA transação
      // da escrita (corrigido na homologação — antes, a consulta de
      // conflito e o insert eram duas chamadas separadas, com uma janela
      // de corrida real entre elas).
      const { data, error } = await client.rpc('fn_admin_create_availability_block', {
        p_barber_id: parsed.data.barber_id,
        p_starts_at: parsed.data.starts_at,
        p_ends_at: parsed.data.ends_at,
        p_reason: parsed.data.reason ?? null,
        p_created_by: adminId,
      });
      if (error) throw new ApiError(500, 'internal_error', error.message);

      const result = Array.isArray(data) ? data[0] : data;
      if (!result.ok) {
        throw new ApiError(409, result.error_code);
      }

      await client.from('admin_change_log').insert({
        entity_type: 'availability_block',
        entity_id: result.availability_block.id,
        action: 'create',
        changed_by: adminId,
      });

      sendJson(res, 201, { availability_block: result.availability_block });
      return;
    }

    if (req.method === 'DELETE') {
      const kind = req.query.kind;
      const id = req.query.id;
      if ((kind !== 'barber_schedule' && kind !== 'availability_block') || typeof id !== 'string') {
        throw new ApiError(422, 'invalid_body');
      }

      const { error } = await client.rpc('fn_admin_delete_availability_entity', { p_kind: kind, p_id: id });
      if (error) throw new ApiError(500, 'internal_error', error.message);

      await client.from('admin_change_log').insert({ entity_type: kind, entity_id: id, action: 'delete', changed_by: adminId });

      sendJson(res, 200, { deleted: true });
      return;
    }

    throw new ApiError(405, 'method_not_allowed');
  } catch (err) {
    sendError(res, err);
  }
}
