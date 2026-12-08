/** Utilitários de acessibilidade do modal: foco preso, Escape, devolução de foco. */

const SELETOR_FOCAVEL =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function elementosFocaveis(container) {
  return Array.from(container.querySelectorAll(SELETOR_FOCAVEL)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

/**
 * Prende o foco dentro de `container` enquanto `ativo()` for verdadeiro.
 * Retorna uma função de limpeza que remove os listeners.
 */
export function prenderFoco(container, { aoEscapar } = {}) {
  function aoApertarTecla(evento) {
    if (evento.key === 'Escape') {
      evento.preventDefault();
      aoEscapar?.();
      return;
    }

    if (evento.key !== 'Tab') return;

    const focaveis = elementosFocaveis(container);
    if (focaveis.length === 0) return;

    const primeiro = focaveis[0];
    const ultimo = focaveis[focaveis.length - 1];

    if (evento.shiftKey && document.activeElement === primeiro) {
      evento.preventDefault();
      ultimo.focus();
    } else if (!evento.shiftKey && document.activeElement === ultimo) {
      evento.preventDefault();
      primeiro.focus();
    }
  }

  container.addEventListener('keydown', aoApertarTecla);
  return () => container.removeEventListener('keydown', aoApertarTecla);
}

export function focarPrimeiroElemento(container) {
  const [primeiro] = elementosFocaveis(container);
  primeiro?.focus();
}
