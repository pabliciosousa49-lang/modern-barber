import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { getServiceClient } from '../_lib/supabaseClient.js';
import { sendError, sendJson, ApiError, assertBodySize } from '../_lib/http.js';
import { requireAdmin } from '../_lib/auth.js';

const patchBodySchema = z.object({
  status: z.enum(['in_progress', 'completed', 'cancelled', 'no_show']),
  note: z.string().max(500).optional(),
});

const STATUS_ERROR_STATUS: Record<string, number> = {
  appointment_not_found: 404,
  invalid_status_transition: 422,
};

/**
 * GET  /api/admin/appointments?date=YYYY-MM-DD&status=confirmed  — consulta
 * PATCH /api/admin/appointments?id=<uuid>                          — status
 *
 * A escrita do PATCH passa por fn_admin_update_appointment_status (RPC) —
 * valida a transição, grava o status e atribui a autoria (changed_by) à
 * linha de histórico recém-criada DENTRO DA MESMA TRANSAÇÃO (ver migration
 * 012). Antes, isso era feito em duas chamadas separadas, sujeitas a uma
 * alteração concorrente se intrometer entre elas — corrigido na
 * homologação. A validação de transição também continua reforçada no
 * próprio banco via app_guard_appointment_status_transition (migration
 * 005) — defesa em profundidade contra um acesso direto ao Supabase que
 * ignore esta API.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  try {
    const { adminId } = await requireAdmin(req);
    const client = getServiceClient();

    if (req.method === 'GET') {
      const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
      const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;

      let query = client
        .from('appointments')
        .select(
          'id, reference_code, status, starts_at, ends_at, service_name_snapshot, barber_name_snapshot, price_cents_snapshot, customers:customer_id(full_name, whatsapp_phone)',
        )
        .order('starts_at', { ascending: true });

      if (dateParam) {
        const start = new Date(`${dateParam}T00:00:00.000Z`);
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
        query = query.gte('starts_at', start.toISOString()).lt('starts_at', end.toISOString());
      }
      if (statusParam) {
        query = query.eq('status', statusParam);
      }

      const { data, error } = await query;
      if (error) throw error;
      sendJson(res, 200, { appointments: data ?? [] });
      return;
    }

    if (req.method === 'PATCH') {
      assertBodySize(req);
      const id = typeof req.query.id === 'string' ? req.query.id : undefined;
      if (!id) throw new ApiError(422, 'invalid_body');

      const parsed = patchBodySchema.safeParse(req.body);
      if (!parsed.success) throw new ApiError(422, 'invalid_body');

      const { data, error } = await client.rpc('fn_admin_update_appointment_status', {
        p_appointment_id: id,
        p_new_status: parsed.data.status,
        p_note: parsed.data.note ?? null,
        p_admin_id: adminId,
      });
      if (error) throw new ApiError(500, 'internal_error', error.message);

      const result = Array.isArray(data) ? data[0] : data;
      if (!result.ok) {
        const status = STATUS_ERROR_STATUS[result.error_code];
        throw new ApiError(status ?? 500, status ? result.error_code : 'internal_error', result.error_code);
      }

      sendJson(res, 200, { appointment: result.appointment });
      return;
    }

    throw new ApiError(405, 'method_not_allowed');
  } catch (err) {
    sendError(res, err);
  }
}
