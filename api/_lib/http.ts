import type { VercelRequest, VercelResponse } from '@vercel/node';

/** Tamanho máximo aceito para o corpo de uma requisição pública (bytes). */
export const MAX_BODY_BYTES = 8 * 1024;

/**
 * Erro de domínio com um "code" estável (usado pelo front-end para decidir o
 * que mostrar) e uma mensagem só para log interno — nunca a mesma coisa que
 * vai ao cliente, para não expor detalhe interno (ver docs/SECURITY.md,
 * seção "OWASP").
 */
export class ApiError extends Error {
  readonly httpStatus: number;
  readonly code: string;

  constructor(httpStatus: number, code: string, internalMessage?: string) {
    super(internalMessage ?? code);
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

export function sendJson(res: VercelResponse, status: number, body: unknown): void {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8').send(JSON.stringify(body));
}

/** Resposta de erro padronizada — nunca inclui stack trace nem detalhe de SQL/infra. */
export function sendError(res: VercelResponse, err: unknown): void {
  if (err instanceof ApiError) {
    sendJson(res, err.httpStatus, { error: { code: err.code, message: publicMessageFor(err.code) } });
    return;
  }
  // Erro não mapeado: nunca vaza para o cliente. Logado (sem PII) para investigação.
  console.error('unhandled_api_error', err instanceof Error ? err.message : err);
  sendJson(res, 500, { error: { code: 'internal_error', message: publicMessageFor('internal_error') } });
}

/** Mapeia código -> frase amigável, em português, para exibir no modal. */
function publicMessageFor(code: string): string {
  const messages: Record<string, string> = {
    method_not_allowed: 'Método não permitido.',
    invalid_body: 'Dados inválidos. Verifique os campos e tente novamente.',
    body_too_large: 'Requisição muito grande.',
    rate_limited: 'Muitas tentativas em pouco tempo. Aguarde um momento e tente novamente.',
    invalid_service: 'Serviço inválido ou indisponível.',
    starts_at_in_past: 'Não é possível agendar em um horário que já passou.',
    slot_unavailable: 'Este horário já não está disponível. Escolha outro.',
    idempotency_key_conflict: 'Não foi possível concluir esta solicitação. Recarregue e tente novamente.',
    token_not_found: 'Reserva não encontrada.',
    token_invalid: 'Link de gestão da reserva inválido ou expirado.',
    token_mismatch: 'Credencial inválida.',
    token_locked: 'Muitas tentativas inválidas. Aguarde alguns minutos e tente novamente.',
    appointment_not_found: 'Reserva não encontrada.',
    not_cancellable: 'Esta reserva não pode mais ser cancelada.',
    invalid_status_transition: 'Essa mudança de status não é permitida a partir do status atual.',
    not_reschedulable: 'Esta reserva não pode mais ser reagendada.',
    outside_cancel_window: 'Fora do prazo permitido para cancelamento pelo site. Entre em contato pelo WhatsApp.',
    barber_inactive: 'Profissional indisponível para esta operação.',
    service_inactive: 'Serviço indisponível para esta operação.',
    blocks_existing_appointment: 'Já existe uma reserva confirmada nesse período. Cancele ou reagende antes de bloquear este horário.',
    unauthorized: 'Não autorizado.',
    forbidden: 'Acesso negado.',
    internal_error: 'Ocorreu um erro inesperado. Tente novamente em instantes.',
  };
  return messages[code] ?? messages.internal_error!;
}

export function requireMethod(req: VercelRequest, res: VercelResponse, method: string): boolean {
  if (req.method !== method) {
    sendError(res, new ApiError(405, 'method_not_allowed'));
    return false;
  }
  return true;
}

/** Rejeita corpos maiores que MAX_BODY_BYTES antes de qualquer parsing/validação. */
export function assertBodySize(req: VercelRequest): void {
  const contentLength = Number(req.headers['content-length'] ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    throw new ApiError(413, 'body_too_large');
  }
}

export function clientIp(req: VercelRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0];
  return (ip ?? req.socket?.remoteAddress ?? 'unknown').trim();
}
