/**
 * Ponto de entrada do JavaScript.
 * Mantenha aqui apenas a inicialização dos módulos e comportamentos gerais.
 */
document.addEventListener("DOMContentLoaded", () => {
  configurarMenuMobile();
  configurarAnoAtual();
  configurarCarrosselDepoimentos();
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

/** Revela elementos quando entram na área visível da tela. */
function configurarAnimacoesDeRolagem() {
  const elementos = document.querySelectorAll(
    ".sobre__texto, .sobre__imagem, .cabecalho-secao, .cartao-servico, .depoimento, .galeria__item, .contato__conteudo"
  );

  if (!("IntersectionObserver" in window)) {
    elementos.forEach((elemento) => elemento.classList.add("visivel"));
    return;
  }

  elementos.forEach((elemento) => elemento.classList.add("animar-ao-rolar"));

  const observador = new IntersectionObserver(
    (entradas, observer) => {
      entradas.forEach((entrada) => {
        if (!entrada.isIntersecting) return;
        entrada.target.classList.add("visivel");
        observer.unobserve(entrada.target);
      });
    },
    { threshold: 0.15 }
  );

  elementos.forEach((elemento) => observador.observe(elemento));
}
