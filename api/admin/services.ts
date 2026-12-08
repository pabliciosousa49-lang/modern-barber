import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { getServiceClient } from '../_lib/supabaseClient.js';
import { sendError, sendJson, ApiError, assertBodySize } from '../_lib/http.js';
import { requireAdmin } from '../_lib/auth.js';

const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().max(500).optional(),
  duration_minutes: z.number().int().positive(),
  price_cents: z.number().int().nonnegative(),
  display_order: z.number().int().optional(),
});

const patchSchema = createSchema.partial().extend({
  is_active: z.boolean().optional(),
});

/** CRUD mínimo de serviços — ver docs/API.md. Nenhuma interface visual: só o contrato HTTP. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const { adminId } = await requireAdmin(req);
    const client = getServiceClient();

    if (req.method === 'GET') {
      const { data, error } = await client.from('services').select('*').order('display_order');
      if (error) throw error;
      sendJson(res, 200, { services: data ?? [] });
      return;
    }

    if (req.method === 'POST') {
      assertBodySize(req);
      const parsed = createSchema.safeParse(req.body);
      if (!parsed.success) throw new ApiError(422, 'invalid_body');

      const { data, error } = await client.from('services').insert(parsed.data).select().single();
      if (error) throw error;

      await client.from('admin_change_log').insert({
        entity_type: 'service',
        entity_id: data.id,
        action: 'create',
        changed_by: adminId,
      });

      sendJson(res, 201, { service: data });
      return;
    }

    if (req.method === 'PATCH') {
      assertBodySize(req);
      const id = typeof req.query.id === 'string' ? req.query.id : undefined;
      if (!id) throw new ApiError(422, 'invalid_body');

      const parsed = patchSchema.safeParse(req.body);
      if (!parsed.success) throw new ApiError(422, 'invalid_body');

      const { is_active, ...otherFields } = parsed.data;
      let service: unknown;

      // is_active é "relevante à disponibilidade" (um serviço pode estar em
      // meio a uma tentativa de reserva no momento exato da desativação) —
      // passa pelo lock compartilhado via RPC. Os demais campos (nome,
      // preço, duração, descrição) não afetam disponibilidade em curso e
      // seguem por um update direto, mais simples.
      if (is_active !== undefined) {
        const { data, error } = await client.rpc('fn_admin_set_service_active', {
          p_service_id: id,
          p_is_active: is_active,
        });
        if (error) throw new ApiError(500, 'internal_error', error.message);
        const result = Array.isArray(data) ? data[0] : data;
        service = result.service;
      }

      if (Object.keys(otherFields).length > 0) {
        const { data, error } = await client.from('services').update(otherFields).eq('id', id).select().single();
        if (error) throw error;
        service = data;
      }

      if (!service) {
        const { data, error } = await client.from('services').select('*').eq('id', id).single();
        if (error) throw error;
        service = data;
      }

      await client.from('admin_change_log').insert({
        entity_type: 'service',
        entity_id: id,
        action: is_active === false ? 'deactivate' : 'update',
        changed_by: adminId,
      });

      sendJson(res, 200, { service });
      return;
    }

    throw new ApiError(405, 'method_not_allowed');
  } catch (err) {
    sendError(res, err);
  }
}
