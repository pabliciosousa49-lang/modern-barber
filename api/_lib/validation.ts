import { z } from 'zod';

/**
 * Esquemas de validação de entrada (zod) para os endpoints públicos. Nenhum
 * aceita `price_cents`/`duration_minutes` do cliente — esses valores são
 * SEMPRE recalculados a partir do catálogo no servidor (ver docs/API.md,
 * "validação server-side de preço e duração").
 */

const isoDateTime = z.string().refine((value) => !Number.isNaN(Date.parse(value)), {
  message: 'invalid_datetime',
});

// Formato de UUID (8-4-4-4-12 hex), deliberadamente SEM exigir os nibbles
// específicos de versão/variante do RFC 4122 que o z.string().uuid() do
// zod 4 passou a cobrar por padrão. O que importa aqui é "tem o formato de
// um identificador de linha do banco" — a existência real é sempre
// verificada por uma consulta ao Postgres depois; exigir especificamente
// "versão 4" não traz benefício de segurança e rejeitaria, sem necessidade,
// qualquer id que não tenha vindo de gen_random_uuid() (ex.: os ids fixos e
// legíveis usados em supabase/seed/dev-seed.sql para testes).
const uuidLike = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'invalid_id');

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_date');

const whatsappPhone = z.string().regex(/^\+[1-9][0-9]{7,14}$/, 'invalid_phone');

const barberSelector = z.union([uuidLike, z.literal('any')]);

export const availabilityQuerySchema = z.object({
  service_id: uuidLike,
  date: isoDate,
  barber_id: barberSelector.optional(),
});

export const barbersQuerySchema = z.object({
  service_id: uuidLike.optional(),
});

export const createAppointmentBodySchema = z.object({
  service_id: uuidLike,
  barber_id: barberSelector,
  starts_at: isoDateTime,
  customer: z.object({
    full_name: z.string().trim().min(2).max(120),
    whatsapp_phone: whatsappPhone,
  }),
  idempotency_key: z.string().min(8).max(100),
});

export const cancelAppointmentBodySchema = z.object({
  appointment_id: uuidLike,
  management_token: z.string().min(16).max(200),
});

export const rescheduleAppointmentBodySchema = z.object({
  appointment_id: uuidLike,
  management_token: z.string().min(16).max(200),
  new_starts_at: isoDateTime,
});

export type CreateAppointmentBody = z.infer<typeof createAppointmentBodySchema>;
export type CancelAppointmentBody = z.infer<typeof cancelAppointmentBodySchema>;
export type RescheduleAppointmentBody = z.infer<typeof rescheduleAppointmentBodySchema>;
