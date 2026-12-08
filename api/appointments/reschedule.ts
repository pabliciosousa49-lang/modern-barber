import type { VercelRequest, VercelResponse } from '@vercel/node';
import { DateTime } from 'luxon';
import { getServiceClient } from '../_lib/supabaseClient.js';
import { requireMethod, sendError, sendJson, ApiError, clientIp, assertBodySize } from '../_lib/http.js';
import { rescheduleAppointmentBodySchema } from '../_lib/validation.js';
import { enforceRateLimit } from '../_lib/rateLimit.js';
import { generateManagementToken, hashToken, managementTokenExpiryFor } from '../_lib/crypto.js';

const RATE_LIMIT_WINDOW_SECONDS = 300;
const RATE_LIMIT_MAX_PER_IP = 10;

const SQL_ERROR_STATUS: Record<string, number> = {
  starts_at_in_past: 422,
  token_not_found: 404,
  token_locked: 429,
  token_invalid: 401,
  token_mismatch: 401,
  appointment_not_found: 404,
  not_reschedulable: 409,
  barber_inactive: 409,
  service_inactive: 409,
  slot_unavailable: 409,
};

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, 'POST')) return;

  try {
    assertBodySize(req);
    await enforceRateLimit(`reschedule:ip:${clientIp(req)}`, RATE_LIMIT_WINDOW_SECONDS, RATE_LIMIT_MAX_PER_IP);

    const parsed = rescheduleAppointmentBodySchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(422, 'invalid_body');
    const body = parsed.data;

    const newStartsAt = DateTime.fromISO(body.new_starts_at, { zone: 'utc' });
    if (!newStartsAt.isValid) throw new ApiError(422, 'invalid_body');

    const client = getServiceClient();

    const newToken = generateManagementToken();
    const newTokenHash = hashToken(newToken);
    const newTokenExpiresAt = managementTokenExpiryFor(newStartsAt.toJSDate()).toISOString();

    const { data, error } = await client.rpc('fn_reschedule_appointment', {
      p_appointment_id: body.appointment_id,
      p_token_hash: hashToken(body.management_token),
      p_new_starts_at: newStartsAt.toUTC().toISO(),
      p_new_token_hash: newTokenHash,
      p_new_token_expires_at: newTokenExpiresAt,
    });

    // fn_reschedule_appointment comunica erro de duas formas distintas, de
    // propósito (ver comentário na migration 010): uma exceção real de
    // banco (ex.: 'slot_unavailable', 'deadlock_detected' — precisam
    // desfazer o cancelamento do agendamento antigo automaticamente), OU
    // um retorno normal com ok=false (ex.: 'token_mismatch' — precisa
    // preservar o incremento de tentativas, que uma exceção desfaria).
    if (error) {
      const status = SQL_ERROR_STATUS[error.message];
      throw new ApiError(status ?? 500, status ? error.message : 'internal_error', error.message);
    }

    const result = Array.isArray(data) ? data[0] : data;
    if (!result.ok) {
      const status = SQL_ERROR_STATUS[result.error_code];
      throw new ApiError(status ?? 500, status ? result.error_code : 'internal_error', result.error_code);
    }

    const appointment = result.appointment;

    sendJson(res, 200, {
      appointment: {
        id: appointment.id,
        reference_code: appointment.reference_code,
        starts_at: appointment.starts_at,
        ends_at: appointment.ends_at,
        service_name: appointment.service_name_snapshot,
        barber_name: appointment.barber_name_snapshot,
        price_cents: appointment.price_cents_snapshot,
      },
      management_token: newToken,
      token_expires_at: newTokenExpiresAt,
    });
  } catch (err) {
    sendError(res, err);
  }
}
