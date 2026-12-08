# HANDOFF — Guia para o Parceiro do Projeto

Este documento orienta quem vai cuidar da identidade visual definitiva,
personalização comercial, publicação e entrega final do site. O módulo de
agendamento (API, banco, modal e autogestão do cliente) está **implementado,
testado localmente (unitário + integração + navegador real) e homologado**
— nada foi publicado, nenhuma migration foi aplicada em ambiente remoto, e
nenhuma conta administrativa real existe.

## 1. O que você está recebendo

- `index.html` — os 3 botões "Agende seu horário" abrem o modal de
  agendamento; um link "Prefere falar pelo WhatsApp?" preserva contato
  direto; um novo link "Já tem uma reserva? Gerencie aqui" abre o mesmo
  modal em modo de autogestão (cancelar/reagendar). `css/style.css` e
  `js/main.js` continuam **inalterados**.
- `css/booking.css` — CSS isolado (`pb-booking__*`), variáveis próprias
  (`--pb-booking-*`), sem tocar na paleta global.
- `js/booking/*.js` — modal vanilla: `api.js`, `state.js`, `a11y.js`,
  `modal.js` (orquestra tanto o agendamento quanto a autogestão).
- `api/*.ts` — backend completo: endpoints públicos (incluindo
  `/api/appointments/lookup`, para a autogestão), administrativos, motor de
  disponibilidade, funções transacionais no banco, rate limiting.
- `supabase/migrations/*.sql` (13 arquivos) — modelo de banco completo,
  incluindo a correção crítica de concorrência da homologação (lock
  compartilhado entre reservas e qualquer alteração de disponibilidade).
- `supabase/seed/dev-seed.sql` — dados 100% fictícios.
- `test/` — **69 testes automatizados** (unitários + integração via HTTP
  real + autorização com contas locais reais), todos passando.
- `scripts/dev-server.mjs` — servidor local de teste. `scripts/create-local-admin.mjs`
  — cria admin de teste local. `scripts/check-viewports.mjs` — captura o
  site e o modal em 7 larguras de referência com Playwright, checando
  rolagem horizontal indevida.

## 2. O que você precisa decidir/validar antes de ir ao ar

Placeholders claramente marcados no código/banco — nenhum valor abaixo é definitivo:

- Número de WhatsApp oficial (placeholder `5500000000000`/`NULL`).
- Nomes reais dos profissionais (hoje: "Profissional Demonstração A/B").
- Horário de funcionamento, folgas e feriados reais (hoje: provisório).
- Preços e durações reais dos serviços.
- Janela de cancelamento (2h), antecedência mínima (30min), limite de
  agendamento futuro (30 dias) — em `booking_settings`.
- Fuso horário (hoje `America/Fortaleza`).
- Prazo de retenção de dados de cliente (LGPD — `docs/DATABASE.md`, seção 5).
- Regra de atribuição em "qualquer profissional disponível" (hoje: primeiro
  elegível por id, de forma determinística dentro da própria transação).

## 3. Instalar as dependências

```
npm install
```

`package-lock.json` já reflete as versões testadas. Produção:
`@supabase/supabase-js`, `luxon`, `zod` (linha `4.x` — a `3.x` tinha uma
vulnerabilidade alta sem correção). Desenvolvimento: `typescript`,
`@vercel/node`, `@types/node`, `@types/luxon`, `vitest`, `jsdom`,
`@playwright/test` (+ `npx playwright install chromium`, uma vez, para
`scripts/check-viewports.mjs`).

**Auditoria de dependências (`npm audit`, revisada na homologação):** 17
avisos restantes, **todos em dependências de desenvolvimento** (cadeia de
`vitest`/`@vercel/node`: `tinypool`, `vite`, `esbuild`, `tar`, etc.) — zero
em dependências de produção. `npm outdated` confirma que a correção de cada
um exige salto de versão MAJOR incompatível (ex. `vitest` 2→5, `typescript`
5→7, `@vercel/node` 3→38) — não aplicados por instrução explícita de nunca
usar `npm audit fix --force` nem promover versões incompatíveis sem
verificação dedicada. Risco de ferramental local (build/teste), não de
produção; reavalie ao planejar a próxima atualização de dependências.

## 4. Configurar o banco de dados local

Requer Docker Desktop em execução.

```
npx supabase start       # ou: npm run db:start
npx supabase db reset    # aplica as 13 migrations + o seed fictício
```

Copie a URL e a `service_role` key (saída de `supabase status`) para
`.env.local` (nunca commitado):

```
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_SERVICE_ROLE_KEY=<chave que "supabase status" mostrou>
```

Para parar: `npm run db:stop`.

**Nota de performance do ambiente local:** a primeira bateria de testes
logo após `supabase start`/`db reset` pode falhar por lentidão transitória
de inicialização dos containers — rodar `npm test` uma segunda vez resolve
(comportamento observado e documentado, não um defeito do produto).

## 5. Rodar e testar localmente

```
npm run build   # typecheck + compila api/*.ts
npm test        # 69 testes — unitários + integração contra o Postgres local real
npm run dev     # builda e sobe o site + API na porta 3000
node scripts/check-viewports.mjs   # captura 7 larguras de referência (requer o dev server rodando)
```

Se a porta 3000 já estiver em uso: `PORT=3800 node scripts/dev-server.mjs`
depois de `npm run build`.

