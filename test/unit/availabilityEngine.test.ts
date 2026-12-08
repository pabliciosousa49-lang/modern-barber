import { describe, it, expect } from 'vitest';
import { computeAvailability, type AvailabilityEngineInput } from '../../api/_lib/availabilityEngine.js';

const TIMEZONE = 'America/Fortaleza'; // UTC-3, sem horário de verão atualmente.

function baseInput(overrides: Partial<AvailabilityEngineInput> = {}): AvailabilityEngineInput {
  return {
    date: '2026-12-10', // uma quinta-feira
    timezone: TIMEZONE,
    serviceDurationMinutes: 40,
    slotIntervalMinutes: 15,
    minLeadTimeMinutes: 30,
    maxAdvanceDays: 30,
    eligibleBarberIds: ['barbeiro-1'],
    businessHours: [
      { weekday: 0, opensAt: null, closesAt: null, isClosed: true },
      { weekday: 1, opensAt: '09:00', closesAt: '19:00', isClosed: false },
      { weekday: 2, opensAt: '09:00', closesAt: '19:00', isClosed: false },
      { weekday: 3, opensAt: '09:00', closesAt: '19:00', isClosed: false },
      { weekday: 4, opensAt: '09:00', closesAt: '19:00', isClosed: false },
      { weekday: 5, opensAt: '09:00', closesAt: '19:00', isClosed: false },
      { weekday: 6, opensAt: '09:00', closesAt: '17:00', isClosed: false },
    ],
    barberSchedules: [{ barberId: 'barbeiro-1', weekday: 4, startsAt: '09:00', endsAt: '19:00' }],
    blocks: [],
    existingAppointments: [],
    now: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

describe('computeAvailability — cálculo básico de horários', () => {
  it('gera o primeiro horário exatamente no início do turno', () => {
    const slots = computeAvailability(baseInput());
    expect(slots[0]?.startsAt).toBe('2026-12-10T12:00:00.000Z'); // 09:00 -03:00 = 12:00 UTC
  });

  it('respeita o fuso horário configurado na conversão para UTC', () => {
    const slots = computeAvailability(baseInput());
    const primeiro = new Date(slots[0]!.startsAt);
    expect(primeiro.getUTCHours()).toBe(12);
  });

  it('não gera um horário cujo término passe do fim do turno', () => {
    const slots = computeAvailability(baseInput({ serviceDurationMinutes: 40 }));
    const ultimo = slots[slots.length - 1]!;
    const fimUltimo = new Date(ultimo.startsAt).getTime() + 40 * 60_000;
    const fimTurnoUtc = new Date('2026-12-10T22:00:00.000Z').getTime(); // 19:00 -03:00
    expect(fimUltimo).toBeLessThanOrEqual(fimTurnoUtc);
  });
});

describe('computeAvailability — duração do serviço', () => {
  it('gera menos horários possíveis para serviços mais longos', () => {
    const curto = computeAvailability(baseInput({ serviceDurationMinutes: 15 }));
    const longo = computeAvailability(baseInput({ serviceDurationMinutes: 180 }));
    expect(longo.length).toBeLessThan(curto.length);
  });
});

describe('computeAvailability — intervalos (turno partido / almoço)', () => {
  it('não oferece horários durante o intervalo entre dois turnos', () => {
    const slots = computeAvailability(
      baseInput({
        barberSchedules: [
          { barberId: 'barbeiro-1', weekday: 4, startsAt: '09:00', endsAt: '12:00' },
          { barberId: 'barbeiro-1', weekday: 4, startsAt: '13:00', endsAt: '19:00' },
        ],
      }),
    );
    const dentroDoAlmoco = slots.some((s) => {
      const h = new Date(s.startsAt).getUTCHours();
      return h >= 15 && h < 16; // 12:00–13:00 local = 15:00–16:00 UTC
    });
    expect(dentroDoAlmoco).toBe(false);
  });
});

describe('computeAvailability — feriados e bloqueios', () => {
  it('não oferece nenhum horário quando há um bloqueio geral cobrindo o dia todo', () => {
    const slots = computeAvailability(
      baseInput({
        blocks: [
          {
            barberId: null,
            startsAt: new Date('2026-12-10T00:00:00.000Z'),
            endsAt: new Date('2026-12-11T00:00:00.000Z'),
          },
        ],
      }),
    );
    expect(slots).toHaveLength(0);
  });

  it('remove apenas os horários sobrepostos por um bloqueio pontual do barbeiro', () => {
    const semBloqueio = computeAvailability(baseInput());
    const comBloqueio = computeAvailability(
      baseInput({
        blocks: [
          {
            barberId: 'barbeiro-1',
            startsAt: new Date('2026-12-10T12:00:00.000Z'),
            endsAt: new Date('2026-12-10T13:00:00.000Z'),
          },
        ],
      }),
    );
    expect(comBloqueio.length).toBeLessThan(semBloqueio.length);
    expect(comBloqueio.find((s) => s.startsAt === '2026-12-10T12:00:00.000Z')).toBeUndefined();
  });
});

describe('computeAvailability — reservas existentes e back-to-back', () => {
  it('remove o horário ocupado por uma reserva existente', () => {
    const slots = computeAvailability(
      baseInput({
        existingAppointments: [
          { barberId: 'barbeiro-1', startsAt: new Date('2026-12-10T12:00:00.000Z'), endsAt: new Date('2026-12-10T12:40:00.000Z') },
        ],
      }),
    );
    expect(slots.find((s) => s.startsAt === '2026-12-10T12:00:00.000Z')).toBeUndefined();
  });

  it('permite um atendimento começar exatamente quando o anterior termina (intervalo semiaberto)', () => {
    // Duração de 30min (múltiplo do intervalo de 15min) para que o fim da
    // reserva existente caia exatamente num ponto da grade de horários.
    const slots = computeAvailability(
      baseInput({
        serviceDurationMinutes: 30,
        existingAppointments: [
          { barberId: 'barbeiro-1', startsAt: new Date('2026-12-10T12:00:00.000Z'), endsAt: new Date('2026-12-10T12:30:00.000Z') },
        ],
      }),
    );
    expect(slots.find((s) => s.startsAt === '2026-12-10T12:15:00.000Z')).toBeUndefined(); // sobrepõe
    expect(slots.some((s) => s.startsAt === '2026-12-10T12:30:00.000Z')).toBe(true); // back-to-back, sem conflito
  });
});

describe('computeAvailability — antecedência mínima e horários passados', () => {
  it('não oferece horários antes da antecedência mínima a partir de "agora"', () => {
    const slots = computeAvailability(
      baseInput({
        date: '2026-12-01', // terça-feira
        now: new Date('2026-12-01T12:30:00.000Z'), // 09:30 local
        minLeadTimeMinutes: 60,
        barberSchedules: [{ barberId: 'barbeiro-1', weekday: 2, startsAt: '09:00', endsAt: '19:00' }],
      }),
    );
    const maisProximo = new Date(slots[0]!.startsAt).getTime();
    expect(maisProximo).toBeGreaterThanOrEqual(new Date('2026-12-01T13:30:00.000Z').getTime());
  });

  it('retorna lista vazia para uma data no passado', () => {
    const slots = computeAvailability(baseInput({ date: '2026-11-20', now: new Date('2026-12-01T00:00:00Z') }));
    expect(slots).toHaveLength(0);
  });
});

describe('computeAvailability — limite de agendamento futuro', () => {
  it('retorna lista vazia para uma data além do limite máximo', () => {
    const slots = computeAvailability(
      baseInput({ date: '2027-02-01', now: new Date('2026-12-01T00:00:00Z'), maxAdvanceDays: 30 }),
    );
    expect(slots).toHaveLength(0);
  });
});

describe('computeAvailability — "qualquer profissional disponível"', () => {
  it('ainda oferece o horário se só um dos dois barbeiros elegíveis estiver livre', () => {
    const slots = computeAvailability(
      baseInput({
        eligibleBarberIds: ['barbeiro-1', 'barbeiro-2'],
        barberSchedules: [
          { barberId: 'barbeiro-1', weekday: 4, startsAt: '09:00', endsAt: '19:00' },
          { barberId: 'barbeiro-2', weekday: 4, startsAt: '09:00', endsAt: '19:00' },
        ],
        existingAppointments: [
          { barberId: 'barbeiro-1', startsAt: new Date('2026-12-10T12:00:00.000Z'), endsAt: new Date('2026-12-10T12:40:00.000Z') },
        ],
      }),
    );
    const slot = slots.find((s) => s.startsAt === '2026-12-10T12:00:00.000Z');
    expect(slot?.barberIds).toEqual(['barbeiro-2']);
  });
});

describe('computeAvailability — horário fora do funcionamento', () => {
  it('retorna lista vazia num dia marcado como fechado', () => {
    const slots = computeAvailability(baseInput({ date: '2026-12-13' })); // domingo, is_closed
    expect(slots).toHaveLength(0);
  });
});
