import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { getServiceClient } from '../_lib/supabaseClient.js';
import { requireMethod, sendError, sendJson, ApiError, clientIp, assertBodySize } from '../_lib/http.js';
import { enforceRateLimit } from '../_lib/rateLimit.js';
import { hashToken } from '../_lib/crypto.js';

const RATE_LIMIT_WINDOW_SECONDS = 300;
const RATE_LIMIT_MAX_PER_IP = 20;

const bodySchema = z.object({
  reference_code: z.string().trim().min(4).max(20),
  management_token: z.string().min(16).max(200),
});

const SQL_ERROR_STATUS: Record<string, number> = {
  token_not_found: 404,
  token_locked: 429,
  token_invalid: 401,
  token_mismatch: 401,
};

/**
 * POST /api/appointments/lookup — único jeito de um cliente sem conta
 * encontrar a própria reserva a partir do que ele realmente tem em mãos
 * (código de referência + token de gestão), sem nunca precisar saber o
 * `appointment_id` interno. Não muta nada; usado pelo modal para mostrar a
 * reserva antes de oferecer cancelar/reagendar.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, 'POST')) return;

  try {
    assertBodySize(req);
    await enforceRateLimit(`lookup:ip:${clientIp(req)}`, RATE_LIMIT_WINDOW_SECONDS, RATE_LIMIT_MAX_PER_IP);

    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(422, 'invalid_body');

    const client = getServiceClient();
    const { data, error } = await client.rpc('fn_lookup_appointment_by_reference', {
      p_reference_code: parsed.data.reference_code.toUpperCase(),
      p_token_hash: hashToken(parsed.data.management_token),
    });
    if (error) throw new ApiError(500, 'internal_error', error.message);

    const result = Array.isArray(data) ? data[0] : data;
    if (!result.ok) {
      const status = SQL_ERROR_STATUS[result.error_code];
      throw new ApiError(status ?? 500, status ? result.error_code : 'internal_error', result.error_code);
    }

    const a = result.appointment;
    sendJson(res, 200, {
      appointment: {
        id: a.id,
        service_id: a.service_id,
        barber_id: a.barber_id,
        reference_code: a.reference_code,
        status: a.status,
        starts_at: a.starts_at,
        ends_at: a.ends_at,
        service_name: a.service_name_snapshot,
        barber_name: a.barber_name_snapshot,
        price_cents: a.price_cents_snapshot,
      },
    });
  } catch (err) {
    sendError(res, err);
  }
}
