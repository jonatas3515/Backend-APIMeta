const fs = require('fs');
const path = require('path');

const readSrc = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2B50}\u{2B55}\u{FE0F}]/u;

describe('Calendário / Base / IA — padronização visual', () => {
  const monthly = readSrc('components/MonthlyCalendarPanel.js');
  const agenda = readSrc('components/AgendaPanel.js');
  const kb = readSrc('components/KnowledgeBaseManager.js');
  const ai = readSrc('components/OfficeAIAssistant.js');
  const login = readSrc('components/Login.js');

  test('painéis de calendário usam NavIcons e nc-btn-accent nas abas', () => {
    for (const src of [monthly, agenda]) {
      expect(src).toMatch(/import NavIcon from '\.\/NavIcons'/);
      expect(src).toMatch(/nc-btn-accent/);
    }
  });

  test('sem emojis 3D na UI de AgendaPanel e OfficeAIAssistant', () => {
    // MonthlyCalendarPanel/KnowledgeBaseManager mantêm emojis apenas como conteúdo
    // de templates de mensagem WhatsApp (BIRTHDAY_DEFAULT) — não como ícones de UI.
    expect(EMOJI_RE.test(agenda)).toBe(false);
    expect(EMOJI_RE.test(ai)).toBe(false);
  });

  test('MonthlyCalendarPanel: únicos emojis são conteúdo dos templates de mensagem', () => {
    // Emojis só podem existir dentro dos template literals de mensagens (ex.: BIRTHDAY_DEFAULT)
    const stripped = monthly.replace(/`[^`]*`/gs, '');
    expect(EMOJI_RE.test(stripped)).toBe(false);
  });

  test('Base de Conhecimento usa NavIcons + nc-badge de status', () => {
    expect(kb).toMatch(/import NavIcon from '\.\/NavIcons'/);
    expect(kb).toMatch(/nc-badge-amber/);
    expect(kb).toMatch(/nc-badge-emerald/);
    expect(kb).not.toMatch(/bg-blue-600/);
    expect(kb).not.toMatch(/bg-green-600/);
  });

  test('OfficeAIAssistant sem gradiente/borda azul fixos', () => {
    expect(ai).toMatch(/nc-btn-accent/);
    expect(ai).not.toMatch(/bg-gradient-to-r from-yellow-500/);
    expect(ai).not.toMatch(/border-blue-500/);
  });

  test('Login tem fluxo Esqueci minha senha e NavIcon no olho', () => {
    expect(login).toMatch(/Esqueci minha senha/i);
    expect(login).toMatch(/\/api\/auth\/forgot-password/);
    expect(login).toMatch(/NavIcon name="eye"/);
    expect(login).not.toMatch(/👁/);
  });
});
