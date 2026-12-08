import type { VercelRequest, VercelResponse } from '@vercel/node';
import { DateTime } from 'luxon';
import { getServiceClient } from './_lib/supabaseClient.js';
import { requireMethod, sendError, sendJson, ApiError, clientIp } from './_lib/http.js';
import { availabilityQuerySchema } from './_lib/validation.js';
import { enforceRateLimit } from './_lib/rateLimit.js';
import { computeAvailability, type ExistingAppointmentRow, type BlockRow } from './_lib/availabilityEngine.js';

const RATE_LIMIT_WINDOW_SECONDS = 60;
const RATE_LIMIT_MAX_REQUESTS = 30;

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!requireMethod(req, res, 'GET')) return;

  try {
    await enforceRateLimit(`availability:${clientIp(req)}`, RATE_LIMIT_WINDOW_SECONDS, RATE_LIMIT_MAX_REQUESTS);

    const parsed = availabilityQuerySchema.safeParse(req.query);
    if (!parsed.success) throw new ApiError(422, 'invalid_body');
    const { service_id, date, barber_id } = parsed.data;

    const client = getServiceClient();

    const { data: settings, error: settingsError } = await client
      .from('booking_settings')
      .select('timezone, slot_interval_minutes, min_lead_time_minutes, max_advance_days')
      .single();
    if (settingsError || !settings) throw new ApiError(500, 'internal_error');

    const { data: service, error: serviceError } = await client
      .from('services')
      .select('id, duration_minutes')
      .eq('id', service_id)
      .eq('is_active', true)
      .maybeSingle();
    if (serviceError) throw serviceError;
    if (!service) throw new ApiError(422, 'invalid_service');

    let barberQuery = client
      .from('barber_services')
      .select('barber_id, barbers:barber_id(is_active)')
      .eq('service_id', service_id)
      .eq('is_active', true);
    const { data: barberRows, error: barberError } = await barberQuery;
    if (barberError) throw barberError;

    let eligibleBarberIds = (barberRows ?? [])
      .filter((row: any) => row.barbers?.is_active)
      .map((row: any) => row.barber_id as string);

    if (barber_id && barber_id !== 'any') {
      eligibleBarberIds = eligibleBarberIds.includes(barber_id) ? [barber_id] : [];
    }
    if (eligibleBarberIds.length === 0) {
      sendJson(res, 200, { slots: [] });
      return;
    }

    const { data: businessHoursRows, error: businessHoursError } = await client
      .from('business_hours')
      .select('weekday, opens_at, closes_at, is_closed');
    if (businessHoursError) throw businessHoursError;

    const { data: scheduleRows, error: scheduleError } = await client
      .from('barber_schedules')
      .select('barber_id, weekday, starts_at, ends_at')
      .in('barber_id', eligibleBarberIds)
      .eq('is_active', true);
    if (scheduleError) throw scheduleError;

    const zone = settings.timezone as string;
    const dayStart = DateTime.fromISO(date, { zone }).startOf('day');
    const dayEnd = dayStart.plus({ days: 1 });

    const { data: blockRows, error: blockError } = await client
      .from('availability_blocks')
      .select('barber_id, starts_at, ends_at')
      .lt('starts_at', dayEnd.toUTC().toISO())
      .gt('ends_at', dayStart.toUTC().toISO())
      .or(`barber_id.is.null,barber_id.in.(${eligibleBarberIds.join(',')})`);
    if (blockError) throw blockError;

    const { data: appointmentRows, error: appointmentError } = await client
      .from('appointments')
      .select('barber_id, starts_at, ends_at')
      .in('barber_id', eligibleBarberIds)
      .in('status', ['confirmed', 'in_progress'])
      .lt('starts_at', dayEnd.toUTC().toISO())
      .gt('ends_at', dayStart.toUTC().toISO());
    if (appointmentError) throw appointmentError;

    const blocks: BlockRow[] = (blockRows ?? []).map((b: any) => ({
      barberId: b.barber_id,
      startsAt: new Date(b.starts_at),
      endsAt: new Date(b.ends_at),
    }));
    const existingAppointments: ExistingAppointmentRow[] = (appointmentRows ?? []).map((a: any) => ({
      barberId: a.barber_id,
      startsAt: new Date(a.starts_at),
      endsAt: new Date(a.ends_at),
    }));

    const slots = computeAvailability({
      date,
      timezone: zone,
      serviceDurationMinutes: service.duration_minutes,
      slotIntervalMinutes: settings.slot_interval_minutes,
      minLeadTimeMinutes: settings.min_lead_time_minutes,
      maxAdvanceDays: settings.max_advance_days,
      eligibleBarberIds,
      businessHours: (businessHoursRows ?? []).map((h: any) => ({
        weekday: h.weekday,
        opensAt: h.opens_at,
        closesAt: h.closes_at,
        isClosed: h.is_closed,
      })),
      barberSchedules: (scheduleRows ?? []).map((s: any) => ({
        barberId: s.barber_id,
        weekday: s.weekday,
        startsAt: s.starts_at,
        endsAt: s.ends_at,
      })),
      blocks,
      existingAppointments,
    });

    res.setHeader('Cache-Control', 'no-store');
    sendJson(res, 200, { slots });
  } catch (err) {
    sendError(res, err);
  }
}
