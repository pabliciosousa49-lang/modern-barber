/**
 * Ponto de entrada do JavaScript.
 * Mantenha aqui apenas a inicialização dos módulos e comportamentos gerais.
 */
document.addEventListener("DOMContentLoaded", () => {
  configurarMenuMobile();
  configurarAnoAtual();
  configurarAgendamento();
  configurarCarrosselDepoimentos();
  configurarCarrosselCortes();
  configurarAnimacoesDeRolagem();
});

/** Reúne os dados do cliente e prepara a solicitação para o WhatsApp. */
function configurarAgendamento() {
  const dialogo = document.querySelector("#modal-agendamento");
  const formulario = document.querySelector("#form-agendamento");
  const botoesAbrir = document.querySelectorAll("[data-abrir-agendamento]");
  const botaoFechar = dialogo?.querySelector(".agendamento__fechar");
  const aviso = document.querySelector("#aviso-agendamento");

  if (!dialogo || !formulario || !botoesAbrir.length) return;

  let ultimoAcionador;
  const campoData = formulario.elements.data;
  const agora = new Date();
  campoData.min = [agora.getFullYear(), String(agora.getMonth() + 1).padStart(2, "0"), String(agora.getDate()).padStart(2, "0")].join("-");

  botoesAbrir.forEach((botao) => {
    botao.addEventListener("click", (evento) => {
      evento.preventDefault();
      ultimoAcionador = botao;
      if (!dialogo.open) dialogo.showModal();
      formulario.elements.nome.focus();
    });
  });

  botaoFechar?.addEventListener("click", () => dialogo.close());
  dialogo.addEventListener("click", (evento) => {
    if (evento.target === dialogo) dialogo.close();
  });
  dialogo.addEventListener("close", () => ultimoAcionador?.focus());

  function atualizarResumo() {
    const dados = new FormData(formulario);
    const servicoSelecionado = formulario.querySelector('input[name="servico"]:checked');
    const nome = String(dados.get("nome") || "").trim();
    const data = String(dados.get("data") || "");

    document.querySelector("#resumo-nome").textContent = nome || "A definir";
    document.querySelector("#resumo-servico").textContent = servicoSelecionado
      ? `${servicoSelecionado.value} — ${new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(servicoSelecionado.dataset.preco))}`
      : "A definir";
    document.querySelector("#resumo-profissional").textContent = dados.get("profissional") || "Sem preferência";
    document.querySelector("#resumo-data").textContent = data
      ? new Intl.DateTimeFormat("pt-BR").format(new Date(`${data}T12:00:00`))
      : "A definir";
    document.querySelector("#resumo-horario").textContent = dados.get("horario") || "A definir";
  }

  formulario.addEventListener("input", atualizarResumo);
  formulario.addEventListener("change", atualizarResumo);

  formulario.addEventListener("submit", (evento) => {
    evento.preventDefault();
    atualizarResumo();

    const dados = new FormData(formulario);
    const numeroDestino = String(dialogo.dataset.whatsapp || "").replace(/\D/g, "");
    if (!numeroDestino || numeroDestino === "5500000000000") {
      aviso.textContent = "O formulário está pronto. Configure o número real do WhatsApp da barbearia no atributo data-whatsapp do formulário para ativar o envio.";
      aviso.classList.add("erro");
      return;
    }

    const servicoSelecionado = formulario.querySelector('input[name="servico"]:checked');
    const preco = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
      .format(Number(servicoSelecionado.dataset.preco));
    const observacoes = String(dados.get("observacoes") || "").trim();
    const mensagem = [
      "Olá! Gostaria de solicitar um agendamento:",
      "",
      `Nome: ${String(dados.get("nome")).trim()}`,
      `Meu WhatsApp: ${String(dados.get("telefone")).trim()}`,
      `Serviço: ${servicoSelecionado.value} (${preco})`,
      `Profissional: ${dados.get("profissional")}`,
      `Data desejada: ${new Intl.DateTimeFormat("pt-BR").format(new Date(`${dados.get("data")}T12:00:00`))}`,
      `Horário desejado: ${dados.get("horario")}`,
      ...(observacoes ? [`Observações: ${observacoes}`] : []),
      "",
      "Sei que o horário será confirmado pela barbearia."
    ].join("\n");

    const urlWhatsApp = `https://wa.me/${numeroDestino}?text=${encodeURIComponent(mensagem)}`;
    const novaAba = window.open(urlWhatsApp, "_blank");
    if (novaAba) novaAba.opener = null;
    else window.location.assign(urlWhatsApp);

    aviso.classList.remove("erro");
    dialogo.close();
  });
}

/** Controla a abertura e o fechamento da navegação em telas pequenas. */
function configurarMenuMobile() {
  const botaoMenu = document.querySelector("#botao-menu");
  const navegacao = document.querySelector("#navegacao-principal");

  if (!botaoMenu || !navegacao) return;

  botaoMenu.addEventListener("click", () => {
    const menuEstaAberto = navegacao.classList.toggle("aberta");
    botaoMenu.setAttribute("aria-expanded", String(menuEstaAberto));
    botaoMenu.setAttribute(
      "aria-label",
      menuEstaAberto ? "Fechar menu" : "Abrir menu"
    );
    document.body.classList.toggle("menu-aberto", menuEstaAberto);
  });

  navegacao.querySelectorAll("a").forEach((link) => {
    link.addEventListener("click", fecharMenu);
  });

  function fecharMenu() {
    navegacao.classList.remove("aberta");
    botaoMenu.setAttribute("aria-expanded", "false");
    botaoMenu.setAttribute("aria-label", "Abrir menu");
    document.body.classList.remove("menu-aberto");
  }
}

