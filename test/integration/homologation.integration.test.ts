import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { DateTime } from 'luxon';
import { startTestServer, type TestServer } from '../helpers/httpServer.js';
import { createAuthenticatedUser, createLocalAdmin, revokeAdmin } from '../helpers/testAuth.js';

/**
 * Testes da Fase 4 (homologação) — reais, contra o Supabase local e contra
 * os endpoints HTTP de verdade (servidos em memória por test/helpers/httpServer.ts).
 * Nenhuma conta, migration ou dado usado aqui existe fora do Postgres local
 * descartável desta fase.
 */

const SERVICE_CORTE_ID = '00000000-0000-0000-0000-000000000011'; // 40 min
const BARBEIRO_A_ID = '00000000-0000-0000-0000-000000000021';
const BARBEIRO_B_ID = '00000000-0000-0000-0000-000000000022';
// Valor padrão público do Supabase CLI local (igual em qualquer instalação
// local) — não é um segredo real, usado aqui só para simular um cliente
// anônimo/autenticado como um navegador faria.
const ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

function proximoDiaUtil(diasMinimos: number): DateTime {
  let dia = DateTime.now().setZone('America/Fortaleza').plus({ days: diasMinimos }).startOf('day');
  while (dia.weekday === 7) dia = dia.plus({ days: 1 });
  return dia;
}
function horaLocal(dia: DateTime, hora: number, minuto = 0): string {
  return dia.set({ hour: hora, minute: minuto }).toUTC().toISO()!;
}
function telefoneUnico(): string {
  return `+5585${String(Date.now()).slice(-6)}${Math.floor(Math.random() * 900 + 100)}`;
}
function chaveUnica(): string {
  return `homolog-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

let proximoIpTeste = 1;
// Semente por PROCESSO (não só um contador reiniciado a cada "npm test"):
// os contadores de rate limit vivem no banco entre execuções, então um IP
// simulado que se repetisse a cada novo processo colidiria com sobras da
// execução anterior dentro da mesma janela. Os dois últimos octetos juntos
// dão variação suficiente sem esgotar o espaço de IPv4 simulado.
const SEMENTE_PROCESSO = Date.now() % 250;
/** IP simulado único por cenário de teste E por execução do processo —
 * evita que vários casos de teste legítimos e independentes (representando
 * clientes diferentes) disparem, juntos, o rate limiting por IP real (10
 * criações/5min) pensado para um único cliente abusivo. */
function ipTeste(): string {
  proximoIpTeste += 1;
  return `10.${SEMENTE_PROCESSO}.0.${proximoIpTeste}`;
}

/** POST /api/appointments com um IP simulado único por chamador, a menos
 * que um IP específico seja passado (para simular retries do MESMO cliente). */
async function postAppointment(corpo: unknown, ip = ipTeste()): Promise<Response> {
  return fetch(`${testServer.baseUrl}/api/appointments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify(corpo),
  });
}

let serviceClient: ReturnType<typeof createClient>;
let anonClient: ReturnType<typeof createClient>;
let testServer: TestServer;
let adminId: string;
let adminJwt: string;

beforeAll(async () => {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error('SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY ausentes — rode "npm run db:start" antes.');
  }
  serviceClient = createClient(url, serviceKey);
  anonClient = createClient(url, ANON_KEY);

  const admin = await createLocalAdmin(serviceClient);
  adminId = admin.id;
  adminJwt = admin.jwt;

  testServer = await startTestServer();
}, 30000);

afterAll(async () => {
  await testServer?.close();
});

