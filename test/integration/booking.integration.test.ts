import { describe, it, expect, beforeAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { DateTime } from 'luxon';

/**
 * Testes de integração REAIS contra o Supabase local (Docker) iniciado nesta
 * fase — nenhuma simulação. Exigem SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY no
 * .env.local (ver test/setupEnv.ts). Se a variável não existir, os testes
 * falham explicitamente em vez de serem ignorados silenciosamente — ver
 * docs/TESTING.md: "a documentação de testes não significa que os testes já
 * foram executados" vale também na direção contrária, não finjamos que
 * passaram se o ambiente não existir.
 */

const SERVICE_CORTE_ID = '00000000-0000-0000-0000-000000000011'; // 40 min, seed
const BARBEIRO_A_ID = '00000000-0000-0000-0000-000000000021';
const BARBEIRO_B_ID = '00000000-0000-0000-0000-000000000022';

function proximoDiaUtil(diasMinimos: number): DateTime {
  let dia = DateTime.now().setZone('America/Fortaleza').plus({ days: diasMinimos }).startOf('day');
  while (dia.weekday === 7) dia = dia.plus({ days: 1 }); // seed não abre domingo
  return dia;
}

function horaLocal(dia: DateTime, hora: number, minuto = 0): string {
  return dia.set({ hour: hora, minute: minuto }).toUTC().toISO()!;
}

function telefoneUnico(): string {
  return `+5585${String(Date.now()).slice(-9)}`;
}

function chaveUnica(): string {
  return `test-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

let serviceClient: ReturnType<typeof createClient>;
let anonClient: ReturnType<typeof createClient>;

beforeAll(() => {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error(
      'SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY ausentes — rode "npm run db:start" (Supabase local) antes dos testes de integração.',
    );
  }
  serviceClient = createClient(url, serviceKey);
  // ANON_KEY local é o valor padrão público do Supabase CLI (igual em
  // qualquer instalação local) — usado aqui só para testar RLS.
  const anonKey =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
  anonClient = createClient(url, anonKey);
});

beforeAll(async () => {
  // Limpeza de execuções anteriores: este banco é local, descartável e usado
  // SÓ por estes testes (ver docs/HANDOFF.md) — sem isso, horários fixos de
  // uma execução anterior ainda ocupados fariam os testes desta execução
  // colidirem com dados obsoletos, não com o comportamento sendo testado.
  await serviceClient.from('booking_access_tokens').delete().neq('appointment_id', '00000000-0000-0000-0000-000000000000');
  await serviceClient.from('appointment_status_history').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await serviceClient.from('appointments').delete().neq('id', '00000000-0000-0000-0000-000000000000');
});

describe('fn_create_appointment — concorrência real', () => {
  it('sob duas requisições simultâneas para o mesmo barbeiro/horário, só uma é aceita', async () => {
    const dia = proximoDiaUtil(3);
    const inicio = horaLocal(dia, 10, 0);

    const [r1, r2] = await Promise.all([
      serviceClient.rpc('fn_create_appointment', {
        p_service_id: SERVICE_CORTE_ID,
        p_barber_id: BARBEIRO_A_ID,
        p_starts_at: inicio,
        p_customer_name: 'Cliente Concorrência 1',
        p_customer_phone: telefoneUnico(),
        p_idempotency_key: chaveUnica(),
        p_token_hash: 'hash-teste-1',
        p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
      }),
      serviceClient.rpc('fn_create_appointment', {
        p_service_id: SERVICE_CORTE_ID,
        p_barber_id: BARBEIRO_A_ID,
        p_starts_at: inicio,
        p_customer_name: 'Cliente Concorrência 2',
        p_customer_phone: telefoneUnico(),
        p_idempotency_key: chaveUnica(),
        p_token_hash: 'hash-teste-2',
        p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
      }),
    ]);

    const sucessos = [r1, r2].filter((r) => !r.error);
    const falhas = [r1, r2].filter((r) => r.error);

    expect(sucessos).toHaveLength(1);
    expect(falhas).toHaveLength(1);
    expect(falhas[0]!.error!.message).toBe('slot_unavailable');
  });

  it('é atômica: nenhuma reserva “meio-criada” fica no banco após o conflito', async () => {
    const dia = proximoDiaUtil(3);
    const inicio = horaLocal(dia, 10, 0); // mesmo horário do teste anterior, já ocupado

    const { error } = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: inicio,
      p_customer_name: 'Cliente Conflito',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-teste-3',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });

    expect(error?.message).toBe('slot_unavailable');

    const { data: existentes } = await serviceClient
      .from('appointments')
      .select('id')
      .eq('barber_id', BARBEIRO_A_ID)
      .eq('starts_at', inicio);
    expect(existentes).toHaveLength(1); // só a reserva do teste anterior, nenhuma duplicada/parcial
  });
});

describe('fn_create_appointment — idempotência', () => {
  it('reenviar a mesma chave devolve a reserva já criada, sem duplicar', async () => {
    const dia = proximoDiaUtil(4);
    const inicio = horaLocal(dia, 11, 0);
    const chave = chaveUnica();
    const args = {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: inicio,
      p_customer_name: 'Cliente Idempotente',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chave,
      p_token_hash: 'hash-idempotente',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    };

    const primeira = await serviceClient.rpc('fn_create_appointment', args);
    expect(primeira.error).toBeNull();
    const segunda = await serviceClient.rpc('fn_create_appointment', args);
    expect(segunda.error).toBeNull();

    const r1 = Array.isArray(primeira.data) ? primeira.data[0] : primeira.data;
    const r2 = Array.isArray(segunda.data) ? segunda.data[0] : segunda.data;
    expect(r1.replayed).toBe(false);
    expect(r2.replayed).toBe(true);
    expect(r2.appointment.id).toBe(r1.appointment.id);

    const { data: todas } = await serviceClient.from('appointments').select('id').eq('idempotency_key', chave);
    expect(todas).toHaveLength(1);
  });

  it('rejeita a mesma chave com conteúdo diferente (não devolve nem duplica)', async () => {
    const dia = proximoDiaUtil(4);
    const chave = chaveUnica();

    const primeira = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_B_ID,
      p_starts_at: horaLocal(dia, 12, 0),
      p_customer_name: 'Cliente A',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chave,
      p_token_hash: 'hash-conflito-1',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(primeira.error).toBeNull();

    const segunda = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_B_ID,
      p_starts_at: horaLocal(dia, 15, 0), // horário diferente, mesma chave
      p_customer_name: 'Cliente B',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chave,
      p_token_hash: 'hash-conflito-2',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(segunda.error?.message).toBe('idempotency_key_conflict');
  });
});

describe('fn_reschedule_appointment — atomicidade e correção de sobreposição', () => {
  it('preserva a reserva original quando o novo horário está ocupado por OUTRA reserva', async () => {
    const dia = proximoDiaUtil(5);

    const original = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: horaLocal(dia, 9, 0),
      p_customer_name: 'Cliente Original',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-original',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(original.error).toBeNull();
    const originalResult = Array.isArray(original.data) ? original.data[0] : original.data;

    const terceiro = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: horaLocal(dia, 11, 0),
      p_customer_name: 'Cliente Terceiro',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-terceiro',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(terceiro.error).toBeNull();

    const reagendar = await serviceClient.rpc('fn_reschedule_appointment', {
      p_appointment_id: originalResult.appointment.id,
      p_token_hash: 'hash-original',
      p_new_starts_at: horaLocal(dia, 11, 0), // ocupado pelo "terceiro"
      p_new_token_hash: 'hash-novo-inutilizado',
      p_new_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(reagendar.error?.message).toBe('slot_unavailable');

    const { data: aindaOriginal } = await serviceClient
      .from('appointments')
      .select('status')
      .eq('id', originalResult.appointment.id)
      .single();
    expect(aindaOriginal?.status).toBe('confirmed'); // NÃO foi cancelada pela tentativa falha
  });

  it('permite reagendar para um horário parcialmente sobreposto à própria reserva original', async () => {
    const dia = proximoDiaUtil(6);

    const original = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID, // 40 minutos
      p_barber_id: BARBEIRO_B_ID,
      p_starts_at: horaLocal(dia, 14, 0),
      p_customer_name: 'Cliente Sobreposição',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-sobreposicao',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(original.error).toBeNull();
    const originalResult = Array.isArray(original.data) ? original.data[0] : original.data;

    // Novo horário (14:20–15:00) se sobrepõe ao antigo (14:00–14:40) no
    // MESMO barbeiro — é exatamente o caso que uma ordem "insere o novo
    // antes de cancelar o antigo" rejeitaria incorretamente.
    const reagendar = await serviceClient.rpc('fn_reschedule_appointment', {
      p_appointment_id: originalResult.appointment.id,
      p_token_hash: 'hash-sobreposicao',
      p_new_starts_at: horaLocal(dia, 14, 20),
      p_new_token_hash: 'hash-pos-reagendamento',
      p_new_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });

    expect(reagendar.error).toBeNull();

    const { data: antigo } = await serviceClient
      .from('appointments')
      .select('status, cancel_reason')
      .eq('id', originalResult.appointment.id)
      .single();
    expect(antigo?.status).toBe('cancelled');
    expect(antigo?.cancel_reason).toBe('rescheduled');
  });
});

describe('fn_cancel_appointment — token e janela de cancelamento', () => {
  it('bloqueia progressivamente após tentativas repetidas com token errado', async () => {
    const dia = proximoDiaUtil(7);
    const criado = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: horaLocal(dia, 16, 0),
      p_customer_name: 'Cliente Lockout',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-correto',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    const resultado = Array.isArray(criado.data) ? criado.data[0] : criado.data;
    const appointmentId = resultado.appointment.id;

    let ultimoErro: string | undefined;
    for (let tentativa = 0; tentativa < 5; tentativa += 1) {
      const resposta = await serviceClient.rpc('fn_cancel_appointment', {
        p_appointment_id: appointmentId,
        p_token_hash: 'hash-errado',
        p_cancel_window_minutes: 120,
      });
      const resultado = Array.isArray(resposta.data) ? resposta.data[0] : resposta.data;
      ultimoErro = resultado?.error_code;
    }
    expect(['token_mismatch', 'token_locked']).toContain(ultimoErro);

    const bloqueado = await serviceClient.rpc('fn_cancel_appointment', {
      p_appointment_id: appointmentId,
      p_token_hash: 'hash-correto', // mesmo com o token CORRETO, deve estar bloqueado agora
      p_cancel_window_minutes: 120,
    });
    const resultadoBloqueado = Array.isArray(bloqueado.data) ? bloqueado.data[0] : bloqueado.data;
    expect(resultadoBloqueado?.error_code).toBe('token_locked');
    expect(resultadoBloqueado?.ok).toBe(false);
  });
});

describe('RLS — acesso anônimo negado às tabelas sensíveis', () => {
  it('"anon" não consegue ler customers, appointments ou booking_access_tokens', async () => {
    const customers = await anonClient.from('customers').select('id').limit(1);
    const appointments = await anonClient.from('appointments').select('id').limit(1);
    const tokens = await anonClient.from('booking_access_tokens').select('id').limit(1);

    // RLS sem policy para anon = zero linhas (não um erro de permissão) —
    // ambos os formatos contam como "negado" para este teste.
    expect(customers.data ?? []).toHaveLength(0);
    expect(appointments.data ?? []).toHaveLength(0);
    expect(tokens.data ?? []).toHaveLength(0);
  });

  it('"anon" não consegue chamar as funções de agendamento (sem GRANT de EXECUTE)', async () => {
    const { error } = await anonClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: horaLocal(proximoDiaUtil(8), 10, 0),
      p_customer_name: 'Tentativa Anônima',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-anon',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(error).not.toBeNull();
  });
});
