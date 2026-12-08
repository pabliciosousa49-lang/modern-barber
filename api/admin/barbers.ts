import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { getServiceClient } from '../_lib/supabaseClient.js';
import { sendError, sendJson, ApiError, assertBodySize } from '../_lib/http.js';
import { requireAdmin } from '../_lib/auth.js';

const createSchema = z.object({
  display_name: z.string().trim().min(2).max(120),
  bio: z.string().max(500).optional(),
  photo_url: z.string().url().optional(),
  service_ids: z.array(z.string().uuid()).optional(),
});

const patchSchema = z.object({
  display_name: z.string().trim().min(2).max(120).optional(),
  bio: z.string().max(500).optional(),
  photo_url: z.string().url().optional(),
  is_active: z.boolean().optional(),
});

/** CRUD mínimo de profissionais — ver docs/API.md. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const { adminId } = await requireAdmin(req);
    const client = getServiceClient();

    if (req.method === 'GET') {
      const { data, error } = await client.from('barbers').select('*').order('display_name');
      if (error) throw error;
      sendJson(res, 200, { barbers: data ?? [] });
      return;
    }

    if (req.method === 'POST') {
      assertBodySize(req);
      const parsed = createSchema.safeParse(req.body);
      if (!parsed.success) throw new ApiError(422, 'invalid_body');
      const { service_ids, ...barberFields } = parsed.data;

      const { data, error } = await client.from('barbers').insert(barberFields).select().single();
      if (error) throw error;

      if (service_ids?.length) {
        const rows = service_ids.map((serviceId) => ({ barber_id: data.id, service_id: serviceId }));
        const { error: linkError } = await client.from('barber_services').insert(rows);
        if (linkError) throw linkError;
      }

      await client
        .from('admin_change_log')
        .insert({ entity_type: 'barber', entity_id: data.id, action: 'create', changed_by: adminId });

      sendJson(res, 201, { barber: data });
      return;
    }

    if (req.method === 'PATCH') {
      assertBodySize(req);
      const id = typeof req.query.id === 'string' ? req.query.id : undefined;
      if (!id) throw new ApiError(422, 'invalid_body');

      const parsed = patchSchema.safeParse(req.body);
      if (!parsed.success) throw new ApiError(422, 'invalid_body');

      const { is_active, ...otherFields } = parsed.data;
      let barber: unknown;

      // is_active passa pelo lock compartilhado via RPC (mesmo raciocínio
      // de api/admin/services.ts) — os demais campos não afetam
      // disponibilidade em curso.
      if (is_active !== undefined) {
        const { data, error } = await client.rpc('fn_admin_set_barber_active', {
          p_barber_id: id,
          p_is_active: is_active,
        });
        if (error) throw new ApiError(500, 'internal_error', error.message);
        const result = Array.isArray(data) ? data[0] : data;
        barber = result.barber;
      }

      if (Object.keys(otherFields).length > 0) {
        const { data, error } = await client.from('barbers').update(otherFields).eq('id', id).select().single();
        if (error) throw error;
        barber = data;
      }

      if (!barber) {
        const { data, error } = await client.from('barbers').select('*').eq('id', id).single();
        if (error) throw error;
        barber = data;
      }

      await client.from('admin_change_log').insert({
        entity_type: 'barber',
        entity_id: id,
        action: is_active === false ? 'deactivate' : 'update',
        changed_by: adminId,
      });

      sendJson(res, 200, { barber });
      return;
    }

    throw new ApiError(405, 'method_not_allowed');
  } catch (err) {
    sendError(res, err);
  }
}