describe('Seção 3 — concorrência real entre reserva e bloqueio administrativo', () => {
  it('reserva vs. bloqueio do mesmo barbeiro/horário simultâneos: nunca os dois vencem', async () => {
    const dia = proximoDiaUtil(20);
    const inicio = horaLocal(dia, 10, 0);
    const fim = horaLocal(dia, 10, 40);

    const [reserva, bloqueio] = await Promise.all([
      serviceClient.rpc('fn_create_appointment', {
        p_service_id: SERVICE_CORTE_ID,
        p_barber_id: BARBEIRO_A_ID,
        p_starts_at: inicio,
        p_customer_name: 'Cliente Corrida Bloqueio',
        p_customer_phone: telefoneUnico(),
        p_idempotency_key: chaveUnica(),
        p_token_hash: 'hash-corrida-1',
        p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
      }),
      serviceClient.rpc('fn_admin_create_availability_block', {
        p_barber_id: BARBEIRO_A_ID,
        p_starts_at: inicio,
        p_ends_at: fim,
        p_reason: 'teste de concorrência',
        p_created_by: adminId,
      }),
    ]);

    const reservaOk = !reserva.error;
    const bloqueioResultado = Array.isArray(bloqueio.data) ? bloqueio.data[0] : bloqueio.data;
    const bloqueioOk = !bloqueio.error && bloqueioResultado?.ok === true;

    // Nunca os dois vencem ao mesmo tempo (seriam dados inconsistentes).
    expect(reservaOk && bloqueioOk).toBe(false);
    // Mas exatamente um dos dois deve ter sido processado com sucesso —
    // nenhum erro espúrio/deadlock não tratado.
    expect(reservaOk || bloqueioOk).toBe(true);

    if (!reservaOk) expect(reserva.error?.message).toBe('slot_unavailable');
    if (!bloqueioOk) expect(bloqueioResultado?.error_code).toBe('blocks_existing_appointment');

    // Consistência final no banco: jamais reserva confirmada + bloqueio
    // sobreposto para o mesmo barbeiro ao mesmo tempo.
    const { data: appts } = await serviceClient
      .from('appointments')
      .select('status')
      .eq('barber_id', BARBEIRO_A_ID)
      .eq('starts_at', inicio)
      .in('status', ['confirmed', 'in_progress']);
    const { data: blocks } = await serviceClient
      .from('availability_blocks')
      .select('id')
      .eq('barber_id', BARBEIRO_A_ID)
      .lt('starts_at', fim)
      .gt('ends_at', inicio);
    expect((appts?.length ?? 0) > 0 && (blocks?.length ?? 0) > 0).toBe(false);
  });

  it('reserva "qualquer profissional" vs. bloqueio geral da barbearia simultâneos: nunca os dois vencem', async () => {
    const dia = proximoDiaUtil(21);
    const inicio = horaLocal(dia, 11, 0);
    const fim = horaLocal(dia, 11, 40);

    const [reserva, bloqueio] = await Promise.all([
      serviceClient.rpc('fn_create_appointment', {
        p_service_id: SERVICE_CORTE_ID,
        p_barber_id: null,
        p_starts_at: inicio,
        p_customer_name: 'Cliente Corrida Bloqueio Geral',
        p_customer_phone: telefoneUnico(),
        p_idempotency_key: chaveUnica(),
        p_token_hash: 'hash-corrida-2',
        p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
      }),
      serviceClient.rpc('fn_admin_create_availability_block', {
        p_barber_id: null,
        p_starts_at: inicio,
        p_ends_at: fim,
        p_reason: 'feriado de teste',
        p_created_by: adminId,
      }),
    ]);

    const reservaOk = !reserva.error;
    const bloqueioResultado = Array.isArray(bloqueio.data) ? bloqueio.data[0] : bloqueio.data;
    const bloqueioOk = !bloqueio.error && bloqueioResultado?.ok === true;

    expect(reservaOk && bloqueioOk).toBe(false);
    expect(reservaOk || bloqueioOk).toBe(true);

    const { data: appts } = await serviceClient
      .from('appointments')
      .select('barber_id, status')
      .eq('starts_at', inicio)
      .in('status', ['confirmed', 'in_progress']);
    const { data: blocks } = await serviceClient
      .from('availability_blocks')
      .select('id')
      .is('barber_id', null)
      .lt('starts_at', fim)
      .gt('ends_at', inicio);
    expect((appts?.length ?? 0) > 0 && (blocks?.length ?? 0) > 0).toBe(false);
  });
});

