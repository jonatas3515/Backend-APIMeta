const fs = require('fs');
const path = require('path');

const readSrc = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2B50}\u{2B55}\u{23F3}\u{FE0F}]/u;

describe('Honorários — padronização', () => {
  const admin = readSrc('components/FeeAdminPanel.js');
  const services = readSrc('components/FeeServiceAdmin.js');
  const tables = readSrc('components/FeeTablesManager.js');
  const sim = readSrc('components/FeeSimulator.js');

  test('FeeAdminPanel: subabas com NavIcon e ativa em accent, sem emojis', () => {
    expect(admin).toMatch(/import NavIcon/);
    expect(admin).toMatch(/NavIcon name=\{tab\.icon\}/);
    expect(EMOJI_RE.test(admin)).toBe(false);
    expect(admin).toMatch(/text-nc-yellow border-nc-yellow/);
  });

  test('FeeServiceAdmin/FeeTablesManager/FeeSimulator: sem emojis de UI', () => {
    for (const src of [services, tables, sim]) {
      expect(EMOJI_RE.test(src)).toBe(false);
      expect(src).toMatch(/import NavIcon/);
    }
  });

  test('Honorários usa nc-btn-accent nos principais e nc-btn-danger nos destrutivos', () => {
    expect(services).toMatch(/nc-btn-accent/);
    expect(services).toMatch(/nc-btn-danger/);
    expect(tables).toMatch(/nc-btn-accent/);
    expect(sim).toMatch(/nc-btn-accent/);
    expect(sim).not.toMatch(/bg-blue-600/);
    expect(sim).not.toMatch(/bg-green-600/);
  });
});

describe('Modelos e Rotinas — padronização', () => {
  const wrapper = readSrc('components/ModelsAndRoutinesPanel.js');
  const templates = readSrc('components/DocumentTemplatesManager.js');
  const routines = readSrc('components/LegalRoutinesManager.js');
  const caseRoutines = readSrc('components/CaseRoutinesPanel.js');

  test('wrapper: subabas com NavIcon e ativa nc-btn-accent, sem emojis', () => {
    expect(wrapper).toMatch(/import NavIcon/);
    expect(wrapper.match(/nc-btn-accent/g).length).toBeGreaterThanOrEqual(2);
    expect(EMOJI_RE.test(wrapper)).toBe(false);
  });

  test('templates: Extrair com IA em nc-btn-accent (sem gradiente) e badges nc-badge', () => {
    expect(templates).toMatch(/nc-btn-accent/);
    expect(templates).not.toMatch(/bg-gradient-to-r from-amber-500/);
    expect(templates).toMatch(/nc-badge-blue/);
    expect(templates).toMatch(/nc-badge-emerald/);
    expect(templates).toMatch(/nc-badge-amber/);
    expect(templates).not.toMatch(/bg-blue-950|bg-emerald-950|bg-amber-950/);
    expect(EMOJI_RE.test(templates)).toBe(false);
  });

  test('templates: Editar neutro e Deletar nc-btn-danger', () => {
    expect(templates).toMatch(/nc-btn rounded text-xs/);
    expect(templates).toMatch(/nc-btn-danger/);
    expect(templates).not.toMatch(/bg-red-950\/40 text-red-300/);
    expect(templates).not.toMatch(/bg-green-600/);
  });

  test('rotinas: nc-badge, nc-btn-accent, nc-btn-danger, sem emojis', () => {
    expect(routines).toMatch(/import NavIcon/);
    expect(routines).toMatch(/nc-badge-blue/);
    expect(routines).toMatch(/nc-badge-purple/);
    expect(routines).toMatch(/nc-btn-accent/);
    expect(routines).toMatch(/nc-btn-danger/);
    expect(routines).not.toMatch(/bg-green-600|bg-blue-950|bg-purple-100/);
    expect(EMOJI_RE.test(routines)).toBe(false);
  });

  test('CaseRoutinesPanel: nc-btn-accent/nc-badge, sem bg-blue-600', () => {
    expect(caseRoutines).toMatch(/nc-btn-accent/);
    expect(caseRoutines).toMatch(/nc-badge/);
    expect(caseRoutines).not.toMatch(/bg-blue-600/);
    expect(caseRoutines).not.toMatch(/bg-blue-50 border border-blue-200/);
  });
});

describe('Triagem — legibilidade Modo Claro', () => {
  const triage = readSrc('components/ProcessTriagePanel.js');

  test('badges de status/prioridade usam nc-badge-* (contraste nos 2 temas)', () => {
    expect(triage).toMatch(/nc-badge-yellow/);
    expect(triage).toMatch(/nc-badge-blue/);
    expect(triage).toMatch(/nc-badge-red/);
    expect(triage).toMatch(/nc-badge-purple/);
    expect(triage).toMatch(/nc-badge-rose/);
  });

  test('sem fundos *-950 sem mapeamento light (causa da ilegibilidade)', () => {
    expect(triage).not.toMatch(/bg-(yellow|blue|purple|pink|amber)-950\/20/);
    expect(triage).not.toMatch(/text-(yellow|blue|purple|pink|amber)-300/);
    expect(triage).not.toMatch(/bg-blue-950\/40/);
  });

  test('banner neutro e cards de resumo neutros com vermelho só em Alta/Urgente>0', () => {
    expect(triage).not.toMatch(/bg-blue-950\/20 border border-blue-500\/20/);
    expect(triage).toMatch(/triage-disclaimer/);
    expect(triage).toMatch(/bg-\[#1E2022\] border-\[#2A2D2F\] text-gray-200/);
    expect(triage).toMatch(/bg-red-950\/40 border-red-800\/60 text-red-300/);
  });

  test('CourtTag mantida na exibição de tribunal', () => {
    expect(triage).toMatch(/CourtTag/);
  });
});
