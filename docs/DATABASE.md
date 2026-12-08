# Banco de Dados — Módulo de Agendamento

Modelo single-tenant (uma barbearia). Todas as migrations estão em
`supabase/migrations/` e foram **aplicadas e testadas com sucesso contra um
Postgres 17 local (Docker)** nesta fase — nunca contra um banco remoto ou
de produção (ver `docs/HANDOFF.md`, seção 4, para reproduzir localmente).

## 1. Lista de migrations (ordem de aplicação)

| # | Arquivo | Conteúdo |
|---|---|---|
| 1 | `20261208000001_extensions_and_helpers.sql` | Extensões `pgcrypto`/`btree_gist`; trigger genérico `updated_at` |
| 2 | `20261208000002_admin_identity.sql` | `admin_users`, função `app_is_admin()` |
| 3 | `20261208000003_catalog.sql` | `barbers`, `services`, `barber_services`, `business_hours`, `barber_schedules`, `availability_blocks`, `booking_settings` |
| 4 | `20261208000004_customers.sql` | `customers` |
| 5 | `20261208000005_appointments.sql` | `appointments` (+ exclusion constraint), `appointment_status_history`, guard de transição de status |
| 6 | `20261208000006_booking_access_tokens.sql` | `booking_access_tokens` |
| 7 | `20261208000007_change_log.sql` | `admin_change_log` |
| 8 | `20261208000008_rls_policies.sql` | RLS de todas as tabelas acima |
| 9 | `20261208000009_privileges.sql` | `REVOKE`/`GRANT` explícitos de tabela e função para `anon`/`authenticated` |
| 10 | `20261208000010_booking_functions.sql` | `fn_create_appointment`, `fn_cancel_appointment`, `fn_reschedule_appointment` — operações atômicas chamadas via RPC |
| 11 | `20261208000011_rate_limiting.sql` | `rate_limit_counters`, `fn_check_rate_limit` |

`supabase/seed/dev-seed.sql` (fora de `migrations/`, nunca aplicado
automaticamente): dados fictícios de demonstração — serviços, 2 barbeiros
fictícios, horário de funcionamento provisório, 1 cliente de teste.

As migrations 10 e 11 (funções transacionais e rate limiting) não existiam
no planejamento original da Fase 1 — foram acrescentadas na implementação
porque o desenho inicial (múltiplas chamadas `.insert()`/`.update()`
separadas do cliente Supabase) não garantia atomicidade real entre
operações relacionadas (ex.: cancelar o agendamento antigo e criar o novo
no reagendamento). Ver `docs/BOOKING-ARCHITECTURE.md`, seção 5.

## 2. Modelo relacional (resumo)

```
admin_users (lista de autorização — ver SECURITY.md)

barbers ──┬── barber_services ──┬── services
          │                     │
          ├── barber_schedules  │
          │                     │
          └── availability_blocks (barber_id nulo = bloqueio geral)

business_hours        (semana padrão da barbearia)
booking_settings      (singleton — política de agendamento)

customers ── appointments ── barbers
                 │    └────── services
                 │
                 ├── appointment_status_history
                 └── booking_access_tokens (1:1)

admin_change_log (alterações de catálogo/disponibilidade)
```

## 3. Decisões de modelagem e por quê

- **UUID em todas as chaves primárias** (`gen_random_uuid()`, via
  `pgcrypto`): evita vazar contagem de registros, compatível com geração
  client-side futura se necessário.
- **`price_cents`/`price_cents_snapshot`** (inteiro, centavos): evita erro
  de arredondamento de ponto flutuante em valor monetário.
- **`duration_minutes`** (inteiro): suficiente para a granularidade do
  negócio; evita lidar com `interval` do Postgres na camada de aplicação.
- **`timestamptz` em todo instante absoluto** (agendamentos, bloqueios,
  tokens): a conversão para o fuso da barbearia (`booking_settings.timezone`,
  provisoriamente `America/Fortaleza`) acontece só na borda (API/UI), nunca
  armazenada como hora local — evita bugs de horário de verão/fuso.
- **Snapshot de preço/duração/nome em `appointments`**: o agendamento não
  pode mudar de valor retroativamente se o catálogo for editado depois
  (requisito explícito e também boa prática contábil).
