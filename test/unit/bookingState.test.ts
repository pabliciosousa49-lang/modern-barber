// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import {
  validarNome,
  validarWhatsapp,
  normalizarWhatsapp,
  gerarChaveIdempotencia,
  criarEstadoInicial,
} from '../../js/booking/state.js';

describe('validarNome', () => {
  it('rejeita nome muito curto', () => {
    expect(validarNome('A')).toMatch(/nome/i);
  });
  it('aceita nome válido', () => {
    expect(validarNome('Maria Silva')).toBeNull();
  });
  it('rejeita nome absurdamente longo', () => {
    expect(validarNome('A'.repeat(200))).toMatch(/longo/i);
  });
});

describe('normalizarWhatsapp / validarWhatsapp', () => {
  it('normaliza um número local (sem código do país) para E.164 com +55', () => {
    expect(normalizarWhatsapp('(85) 99999-9999')).toBe('+5585999999999');
  });
  it('não duplica o código do país se já informado', () => {
    expect(normalizarWhatsapp('+5585999999999')).toBe('+5585999999999');
  });
  it('valida um telefone corretamente normalizado', () => {
    expect(validarWhatsapp('85999999999')).toBeNull();
  });
  it('rejeita um telefone vazio ou só com letras', () => {
    expect(validarWhatsapp('abc')).toMatch(/válido/i);
  });
});

describe('gerarChaveIdempotencia', () => {
  it('gera chaves diferentes em cada chamada', () => {
    const a = gerarChaveIdempotencia();
    const b = gerarChaveIdempotencia();
    expect(a).not.toBe(b);
    expect(typeof a).toBe('string');
    expect(a.length).toBeGreaterThan(8);
  });
});

describe('criarEstadoInicial', () => {
  it('começa na etapa 1 sem nenhuma seleção prévia', () => {
    const estado = criarEstadoInicial();
    expect(estado.etapa).toBe(1);
    expect(estado.servicoSelecionado).toBeNull();
    expect(estado.profissionalSelecionadoId).toBeNull();
    expect(estado.horarioSelecionado).toBeNull();
  });
});