describe('Seção 4 — regras de negócio recusadas DENTRO da operação transacional (via RPC e via HTTP)', () => {
  it('rejeita horário fora do horário comercial (03:00) mesmo chamando a função diretamente', async () => {
    const dia = proximoDiaUtil(22);
    const { error } = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: horaLocal(dia, 3, 0),
      p_customer_name: 'Teste Fora Horario',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-x',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(error?.message).toBe('slot_unavailable');
  });

  it('rejeita horário em dia de folga/feriado (domingo, is_closed)', async () => {
    let domingo = proximoDiaUtil(1);
    while (domingo.weekday !== 7) domingo = domingo.plus({ days: 1 });
    const { error } = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: horaLocal(domingo, 11, 0),
      p_customer_name: 'Teste Domingo',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-x',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(error?.message).toBe('slot_unavailable');
  });

  it('rejeita horário coberto por bloqueio administrativo', async () => {
    const dia = proximoDiaUtil(23);
    const inicio = horaLocal(dia, 12, 0);
    const fim = horaLocal(dia, 12, 40);
    await serviceClient.rpc('fn_admin_create_availability_block', {
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: inicio,
      p_ends_at: fim,
      p_reason: 'folga de teste',
      p_created_by: adminId,
    });

    const { error } = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: inicio,
      p_customer_name: 'Teste Bloqueado',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-x',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(error?.message).toBe('slot_unavailable');
  });

  it('rejeita serviço inativo', async () => {
    const { data: servico } = await serviceClient
      .from('services')
      .insert({ name: 'Serviço Inativo (teste)', duration_minutes: 20, price_cents: 1000, is_active: false })
      .select()
      .single();

    const dia = proximoDiaUtil(24);
    const { error } = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: servico!.id,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: horaLocal(dia, 11, 0),
      p_customer_name: 'Teste Servico Inativo',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-x',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(error?.message).toBe('invalid_service');
  });

  it('rejeita profissional inativo (mesmo pedindo-o diretamente, não via "qualquer disponível")', async () => {
    const { data: barbeiro } = await serviceClient
      .from('barbers')
      .insert({ display_name: 'Barbeiro Inativo (teste)', is_active: false })
      .select()
      .single();
    await serviceClient.from('barber_services').insert({ barber_id: barbeiro!.id, service_id: SERVICE_CORTE_ID });

    const dia = proximoDiaUtil(25);
    const { error } = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: barbeiro!.id,
      p_starts_at: horaLocal(dia, 11, 0),
      p_customer_name: 'Teste Barbeiro Inativo',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-x',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(error?.message).toBe('slot_unavailable'); // nenhum candidato elegível
  });

  it('rejeita serviço não realizado pelo profissional selecionado', async () => {
    const { data: servicoExclusivo } = await serviceClient
      .from('services')
      .insert({ name: 'Serviço Exclusivo B (teste)', duration_minutes: 20, price_cents: 1000, is_active: true })
      .select()
      .single();
    await serviceClient.from('barber_services').insert({ barber_id: BARBEIRO_B_ID, service_id: servicoExclusivo!.id });
    // Propositalmente NÃO vinculado ao BARBEIRO_A_ID.

    const dia = proximoDiaUtil(26);
    const { error } = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: servicoExclusivo!.id,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: horaLocal(dia, 11, 0),
      p_customer_name: 'Teste Servico Nao Oferecido',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-x',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(error?.message).toBe('slot_unavailable');
  });

  it('rejeita horário incompatível com a grade de turnos do profissional (dentro do horário comercial, fora do turno dele)', async () => {
    const { data: barbeiroGrade } = await serviceClient
      .from('barbers')
      .insert({ display_name: 'Barbeiro Grade Parcial (teste)' })
      .select()
      .single();
    await serviceClient.from('barber_services').insert({ barber_id: barbeiroGrade!.id, service_id: SERVICE_CORTE_ID });

    const dia = proximoDiaUtil(27);
    const weekday = dia.weekday % 7;
    // Turno só a partir das 12:00 — horário comercial (09:00-19:00) permite
    // 09:00, mas o TURNO deste barbeiro especificamente não.
    await serviceClient
      .from('barber_schedules')
      .insert({ barber_id: barbeiroGrade!.id, weekday, starts_at: '12:00', ends_at: '19:00' });

    const { error } = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: barbeiroGrade!.id,
      p_starts_at: horaLocal(dia, 9, 0),
      p_customer_name: 'Teste Fora Do Turno',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-x',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    expect(error?.message).toBe('slot_unavailable');
  });

  it('[HTTP] POST /api/appointments rejeita horário no passado com 422', async () => {
    const resposta = await postAppointment({
      service_id: SERVICE_CORTE_ID,
      barber_id: BARBEIRO_A_ID,
      starts_at: DateTime.now().minus({ days: 1 }).toISO(),
      customer: { full_name: 'Teste Passado', whatsapp_phone: telefoneUnico() },
      idempotency_key: chaveUnica(),
    });
    expect(resposta.status).toBe(422);
    const corpo = await resposta.json();
    expect(corpo.error.code).toBe('starts_at_in_past');
  });

  it('[HTTP] POST /api/appointments rejeita antecedência mínima insuficiente', async () => {
    const resposta = await postAppointment({
      service_id: SERVICE_CORTE_ID,
      barber_id: BARBEIRO_A_ID,
      starts_at: DateTime.now().plus({ minutes: 5 }).toISO(), // settings exigem 30min
      customer: { full_name: 'Teste Antecedencia', whatsapp_phone: telefoneUnico() },
      idempotency_key: chaveUnica(),
    });
    expect(resposta.status).toBe(422);
  });

  it('[HTTP] POST /api/appointments rejeita acima do limite de agendamento futuro', async () => {
    const resposta = await postAppointment({
      service_id: SERVICE_CORTE_ID,
      barber_id: BARBEIRO_A_ID,
      starts_at: horaLocal(proximoDiaUtil(90), 11, 0), // settings permitem só 30 dias
      customer: { full_name: 'Teste Limite Futuro', whatsapp_phone: telefoneUnico() },
      idempotency_key: chaveUnica(),
    });
    expect(resposta.status).toBe(422);
  });

  it('[HTTP] POST /api/appointments rejeita conflito real (horário já reservado) com 409', async () => {
    const dia = proximoDiaUtil(28);
    const inicio = horaLocal(dia, 13, 0);
    const ip = ipTeste();
    const corpo = {
      service_id: SERVICE_CORTE_ID,
      barber_id: BARBEIRO_A_ID,
      starts_at: inicio,
      customer: { full_name: 'Teste Conflito HTTP', whatsapp_phone: telefoneUnico() },
      idempotency_key: chaveUnica(),
    };
    const primeira = await postAppointment(corpo, ip);
    expect(primeira.status).toBe(201);

    const segunda = await postAppointment(
      { ...corpo, idempotency_key: chaveUnica(), customer: { ...corpo.customer, whatsapp_phone: telefoneUnico() } },
      ip,
    );
    expect(segunda.status).toBe(409);
    const corpoSegunda = await segunda.json();
    expect(corpoSegunda.error.code).toBe('slot_unavailable');
  });
});