/** Atualiza automaticamente o ano exibido no rodapé. */
function configurarAnoAtual() {
  const elementoAno = document.querySelector("#ano-atual");
  if (elementoAno) elementoAno.textContent = new Date().getFullYear();
}

/** Permite percorrer os depoimentos com os controles laterais. */
function configurarCarrosselDepoimentos() {
  const lista = document.querySelector("#lista-depoimentos");
  const controles = document.querySelectorAll(".depoimentos__controle");

  if (!lista || !controles.length) return;

  controles.forEach((controle) => {
    controle.addEventListener("click", () => {
      if (controle.dataset.direcao === "proximo") {
        lista.append(lista.firstElementChild);
      } else {
        lista.prepend(lista.lastElementChild);
      }
    });
  });
}

/** Desloca o trilho de imagens pelos cartões visíveis. */
function configurarCarrosselCortes() {
  const trilho = document.querySelector("#trilho-cortes");
  const secao = document.querySelector("#cortes");
  const controles = document.querySelectorAll(".cortes__controle");

  if (!trilho || !secao || !controles.length) return;

  const movimentoReduzido = window.matchMedia("(prefers-reduced-motion: reduce)");
  let temporizador;
  let quadroDeZoomPendente = false;
  let secaoVisivel = false;

  function atualizarZoomDasImagens() {
    quadroDeZoomPendente = false;
    const centroDoTrilho = trilho.getBoundingClientRect().left + trilho.clientWidth / 2;
    const alcance = Math.max(trilho.clientWidth / 2, 1);

    trilho.querySelectorAll(".corte-card").forEach((cartao) => {
      const imagem = cartao.querySelector("img");
      if (!imagem) return;

      const centroDoCartao = cartao.getBoundingClientRect().left + cartao.offsetWidth / 2;
      const distancia = Math.min(Math.abs(centroDoCartao - centroDoTrilho) / alcance, 1);
      const escala = 1.06 - distancia * 0.06;
      imagem.style.setProperty("--zoom-rolagem", escala.toFixed(3));
    });
  }

  function agendarAtualizacaoDoZoom() {
    if (quadroDeZoomPendente) return;
    quadroDeZoomPendente = true;
    window.requestAnimationFrame(atualizarZoomDasImagens);
  }

  function mover(sentido) {
    const cartao = trilho.querySelector(".corte-card");
    if (!cartao) return;

    const estilos = window.getComputedStyle(trilho);
    const espacamento = parseFloat(estilos.gap) || 0;
    const distancia = cartao.getBoundingClientRect().width + espacamento;
    const fimDoTrilho = trilho.scrollWidth - trilho.clientWidth;

    const comportamento = movimentoReduzido.matches ? "auto" : "smooth";

    if (sentido > 0 && trilho.scrollLeft >= fimDoTrilho - 2) {
      trilho.scrollTo({ left: 0, behavior: comportamento });
    } else if (sentido < 0 && trilho.scrollLeft <= 2) {
      trilho.scrollTo({ left: fimDoTrilho, behavior: comportamento });
    } else {
      trilho.scrollBy({ left: distancia * sentido, behavior: comportamento });
    }
  }

  function pararAutomatico() {
    window.clearInterval(temporizador);
    temporizador = undefined;
  }

  function iniciarAutomatico() {
    if (temporizador || !secaoVisivel || document.hidden || movimentoReduzido.matches) return;
    temporizador = window.setInterval(() => mover(1), 2200);
  }

  controles.forEach((controle) => {
    controle.addEventListener("click", () => {
      mover(controle.dataset.direcao === "proximo" ? 1 : -1);
    });
  });

  trilho.addEventListener("scroll", agendarAtualizacaoDoZoom, { passive: true });
  window.addEventListener("resize", agendarAtualizacaoDoZoom);
  atualizarZoomDasImagens();

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pararAutomatico();
    else iniciarAutomatico();
  });

  movimentoReduzido.addEventListener("change", () => {
    if (movimentoReduzido.matches) pararAutomatico();
    else iniciarAutomatico();
  });

  const observador = new IntersectionObserver(([entrada]) => {
    secaoVisivel = entrada.isIntersecting;
    if (secaoVisivel) iniciarAutomatico();
    else pararAutomatico();
  }, { threshold: 0.15 });

  observador.observe(secao);
}

/** Revela elementos quando entram na área visível da tela. */
function configurarAnimacoesDeRolagem() {
  const elementos = document.querySelectorAll(
    ".sobre__texto, .sobre__imagem, .cabecalho-secao, .cartao-profissional, .cartao-servico, .cortes__trilho, .corte-card, .depoimentos__carrossel, .depoimento, .galeria__item, .contato__conteudo"
  );

  if (
    !("IntersectionObserver" in window) ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) return;

  elementos.forEach((elemento) => elemento.classList.add("animar-ao-rolar"));

  const observador = new IntersectionObserver(
    (entradas) => {
      entradas.forEach((entrada) => {
        entrada.target.classList.toggle("visivel", entrada.isIntersecting);
      });
    },
    { threshold: 0.12, rootMargin: "0px 0px -6% 0px" }
  );

  elementos.forEach((elemento) => observador.observe(elemento));
}
