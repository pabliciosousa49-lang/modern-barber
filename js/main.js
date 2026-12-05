/**
 * Ponto de entrada do JavaScript.
 * Mantenha aqui apenas a inicialização dos módulos e comportamentos gerais.
 */
document.addEventListener("DOMContentLoaded", () => {
  configurarMenuMobile();
  configurarAnoAtual();
  configurarBarberPole();
  configurarCarrosselDepoimentos();
  configurarCarrosselCortes();
  configurarAnimacoesDeRolagem();
});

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

/** Sincroniza o barber pole com a rolagem e permite usá-lo para navegar. */
function configurarBarberPole() {
  const barra = document.querySelector("#barber-pole");
  const trilho = document.querySelector("#trilho-barber-pole");
  const indicador = document.querySelector("#indicador-barber-pole");

  if (!barra || !trilho || !indicador) return;

  let quadroPendente = false;
  let arrastando = false;

  function limiteDaPagina() {
    return Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  }

  function atualizarIndicador() {
    quadroPendente = false;
    const limite = limiteDaPagina();
    const progresso = limite ? Math.min(window.scrollY / limite, 1) : 0;
    const posicaoMaxima = Math.max(0, trilho.clientHeight - indicador.offsetHeight);

    indicador.style.top = `${progresso * posicaoMaxima}px`;
    barra.setAttribute("aria-valuenow", String(Math.round(progresso * 100)));
    barra.setAttribute("aria-valuetext", `${Math.round(progresso * 100)}% da página`);
  }

  function agendarAtualizacao() {
    if (quadroPendente) return;
    quadroPendente = true;
    window.requestAnimationFrame(atualizarIndicador);
  }

  function navegarAte(clientY, instantaneo = false) {
    const retangulo = trilho.getBoundingClientRect();
    const progresso = Math.max(0, Math.min((clientY - retangulo.top) / retangulo.height, 1));
    const destino = progresso * limiteDaPagina();

    if (instantaneo) {
      document.documentElement.scrollTop = destino;
      document.body.scrollTop = destino;
    } else {
      const reduzirMovimento = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: destino, behavior: reduzirMovimento ? "auto" : "smooth" });
    }

    atualizarIndicador();
  }

  barra.addEventListener("pointerdown", (evento) => {
    evento.preventDefault();
    arrastando = true;
    barra.setPointerCapture(evento.pointerId);
    navegarAte(evento.clientY, true);
  });

  barra.addEventListener("pointermove", (evento) => {
    if (arrastando) navegarAte(evento.clientY, true);
  });

  barra.addEventListener("pointerup", () => { arrastando = false; });
  barra.addEventListener("pointercancel", () => { arrastando = false; });

  barra.addEventListener("keydown", (evento) => {
    const passo = Math.max(window.innerHeight * 0.08, 80);
    let destino;

    switch (evento.key) {
      case "ArrowUp": destino = window.scrollY - passo; break;
      case "ArrowDown": destino = window.scrollY + passo; break;
      case "PageUp": destino = window.scrollY - window.innerHeight * 0.75; break;
      case "PageDown": destino = window.scrollY + window.innerHeight * 0.75; break;
      case "Home": destino = 0; break;
      case "End": destino = limiteDaPagina(); break;
      default: return;
    }

    evento.preventDefault();
    const reduzirMovimento = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: destino, behavior: reduzirMovimento ? "auto" : "smooth" });
  });

  window.addEventListener("scroll", agendarAtualizacao, { passive: true });
  window.addEventListener("resize", agendarAtualizacao);
  window.addEventListener("load", agendarAtualizacao, { once: true });

  if ("ResizeObserver" in window) {
    new ResizeObserver(agendarAtualizacao).observe(document.querySelector("#conteudo-principal"));
  }

  atualizarIndicador();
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
