import fs from 'fs';
import path from 'path';

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;

describe('Configurações — padronização visual', () => {
  const subtabs = [
    'components/SettingsPanel.js',
    'components/SignatureSettings.js',
    'components/UserManagement.js',
    'components/AssistantSettingsPanel.js',
    'components/OfficeSettingsPanel.js',
    'components/NotificationSettings.js',
    'components/ProfilePanel.js',
    'components/CalendarSettings.js',
    'components/NotificationPermissionPrompt.js'
  ];

  test('nenhuma subaba usa azul fixo em botões/badges', () => {
    for (const file of subtabs) {
      const src = read(file);
      expect(src).not.toMatch(/bg-blue-600/);
      expect(src).not.toMatch(/text-blue-600/);
      expect(src).not.toMatch(/border-blue-600/);
      expect(src).not.toMatch(/focus:border-blue-500/);
      expect(src).not.toMatch(/accent-blue-500/);
    }
  });

  test('nenhuma subaba usa bg-nc-yellow (padrão antigo) — usa nc-btn-accent/nc-btn', () => {
    for (const file of subtabs) {
      expect(read(file)).not.toMatch(/bg-nc-yellow/);
    }
  });

  test('sem emojis 3D na UI das subabas (exceto conteúdo de mensagem WhatsApp)', () => {
    const offenders = [];
    for (const file of subtabs) {
      const lines = read(file).split('\n');
      lines.forEach((line, idx) => {
        if (EMOJI_RE.test(line)) offenders.push(`${file}:${idx + 1} ${line.trim().slice(0, 60)}`);
      });
    }
    // Únicos emojis permitidos: templates de mensagem enviadas ao WhatsApp (constantes de conteúdo)
    const allowed = offenders.filter((o) =>
      o.includes('BIRTHDAY_WEEKLY_DEFAULT') ||
      o.includes('⚖️ Equipe Neves') ||
      o.includes('📱 (73)') ||
      o.includes('🌐 www.')
    );
    expect(offenders.filter((o) => !allowed.includes(o))).toEqual([]);
  });

  test('SettingsPanel: subabas com NavIcon e ativa no accent do escritório', () => {
    const src = read('components/SettingsPanel.js');
    expect(src).toContain("import NavIcon from './NavIcons'");
    expect(src).toContain('text-[var(--office-accent-fg)] border-[var(--office-accent)]');
    expect(src).not.toContain('border-blue-600');
    expect(src).toMatch(/icon:\s*'bot'/); // Assistente IA tem ícone
    expect(src).not.toMatch(/label:\s*'[👥✍️🏢👤]/u);
  });

  test('SignatureSettings: webhook URL e Como configurar em superfícies neutras', () => {
    const src = read('components/SignatureSettings.js');
    expect(src).not.toContain('bg-amber-950/30');
    expect(src).not.toContain('bg-blue-950/20');
    expect(src).not.toContain('text-amber-200');
    expect(src).not.toContain('text-blue-200');
    expect(src).toContain('data-testid="webhook-url-card"');
    expect(src).toContain('nc-badge nc-badge-amber');
    expect(src).toContain('nc-btn-accent');
  });

  test('AssistantSettingsPanel: badges de segredo e avisos em nc-badge', () => {
    const src = read('components/AssistantSettingsPanel.js');
    expect(src).not.toContain('bg-amber-950');
    expect(src).not.toContain('bg-green-950');
    expect(src).not.toContain('bg-blue-950/20');
    expect(src).not.toContain('text-amber-200');
    expect(src).not.toContain('text-blue-200');
    expect(src).not.toContain('bg-emerald-600');
    expect(src).toContain('nc-badge nc-badge-amber');
    expect(src).toContain('nc-badge nc-badge-emerald');
    expect(src).toContain('nc-badge nc-badge-red');
  });

  test('NotificationSettings: PERMISSION_BADGES em nc-badge sem emojis', () => {
    const src = read('components/NotificationSettings.js');
    expect(src).not.toContain('bg-emerald-950/60');
    expect(src).not.toContain('bg-amber-950/60');
    expect(src).toContain("icon: 'check'");
    expect(src).toContain("icon: 'warning'");
    expect(src).toContain('bg-[var(--office-accent)]');
  });

  test('ProfilePanel: largura total com grid 2 colunas no desktop', () => {
    const src = read('components/ProfilePanel.js');
    expect(src).not.toContain('max-w-2xl mx-auto');
    expect(src).not.toContain('max-w-2xl');
    expect(src).toContain('w-full');
    expect(src).toMatch(/grid-cols-1 lg:grid-cols-2/);
  });

  test('UserManagement: roles e status em nc-badge', () => {
    const src = read('components/UserManagement.js');
    expect(src).not.toContain('bg-red-100');
    expect(src).not.toContain('bg-green-100');
    expect(src).not.toContain('bg-blue-100');
    expect(src).toContain('nc-badge nc-badge-blue');
    expect(src).toContain('nc-badge nc-badge-emerald');
    expect(src).toContain('nc-badge nc-badge-red');
  });
});

describe('Tags de Tribunal/Projudi — classes CSS', () => {
  test('variantes nc-court-tag existem no globals.css com as cores pedidas', () => {
    const css = read('styles/globals.css');
    expect(css).toMatch(/\.nc-court-tag-tj\s*\{[^}]*background-color:\s*#FFFFFF/);
    expect(css).toMatch(/\.nc-court-tag-tj\s*\{[^}]*color:\s*#1E3A8A/);
    expect(css).toMatch(/\.nc-court-tag-trt\s*\{[^}]*background-color:\s*#ECFDF5/);
    expect(css).toMatch(/\.nc-court-tag-trt\s*\{[^}]*color:\s*#09090B/);
    expect(css).toMatch(/\.nc-court-tag-projudi\s*\{[^}]*background-color:\s*#FEF2F2/);
    expect(css).toMatch(/\.nc-court-tag-projudi\s*\{[^}]*color:\s*#DC2626/);
  });

  test('CourtTag aplicado em todas as abas que exibem tribunal', () => {
    const expected = [
      'components/CasesPanel.js',
      'components/CaseDetailPanel.js',
      'components/PrioridadesPanel.js',
      'components/ProcessTriagePanel.js',
      'components/CaseProcessMonitoring.js',
      'components/ProcessAnalyticsPanel.js',
      'components/RelatoriosPanel.js',
      'components/ExecutiveDashboard.js'
    ];
    for (const file of expected) {
      const src = read(file);
      expect(src).toMatch(/import CourtTag from '[^']*courtTag'/);
      expect(src).toContain('<CourtTag');
    }
  });
});