**Validado nesta fase, de verdade, num navegador real (Chrome + Playwright/Chromium):**
fluxo completo de agendamento (6 etapas), tratamento de conflito de
horário, fechar por Escape/clique fora, devolução de foco; fluxo completo
de **autogestão** (consultar por código + token, reagendar, cancelar com
confirmação inline), incluindo o caminho de token inválido/expirado;
renderização em 7 larguras (320 a 1440px) sem rolagem horizontal do modal e
sem erros de console em nenhuma delas.

**Achado a corrigir por você (fora do escopo deste módulo):** com o site
original, em **1024px** especificamente, o cabeçalho (nav completo + botão
"Agende seu horário") não cabe na largura e gera rolagem horizontal — isso
é do layout de `css/style.css` já existente (entre o breakpoint mobile de
900px e a largura em que tudo cabe confortavelmente), não algo introduzido
por este módulo. O modal em si não tem nenhum problema de rolagem em
nenhuma largura testada.

## 6. Criar e revogar administradores

**Local (teste):** `node scripts/create-local-admin.mjs seu-email@teste.dev SuaSenha123!`

**Real:** runbook manual em `docs/SECURITY.md`, seção 3 (deliberadamente
manual, via SQL editor com a `service_role key` — nenhum usuário pode se
autoconceder acesso). Aplique antes o checklist de `docs/SECURITY.md`,
seção 2 (desabilitar cadastro público/anônimo).

## 7. Testar as operações administrativas localmente

```bash
node --input-type=module -e "
import { createClient } from '@supabase/supabase-js';
process.loadEnvFile('.env.local');
const c = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const { data } = await c.auth.signInWithPassword({ email: 'seu-email@teste.dev', password: 'SuaSenha123!' });
console.log(data.session.access_token);
"
curl http://localhost:3000/api/admin/appointments -H "Authorization: Bearer <token>"
```

Testado nesta fase com contas locais reais: admin autorizado (200),
usuário autenticado comum sem autorização (403), admin revogado (403),
anônimo (401), token inválido (401) — ver `docs/TESTING.md`.

## 8. Autogestão do cliente (cancelar/reagendar) — como funciona

O cliente recebe, na confirmação, um **código de referência** (ex.
`PB-4K9X2A`) e um **código de gestão** (o token, mostrado uma única vez).
Clicando em "Já tem uma reserva? Gerencie aqui", ele informa os dois no
próprio modal (sem conta, sem página separada) e pode ver os detalhes,
reagendar (mesmo serviço/profissional, novo horário) ou cancelar (com uma
confirmação inline antes de executar). Se perder o código de gestão, a
única forma de recuperar é pelo WhatsApp — por isso o link de contato
exclusivo por WhatsApp foi mantido independente do agendamento.

A validade do token acompanha o horário da própria reserva (ver
`docs/SECURITY.md`, seção 6) — não expira em minutos como antes de uma
correção feita nesta fase.

## 9. Como personalizar a identidade visual do modal

- CSS isolado (`pb-booking__*`), variáveis próprias em `css/booking.css`
  (`--pb-booking-cor-destaque`, etc.) — redefina-as para a paleta final,
  sem tocar na lógica.
- `css/style.css` não é alterado por este módulo.
- Nota técnica: botões com `hidden` dentro do modal dependem de
  `.pb-booking [hidden] { display: none !important; }` (bug real
  encontrado e corrigido: a classe `.botao` vencia a regra padrão do
  navegador para `[hidden]`).

## 10. Configurar serviços, profissionais e disponibilidade reais

Via endpoints administrativos (contratos em `docs/API.md`):
`POST/PATCH /api/admin/services`, `POST/PATCH /api/admin/barbers`,
`PATCH /api/admin/availability` (horário comercial),
`POST /api/admin/availability` com `kind: "barber_schedule"` ou
`"availability_block"` (bloqueia automaticamente se já houver reserva
confirmada no período, e agora de forma atômica — corrigido na
homologação).

## 11. Administração mínima — o que existe e o que falta

Existe hoje: API completa e protegida para consultar/filtrar agendamentos,
alterar status (com validação de transição reforçada no próprio banco),
cadastrar/editar/inativar serviços e profissionais, configurar horários e
bloqueios. **Não existe** nenhuma tela/dashboard visual para isso — a
equipe da barbearia, no dia a dia, **vai precisar de uma interface
administrativa própria** para usar essas rotas confortavelmente (hoje só
são acessíveis via chamadas HTTP diretas, como nos exemplos acima). Não
apresente esta API, sozinha, ao proprietário como se fosse pronta para uso
operacional — ela é a base para uma tela ser construída por cima, em uma
etapa separada a ser alinhada.

## 12. Como publicar (quando tudo estiver validado)

- Confirmar no painel da Vercel que `api/` é aceita sem configuração
  adicional (sem `vercel.json` conflitante no repositório, verificado).
- Criar um projeto Supabase real e aplicar as 13 migrations nele.
- Aplicar o checklist de segurança (seção 6) antes do primeiro admin real.
- Configurar as variáveis de ambiente de produção na Vercel — nunca no
  repositório.
- Revisar os valores provisórios da seção 2 com o cliente real.
- Publicação em si continua sendo sua responsabilidade — nada foi
  publicado nesta fase.

## 13. Limites deste trabalho (o que NÃO foi feito)

- Nenhuma interface administrativa visual (seção 11).
- Nenhuma conta administrativa real, nenhuma migration aplicada em
  ambiente remoto, nenhum deploy.
- Teste de carga real do rate limiting (testado funcionalmente, não sob
  volume de produção).
- Teste com leitor de tela real (acessibilidade verificada por teclado e
  estrutura semântica, não por leitor de tela específico).
