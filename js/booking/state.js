/**
 * Estado do formulário de agendamento. Vive só em memória (nenhuma
 * persistência em localStorage/sessionStorage — não é um banco de dados de
 * reservas) e é preservado entre as etapas enquanto o modal permanecer
 * aberto. Reinicia quando o modal é totalmente fechado e reaberto.
 */
export function criarEstadoInicial() {
  return {
    etapa: 1,
    carregando: false,
    erro: null,

    servicos: [],
    servicoSelecionado: null,

    profissionais: [],
    profissionalSelecionadoId: null, // uuid | 'any' | null

    data: null, // 'YYYY-MM-DD'
    horarios: [],
    horarioSelecionado: null, // { startsAt, barberIds }

    nomeCliente: '',
    whatsappCliente: '',

    chaveIdempotencia: null,
    resultadoReserva: null,
  };
}

export function validarNome(nome) {
  const limpo = nome.trim();
  if (limpo.length < 2) return 'Informe seu nome completo.';
  if (limpo.length > 120) return 'Nome muito longo.';
  return null;
}

/** Aceita variações comuns de digitação e normaliza para E.164 (+55DDDNUMERO). */
export function normalizarWhatsapp(valor) {
  const digitos = valor.replace(/\D/g, '');
  if (!digitos) return null;
  const comCodigoPais = digitos.startsWith('55') ? digitos : `55${digitos}`;
  return `+${comCodigoPais}`;
}

export function validarWhatsapp(valor) {
  const normalizado = normalizarWhatsapp(valor);
  if (!normalizado || !/^\+[1-9][0-9]{7,14}$/.test(normalizado)) {
    return 'Informe um WhatsApp válido, com DDD.';
  }
  return null;
}

export function gerarChaveIdempotencia() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  // Fallback para navegadores sem crypto.randomUUID (não é usado para
  // segurança criptográfica — só para deduplicar retries do próprio cliente).
  return `fallback-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