- **`is_active` (inativação lógica) em `services`, `barbers`,
  `barber_services`**: nunca excluir fisicamente um serviço/barbeiro com
  histórico de agendamentos — isso quebraria `appointments.service_id`/
  `barber_id` (`ON DELETE RESTRICT`).
- **`appointments` nunca é excluída fisicamente** (sem policy de `DELETE`,
  sem rota de API para isso) — cancelamento é sempre `UPDATE status`.
- **Exclusion constraint `appointments_no_overlap_per_barber`**
  (`EXCLUDE USING gist (barber_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status IN ('confirmed','in_progress'))`):
  é a garantia real contra sobreposição, válida mesmo sob requisições
  concorrentes — não depende de nenhum lock explícito no código da
  aplicação. Requer a extensão `btree_gist` para combinar igualdade de UUID
  com intervalo num índice GiST.
- **Intervalo semiaberto `[starts_at, ends_at)`**: um atendimento pode
  terminar exatamente quando o próximo começa, sem conflito — conforme
  pedido.
- **`idempotency_key` único em `appointments`**: defesa contra duplo clique
  / retry de rede criando duas reservas.
- **`reference_code` único**: código curto não secreto, mostrado ao cliente
  como referência (ex. em conversa de WhatsApp) — nunca usado como
  credencial de acesso.
- **`booking_access_tokens` guarda só o hash do token** (nunca o valor em
  texto puro) — ver `SECURITY.md`.
- **`booking_settings` como singleton**
  (`id boolean primary key default true check (id)`): garante, no próprio
  banco, que só pode existir uma linha de configuração — uma segunda
  tentativa de insert viola a chave primária.

## 4. Índices

| Tabela | Índice | Motivo |
|---|---|---|
| `appointments` | `(barber_id, starts_at)` | consulta do motor de disponibilidade e da agenda do admin por barbeiro/dia |
| `appointments` | `(customer_id)` | consulta de histórico do cliente (via token) |
| `appointments` | `(status)` | filtros administrativos |
| `barber_services` | `(service_id) where is_active` | "quais barbeiros atendem este serviço" |
| `barber_schedules` | `(barber_id, weekday) where is_active` | motor de disponibilidade |
| `availability_blocks` | `(barber_id, starts_at, ends_at)` e `(starts_at, ends_at) where barber_id is null` | motor de disponibilidade |
| `booking_access_tokens` | `(expires_at)` | rotina futura de limpeza de tokens expirados |
| `customers` | `whatsapp_phone` (unique) | upsert de cliente por telefone ao criar reserva |

## 5. Retenção e eliminação de dados pessoais (LGPD)

- Dado pessoal nesta modelagem: `customers.full_name`, `customers.whatsapp_phone`,
  `customers.notes`.
- **Nunca excluir fisicamente** um `customer` com agendamentos associados
  (`appointments.customer_id` é `ON DELETE RESTRICT`) — isso destruiria o
  histórico de negócio (relatórios, disputas, comprovação de atendimento).
- Procedimento de atendimento a pedido de eliminação (direito de
  exclusão/LGPD): **anonimizar**, não excluir — `UPDATE customers SET
  full_name = '[removido]', whatsapp_phone = '+00000000000', notes = null
  WHERE id = ...` (placeholder de telefone só para satisfazer a constraint
  de formato). Os agendamentos permanecem íntegros, sem identificar mais a
  pessoa.
- Prazo de retenção definitivo (quanto tempo manter dados de um cliente sem
  agendamento recente) é **decisão comercial pendente** — não assumido
  nesta fase (ver riscos no relatório de entrega).
- `admin_change_log`/`appointment_status_history` não armazenam PII direta
  do cliente (só IDs e metadados de status) — reduz superfície de dado
  pessoal fora da tabela `customers`.

## 6. Dados fictícios (`dev-seed.sql`)

Serviços (iguais ao `index.html` atual): Corte R$50/40min, Barba R$30/30min,
Combo R$73/60min, Sobrancelha R$10/15min. Dois barbeiros chamados
"Profissional Demonstração A/B". Horário provisório seg-sáb 09h-19h (sáb até
17h), domingo fechado. Um cliente de teste. **Nada disso deve ir para
produção sem validação do cliente real** — ver `HANDOFF.md`.
