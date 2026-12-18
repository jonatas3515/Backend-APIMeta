import {
  getGreeting,
  detectThanks,
  detectGreeting,
  getThanksReply,
  correctCommonMistakes
} from '../lib/bot-responses';

describe('bot-responses', () => {
  test('detecta agradecimento', () => {
    expect(detectThanks('Obrigada pela ajuda')).toBe(true);
    expect(detectThanks('obg')).toBe(true);
    expect(detectThanks('Vou verificar isso')).toBe(false);
  });

  test('detecta saudação', () => {
    expect(detectGreeting('Bom dia')).toBe(true);
    expect(detectGreeting('Oi, tudo bem?')).toBe(true);
    expect(detectGreeting('Quero processar')).toBe(false);
  });

  test('getGreeting retorna cumprimento conforme hora', () => {
    const greeting = getGreeting();
    expect(['Bom dia', 'Boa tarde', 'Boa noite']).toContain(greeting);
  });

  test('getGreeting usa o fuso America/Sao_Paulo, não o fuso do servidor', () => {
    jest.useFakeTimers();
    try {
      // Incidente real: 19:47 UTC = 16:47 em Itamaraju/BA — saudava "Boa noite"
      jest.setSystemTime(new Date('2026-12-18T19:47:00.000Z'));
      expect(getGreeting()).toBe('Boa tarde');
      // 20:35 UTC = 17:35 em SP — ainda tarde
      jest.setSystemTime(new Date('2026-12-18T20:35:00.000Z'));
      expect(getGreeting()).toBe('Boa tarde');
      // 14:00 UTC = 11:00 em SP
      jest.setSystemTime(new Date('2026-12-18T14:00:00.000Z'));
      expect(getGreeting()).toBe('Bom dia');
      // 22:00 UTC = 19:00 em SP
      jest.setSystemTime(new Date('2026-12-18T22:00:00.000Z'));
      expect(getGreeting()).toBe('Boa noite');
    } finally {
      jest.useRealTimers();
    }
  });

  test('getThanksReply retorna resposta de agradecimento', () => {
    const reply = getThanksReply();
    expect(reply).toMatch(/De nada|Por nada|Imagina|ajudar|à disposição|Conte conosco/);
  });

  test('correctCommonMistakes corrige "Entendi" após agradecimento', () => {
    const result = correctCommonMistakes('Obrigada', 'Entendi.');
    expect(result).toMatch(/De nada|Por nada|Imagina|ajudar|à disposição|Conte conosco/);
  });

  test('correctCommonMistakes mantém resposta quando não é agradecimento', () => {
    const result = correctCommonMistakes('Qual o prazo?', 'O prazo é de 30 dias.');
    expect(result).toBe('O prazo é de 30 dias.');
  });
});
