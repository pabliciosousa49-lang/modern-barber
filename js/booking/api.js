/**
 * Cliente HTTP do módulo de agendamento — só fetch() same-origin para as
 * rotas públicas em /api/*. Nunca fala com o Supabase diretamente (ver
 * docs/BOOKING-ARCHITECTURE.md).
 */

class ErroApi extends Error {
  constructor(codigo, mensagem) {
    super(mensagem);
    this.codigo = codigo;
  }
}

async function solicitar(caminho, opcoes = {}) {
  let resposta;
  try {
    resposta = await fetch(caminho, {
      ...opcoes,
      headers: { 'Content-Type': 'application/json', ...(opcoes.headers ?? {}) },
    });
  } catch {
    // Falha de rede (sem conexão, servidor fora do ar) — nunca confundir
    // com um erro de negócio.
    throw new ErroApi('network_error', 'Não foi possível conectar. Verifique sua internet e tente novamente.');
  }

  let corpo = null;
  try {
    corpo = await resposta.json();
  } catch {
    // resposta sem corpo JSON (ex.: 204) — segue sem corpo.
  }

  if (!resposta.ok) {
    const erro = corpo?.error ?? { code: 'internal_error', message: 'Ocorreu um erro inesperado.' };
    throw new ErroApi(erro.code, erro.message);
  }

  return corpo;
}

export const apiAgendamento = {
  listarServicos() {
    return solicitar('/api/services').then((r) => r.services);
  },

  listarProfissionais(servicoId) {
    const query = servicoId ? `?service_id=${encodeURIComponent(servicoId)}` : '';
    return solicitar(`/api/barbers${query}`).then((r) => r.barbers);
  },

  consultarDisponibilidade({ servicoId, data, profissionalId }) {
    const params = new URLSearchParams({ service_id: servicoId, date: data });
    if (profissionalId) params.set('barber_id', profissionalId);
    return solicitar(`/api/availability?${params.toString()}`).then((r) => r.slots);
  },

  criarReserva(corpo) {
    return solicitar('/api/appointments', { method: 'POST', body: JSON.stringify(corpo) });
  },

  consultarReserva(corpo) {
    return solicitar('/api/appointments/lookup', { method: 'POST', body: JSON.stringify(corpo) });
  },

  cancelarReserva(corpo) {
    return solicitar('/api/appointments/cancel', { method: 'POST', body: JSON.stringify(corpo) });
  },

  reagendarReserva(corpo) {
    return solicitar('/api/appointments/reschedule', { method: 'POST', body: JSON.stringify(corpo) });
  },
};

export { ErroApi };
