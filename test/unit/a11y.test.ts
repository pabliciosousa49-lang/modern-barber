// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { elementosFocaveis, prenderFoco, focarPrimeiroElemento } from '../../js/booking/a11y.js';

// JSDOM não calcula layout real: offsetParent é sempre null para todo
// elemento, mesmo visível (limitação conhecida do ambiente de teste, não do
// código real). a11y.js usa offsetParent para distinguir elemento oculto de
// visível num NAVEGADOR real — aqui, simulamos "visível" via parentElement
// para poder testar a lógica de foco sem depender de layout real.
Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
  get() {
    return this.parentElement;
  },
  configurable: true,
});

function montarContainer(): HTMLElement {
  document.body.innerHTML = `
    <div id="container">
      <button id="btn-1">Um</button>
      <input id="input-1" type="text">
      <button id="btn-2">Dois</button>
    </div>
  `;
  return document.getElementById('container')!;
}

describe('elementosFocaveis', () => {
  beforeEach(() => montarContainer());

  it('lista todos os elementos focáveis visíveis do container', () => {
    const container = document.getElementById('container')!;
    const focaveis = elementosFocaveis(container);
    expect(focaveis.map((el) => el.id)).toEqual(['btn-1', 'input-1', 'btn-2']);
  });
});

describe('focarPrimeiroElemento', () => {
  beforeEach(() => montarContainer());

  it('move o foco para o primeiro elemento focável', () => {
    const container = document.getElementById('container')!;
    focarPrimeiroElemento(container);
    expect(document.activeElement?.id).toBe('btn-1');
  });
});

describe('prenderFoco', () => {
  beforeEach(() => montarContainer());

  it('chama aoEscapar ao pressionar Escape', () => {
    const container = document.getElementById('container')!;
    let escapou = false;
    const liberar = prenderFoco(container, { aoEscapar: () => (escapou = true) });

    container.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(escapou).toBe(true);
    liberar();
  });

  it('Tab a partir do último elemento volta para o primeiro (foco preso)', () => {
    const container = document.getElementById('container')!;
    const ultimo = document.getElementById('btn-2')!;
    ultimo.focus();

    const liberar = prenderFoco(container);
    const evento = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    container.dispatchEvent(evento);

    expect(document.activeElement?.id).toBe('btn-1');
    liberar();
  });

  it('Shift+Tab a partir do primeiro elemento vai para o último (foco preso)', () => {
    const container = document.getElementById('container')!;
    const primeiro = document.getElementById('btn-1')!;
    primeiro.focus();

    const liberar = prenderFoco(container);
    const evento = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    container.dispatchEvent(evento);

    expect(document.activeElement?.id).toBe('btn-2');
    liberar();
  });
});
