import {
  computeDeadline,
  isRecessoForense,
  isNationalHoliday,
  isBusinessDay,
  holidaysForYear,
  normalizeDeadlineDayType,
  parseDateOnly
} from '../lib/legalDeadlineCalendar';
import { sanitizeDecisionExtraction } from '../lib/decisionTaskPolicy';

describe('legalDeadlineCalendar — Recesso Forense (art. 220 CPC)', () => {
  test('20/12 a 20/01 são recesso; dias vizinhos não são', () => {
    expect(isRecessoForense(parseDateOnly('2026-12-19'))).toBe(false);
    expect(isRecessoForense(parseDateOnly('2026-12-20'))).toBe(true);
    expect(isRecessoForense(parseDateOnly('2026-12-31'))).toBe(true);
    expect(isRecessoForense(parseDateOnly('2027-01-01'))).toBe(true);
    expect(isRecessoForense(parseDateOnly('2027-01-20'))).toBe(true);
    expect(isRecessoForense(parseDateOnly('2027-01-21'))).toBe(false);
  });

  test('prazo de 15 dias úteis de 15/12 pula o recesso e retoma em 21/01', () => {
    // 16,17,18/12 = 3 dias úteis; recesso 20/12-20/01; retomada 21/01.
    expect(computeDeadline('2026-12-15', 15, 'úteis')).toBe('2027-02-05');
  });

  test('ato publicado dentro do recesso só começa a correr em 21/01', () => {
    // effectiveStart = 21/01/2027 (qui); 5 úteis: 22,25,26,27,28/01.
    expect(computeDeadline('2027-01-05', 5, 'úteis')).toBe('2027-01-28');
  });
});

describe('legalDeadlineCalendar — feriados nacionais', () => {
  test('Tiradentes 21/04 (dia útil) não conta em prazo de dias úteis', () => {
    // Sex 17/04/2026 + 2 úteis: seg 20 (1), ter 21 = feriado, qua 22 (2).
    expect(computeDeadline('2026-04-17', 2, 'úteis')).toBe('2026-04-22');
    expect(isNationalHoliday(parseDateOnly('2026-04-21'))).toBe(true);
  });

  test('Independência 07/09 (segunda-feira) não conta', () => {
    // Sex 04/09/2026 + 1 útil -> sáb/dom + seg feriado -> ter 08/09.
    expect(computeDeadline('2026-09-04', 1, 'úteis')).toBe('2026-09-08');
  });

  test('Sexta-feira Santa calculada por ano (Páscoa -2) não conta', () => {
    // Páscoa 2026 = 05/04 -> Sexta-feira Santa = 03/04.
    expect(computeDeadline('2026-04-02', 1, 'úteis')).toBe('2026-04-06');
    // Páscoa 2027 = 28/03 -> Sexta-feira Santa = 26/03.
    expect(computeDeadline('2027-03-25', 1, 'úteis')).toBe('2027-03-29');
    expect(isNationalHoliday(parseDateOnly('2027-03-26'))).toBe(true);
  });

  test('Carnaval (segunda e terça) e Corpus Christi não contam', () => {
    // Sex 13/02/2026 + 1 útil -> fds + Carnaval 16-17/02 -> qua 18/02.
    expect(computeDeadline('2026-02-13', 1, 'úteis')).toBe('2026-02-18');
    // Corpus Christi 2026 = 04/06 (qui): qua 03/06 + 1 útil -> sex 05/06.
    expect(computeDeadline('2026-06-03', 1, 'úteis')).toBe('2026-06-05');
    const h2026 = holidaysForYear(2026);
    expect(h2026.has('2026-02-16')).toBe(true); // Carnaval seg
    expect(h2026.has('2026-02-17')).toBe(true); // Carnaval ter
    expect(h2026.has('2026-06-04')).toBe(true); // Corpus Christi
  });

  test('feriado nacional em fim de semana não é "dia útil perdido" extra', () => {
    // 01/01/2027 = sexta (conta como feriado), mas 15/11/2026 = domingo
    // (fim de semana já excluído por si).
    expect(isNationalHoliday(parseDateOnly('2026-11-15'))).toBe(false);
    expect(isBusinessDay(parseDateOnly('2026-11-15'))).toBe(false);
  });
});

