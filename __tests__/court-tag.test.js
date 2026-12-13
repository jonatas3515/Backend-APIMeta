import { normalizeCourtLabel, getCourtTagClass } from '../lib/courtTag';

describe('courtTag — padronização global de tribunais', () => {
  describe('normalizeCourtLabel', () => {
    test('Projudi sempre com inicial maiúscula', () => {
      expect(normalizeCourtLabel('PROJUDI')).toBe('Projudi');
      expect(normalizeCourtLabel('projudi')).toBe('Projudi');
      expect(normalizeCourtLabel('Projudi TJBA')).toBe('Projudi TJBA');
      expect(normalizeCourtLabel('PROJUDI-TJBA')).toBe('Projudi-TJBA');
    });
    test('preserva códigos de tribunal', () => {
      expect(normalizeCourtLabel('TJBA')).toBe('TJBA');
      expect(normalizeCourtLabel('trf1')).toBe('trf1');
    });
    test('vazio/null retorna vazio', () => {
      expect(normalizeCourtLabel('')).toBe('');
      expect(normalizeCourtLabel(null)).toBe('');
      expect(normalizeCourtLabel(undefined)).toBe('');
    });
  });

  describe('getCourtTagClass', () => {
    test('TJ* e TRF* usam variante azul-marinho sobre branco', () => {
      for (const v of ['TJBA', 'tjes', 'TJMG', 'TRF', 'trf1', 'TRF5', 'TJSP']) {
        expect(getCourtTagClass(v)).toContain('nc-court-tag-tj');
      }
    });
    test('TRT*/TST usam variante verde-claro', () => {
      for (const v of ['TRT', 'TRT5', 'trt9', 'TST']) {
        expect(getCourtTagClass(v)).toContain('nc-court-tag-trt');
      }
    });
    test('Projudi usa variante vermelho-claro (inclusive com sufixo)', () => {
      for (const v of ['Projudi', 'PROJUDI TJBA', 'projudi-tjes']) {
        expect(getCourtTagClass(v)).toContain('nc-court-tag-projudi');
      }
    });
    test('outros valores ficam neutros', () => {
      expect(getCourtTagClass('STJ')).toContain('nc-court-tag-neutral');
      expect(getCourtTagClass('')).toContain('nc-court-tag-neutral');
      expect(getCourtTagClass('CNJ')).toContain('nc-court-tag-neutral');
    });
    test('precedência: Projudi vence mesmo contendo TJ', () => {
      expect(getCourtTagClass('Projudi TJBA')).toContain('nc-court-tag-projudi');
    });
  });
});
