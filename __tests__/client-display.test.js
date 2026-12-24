/**
 * displayClientName: fallback de exibição para contatos WhatsApp sem nome real
 * (placeholders como ".", emojis, ou o telefone no campo de nome).
 */

import { displayClientName, isPlaceholderName, isPhoneLikeName } from '../lib/clientDisplay';

const fmt = (p) => `(${p.slice(0, 2)}) ${p.slice(2)}`;

describe('isPlaceholderName', () => {
  test.each(['.', '..', '...', '🦉', '🦉🍀', '••', '~', '-', '', null, undefined])(
    'placeholder: %p', (v) => expect(isPlaceholderName(v)).toBe(true)
  );

  test.each(['Maria', 'João S', 'E.M.', 'AB', '9 de julho'])(
    'nome real: %p', (v) => expect(isPlaceholderName(v)).toBe(false)
  );
});

describe('isPhoneLikeName', () => {
  test.each(['38991210402', '+55 38 99121-0402', '(38)99912-0402'])(
    'telefone: %p', (v) => expect(isPhoneLikeName(v)).toBe(true)
  );

  test.each(['Maria Silva', 'Dr. João', '.', 'A'])(
    'não-telefone: %p', (v) => expect(isPhoneLikeName(v)).toBe(false)
  );
});

describe('displayClientName', () => {
  test('nome real retorna como está', () => {
    expect(displayClientName({ client_name: 'Maria Silva', client_phone: '38991210402' }))
      .toBe('Maria Silva');
  });

  test('firstName aplica função de primeiro nome', () => {
    expect(displayClientName(
      { client_name: 'Dr. João Souza' },
      { firstName: (n) => n.split(/\s+/)[1] }
    )).toBe('João');
  });

  test('placeholder cai para "Sem nome · telefone"', () => {
    expect(displayClientName(
      { client_name: '🦉🍀', client_phone: '38991210402' },
      { formatPhone: fmt }
    )).toBe('Sem nome · (38) 991210402');
  });

  test('telefone-como-nome cai para "Sem nome · telefone" do campo phone', () => {
    expect(displayClientName(
      { client_name: '38991210402', client_phone: '38991210402' },
      { formatPhone: fmt }
    )).toBe('Sem nome · (38) 991210402');
  });

  test('sem nome e sem telefone retorna "Sem nome"', () => {
    expect(displayClientName({ client_name: '.', client_phone: '' })).toBe('Sem nome');
    expect(displayClientName({})).toBe('Sem nome');
  });
});
