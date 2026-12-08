import { randomBytes, createHash } from 'node:crypto';

/**
 * Validade do token de gestão de reserva — CORRIGIDO na homologação: não é
 * mais um valor fixo de 60 minutos (tempo demais curto para alguém gerenciar
 * uma reserva feita com semanas de antecedência, e sem relação nenhuma com
 * a política de cancelamento real). A validade agora acompanha o próprio
 * agendamento: o token continua válido até o HORÁRIO DA RESERVA (depois
 * disso não há mais nada a gerenciar via autoatendimento — o atendimento já
 * aconteceu, foi perdido ou cabe à equipe tratar) — com uma folga mínima de
 * 2h a partir de agora, para que mesmo uma reserva feita em cima da hora
 * (antecedência mínima de 30min) dê tempo real de usar o link de gestão.
 */
const MANAGEMENT_TOKEN_MIN_GRACE_HOURS = 2;

export function managementTokenExpiryFor(appointmentStartsAt: Date): Date {
  const minimoComFolga = new Date(Date.now() + MANAGEMENT_TOKEN_MIN_GRACE_HOURS * 60 * 60 * 1000);
  return appointmentStartsAt > minimoComFolga ? appointmentStartsAt : minimoComFolga;
}

/**
 * Gera um token de gestão de reserva criptograficamente seguro. O valor em
 * texto puro é devolvido ao chamador para enviar ao cliente UMA ÚNICA VEZ;
 * só o hash (ver hashToken) é persistido no banco.
 */
export function generateManagementToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** UUID v4 usado como idempotency_key quando o cliente não enviar um próprio (defesa extra). */
export function generateIdempotencyKey(): string {
  return randomBytes(16).toString('hex');
}
