import { apiAgendamento, ErroApi } from './api.js';
import { criarEstadoInicial, validarNome, validarWhatsapp, normalizarWhatsapp, gerarChaveIdempotencia } from './state.js';
import { prenderFoco, focarPrimeiroElemento } from './a11y.js';

const TOTAL_ETAPAS = 6;
const TITULOS_ETAPA = [
  'Escolha o serviço',
  'Escolha o profissional',
  'Escolha data e horário',
  'Seus dados',
  'Revisar e confirmar',
  'Reserva confirmada',
];

const formatadorPreco = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const formatadorDataHora = new Intl.DateTimeFormat('pt-BR', {
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const formatadorHora = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

export function configurarModalAgendamento() {
  const modal = document.querySelector('#pb-booking');
  if (!modal) return;

  const corpo = modal.querySelector('#pb-booking-corpo');
  const titulo = modal.querySelector('#pb-booking-titulo');
  const botaoVoltar = modal.querySelector('#pb-booking-voltar');
  const botaoAvancar = modal.querySelector('#pb-booking-avancar');
  const passos = Array.from(modal.querySelectorAll('.pb-booking__passo'));
  const progressoContainer = modal.querySelector('.pb-booking__progresso');

  let estado = criarEstadoInicial();
  let elementoAnterior = null;
  let liberarFoco = null;
  let avancarEmAndamento = false;

  function abrir(modo = 'agendar') {
    estado = criarEstadoInicial();
    estado.modo = modo;
    if (modo === 'gerenciar') estado.gEtapa = 'credenciais';
    elementoAnterior = document.activeElement;
    modal.hidden = false;
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    liberarFoco = prenderFoco(modal, { aoEscapar: fechar });
    renderizarEtapa();
    focarPrimeiroElemento(modal);
  }

  function fechar() {
    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    liberarFoco?.();
    liberarFoco = null;
    elementoAnterior?.focus?.();
  }

  function atualizarProgresso() {
    passos.forEach((passo, index) => {
      const numero = index + 1;
      passo.classList.toggle('pb-booking__passo--ativo', numero === estado.etapa);
      passo.classList.toggle('pb-booking__passo--concluido', numero < estado.etapa);
    });
  }

  function podeAvancar() {
    switch (estado.etapa) {
      case 1:
        return Boolean(estado.servicoSelecionado);
      case 2:
        return Boolean(estado.profissionalSelecionadoId);
      case 3:
        return Boolean(estado.horarioSelecionado);
      case 4:
        return !validarNome(estado.nomeCliente) && !validarWhatsapp(estado.whatsappCliente);
      default:
        return true;
    }
  }

  function atualizarRodape() {
    if (estado.modo === 'gerenciar') {
      atualizarRodapeGerenciar();
      return;
    }
    botaoAvancar.hidden = false;
    botaoVoltar.hidden = estado.etapa === 1 || estado.etapa === TOTAL_ETAPAS;
    botaoAvancar.disabled = estado.carregando || (estado.etapa < TOTAL_ETAPAS && !podeAvancar());
    botaoAvancar.textContent =
      estado.etapa === 5 ? 'Confirmar reserva' : estado.etapa === TOTAL_ETAPAS ? 'Fechar' : 'Avançar';
  }

  function mostrarCarregando() {
    corpo.innerHTML = '<p class="pb-booking__carregando">Carregando…</p>';
  }

  function mostrarErro(mensagem) {
    const alerta = document.createElement('div');
    alerta.className = 'pb-booking__alerta-erro';
    alerta.setAttribute('role', 'alert');
    alerta.textContent = mensagem;
    corpo.prepend(alerta);
  }

  async function renderizarEtapa() {
    if (estado.modo === 'gerenciar') {
      progressoContainer.hidden = true;
      await renderizarGerenciar();
      return;
    }
    progressoContainer.hidden = false;
    titulo.textContent = TITULOS_ETAPA[estado.etapa - 1];
    atualizarProgresso();
    // Atualiza o rodapé JÁ AQUI, antes de qualquer `await` abaixo — bug real
    // encontrado ao testar em viewports reais: sem isto, durante o
    // carregamento inicial (ex.: buscando serviços), os botões ficavam no
    // estado da renderização ANTERIOR por uma fração de segundo, e um
    // clique muito rápido em "Avançar" conseguia pular a etapa sem nenhuma
    // seleção válida.
    atualizarRodape();

    try {
      if (estado.etapa === 1) await renderizarEtapaServico();
      else if (estado.etapa === 2) await renderizarEtapaProfissional();
      else if (estado.etapa === 3) renderizarEtapaHorario();
      else if (estado.etapa === 4) renderizarEtapaCliente();
      else if (estado.etapa === 5) renderizarEtapaRevisao();
      else if (estado.etapa === 6) renderizarEtapaConfirmacao();
    } catch (erro) {
      corpo.innerHTML = '';
      mostrarErro(erro instanceof ErroApi ? erro.message : 'Não foi possível carregar esta etapa.');
    }

    atualizarRodape();
  }

  async function renderizarEtapaServico() {
    if (estado.servicos.length === 0) {
      estado.carregando = true;
      mostrarCarregando();
      estado.servicos = await apiAgendamento.listarServicos();
      estado.carregando = false;
    }

    if (estado.servicos.length === 0) {
      corpo.innerHTML = '<p class="pb-booking__vazio">Nenhum serviço disponível no momento.</p>';
      return;
    }

    corpo.innerHTML = `<div class="pb-booking__lista" role="listbox" aria-label="Serviços"></div>`;
    const lista = corpo.querySelector('.pb-booking__lista');

    estado.servicos.forEach((servico) => {
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.className = 'pb-booking__opcao';
      botao.setAttribute('role', 'option');
      botao.setAttribute('aria-pressed', String(estado.servicoSelecionado?.id === servico.id));
      botao.innerHTML = `
        <span class="pb-booking__opcao-nome">${escaparHtml(servico.name)}</span>
        <span class="pb-booking__opcao-detalhe">${formatadorPreco.format(servico.price_cents / 100)} · ${servico.duration_minutes} min</span>
      `;
      botao.addEventListener('click', () => {
        estado.servicoSelecionado = servico;
        estado.profissionalSelecionadoId = null;
        estado.profissionais = [];
        estado.horarioSelecionado = null;
        estado.horarios = [];
        renderizarEtapa();
      });
      lista.appendChild(botao);
    });
  }

  async function renderizarEtapaProfissional() {
    if (estado.profissionais.length === 0) {
      estado.carregando = true;
      mostrarCarregando();
      estado.profissionais = await apiAgendamento.listarProfissionais(estado.servicoSelecionado.id);
      estado.carregando = false;
    }

    corpo.innerHTML = `<div class="pb-booking__lista" role="listbox" aria-label="Profissionais"></div>`;
    const lista = corpo.querySelector('.pb-booking__lista');

    const opcaoQualquer = document.createElement('button');
    opcaoQualquer.type = 'button';
    opcaoQualquer.className = 'pb-booking__opcao';
    opcaoQualquer.setAttribute('role', 'option');
    opcaoQualquer.setAttribute('aria-pressed', String(estado.profissionalSelecionadoId === 'any'));
    opcaoQualquer.innerHTML = '<span class="pb-booking__opcao-nome">Qualquer profissional disponível</span>';
    opcaoQualquer.addEventListener('click', () => selecionarProfissional('any'));
    lista.appendChild(opcaoQualquer);

    estado.profissionais.forEach((profissional) => {
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.className = 'pb-booking__opcao';
      botao.setAttribute('role', 'option');
      botao.setAttribute('aria-pressed', String(estado.profissionalSelecionadoId === profissional.id));
      botao.innerHTML = `<span class="pb-booking__opcao-nome">${escaparHtml(profissional.display_name)}</span>`;
      botao.addEventListener('click', () => selecionarProfissional(profissional.id));
      lista.appendChild(botao);
    });
  }

  function selecionarProfissional(id) {
    estado.profissionalSelecionadoId = id;
    estado.horarioSelecionado = null;
    estado.horarios = [];
    renderizarEtapa();
  }

  function renderizarEtapaHorario() {
    const hoje = new Date().toISOString().slice(0, 10);
    corpo.innerHTML = `
      <label class="pb-booking__campo">
        <span class="pb-booking__rotulo">Data</span>
        <input type="date" class="pb-booking__input" id="pb-booking-data" min="${hoje}" value="${estado.data ?? ''}">
      </label>
      <div id="pb-booking-horarios"></div>
    `;

    const inputData = corpo.querySelector('#pb-booking-data');
    inputData.addEventListener('change', () => {
      estado.data = inputData.value;
      estado.horarioSelecionado = null;
      buscarHorarios();
    });

    if (estado.data) buscarHorarios();
  }

  async function buscarHorarios() {
    const container = corpo.querySelector('#pb-booking-horarios');
    if (!container) return;
    container.innerHTML = '<p class="pb-booking__carregando">Buscando horários…</p>';

    try {
      estado.horarios = await apiAgendamento.consultarDisponibilidade({
        servicoId: estado.servicoSelecionado.id,
        data: estado.data,
        profissionalId: estado.profissionalSelecionadoId === 'any' ? undefined : estado.profissionalSelecionadoId,
      });
    } catch (erro) {
      container.innerHTML = '';
      mostrarErro(erro instanceof ErroApi ? erro.message : 'Não foi possível buscar horários.');
      return;
    }

    if (estado.horarios.length === 0) {
      container.innerHTML = '<p class="pb-booking__vazio">Nenhum horário disponível nesta data.</p>';
      atualizarRodape();
      return;
    }

    container.innerHTML = '<div class="pb-booking__grade-horarios" role="listbox" aria-label="Horários"></div>';
    const grade = container.querySelector('.pb-booking__grade-horarios');

    estado.horarios.forEach((slot) => {
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.className = 'pb-booking__horario';
      botao.setAttribute('role', 'option');
      botao.setAttribute('aria-pressed', String(estado.horarioSelecionado?.startsAt === slot.startsAt));
      botao.textContent = formatadorHora.format(new Date(slot.startsAt));
      botao.addEventListener('click', () => {
        estado.horarioSelecionado = slot;
        renderizarEtapa();
      });
      grade.appendChild(botao);
    });

    atualizarRodape();
  }

  function renderizarEtapaCliente() {
    corpo.innerHTML = `
      <label class="pb-booking__campo">
        <span class="pb-booking__rotulo">Nome completo</span>
        <input type="text" class="pb-booking__input" id="pb-booking-nome" autocomplete="name" value="${escaparAtributo(estado.nomeCliente)}">
        <span class="pb-booking__erro-campo" id="pb-booking-erro-nome" role="alert"></span>
      </label>
      <label class="pb-booking__campo">
        <span class="pb-booking__rotulo">WhatsApp (com DDD)</span>
        <input type="tel" class="pb-booking__input" id="pb-booking-whatsapp" autocomplete="tel" placeholder="(85) 99999-9999" value="${escaparAtributo(estado.whatsappCliente)}">
        <span class="pb-booking__erro-campo" id="pb-booking-erro-whatsapp" role="alert"></span>
      </label>
    `;

    const inputNome = corpo.querySelector('#pb-booking-nome');
    const inputWhatsapp = corpo.querySelector('#pb-booking-whatsapp');

    inputNome.addEventListener('input', () => {
      estado.nomeCliente = inputNome.value;
      corpo.querySelector('#pb-booking-erro-nome').textContent = '';
      atualizarRodape();
    });
    inputNome.addEventListener('blur', () => {
      corpo.querySelector('#pb-booking-erro-nome').textContent = validarNome(estado.nomeCliente) ?? '';
    });

    inputWhatsapp.addEventListener('input', () => {
      estado.whatsappCliente = inputWhatsapp.value;
      corpo.querySelector('#pb-booking-erro-whatsapp').textContent = '';
      atualizarRodape();
    });
    inputWhatsapp.addEventListener('blur', () => {
      corpo.querySelector('#pb-booking-erro-whatsapp').textContent = validarWhatsapp(estado.whatsappCliente) ?? '';
    });
  }

  function renderizarEtapaRevisao() {
    const horario = estado.horarioSelecionado;
    const nomeProfissional =
      estado.profissionalSelecionadoId === 'any'
        ? 'Qualquer profissional disponível'
        : estado.profissionais.find((p) => p.id === estado.profissionalSelecionadoId)?.display_name ?? '—';

    corpo.innerHTML = `
      <dl class="pb-booking__resumo">
        <dt>Serviço</dt>
        <dd>${escaparHtml(estado.servicoSelecionado.name)} (${estado.servicoSelecionado.duration_minutes} min) — ${formatadorPreco.format(estado.servicoSelecionado.price_cents / 100)}</dd>
        <dt>Profissional</dt>
        <dd>${escaparHtml(nomeProfissional)}</dd>
        <dt>Data e horário</dt>
        <dd>${formatadorDataHora.format(new Date(horario.startsAt))}</dd>
        <dt>Nome</dt>
        <dd>${escaparHtml(estado.nomeCliente)}</dd>
        <dt>WhatsApp</dt>
        <dd>${escaparHtml(estado.whatsappCliente)}</dd>
      </dl>
      <p class="pb-booking__aviso-privacidade">
        Seus dados são usados somente para confirmar e gerenciar este agendamento.
      </p>
    `;
  }

  function renderizarEtapaConfirmacao() {
    const reserva = estado.resultadoReserva;
    if (!reserva) {
      corpo.innerHTML = '<p class="pb-booking__vazio">Não foi possível exibir a confirmação.</p>';
      return;
    }
    corpo.innerHTML = `
      <div class="pb-booking__confirmacao">
        <p class="pb-booking__confirmacao-icone" aria-hidden="true">✓</p>
        <p>Reserva confirmada para ${formatadorDataHora.format(new Date(reserva.appointment.starts_at))}.</p>
        <p class="pb-booking__referencia">${escaparHtml(reserva.appointment.reference_code)}</p>
        <p>Guarde este código. Para cancelar ou reagendar, entre em contato pelo WhatsApp informando este código.</p>
      </div>
    `;
  }

  async function confirmarReserva() {
    estado.carregando = true;
    estado.chaveIdempotencia = estado.chaveIdempotencia ?? gerarChaveIdempotencia();
    atualizarRodape();

    try {
      const resultado = await apiAgendamento.criarReserva({
        service_id: estado.servicoSelecionado.id,
        barber_id: estado.profissionalSelecionadoId,
        starts_at: estado.horarioSelecionado.startsAt,
        customer: {
          full_name: estado.nomeCliente.trim(),
          whatsapp_phone: normalizarWhatsapp(estado.whatsappCliente),
        },
        idempotency_key: estado.chaveIdempotencia,
      });

      estado.resultadoReserva = resultado;
      estado.etapa = 6;
    } catch (erro) {
      estado.carregando = false;
      if (erro instanceof ErroApi && erro.codigo === 'slot_unavailable') {
        // Requisito: nunca confiar na disponibilidade já exibida — ao
        // detectar conflito real na escrita, volta para a escolha de
        // horário e busca a disponibilidade atualizada.
        estado.etapa = 3;
        estado.horarioSelecionado = null;
        await renderizarEtapa();
        mostrarErro('Esse horário acabou de ser reservado por outra pessoa. Escolha outro, por favor.');
        return;
      }
      await renderizarEtapa();
      mostrarErro(erro instanceof ErroApi ? erro.message : 'Não foi possível concluir a reserva.');
      return;
    }

    estado.carregando = false;
    await renderizarEtapa();
  }

  async function avancar() {
    if (avancarEmAndamento) return; // proteção contra clique duplicado
    avancarEmAndamento = true;
    try {
      if (estado.modo === 'gerenciar') {
        await avancarGerenciar();
        return;
      }
      if (estado.etapa === TOTAL_ETAPAS) {
        fechar();
        return;
      }
      if (estado.etapa === 5) {
        await confirmarReserva();
        return;
      }
      estado.etapa += 1;
      await renderizarEtapa();
    } finally {
      avancarEmAndamento = false;
    }
  }

  function voltar() {
    if (estado.modo === 'gerenciar') {
      voltarGerenciar();
      return;
    }
    if (estado.etapa <= 1) return;
    estado.etapa -= 1;
    renderizarEtapa();
  }

  // ---------------------------------------------------------------------
  // Fluxo de autogestão do cliente (sem login): consultar por código de
  // referência + token de gestão, ver a reserva, cancelar ou reagendar.
  // Não é um conjunto linear de "etapas" como o agendamento — por isso usa
  // seu próprio controle de navegação em vez do índice numérico `etapa`.
  // ---------------------------------------------------------------------
  const TITULOS_GERENCIAR = {
    credenciais: 'Gerenciar reserva',
    detalhes: 'Sua reserva',
    reagendar_data: 'Escolher novo horário',
    concluido: 'Reserva atualizada',
  };

  async function renderizarGerenciar() {
    titulo.textContent = TITULOS_GERENCIAR[estado.gEtapa] ?? 'Gerenciar reserva';
    try {
      if (estado.gEtapa === 'credenciais') renderizarGCredenciais();
      else if (estado.gEtapa === 'detalhes') renderizarGDetalhes();
      else if (estado.gEtapa === 'reagendar_data') renderizarGReagendarData();
      else if (estado.gEtapa === 'concluido') renderizarGConcluido();
    } catch (erro) {
      corpo.innerHTML = '';
      mostrarErro(erro instanceof ErroApi ? erro.message : 'Não foi possível carregar.');
    }
    atualizarRodapeGerenciar();
  }

  function atualizarRodapeGerenciar() {
    if (estado.gEtapa === 'credenciais') {
      botaoVoltar.hidden = true;
      botaoAvancar.hidden = false;
      botaoAvancar.disabled = estado.gEnviando || !estado.gCodigo?.trim() || !estado.gToken?.trim();
      botaoAvancar.textContent = 'Consultar';
    } else if (estado.gEtapa === 'detalhes') {
      botaoVoltar.hidden = false;
      botaoAvancar.hidden = true; // ações próprias (cancelar/reagendar) ficam no corpo
    } else if (estado.gEtapa === 'reagendar_data') {
      botaoVoltar.hidden = false;
      botaoAvancar.hidden = false;
      botaoAvancar.disabled = estado.gEnviando || !estado.gHorarioSelecionado;
      botaoAvancar.textContent = 'Confirmar novo horário';
    } else if (estado.gEtapa === 'concluido') {
      botaoVoltar.hidden = true;
      botaoAvancar.hidden = false;
      botaoAvancar.disabled = false;
      botaoAvancar.textContent = 'Fechar';
    }
  }

  async function avancarGerenciar() {
    if (estado.gEtapa === 'credenciais') await consultarGReserva();
    else if (estado.gEtapa === 'reagendar_data') await confirmarGReagendamento();
    else if (estado.gEtapa === 'concluido') fechar();
  }

  function voltarGerenciar() {
    if (estado.gEtapa === 'detalhes') estado.gEtapa = 'credenciais';
    else if (estado.gEtapa === 'reagendar_data') estado.gEtapa = 'detalhes';
    renderizarGerenciar();
  }

  function renderizarGCredenciais() {
    corpo.innerHTML = `
      <p class="pb-booking__texto-ajuda">
        Informe o código de referência e o código de gestão que você recebeu na confirmação da reserva.
      </p>
      <label class="pb-booking__campo">
        <span class="pb-booking__rotulo">Código de referência</span>
        <input type="text" class="pb-booking__input" id="pb-booking-g-codigo" placeholder="PB-XXXXXX" autocomplete="off" value="${escaparAtributo(estado.gCodigo ?? '')}">
      </label>
      <label class="pb-booking__campo">
        <span class="pb-booking__rotulo">Código de gestão</span>
        <input type="text" class="pb-booking__input" id="pb-booking-g-token" autocomplete="off" value="${escaparAtributo(estado.gToken ?? '')}">
      </label>
      <p class="pb-booking__texto-ajuda">
        Perdeu o código de gestão? Entre em contato pelo WhatsApp informando o código de referência.
      </p>
    `;
    const inputCodigo = corpo.querySelector('#pb-booking-g-codigo');
    const inputToken = corpo.querySelector('#pb-booking-g-token');
    inputCodigo.addEventListener('input', () => {
      estado.gCodigo = inputCodigo.value;
      atualizarRodapeGerenciar();
    });
    inputToken.addEventListener('input', () => {
      estado.gToken = inputToken.value;
      atualizarRodapeGerenciar();
    });
  }

  async function consultarGReserva() {
    estado.gEnviando = true;
    atualizarRodapeGerenciar();
    try {
      const resultado = await apiAgendamento.consultarReserva({
        reference_code: estado.gCodigo.trim(),
        management_token: estado.gToken.trim(),
      });
      estado.gReserva = resultado.appointment;
      estado.gConfirmandoCancelamento = false;
      estado.gEtapa = 'detalhes';
    } catch (erro) {
      estado.gEnviando = false;
      await renderizarGerenciar();
      mostrarErro(erro instanceof ErroApi ? erro.message : 'Não foi possível consultar a reserva.');
      return;
    }
    estado.gEnviando = false;
    await renderizarGerenciar();
  }

  const ROTULO_STATUS = {
    confirmed: 'Confirmada',
    in_progress: 'Em andamento',
    completed: 'Concluída',
    cancelled: 'Cancelada',
    no_show: 'Não compareceu',
  };

  function renderizarGDetalhes() {
    const r = estado.gReserva;
    corpo.innerHTML = `
      <dl class="pb-booking__resumo">
        <dt>Código</dt><dd>${escaparHtml(r.reference_code)}</dd>
        <dt>Serviço</dt><dd>${escaparHtml(r.service_name)}</dd>
        <dt>Profissional</dt><dd>${escaparHtml(r.barber_name)}</dd>
        <dt>Data e horário</dt><dd>${formatadorDataHora.format(new Date(r.starts_at))}</dd>
        <dt>Status</dt><dd>${escaparHtml(ROTULO_STATUS[r.status] ?? r.status)}</dd>
      </dl>
    `;

    if (r.status !== 'confirmed') {
      corpo.insertAdjacentHTML(
        'beforeend',
        '<p class="pb-booking__vazio">Esta reserva não pode mais ser cancelada ou reagendada por aqui.</p>',
      );
      return;
    }

    if (estado.gConfirmandoCancelamento) {
      corpo.insertAdjacentHTML(
        'beforeend',
        '<p class="pb-booking__alerta-erro" role="alert">Tem certeza? Esta ação não pode ser desfeita.</p>',
      );
      const acoes = document.createElement('div');
      acoes.className = 'pb-booking__acoes-gerenciar';
      const botaoConfirmar = document.createElement('button');
      botaoConfirmar.type = 'button';
      botaoConfirmar.className = 'botao botao--destaque';
      botaoConfirmar.textContent = estado.gEnviando ? 'Cancelando…' : 'Sim, cancelar reserva';
      botaoConfirmar.disabled = estado.gEnviando;
      botaoConfirmar.addEventListener('click', executarGCancelamento);
      const botaoVoltarCancelar = document.createElement('button');
      botaoVoltarCancelar.type = 'button';
      botaoVoltarCancelar.className = 'botao botao--contorno';
      botaoVoltarCancelar.textContent = 'Voltar';
      botaoVoltarCancelar.addEventListener('click', () => {
        estado.gConfirmandoCancelamento = false;
        renderizarGerenciar();
      });
      acoes.append(botaoConfirmar, botaoVoltarCancelar);
      corpo.appendChild(acoes);
      return;
    }

    const acoes = document.createElement('div');
    acoes.className = 'pb-booking__acoes-gerenciar';
    const botaoReagendar = document.createElement('button');
    botaoReagendar.type = 'button';
    botaoReagendar.className = 'botao botao--destaque';
    botaoReagendar.textContent = 'Reagendar';
    botaoReagendar.addEventListener('click', () => {
      estado.gData = null;
      estado.gHorarios = [];
      estado.gHorarioSelecionado = null;
      estado.gEtapa = 'reagendar_data';
      renderizarGerenciar();
    });
    const botaoCancelar = document.createElement('button');
    botaoCancelar.type = 'button';
    botaoCancelar.className = 'botao botao--contorno';
    botaoCancelar.textContent = 'Cancelar reserva';
    botaoCancelar.addEventListener('click', () => {
      estado.gConfirmandoCancelamento = true;
      renderizarGerenciar();
    });
    acoes.append(botaoReagendar, botaoCancelar);
    corpo.appendChild(acoes);
  }

  async function executarGCancelamento() {
    estado.gEnviando = true;
    atualizarRodapeGerenciar();
    renderizarGDetalhes(); // reflete "Cancelando…" no botão
    try {
      await apiAgendamento.cancelarReserva({
        appointment_id: estado.gReserva.id,
        management_token: estado.gToken.trim(),
      });
      estado.gResultadoMensagem = 'Sua reserva foi cancelada.';
      estado.gEtapa = 'concluido';
    } catch (erro) {
      estado.gEnviando = false;
      estado.gConfirmandoCancelamento = false;
      await renderizarGerenciar();
      mostrarErro(erro instanceof ErroApi ? erro.message : 'Não foi possível cancelar a reserva.');
      return;
    }
    estado.gEnviando = false;
    await renderizarGerenciar();
  }

  function renderizarGReagendarData() {
    const hoje = new Date().toISOString().slice(0, 10);
    corpo.innerHTML = `
      <label class="pb-booking__campo">
        <span class="pb-booking__rotulo">Nova data</span>
        <input type="date" class="pb-booking__input" id="pb-booking-g-data" min="${hoje}" value="${estado.gData ?? ''}">
      </label>
      <div id="pb-booking-g-horarios"></div>
    `;
    const inputData = corpo.querySelector('#pb-booking-g-data');
    inputData.addEventListener('change', () => {
      estado.gData = inputData.value;
      estado.gHorarioSelecionado = null;
      buscarGHorarios();
    });
    if (estado.gData) buscarGHorarios();
  }

  async function buscarGHorarios() {
    const container = corpo.querySelector('#pb-booking-g-horarios');
    if (!container) return;
    container.innerHTML = '<p class="pb-booking__carregando">Buscando horários…</p>';
    try {
      estado.gHorarios = await apiAgendamento.consultarDisponibilidade({
        servicoId: estado.gReserva.service_id,
        data: estado.gData,
        profissionalId: estado.gReserva.barber_id,
      });
    } catch (erro) {
      container.innerHTML = '';
      mostrarErro(erro instanceof ErroApi ? erro.message : 'Não foi possível buscar horários.');
      return;
    }

    if (estado.gHorarios.length === 0) {
      container.innerHTML = '<p class="pb-booking__vazio">Nenhum horário disponível nesta data.</p>';
      atualizarRodapeGerenciar();
      return;
    }

    container.innerHTML = '<div class="pb-booking__grade-horarios" role="listbox" aria-label="Horários"></div>';
    const grade = container.querySelector('.pb-booking__grade-horarios');
    estado.gHorarios.forEach((slot) => {
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.className = 'pb-booking__horario';
      botao.setAttribute('role', 'option');
      botao.setAttribute('aria-pressed', String(estado.gHorarioSelecionado?.startsAt === slot.startsAt));
      botao.textContent = formatadorHora.format(new Date(slot.startsAt));
      botao.addEventListener('click', () => {
        estado.gHorarioSelecionado = slot;
        renderizarGerenciar();
      });
      grade.appendChild(botao);
    });
    atualizarRodapeGerenciar();
  }

  async function confirmarGReagendamento() {
    estado.gEnviando = true;
    atualizarRodapeGerenciar();
    try {
      await apiAgendamento.reagendarReserva({
        appointment_id: estado.gReserva.id,
        management_token: estado.gToken.trim(),
        new_starts_at: estado.gHorarioSelecionado.startsAt,
      });
      estado.gResultadoMensagem = 'Sua reserva foi reagendada.';
      estado.gEtapa = 'concluido';
    } catch (erro) {
      estado.gEnviando = false;
      if (erro instanceof ErroApi && erro.codigo === 'slot_unavailable') {
        estado.gHorarioSelecionado = null;
        await renderizarGerenciar();
        mostrarErro('Esse horário acabou de ficar indisponível. Escolha outro, por favor.');
        return;
      }
      await renderizarGerenciar();
      mostrarErro(erro instanceof ErroApi ? erro.message : 'Não foi possível reagendar.');
      return;
    }
    estado.gEnviando = false;
    await renderizarGerenciar();
  }

  function renderizarGConcluido() {
    corpo.innerHTML = `
      <div class="pb-booking__confirmacao">
        <p class="pb-booking__confirmacao-icone" aria-hidden="true">✓</p>
        <p>${escaparHtml(estado.gResultadoMensagem ?? 'Reserva atualizada.')}</p>
      </div>
    `;
  }

  botaoAvancar.addEventListener('click', avancar);
  botaoVoltar.addEventListener('click', voltar);
  modal.querySelectorAll('[data-pb-fechar]').forEach((el) => el.addEventListener('click', fechar));

  document.querySelectorAll('[data-pb-abrir-agendamento]').forEach((gatilho) => {
    gatilho.addEventListener('click', (evento) => {
      evento.preventDefault();
      abrir('agendar');
    });
  });

  document.querySelectorAll('[data-pb-gerenciar-reserva]').forEach((gatilho) => {
    gatilho.addEventListener('click', (evento) => {
      evento.preventDefault();
      abrir('gerenciar');
    });
  });
}

function escaparHtml(texto) {
  const div = document.createElement('div');
  div.textContent = texto ?? '';
  return div.innerHTML;
}

function escaparAtributo(texto) {
  return (texto ?? '').replace(/"/g, '&quot;');
}

document.addEventListener('DOMContentLoaded', configurarModalAgendamento);