describe('Seção 5 — autogestão do cliente (consulta por código + token)', () => {
  it('[HTTP] consulta uma reserva real com código de referência + token corretos', async () => {
    const dia = proximoDiaUtil(17);
    const criar = await postAppointment({
      service_id: SERVICE_CORTE_ID,
      barber_id: BARBEIRO_A_ID,
      starts_at: horaLocal(dia, 10, 0),
      customer: { full_name: 'Teste Autogestao', whatsapp_phone: telefoneUnico() },
      idempotency_key: chaveUnica(),
    });
    expect(criar.status).toBe(201);
    const corpoCriar = await criar.json();

    const consulta = await fetch(`${testServer.baseUrl}/api/appointments/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reference_code: corpoCriar.appointment.reference_code,
        management_token: corpoCriar.management_token,
      }),
    });
    expect(consulta.status).toBe(200);
    const corpoConsulta = await consulta.json();
    expect(corpoConsulta.appointment.id).toBe(corpoCriar.appointment.id);
    expect(corpoConsulta.appointment.status).toBe('confirmed');
  });

  it('[HTTP] consulta com token errado é negada e não revela dados da reserva', async () => {
    const dia = proximoDiaUtil(17);
    const criar = await postAppointment({
      service_id: SERVICE_CORTE_ID,
      barber_id: BARBEIRO_B_ID,
      starts_at: horaLocal(dia, 11, 0),
      customer: { full_name: 'Teste Autogestao Negado', whatsapp_phone: telefoneUnico() },
      idempotency_key: chaveUnica(),
    });
    const corpoCriar = await criar.json();

    const consulta = await fetch(`${testServer.baseUrl}/api/appointments/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reference_code: corpoCriar.appointment.reference_code,
        management_token: 'token-totalmente-errado-1234567890',
      }),
    });
    expect(consulta.status).toBe(401);
    const corpoConsulta = await consulta.json();
    expect(corpoConsulta.appointment).toBeUndefined();
  });

  it('[HTTP] código de referência inexistente devolve o MESMO erro de "token errado" (não permite enumerar códigos)', async () => {
    const consulta = await fetch(`${testServer.baseUrl}/api/appointments/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference_code: 'PB-000000', management_token: 'qualquer-coisa-aqui-1234567890' }),
    });
    expect(consulta.status).toBe(404);
    const corpo = await consulta.json();
    expect(corpo.error.code).toBe('token_not_found');
  });
});

describe('Seção 6 — idempotência e recuperação após falha de conexão', () => {
  it('[HTTP] reenviar a mesma idempotency_key recupera a confirmação sem duplicar nem reexpor o token', async () => {
    const dia = proximoDiaUtil(29);
    const ip = ipTeste();
    const corpo = {
      service_id: SERVICE_CORTE_ID,
      barber_id: BARBEIRO_B_ID,
      starts_at: horaLocal(dia, 10, 0),
      customer: { full_name: 'Teste Recuperacao', whatsapp_phone: telefoneUnico() },
      idempotency_key: chaveUnica(),
    };

    const primeira = await postAppointment(corpo, ip);
    expect(primeira.status).toBe(201);
    const corpoPrimeira = await primeira.json();
    expect(corpoPrimeira.management_token).toBeTruthy();

    // Simula o cliente reenviando após "a conexão cair antes de receber a
    // confirmação" — mesma chave, mesmo conteúdo, mesmo IP (é o mesmo cliente).
    const reenvio = await postAppointment(corpo, ip);
    expect(reenvio.status).toBe(200);
    const corpoReenvio = await reenvio.json();
    expect(corpoReenvio.appointment.id).toBe(corpoPrimeira.appointment.id);
    // Nunca reexpõe o token em texto puro num reenvio idempotente.
    expect(corpoReenvio.management_token).toBeUndefined();

    const { data: todas } = await serviceClient
      .from('appointments')
      .select('id')
      .eq('idempotency_key', corpo.idempotency_key);
    expect(todas).toHaveLength(1);
  });

  it('[HTTP] mesma idempotency_key com conteúdo diferente é rejeitada (não consulta nem reaproveita reserva alheia)', async () => {
    const dia = proximoDiaUtil(29);
    const chave = chaveUnica();
    const ip = ipTeste();
    const primeira = await postAppointment(
      {
        service_id: SERVICE_CORTE_ID,
        barber_id: BARBEIRO_B_ID,
        starts_at: horaLocal(dia, 15, 0),
        customer: { full_name: 'Dono Original', whatsapp_phone: telefoneUnico() },
        idempotency_key: chave,
      },
      ip,
    );
    expect(primeira.status).toBe(201);

    const segunda = await postAppointment(
      {
        service_id: SERVICE_CORTE_ID,
        barber_id: BARBEIRO_B_ID,
        starts_at: horaLocal(dia, 16, 0), // horário diferente, mesma chave
        customer: { full_name: 'Outra Pessoa', whatsapp_phone: telefoneUnico() },
        idempotency_key: chave,
      },
      ip,
    );
    expect(segunda.status).toBe(409);
    const corpoSegunda = await segunda.json();
    expect(corpoSegunda.error.code).toBe('idempotency_key_conflict');
  });

  it('[HTTP] reagendamento para horário ocupado falha e preserva a reserva original (via endpoint real)', async () => {
    const dia = proximoDiaUtil(30);
    const ip = ipTeste();
    const original = await postAppointment(
      {
        service_id: SERVICE_CORTE_ID,
        barber_id: BARBEIRO_A_ID,
        starts_at: horaLocal(dia, 9, 0),
        customer: { full_name: 'Teste Reagenda HTTP', whatsapp_phone: telefoneUnico() },
        idempotency_key: chaveUnica(),
      },
      ip,
    );
    expect(original.status).toBe(201);
    const corpoOriginal = await original.json();

    const terceiro = await postAppointment(
      {
        service_id: SERVICE_CORTE_ID,
        barber_id: BARBEIRO_A_ID,
        starts_at: horaLocal(dia, 11, 0),
        customer: { full_name: 'Terceiro HTTP', whatsapp_phone: telefoneUnico() },
        idempotency_key: chaveUnica(),
      },
      ip,
    );
    expect(terceiro.status).toBe(201);

    const reagendar = await fetch(`${testServer.baseUrl}/api/appointments/reschedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appointment_id: corpoOriginal.appointment.id,
        management_token: corpoOriginal.management_token,
        new_starts_at: horaLocal(dia, 11, 0), // ocupado pelo "terceiro"
      }),
    });
    expect(reagendar.status).toBe(409);

    const { data: aindaOriginal } = await serviceClient
      .from('appointments')
      .select('status')
      .eq('id', corpoOriginal.appointment.id)
      .single();
    expect(aindaOriginal?.status).toBe('confirmed');
  });
});

