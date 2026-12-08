# Contratos de API — Módulo de Agendamento

Nenhum endpoint abaixo foi implementado nesta fase — este documento é o
contrato a ser seguido na implementação funcional (fase seguinte, mediante
autorização). Todos os endpoints respondem JSON. Datas/horas em ISO 8601,
em UTC (`Z`) — a conversão para o fuso da barbearia acontece na UI.

Convenção geral de erro:

```json
{ "error": { "code": "slot_unavailable", "message": "Este horário já não está disponível." } }
```

## Endpoints públicos

Nenhum exige autenticação. Todos acessados via `fetch()` same-origin pelo
`js/booking/api.js`.

### `GET /api/services`
- **Autorização:** nenhuma.
- **Resposta 200:** lista de serviços ativos — `id, name, description,
  duration_minutes, price_cents`.
- **Cache:** `Cache-Control: public, max-age=60, stale-while-revalidate=300`
  (catálogo muda raramente).
- **Rate limit:** limite público leniente (ver seção "Rate limiting").
- **PII:** nenhuma.

### `GET /api/barbers?service_id=`
- **Autorização:** nenhuma.
- **Parâmetro opcional** `service_id`: filtra só barbeiros ativos que
  atendem aquele serviço (via `barber_services`).
- **Resposta 200:** `id, display_name, bio, photo_url`.
- **Cache:** igual a `/api/services`.
- **PII:** nenhuma (dado de staff, não de cliente).

### `GET /api/availability?service_id=&date=&barber_id=`
- **Autorização:** nenhuma.
- **Parâmetros:** `service_id` (obrigatório), `date` (obrigatório,
  `YYYY-MM-DD` no fuso da barbearia), `barber_id` (opcional; omitido ou
  `"any"` = qualquer profissional disponível).
- **Validações:** `date` dentro de `[hoje, hoje+max_advance_days]`;
  `service_id` ativo; `barber_id` (se informado) ativo e atende o serviço.
- **Resposta 200:** `{ "slots": [{ "starts_at": "...", "barber_ids": [...] }] }`
  — lista de horários únicos com os barbeiros que o oferecem (relevante
  para "qualquer disponível": a UI não precisa saber qual será escolhido).
- **Status de erro:** `422` para parâmetros inválidos/fora de janela.
- **Cache:** `Cache-Control: no-store` — resultado muda a cada reserva.
- **Rate limit:** mais estrito que os GETs de catálogo (evita varredura
  massiva de datas).
- **Concorrência:** resultado é informativo, nunca uma garantia (ver
  `BOOKING-ARCHITECTURE.md`).
- **PII:** nenhuma.

### `POST /api/appointments`
- **Autorização:** nenhuma (cliente sem conta).
- **Corpo:**
  ```json
  {
    "service_id": "uuid",
    "barber_id": "uuid | \"any\"",
    "starts_at": "ISO 8601",
    "customer": { "full_name": "string", "whatsapp_phone": "+55..." },
    "idempotency_key": "uuid gerado no cliente"
  }
  ```
- **Validação (zod, servidor):** todos os campos obrigatórios,
  `whatsapp_phone` em E.164, `starts_at` dentro da janela permitida.
- **Processamento:** recalcula disponibilidade (fonte de verdade), resolve
  `barber_id = "any"` para um barbeiro específico, faz upsert do cliente por
  telefone, grava snapshot de preço/duração, gera `reference_code` e
  `booking_access_token` (token em texto puro só nesta resposta).
- **Resposta 201:**
  ```json
  {
    "appointment": { "id", "reference_code", "starts_at", "ends_at", "service_name_snapshot", "barber_name_snapshot", "price_cents_snapshot" },
    "management_token": "string em texto puro — só aparece aqui",
    "token_expires_at": "ISO 8601"
  }
  ```
- **Resposta 200** (reenvio com mesma `idempotency_key`): mesmo corpo do
  201, sem criar novo registro.
- **Erros:** `409 slot_unavailable` (conflito real na escrita), `422`
  validação, `429` rate limit.
- **Idempotência:** `idempotency_key` único por reserva (ver `DATABASE.md`).
- **Concorrência:** depende da exclusion constraint no `INSERT` — ver
  `BOOKING-ARCHITECTURE.md`.
- **PII:** nome/telefone só trafegam aqui e na resposta ao próprio autor da
  requisição; nunca logados em texto puro (ver `SECURITY.md`).

### `POST /api/appointments/cancel`
- **Autorização:** posse do `management_token` (não é sessão de usuário).
- **Corpo:** `{ "appointment_id": "uuid", "management_token": "string" }`
  (ou `reference_code` em vez de `appointment_id`, a definir na
  implementação).
- **Validação:** hash do token corresponde, token não expirado/revogado,
  não bloqueado por tentativas (ver `SECURITY.md`), agendamento com status
  `confirmed`, dentro da janela de cancelamento do cliente
  (`booking_settings.customer_cancel_window_minutes`, hoje 120min).