describe('legalDeadlineCalendar — dias corridos (art. 224 §3º)', () => {
  test('prazo corrido terminando em feriado+recesso prorroga para o 1º dia útil', () => {
    // Qui 10/12/2026 + 15 corridos = 25/12 (Natal + recesso) -> 21/01/2027.
    expect(computeDeadline('2026-12-10', 15, 'corridos')).toBe('2027-01-21');
  });

  test('prazo corrido terminando em fim de semana vai para segunda', () => {
    // Ter 10/11/2026 + 4 corridos = sáb 14/11 -> dom 15 (feriado) -> seg 16/11.
    expect(computeDeadline('2026-11-10', 4, 'corridos')).toBe('2026-11-16');
  });

  test('prazo corrido com vencimento em dia útil não prorroga', () => {
    // Qua 04/11/2026 + 15 corridos = qui 19/11/2026 (útil; 20/11 é feriado mas não é o vencimento).
    expect(computeDeadline('2026-11-04', 15, 'corridos')).toBe('2026-11-19');
  });

  test('ato publicado no recesso com prazo corrido começa em 21/01', () => {
    // Ato em 05/01/2027 (recesso) + 10 corridos a partir de 21/01 = 31/01 (dom) -> 01/02.
    expect(computeDeadline('2027-01-05', 10, 'corridos')).toBe('2027-02-01');
  });
});

describe('legalDeadlineCalendar — guardas e normalização', () => {
  test('tipo_dias ausente/desconhecido assume dias úteis (art. 219)', () => {
    expect(normalizeDeadlineDayType(undefined)).toBe('uteis');
    expect(normalizeDeadlineDayType('dias_corridos')).toBe('corridos');
    expect(normalizeDeadlineDayType('uteis')).toBe('uteis');
    expect(computeDeadline('2026-11-10', 1, null)).toBe('2026-11-11');
  });

  test('entradas inválidas retornam null', () => {
    expect(computeDeadline(null, 15, 'úteis')).toBeNull();
    expect(computeDeadline('data-ruim', 15, 'úteis')).toBeNull();
    expect(computeDeadline('2026-12-15', 0, 'úteis')).toBeNull();
    expect(computeDeadline('2026-12-15', -5, 'úteis')).toBeNull();
    expect(parseDateOnly('2026-13-40')).toBeNull();
  });
});

describe('sanitizeDecisionExtraction — data limite pelo calendário forense', () => {
  test('sobrescreve sugestao_data_limite da IA pelo cálculo determinístico', () => {
    const parsed = {
      data_ato: '2026-12-15',
      prazo: {
        identificado: true,
        tipo: 'Manifestação',
        destinatario: 'autor',
        dias: 15,
        tipo_dias: 'úteis',
        sugestao_data_limite: '2026-12-30' // aritmética da IA, sem recesso
      },
      tarefas_sugeridas: []
    };
    sanitizeDecisionExtraction(parsed, { caseContext: '', openTasks: [] });
    expect(parsed.prazo.sugestao_data_limite).toBe('2027-02-05');
    expect(parsed.prazo.calculo_calendario_forense).toBe(true);
  });

  test('prazo corrido da IA também é recalculado', () => {
    const parsed = {
      data_ato: '2026-12-10',
      prazo: { identificado: true, dias: 15, tipo_dias: 'corridos', sugestao_data_limite: '2026-12-25' }
    };
    sanitizeDecisionExtraction(parsed, {});
    expect(parsed.prazo.sugestao_data_limite).toBe('2027-01-21');
  });

  test('sem dias numéricos, mantém a sugestão da IA intocada', () => {
    const parsed = {
      data_ato: '2026-12-15',
      prazo: { identificado: true, dias: null, sugestao_data_limite: '2027-01-10' }
    };
    sanitizeDecisionExtraction(parsed, {});
    expect(parsed.prazo.sugestao_data_limite).toBe('2027-01-10');
    expect(parsed.prazo.calculo_calendario_forense).toBeUndefined();
  });
});