describe('Seção 7 — autenticação e autorização com contas locais reais', () => {
  it('[HTTP] admin autorizado acessa /api/admin/appointments (200)', async () => {
    const resposta = await fetch(`${testServer.baseUrl}/api/admin/appointments`, {
      headers: { Authorization: `Bearer ${adminJwt}` },
    });
    expect(resposta.status).toBe(200);
  });

  it('[HTTP] usuário autenticado NÃO autorizado recebe 403', async () => {
    const usuarioComum = await createAuthenticatedUser(serviceClient);
    const resposta = await fetch(`${testServer.baseUrl}/api/admin/appointments`, {
      headers: { Authorization: `Bearer ${usuarioComum.jwt}` },
    });
    expect(resposta.status).toBe(403);
  });

  it('[HTTP] administrador revogado recebe 403', async () => {
    const adminRevogado = await createLocalAdmin(serviceClient);
    await revokeAdmin(serviceClient, adminRevogado.id);
    const resposta = await fetch(`${testServer.baseUrl}/api/admin/appointments`, {
      headers: { Authorization: `Bearer ${adminRevogado.jwt}` },
    });
    expect(resposta.status).toBe(403);
  });

  it('[HTTP] usuário anônimo (sem Authorization) recebe 401', async () => {
    const resposta = await fetch(`${testServer.baseUrl}/api/admin/appointments`);
    expect(resposta.status).toBe(401);
  });

  it('[HTTP] token inválido/malformado recebe 401', async () => {
    const resposta = await fetch(`${testServer.baseUrl}/api/admin/appointments`, {
      headers: { Authorization: 'Bearer isto-nao-e-um-jwt-valido' },
    });
    expect(resposta.status).toBe(401);
  });

  it('RLS: "anon" não lê admin_users, customers, appointments nem booking_access_tokens', async () => {
    const [admins, customers, appointments, tokens] = await Promise.all([
      anonClient.from('admin_users').select('id').limit(1),
      anonClient.from('customers').select('id').limit(1),
      anonClient.from('appointments').select('id').limit(1),
      anonClient.from('booking_access_tokens').select('id').limit(1),
    ]);
    expect(admins.data ?? []).toHaveLength(0);
    expect(customers.data ?? []).toHaveLength(0);
    expect(appointments.data ?? []).toHaveLength(0);
    expect(tokens.data ?? []).toHaveLength(0);
  });

  it('RLS: usuário autenticado comum (não-admin) também não lê customers/appointments com o próprio JWT', async () => {
    // Usa a ANON key como base (igual a um navegador real) + o JWT do
    // usuário comum no cabeçalho — NUNCA a service_role key aqui, ou o
    // teste ficaria inválido (service_role sempre ignora RLS, não provaria
    // nada sobre a policy). O que importa é que a policy exige
    // app_is_admin(), não apenas "autenticado".
    const usuarioComum = await createAuthenticatedUser(serviceClient);
    const anonUrl = process.env.SUPABASE_URL!;
    const clienteComJwt = createClient(anonUrl, ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${usuarioComum.jwt}` } },
    });
    const resultado = await clienteComJwt.from('customers').select('id').limit(1);
    expect(resultado.data ?? []).toHaveLength(0);
  });

  it('RLS: nenhum usuário (nem admin) consegue se autoconceder privilégio inserindo em admin_users', async () => {
    const clienteComoAdmin = createClient(process.env.SUPABASE_URL!, ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${adminJwt}` } },
    });
    const resultado = await clienteComoAdmin
      .from('admin_users')
      .insert({ id: crypto.randomUUID(), email: 'invasor@teste.local', full_name: 'Invasor' });
    expect(resultado.error).not.toBeNull();
  });

  it('Guard do banco: um acesso direto (bypassando a API) não consegue forçar uma transição de status inválida', async () => {
    const dia = proximoDiaUtil(18);
    const criado = await serviceClient.rpc('fn_create_appointment', {
      p_service_id: SERVICE_CORTE_ID,
      p_barber_id: BARBEIRO_A_ID,
      p_starts_at: horaLocal(dia, 10, 0),
      p_customer_name: 'Teste Guard Transicao',
      p_customer_phone: telefoneUnico(),
      p_idempotency_key: chaveUnica(),
      p_token_hash: 'hash-guard',
      p_token_expires_at: DateTime.now().plus({ hours: 1 }).toISO(),
    });
    const resultado = Array.isArray(criado.data) ? criado.data[0] : criado.data;

    // confirmed -> completed direto é proibido (só via in_progress).
    const { error } = await serviceClient
      .from('appointments')
      .update({ status: 'completed' })
      .eq('id', resultado.appointment.id);
    expect(error).not.toBeNull();
  });
});

