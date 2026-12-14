const fs = require('fs');
const path = require('path');
const { canAccessFeature } = require('../lib/plans');

const readSrc = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

describe('Gating da aba IA para estagiário', () => {
  test('plano básico não tem rag_custom nem ai_extract_decision', () => {
    expect(canAccessFeature('basico', 'rag_custom')).toBe(false);
    expect(canAccessFeature('basico', 'ai_extract_decision')).toBe(false);
  });

  test('enterprise tem rag_custom e ai_extract_decision', () => {
    expect(canAccessFeature('enterprise', 'rag_custom')).toBe(true);
    expect(canAccessFeature('enterprise', 'ai_extract_decision')).toBe(true);
  });

  test('Sidebar filtra ai_assistant para estagiário sem o recurso', () => {
    const src = readSrc('components/Sidebar.js');
    expect(src).toContain("profile?.role === 'estagiario'");
    expect(src).toContain("'rag_custom'");
    expect(src).toMatch(/item\.key === 'ai_assistant' && estagiarioSemIa/);
  });

  test('isTabAllowed bloqueia ai_assistant para estagiário sem feature', () => {
    const src = readSrc('pages/index.js');
    expect(src).toMatch(/tab === 'ai_assistant' && profile\?\.role === 'estagiario'/);
    expect(src).toContain("canAccessFeature(profile?.office?.plan, 'rag_custom'");
  });
});

describe('Botão Analisar Decisão (IA) oculto para estagiário', () => {
  const src = readSrc('components/CasesPanel.js');

  test('botão do cabeçalho condicionado a role não-estagiário', () => {
    expect(src).toMatch(/\{profile\?\.role !== 'estagiario' && \(/);
  });

  test('handler faz early return para estagiário (sem modal de upgrade)', () => {
    expect(src).toMatch(/handleOpenDecisionExtractor[\s\S]{0,400}profile\?\.role === 'estagiario'\) return;/);
  });

  test('prop para CaseDetailPanel é null para estagiário', () => {
    expect(src).toContain("onOpenDecisionExtractor={profile?.role === 'estagiario' ? null");
  });
});

describe('Comunicação bidirecional Admin <-> Escritório', () => {
  test('endpoint admin aceita marcação em massa por escritorio_id (só msgs do escritório)', () => {
    const src = readSrc('pages/api/admin/mensagens.js');
    expect(src).toMatch(/escritorio_id && !id/);
    expect(src).toContain(".eq('remetente', 'escritorio')");
  });

  test('AdminMasterPanel tem conversa com respostas rápidas e botão Abrir/Responder', () => {
    const src = readSrc('components/AdminMasterPanel.js');
    expect(src).toContain('QUICK_REPLIES');
    expect(src).toContain('Abrir / Responder');
    expect(src).toContain('openMessageThread');
    expect(src).toContain('sendThreadReply');
    expect(src).toContain('admin-thread-messages');
  });

  test('OfficeSupportPanel envia e marca respostas do admin como lidas', () => {
    const src = readSrc('components/OfficeSupportPanel.js');
    expect(src).toContain("'/api/office/messages'");
    expect(src).toContain("method: 'PATCH'");
    expect(src).toContain('office-support-thread');
  });

  test('Sidebar expõe botão de Suporte (admin/advogado) navegando para ?tab=support', () => {
    const src = readSrc('components/Sidebar.js');
    expect(src).toContain('support-unread-badge');
    expect(src).toContain('nao_lidas_admin');
    expect(src).toContain("onChangeTab('support')");
    expect(src).toContain("canAccess('advogado')");
  });

  test('BetaFeedbackBanner abre a tela de suporte ?tab=support', () => {
    const src = readSrc('components/BetaFeedbackBanner.js');
    expect(src).toContain('/?tab=support');
    expect(src).toContain('Ver histórico / respostas');
  });

  test('endpoint /api/office/messages isola por req.user.office_id e restringe roles', () => {
    const src = readSrc('pages/api/office/messages.js');
    // nunca aceita office_id do body — sempre da sessão
    expect(src).not.toMatch(/req\.body\?\.escritorio_id|req\.body\.escritorio_id|req\.query\.escritorio_id/);
    expect(src).toContain(".eq('escritorio_id', officeId)");
    // estagiário bloqueado: apenas admin e advogado usam o canal de suporte
    expect(src).toMatch(/role !== 'admin' && req\.user\?\.role !== 'advogado'/);
  });
});
