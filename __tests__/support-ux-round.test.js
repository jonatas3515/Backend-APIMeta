const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

describe('Migration 109 — identidade do remetente em mensagens_admin', () => {
  const mig = readSrc('supabase/migrations/109_mensagens_admin_sender_identity.sql');
  const rb = readSrc('supabase/migrations/109_mensagens_admin_sender_identity.rollback.sql');

  test('adiciona sender_user_id (FK p/ users), sender_name e sender_email nullable', () => {
    expect(mig).toContain('sender_user_id');
    expect(mig).toContain('sender_name');
    expect(mig).toContain('sender_email');
    expect(mig).toContain('REFERENCES public.users(id)');
    expect(mig).toContain('ON DELETE SET NULL');
    expect(mig).toContain('NULL'); // nullable — registros antigos intactos
    expect(mig).toContain('IF NOT EXISTS'); // idempotente
  });

  test('rollback remove as colunas e a constraint', () => {
    expect(rb).toContain('DROP COLUMN IF EXISTS sender_user_id');
    expect(rb).toContain('DROP COLUMN IF EXISTS sender_name');
    expect(rb).toContain('DROP COLUMN IF EXISTS sender_email');
  });
});

describe('Identidade do remetente gravada via sessão (anti-spoofing)', () => {
  test('/api/office/messages grava sender_* a partir de req.user', () => {
    const src = readSrc('pages/api/office/messages.js');
    expect(src).toContain('sender_user_id: userId');
    expect(src).toContain('sender_name: req.user?.name');
    expect(src).toContain('sender_email: req.user?.email');
    expect(src).not.toMatch(/sender_\w+:\s*req\.body/);
  });

  test('/api/office/feedback grava sender_* a partir de req.user', () => {
    const src = readSrc('pages/api/office/feedback.js');
    expect(src).toContain('sender_user_id: userId');
    expect(src).toContain('sender_name: req.user?.name');
    expect(src).toContain('sender_email: req.user?.email');
  });

  test('/api/admin/mensagens grava sender_* nas respostas do Admin Master', () => {
    const src = readSrc('pages/api/admin/mensagens.js');
    expect(src).toContain('sender_user_id: userId');
    expect(src).toContain('sender_name: req.user?.name');
    expect(src).toContain('sender_email: req.user?.email');
  });
});

describe('Permissão de suporte — estagiário bloqueado (admin + advogado)', () => {
  test('/api/office/messages restringe a admin/advogado', () => {
    const src = readSrc('pages/api/office/messages.js');
    expect(src).toMatch(/req\.user\?\.role !== 'admin' && req\.user\?\.role !== 'advogado'/);
  });

  test('/api/office/feedback exige admin/advogado na elegibilidade', () => {
    const src = readSrc('pages/api/office/feedback.js');
    expect(src).toMatch(/user\?\.role === 'admin' \|\| user\?\.role === 'advogado'/);
  });

  test('Sidebar só exibe Suporte para canAccess(advogado)', () => {
    const src = readSrc('components/Sidebar.js');
    const block = src.match(/const canUseSupport[\s\S]*?;/)[0];
    expect(block).toContain("canAccess('advogado')");
  });

  test('BetaFeedbackBanner oculta para estagiário via prop role', () => {
    const src = readSrc('components/BetaFeedbackBanner.js');
    expect(src).toContain("role === 'admin' || role === 'advogado'");
    const idx = readSrc('pages/index.js');
    expect(idx).toContain('role={profile?.role}');
  });

  test('index.js restringe ?tab=support a advogado+ e não-matriz', () => {
    const src = readSrc('pages/index.js');
    const block = src.match(/tab === 'support'[\s\S]*?\}/)[0];
    expect(block).toContain("canAccess('advogado')");
    expect(block).toContain('is_master');
    expect(block).toContain('DEFAULT_OFFICE_ID');
  });
});

describe('Painel Admin — largura, mensagens agrupadas e badge', () => {
  const src = readSrc('components/AdminMasterPanel.js');

  test('container principal expandido para 1440px', () => {
    expect(src).toContain('max-w-[1440px]');
    expect(src).not.toContain('max-w-7xl mx-auto');
  });

  test('aba Mensagens agrupa por escritório (1 linha por escritório)', () => {
    expect(src).toContain('messageThreads');
    expect(src).toContain('Último remetente');
    expect(src).toContain('não lida');
    expect(src).toContain('msg-thread-row');
  });

  test('badge de não lidas na pill da aba Mensagens', () => {
    expect(src).toContain('unreadMsgTotal');
    expect(src).toContain('admin-mensagens-unread-badge');
  });

  test('balões da conversa exibem sender_name e sender_email com fallback', () => {
    expect(src).toContain('x.sender_name || x.escritorio_nome');
    expect(src).toContain('x.sender_email');
  });
});

describe('Tela dedicada ?tab=support', () => {
  const panel = readSrc('components/OfficeSupportPanel.js');
  const idx = readSrc('pages/index.js');

  test('OfficeSupportPanel é tela ampla com header, thread e composer', () => {
    expect(panel).toContain('Suporte &amp; Mensagens');
    expect(panel).toContain('office-support-panel');
    expect(panel).toContain('office-support-thread');
    expect(panel).toContain('office-support-input');
    expect(panel).toContain('/{MAX_MESSAGE_LENGTH}'); // contador de caracteres
    expect(panel).toContain("method: 'PATCH'"); // marca lida ao abrir
    expect(panel).toContain('m.sender_name'); // identidade no balão
    expect(panel).not.toContain('fixed inset-0'); // não é pop-up
  });

  test('index.js renderiza o painel na aba support', () => {
    expect(idx).toContain("activeTab === 'support'");
    expect(idx).toContain('<OfficeSupportPanel');
  });
});

describe('Modal Planos e Assinatura — Modo Claro', () => {
  test('OfficeBadge abre o modal via evento (fora da sidebar keep-dark)', () => {
    const src = readSrc('components/OfficeBadge.js');
    expect(src).toContain('nc:open-subscription');
    expect(src).not.toContain('SubscriptionModal');
  });

  test('index.js monta SubscriptionModal dentro de .nc-internal', () => {
    const src = readSrc('pages/index.js');
    expect(src).toContain("addEventListener('nc:open-subscription'");
    expect(src).toContain('<SubscriptionModal open={showSubscriptionModal}');
  });

  test('globals.css mapeia bg-red-950/10 (card do plano atual) no claro', () => {
    const css = readSrc('styles/globals.css');
    expect(css).toContain('.bg-red-950\\/10');
  });
});
