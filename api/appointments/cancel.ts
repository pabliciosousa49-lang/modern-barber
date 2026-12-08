import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getServiceClient } from '../_lib/supabaseClient.js';
import { requireMethod, sendError, sendJson, ApiError, clientIp, assertBodySize } from '../_lib/http.js';
import { cancelAppointmentBodySchema } from '../_lib/validation.js';
import { enforceRateLimit } from '../_lib/rateLimit.js';
import { hashToken } from '../_lib/crypto.js';

const RATE_LIMIT_WINDOW_SECONDS = 300;
const RATE_LIMIT_MAX_PER_IP = 10;

const SQL_ERROR_STATUS: Record<string, number> = {
  token_not_found: 404,
  token_locked: 429,
  token_invalid: 401,
  token_mismatch: 401,
  appointment_not_found: 404,
  not_cancellable: 409,
  outside_cancel_window: 422,
};

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, 'POST')) return;

  try {
    assertBodySize(req);
    await enforceRateLimit(`cancel:ip:${clientIp(req)}`, RATE_LIMIT_WINDOW_SECONDS, RATE_LIMIT_MAX_PER_IP);

    const parsed = cancelAppointmentBodySchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(422, 'invalid_body');
    const body = parsed.data;

    const client = getServiceClient();

    const { data: settings, error: settingsError } = await client
      .from('booking_settings')
      .select('customer_cancel_window_minutes')
      .single();
    if (settingsError || !settings) throw new ApiError(500, 'internal_error');

    const { data, error } = await client.rpc('fn_cancel_appointment', {
      p_appointment_id: body.appointment_id,
      p_token_hash: hashToken(body.management_token),
      p_cancel_window_minutes: settings.customer_cancel_window_minutes,
    });

    // Erro de banco genuíno (conexão, etc.) — nunca deveria acontecer aqui,
    // já que fn_cancel_appointment comunica falhas de domínio via (ok,
    // error_code), não via exceção (ver migration 010 para o porquê).
    if (error) throw new ApiError(500, 'internal_error', error.message);

    const result = Array.isArray(data) ? data[0] : data;
    if (!result.ok) {
      const status = SQL_ERROR_STATUS[result.error_code];
      throw new ApiError(status ?? 500, status ? result.error_code : 'internal_error', result.error_code);
    }

    const appointment = result.appointment;
    sendJson(res, 200, {
      appointment: { id: appointment.id, status: appointment.status, cancelled_at: appointment.cancelled_at },
    });
  } catch (err) {
    sendError(res, err);
  }
}
