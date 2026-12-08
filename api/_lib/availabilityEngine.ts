import { DateTime, Interval } from 'luxon';

/**
 * Motor de disponibilidade — função PURA (sem I/O), para ser testável com
 * testes unitários sem precisar de banco (ver docs/TESTING.md). Toda a
 * leitura de dados (horários, turnos, bloqueios, reservas) é feita pelo
 * chamador (api/availability.ts); esta função só calcula.
 *
 * O resultado é sempre informativo — nunca uma garantia de reserva (ver
 * docs/BOOKING-ARCHITECTURE.md, seção 5). A garantia real é a exclusion
 * constraint do Postgres, verificada de novo no momento da escrita.
 */

export interface BusinessHoursRow {
  weekday: number; // 0 = domingo ... 6 = sábado
  opensAt: string | null; // 'HH:mm'
  closesAt: string | null;
  isClosed: boolean;
}

export interface BarberScheduleRow {
  barberId: string;
  weekday: number;
  startsAt: string; // 'HH:mm'
  endsAt: string;
}

export interface BlockRow {
  barberId: string | null; // null = bloqueio geral da barbearia
  startsAt: Date;
  endsAt: Date;
}

export interface ExistingAppointmentRow {
  barberId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface AvailabilityEngineInput {
  date: string; // 'YYYY-MM-DD', no fuso da barbearia
  timezone: string; // IANA, ex. 'America/Fortaleza'
  serviceDurationMinutes: number;
  slotIntervalMinutes: number;
  minLeadTimeMinutes: number;
  maxAdvanceDays: number;
  eligibleBarberIds: string[];
  businessHours: BusinessHoursRow[];
  barberSchedules: BarberScheduleRow[];
  blocks: BlockRow[];
  existingAppointments: ExistingAppointmentRow[];
  /** Injetável para teste determinístico; default = instante real. */
  now?: Date;
}

export interface AvailabilitySlot {
  /** ISO 8601 em UTC. */
  startsAt: string;
  barberIds: string[];
}

function combineDateTime(day: DateTime, time: string, zone: string): DateTime {
  const [hour, minute] = time.split(':').map((part) => Number(part));
  return DateTime.fromObject(
    { year: day.year, month: day.month, day: day.day, hour, minute },
    { zone },
  );
}

function earlier(a: DateTime, b: DateTime): DateTime {
  return a < b ? a : b;
}

function later(a: DateTime, b: DateTime): DateTime {
  return a > b ? a : b;
}

export function computeAvailability(input: AvailabilityEngineInput): AvailabilitySlot[] {
  const zone = input.timezone;
  const nowInstant = input.now ?? new Date();
  const now = DateTime.fromJSDate(nowInstant, { zone });

  const targetDay = DateTime.fromISO(input.date, { zone });
  if (!targetDay.isValid) return [];

  const diffDays = targetDay.startOf('day').diff(now.startOf('day'), 'days').days;
  if (diffDays < 0 || diffDays > input.maxAdvanceDays) return [];

  // Convenção do banco (CHECK business_hours_weekday_range): 0 = domingo.
  // Luxon usa 1 (segunda) .. 7 (domingo) — a conversão abaixo normaliza.
  const weekday = targetDay.weekday % 7;
  const hours = input.businessHours.find((h) => h.weekday === weekday);
  if (!hours || hours.isClosed || !hours.opensAt || !hours.closesAt) return [];

  const shopOpen = combineDateTime(targetDay, hours.opensAt, zone);
  const shopClose = combineDateTime(targetDay, hours.closesAt, zone);
  const earliestAllowed = now.plus({ minutes: input.minLeadTimeMinutes });

  const slots = new Map<string, Set<string>>();

  for (const barberId of input.eligibleBarberIds) {
    const shifts = input.barberSchedules.filter((s) => s.barberId === barberId && s.weekday === weekday);

    const busy: Interval[] = [];
    for (const block of input.blocks) {
      if (block.barberId === null || block.barberId === barberId) {
        busy.push(Interval.fromDateTimes(DateTime.fromJSDate(block.startsAt), DateTime.fromJSDate(block.endsAt)));
      }
    }
    for (const appt of input.existingAppointments) {
      if (appt.barberId === barberId) {
        busy.push(Interval.fromDateTimes(DateTime.fromJSDate(appt.startsAt), DateTime.fromJSDate(appt.endsAt)));
      }
    }

    for (const shift of shifts) {
      const windowStart = later(combineDateTime(targetDay, shift.startsAt, zone), shopOpen);
      const windowEnd = earlier(combineDateTime(targetDay, shift.endsAt, zone), shopClose);
      if (windowEnd <= windowStart) continue;

      let cursor = windowStart;
      while (true) {
        const slotEnd = cursor.plus({ minutes: input.serviceDurationMinutes });
        if (slotEnd > windowEnd) break;

        // Intervalo semiaberto [cursor, slotEnd) — igual à exclusion
        // constraint do banco: um atendimento pode terminar exatamente
        // quando outro começa, sem conflito.
        const candidate = Interval.fromDateTimes(cursor, slotEnd);
        const conflicts = busy.some((b) => b.overlaps(candidate));

        if (!conflicts && cursor >= earliestAllowed) {
          const iso = cursor.toUTC().toISO()!;
          if (!slots.has(iso)) slots.set(iso, new Set());
          slots.get(iso)!.add(barberId);
        }

        cursor = cursor.plus({ minutes: input.slotIntervalMinutes });
      }
    }
  }

  return Array.from(slots.entries())
    .map(([startsAt, barberIds]) => ({ startsAt, barberIds: Array.from(barberIds) }))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
