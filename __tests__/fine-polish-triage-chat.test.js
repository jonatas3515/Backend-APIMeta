const fs = require('fs');
const path = require('path');

const readSrc = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{23F3}]/u;

describe('RelatoriosPanel — ajustes finos', () => {
  const src = readSrc('components/RelatoriosPanel.js');

  test('botões de recebimento em verde suave (nc-btn-excel), sem verde sólido', () => {
    const btns = src.match(/minh-11[^"]*nc-btn-excel|nc-btn-excel[^"]*minh-11/g);
    expect(src).toMatch(/Receber parcela|Marcar recebido/);
    expect(src).toMatch(/Receber sucumbência/);
    expect(src).not.toMatch(/bg-emerald-600 hover:bg-emerald-700/);
    expect(src).not.toMatch(/bg-teal-700/);
  });

  test('valores em aberto e KPIs de Performance em grafite (text-white→#18181B)', () => {
    expect(src).toMatch(/Honorários em Aberto[\s\S]{0,200}font-bold text-white/);
    const perf = src.slice(src.indexOf("activeTab === 'performance'"));
    const kpis = perf.match(/text-3xl font-bold text-\w+/g) || [];
    expect(kpis.length).toBeGreaterThanOrEqual(4);
    kpis.slice(0, 4).forEach((k) => expect(k).toBe('text-3xl font-bold text-white'));
    expect(perf).not.toMatch(/text-3xl font-bold text-(blue|emerald|yellow|nc-yellow)/);
  });

  test('barras de eficiência suavizadas', () => {
    expect(src).toMatch(/bg-emerald-500\/70/);
    expect(src).toMatch(/bg-blue-500\/70/);
  });
});

describe('FunnelKanban — tags legíveis', () => {
  const src = readSrc('components/FunnelKanban.js');

  test('0 emojis de UI', () => {
    expect(EMOJI_RE.test(src)).toBe(false);
  });

  test('tag Com caso + área jurídica + Humano em nc-badge-*', () => {
    expect(src).toMatch(/nc-badge nc-badge-emerald[^>]*>\s*<NavIcon name="file"[^/]*\/>\s*Com caso/);
    expect(src).toMatch(/nc-badge nc-badge-blue[^>]*>\s*\{conv\.legal_area\}/);
    expect(src).toMatch(/nc-badge nc-badge-amber[^>]*>\s*<NavIcon name="user"/);
  });

  test('ações de caso sem cores fixas ilegíveis', () => {
    expect(src).not.toMatch(/bg-amber-950\/50|bg-blue-950\/50|text-emerald-300|text-amber-300|text-blue-300/);
    expect(src).toMatch(/nc-btn-accent[^"]*"[^>]*>\s*<NavIcon name="scale"[^/]*\/>\s*Criar caso/);
    expect(src).toMatch(/nc-btn[^"]*"[^>]*>\s*<NavIcon name="link"[^/]*\/>\s*Vincular/);
  });
});

describe('ProcessTriagePanel — paginação 20 + contador alinhado', () => {
  const src = readSrc('components/ProcessTriagePanel.js');
  const api = readSrc('pages/api/triage.js');

  test('paginação 20 itens + leitura do envelope pagination da API', () => {
    expect(src).toMatch(/limit: '20'/);
    expect(src).not.toMatch(/limit: '25'/);
    expect(src).toMatch(/data\.pagination/);
    expect(src).not.toMatch(/data\.totalPages/);
    expect(src).toMatch(/setTotalItems/);
    expect(src).toMatch(/20 por página|20 par page/);
    expect(src).toMatch(/movimentações|movimentacoes/);
  });

  test('busca volta à página 1', () => {
    expect(src).toMatch(/setSearch\(e\.target\.value\); if \(page !== 1\) fetchMovements\(1/);
  });

  test('stats contam só movimentos visíveis (mesmo inner join da lista)', () => {
    expect(api).toMatch(/case_processes!inner\(id, case:cases!inner\(id\)\)/);
  });
});

describe('ChatWindow — barra accent nos balões outbound', () => {
  const src = readSrc('components/ChatWindow.js');

  test('balões outbound (bot + humano) com border-l 3px accent', () => {
    const matches = src.match(/border-l-\[3px\] border-l-\[var\(--office-accent\)\]/g) || [];
    expect(matches.length).toBeGreaterThanOrEqual(2);
    expect(src).toMatch(/sender_type === 'bot'[\s\S]{0,200}border-l-\[3px\]/);
  });

  test('balão inbound sem barra accent', () => {
    expect(src).toMatch(/direction === 'inbound'\s*\?\s*'bg-\[#1E2022\] text-gray-100 border border-white\/\[0\.06\]'/);
  });
});

describe('MonthlyCalendarPanel — chips de dia legíveis', () => {
  const src = readSrc('components/MonthlyCalendarPanel.js');

  test('chips de prazo/aniversário em nc-badge-*', () => {
    expect(src).toMatch(/nc-badge nc-badge-emerald[^>]*>\s*\(\{dayBdays\.length\}\)/);
    expect(src).toMatch(/truncate nc-badge \$\{\s*Number\(c\.case_value\) > 0\s*\?\s*'nc-badge-emerald'\s*:\s*'nc-badge-neutral'/);
    expect(src).not.toMatch(/text-emerald-300/);
  });

  test('botão WhatsApp em verde suave', () => {
    expect(src).toMatch(/nc-btn-excel[^>]*>\s*<NavIcon name="chat"[^/]*\/>\s*Enviar no WhatsApp/);
    expect(src).not.toMatch(/bg-emerald-600 hover:bg-emerald-700/);
  });
});
