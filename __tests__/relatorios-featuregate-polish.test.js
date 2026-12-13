const fs = require('fs');
const path = require('path');

const readSrc = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{23F3}]/u;

describe('RelatoriosPanel — padronização', () => {
  const src = readSrc('components/RelatoriosPanel.js');

  test('0 emojis de UI e NavIcon importado', () => {
    expect(EMOJI_RE.test(src)).toBe(false);
    expect(src).toMatch(/import NavIcon/);
  });

  test('4 subabas com ícones NavIcon e ativa em nc-btn-accent', () => {
    expect(src).toMatch(/icon: 'chart'/);
    expect(src).toMatch(/icon: 'folder'/);
    expect(src).toMatch(/icon: 'money'/);
    expect(src).toMatch(/icon: 'bolt'/);
    expect(src).toMatch(/NavIcon name=\{aba\.icon\}/);
    expect(src).toMatch(/nc-btn-accent/);
    expect(src).not.toMatch(/bg-nc-yellow text-nc-black/);
  });

  test('badges de contagem e status usam nc-badge-* (legíveis nos 2 temas)', () => {
    expect(src).toMatch(/nc-badge nc-badge-blue/);
    expect(src).toMatch(/nc-badge nc-badge-emerald/);
    expect(src).toMatch(/nc-badge nc-badge-amber/);
    expect(src).toMatch(/nc-badge nc-badge-red/);
    expect(src).toMatch(/nc-badge nc-badge-yellow/);
  });

  test('sem classes de cor sem mapeamento light (ilegíveis no Claro ou Escuro)', () => {
    expect(src).not.toMatch(/text-green-400/);
    expect(src).not.toMatch(/text-yellow-300/);
    expect(src).not.toMatch(/text-blue-300/);
    expect(src).not.toMatch(/text-blue-700/);
    expect(src).not.toMatch(/text-purple-700/);
    expect(src).not.toMatch(/text-amber-400/);
    expect(src).not.toMatch(/bg-(blue|emerald|yellow|amber|red)-50\b/);
    expect(src).not.toMatch(/bg-(emerald|yellow|blue)-950\/60/);
  });

  test('CourtTag mantido e fluxos de recebimento preservados', () => {
    expect(src).toMatch(/CourtTag/);
    expect(src).toMatch(/CaseFeeReceiptModal/);
    expect(src).toMatch(/handleMarcarRecebido/);
    expect(src).toMatch(/getCaseFeeFinancials/);
    expect(src).toMatch(/nc-btn-excel/); // botão Receber semântico preservado (verde suave)
  });
});

describe('FeatureGate — aviso de estagiário', () => {
  const src = readSrc('components/FeatureGate.js');

  test('aviso em linha natural (sem inline-flex que vira mini-colunas)', () => {
    const estBlock = src.slice(src.indexOf('isEstagiario ?'), src.indexOf(') : ('));
    expect(estBlock).not.toMatch(/inline-flex/);
    expect(estBlock).toMatch(/flex items-start gap-2/);
    expect(estBlock).toMatch(/leading-relaxed/);
  });

  test('0 emojis no componente inteiro', () => {
    expect(EMOJI_RE.test(src)).toBe(false);
  });
});