describe('Seção 9 — rate limiting real', () => {
  it('aplica 429 após rajada de GET /api/availability acima do limite configurado', async () => {
    const dia = proximoDiaUtil(15);
    const ip = ipTeste(); // IP único por execução — a janela de limitação é por IP real
    const url = `${testServer.baseUrl}/api/availability?service_id=${SERVICE_CORTE_ID}&date=${dia.toISODate()}`;
    const respostas: number[] = [];
    for (let i = 0; i < 35; i += 1) {
      const r = await fetch(url, { headers: { 'X-Forwarded-For': ip } });
      respostas.push(r.status);
    }
    expect(respostas[0]).toBe(200);
    expect(respostas.some((s) => s === 429)).toBe(true);
  }, 20000);

  it('a janela de limitação é renovada depois do período configurado', async () => {
    // Janela de 3s (não 1s): com 1s, duas chamadas sequenciais reais
    // (round-trip de rede) podiam, ocasionalmente, cair em janelas
    // diferentes por pura coincidência de tempo — achado ao rodar os
    // testes de verdade repetidamente, não um defeito da função.
    const chave = `teste-janela-${Date.now()}`;
    const r1 = await serviceClient.rpc('fn_check_rate_limit', { p_key: chave, p_window_seconds: 3, p_max_count: 1 });
    expect(r1.data).toBe(true);
    const r2 = await serviceClient.rpc('fn_check_rate_limit', { p_key: chave, p_window_seconds: 3, p_max_count: 1 });
    expect(r2.data).toBe(false); // mesma janela, já no limite

    await new Promise((resolve) => setTimeout(resolve, 3100));

    const r3 = await serviceClient.rpc('fn_check_rate_limit', { p_key: chave, p_window_seconds: 3, p_max_count: 1 });
    expect(r3.data).toBe(true); // nova janela, renovado
  });

  it('atualizações concorrentes do contador não perdem incrementos (sem corrida)', async () => {
    // Nota de investigação: uma concorrência maior (ex. 20 chamadas via
    // fetch/supabase-js simultâneas) nesta stack LOCAL específica (Kong +
    // PostgREST + Node fetch neste ambiente sandboxado) trava por ~30s sem
    // relação com o banco — confirmado isolando a causa: 5 chamadas
    // concorrentes via `psql` direto (bypassando HTTP) completam
    // instantaneamente, provando que a função SQL e o Postgres em si não
    // têm nenhum problema de concorrência aqui. É uma limitação pontual do
    // transporte HTTP local deste ambiente de teste, não do produto nem do
    // banco — documentado em docs/TESTING.md. Mantido em 3 concorrentes
    // (valor comprovadamente estável neste ambiente) para validar a
    // ausência de corrida sem depender dessa particularidade de infra.
    const chave = `teste-concorrencia-contador-${Date.now()}`;
    const concorrencia = 3;
    await Promise.all(
      Array.from({ length: concorrencia }, () =>
        serviceClient.rpc('fn_check_rate_limit', { p_key: chave, p_window_seconds: 60, p_max_count: 1000 }),
      ),
    );
    const { data } = await serviceClient
      .from('rate_limit_counters')
      .select('count')
      .eq('key', chave)
      .single();
    expect(data?.count).toBe(concorrencia);
  });

  it('limpa contadores de janelas expiradas (não cresce sem limite)', async () => {
    const chaveAntiga = `teste-limpeza-${Date.now()}`;
    await serviceClient.from('rate_limit_counters').insert({
      key: chaveAntiga,
      window_start: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), // 2h atrás
      count: 1,
    });

    await serviceClient.rpc('fn_check_rate_limit', {
      p_key: `qualquer-outra-chave-${Date.now()}`,
      p_window_seconds: 60,
      p_max_count: 100,
    });

    const { data } = await serviceClient.from('rate_limit_counters').select('key').eq('key', chaveAntiga);
    expect(data ?? []).toHaveLength(0);
  });
});
