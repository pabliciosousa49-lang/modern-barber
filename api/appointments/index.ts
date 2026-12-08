import type { VercelRequest, VercelResponse } from '@vercel/node';
import { DateTime } from 'luxon';
import { getServiceClient } from '../_lib/supabaseClient.js';
import { requireMethod, sendError, sendJson, ApiError, clientIp, assertBodySize } from '../_lib/http.js';
import { createAppointmentBodySchema } from '../_lib/validation.js';
import { enforceRateLimit } from '../_lib/rateLimit.js';
import { generateManagementToken, hashToken, managementTokenExpiryFor } from '../_lib/crypto.js';

const RATE_LIMIT_WINDOW_SECONDS = 300;
const RATE_LIMIT_MAX_PER_IP = 10;
const RATE_LIMIT_MAX_PER_PHONE = 5;

/** Mapeia a "message" levantada pelas funções SQL (RAISE ... MESSAGE = '<code>') para status HTTP. */
const SQL_ERROR_STATUS: Record<string, number> = {
  starts_at_in_past: 422,
  idempotency_key_conflict: 409,
  invalid_service: 422,
  slot_unavailable: 409,
  reference_code_generation_failed: 500,
};

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, 'POST')) return;

  try {
    assertBodySize(req);
    const ip = clientIp(req);
    await enforceRateLimit(`create_appointment:ip:${ip}`, RATE_LIMIT_WINDOW_SECONDS, RATE_LIMIT_MAX_PER_IP);

    const parsed = createAppointmentBodySchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(422, 'invalid_body');
    const body = parsed.data;

    await enforceRateLimit(
      `create_appointment:phone:${body.customer.whatsapp_phone}`,
      RATE_LIMIT_WINDOW_SECONDS,
      RATE_LIMIT_MAX_PER_PHONE,
    );

    const client = getServiceClient();

    const { data: settings, error: settingsError } = await client
      .from('booking_settings')
      .select('timezone, min_lead_time_minutes, max_advance_days')
      .single();
    if (settingsError || !settings) throw new ApiError(500, 'internal_error');

    const startsAt = DateTime.fromISO(body.starts_at, { zone: 'utc' });
    if (!startsAt.isValid) throw new ApiError(422, 'invalid_body');

    const now = DateTime.now().setZone(settings.timezone);
    const startsAtLocal = startsAt.setZone(settings.timezone);
    if (startsAtLocal < now.plus({ minutes: settings.min_lead_time_minutes })) {
      throw new ApiError(422, 'starts_at_in_past');
    }
    const diffDays = startsAtLocal.startOf('day').diff(now.startOf('day'), 'days').days;
    if (diffDays > settings.max_advance_days) {
      throw new ApiError(422, 'invalid_body');
    }

    const managementToken = generateManagementToken();
    const tokenHash = hashToken(managementToken);
    // Validade do token ligada ao próprio agendamento (ver _lib/crypto.ts) —
    // não um TTL fixo desconectado de quando a reserva realmente acontece.
    const tokenExpiresAt = managementTokenExpiryFor(startsAt.toJSDate()).toISOString();

    const { data, error } = await client.rpc('fn_create_appointment', {
      p_service_id: body.service_id,
      p_barber_id: body.barber_id === 'any' ? null : body.barber_id,
      p_starts_at: startsAt.toUTC().toISO(),
      p_customer_name: body.customer.full_name,
      p_customer_phone: body.customer.whatsapp_phone,
      p_idempotency_key: body.idempotency_key,
      p_token_hash: tokenHash,
      p_token_expires_at: tokenExpiresAt,
    });

    if (error) {
      const status = SQL_ERROR_STATUS[error.message] ?? 500;
      throw new ApiError(status, SQL_ERROR_STATUS[error.message] ? error.message : 'internal_error', error.message);
    }

    const result = Array.isArray(data) ? data[0] : data;
    const appointment = result.appointment;
    const replayed = result.replayed as boolean;

    const responseBody: Record<string, unknown> = {
      appointment: {
        id: appointment.id,
        reference_code: appointment.reference_code,
        starts_at: appointment.starts_at,
        ends_at: appointment.ends_at,
        service_name: appointment.service_name_snapshot,
        barber_name: appointment.barber_name_snapshot,
        price_cents: appointment.price_cents_snapshot,
      },
    };

    // O token em texto puro só é devolvido na criação original (201) —
    // nunca num reenvio idempotente (200), para não reexpor repetidamente
    // um segredo já entregue uma vez (ver docs/API.md).
    if (!replayed) {
      responseBody.management_token = managementToken;
      responseBody.token_expires_at = tokenExpiresAt;
    }

    sendJson(res, replayed ? 200 : 201, responseBody);
  } catch (err) {
    sendError(res, err);
  }
}