- **Resposta 200:** agendamento atualizado com `status: "cancelled"`.
- **Erros:** `401/403` token inválido, `404` não encontrado, `409` já
  cancelado/concluído, `422` fora da janela permitida (mensagem deve
  orientar contato via WhatsApp para casos de última hora).
- **PII:** nenhuma no retorno além do necessário para confirmar a ação.

### `POST /api/appointments/reschedule`
- **Autorização:** igual a `cancel`.
- **Corpo:** `{ "appointment_id", "management_token", "new_starts_at" }`
  (serviço e barbeiro mantidos iguais ao original nesta versão — trocar
  serviço/barbeiro no reagendamento é extensão futura, fora do MVP).
- **Processamento:** transação atômica — valida o novo horário (mesmas
  regras de negócio de uma criação, dentro da transação) ANTES de tocar na
  reserva antiga; só então cancela a antiga
  (`cancel_reason='rescheduled'`) e insere a nova; se a inserção falhar por
  conflito real (corrida), a transação inteira é desfeita automaticamente
  e a reserva original permanece intacta — correção de desenho aplicada na
  homologação (ver `BOOKING-ARCHITECTURE.md`). Gera novo
  `management_token` e revoga o antigo.
- **Resposta 200:** mesmo formato de criação (novo `appointment` +
  `management_token`).
- **Erros:** `409 slot_unavailable` (reserva original permanece intacta —
  ver `BOOKING-ARCHITECTURE.md`), demais iguais a `cancel`.

### `POST /api/appointments/lookup`
- **Autorização:** posse do `management_token` (igual a `cancel`/`reschedule`).
- **Corpo:** `{ "reference_code", "management_token" }` — único jeito de um
  cliente sem conta encontrar a própria reserva a partir do que ele
  realmente tem em mãos (nunca precisa saber o `appointment_id` interno).
- **Processamento:** só leitura (não muta nada), mas compartilha o mesmo
  mecanismo de tentativa/bloqueio de `cancel`/`reschedule` (todas leem e
  escrevem a mesma linha de `booking_access_tokens`) — um ataque de força
  bruta não contorna o bloqueio trocando de endpoint.
- **Resposta 200:** `{ "appointment": { id, service_id, barber_id,
  reference_code, status, starts_at, ends_at, service_name, barber_name,
  price_cents } }`.
- **Erros:** `404 token_not_found` (código inexistente OU token
  inexistente — mesma resposta para os dois, de propósito: não permite
  enumerar códigos de referência válidos), `401 token_invalid`/`token_mismatch`,
  `429 token_locked`.

## Endpoints administrativos (namespace separado, `/api/admin/*`)

Protegidos por sessão do Supabase Auth **e** verificação server-side de
`app_is_admin()` (nunca confiar em claim do token isoladamente — ver
`SECURITY.md`). Nunca acessíveis por `anon`.

| Endpoint | Finalidade |
|---|---|
| `GET /api/admin/appointments?date=&status=` | Consultar agenda/agendamentos |
| `PATCH /api/admin/appointments/:id` | Alterar status (`in_progress`, `completed`, `no_show`), cancelar |
| `GET|POST|PATCH /api/admin/services` | Configurar serviços |
| `GET|POST|PATCH /api/admin/barbers` | Configurar profissionais |
| `GET|PATCH /api/admin/business-hours` | Configurar horário de funcionamento |
| `GET|POST|PATCH|DELETE /api/admin/barber-schedules` | Configurar turnos |
| `GET|POST|DELETE /api/admin/availability-blocks` | Folgas/feriados/bloqueios |

A implementação completa destes é tratada como **administração mínima**,
alinhada separadamente (ver `HANDOFF.md`) — este documento fixa apenas o
contrato e a fronteira de autorização.

## Rate limiting (ambiente serverless)

Vercel Functions são efêmeras — contadores em memória não sobrevivem entre
invocações. Estratégia proposta: tabela própria no Postgres (ex.
`rate_limit_counters(key text, window_start timestamptz, count int)`,
incrementada por `UPSERT`), evitando depender de um serviço pago adicional
(Redis gerenciado) no MVP. Chave sugerida: IP + rota para os GETs públicos;
IP + telefone para `POST /api/appointments` (evita 1 pessoa esgotar
horários criando várias reservas). Revisão para um serviço dedicado (ex.
Upstash) é decisão de custo pendente, não deste MVP.

## CSRF, CORS e cabeçalhos

- Endpoints públicos não usam cookie de sessão — autorização é por corpo da
  requisição (`management_token`), não por cookie — reduz superfície de
  CSRF por natureza.
- Endpoints administrativos: sessão Supabase Auth via `Authorization:
  Bearer <jwt>` (não cookie), pelo mesmo motivo.
- CORS restrito à mesma origem do site (sem `Access-Control-Allow-Origin:
  *`).
- Respostas de erro nunca incluem stack trace, nome de tabela/coluna ou
  qualquer detalhe interno — apenas `code`/`message` genéricos (ver
  `SECURITY.md`).
