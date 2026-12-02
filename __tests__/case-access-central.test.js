import { verifyCaseAccess, verifyConversationAccess } from '../lib/caseAuth';

function chain(result) {
  const c = {};
  c.select = jest.fn(() => c);
  c.eq = jest.fn(() => c);
  c.maybeSingle = jest.fn(() => Promise.resolve(result));
  c.single = c.maybeSingle;
  c.then = (resolve) => resolve(result);
  return c;
}

function supabaseFor({ caseRow = null, conversationRow = null }) {
  return {
    from: jest.fn((table) => {
      if (table === 'cases') return chain({ data: caseRow, error: null });
      if (table === 'conversations') return chain({ data: conversationRow, error: null });
      return chain({ data: null, error: null });
    })
  };
}

describe('verifyCaseAccess - matriz oficial por perfil e escritório', () => {
  const office = 'office-1';
  const caseRow = {
    id: 'case-1',
    office_id: office,
    assigned_user_id: 'other-user',
    conversation_id: 'conv-1',
    conversations: { assigned_user_id: 'other-user' }
  };

  test('admin acessa caso do próprio escritório mesmo sem atribuição', async () => {
    const supabase = supabaseFor({ caseRow });
    const result = await verifyCaseAccess({ supabase, caseId: 'case-1', user: { id: 'admin-1', role: 'admin', office_id: office } });
    expect(result.allowed).toBe(true);
  });

  test('advogado acessa caso de outro advogado no mesmo escritório', async () => {
    const supabase = supabaseFor({ caseRow });
    const result = await verifyCaseAccess({ supabase, caseId: 'case-1', user: { id: 'law-1', role: 'advogado', office_id: office } });
    expect(result.allowed).toBe(true);
  });

  test('advogado não acessa caso de outro escritório', async () => {
    const supabase = supabaseFor({ caseRow });
    const result = await verifyCaseAccess({ supabase, caseId: 'case-1', user: { id: 'law-1', role: 'advogado', office_id: 'office-2' } });
    expect(result.allowed).toBe(false);
  });

  test('estagiário acessa caso atribuído diretamente', async () => {
    const supabase = supabaseFor({ caseRow: { ...caseRow, assigned_user_id: 'int-1' } });
    const result = await verifyCaseAccess({ supabase, caseId: 'case-1', user: { id: 'int-1', role: 'estagiario', office_id: office } });
    expect(result.allowed).toBe(true);
  });

  test('estagiário acessa caso pela conversa atribuída', async () => {
    const supabase = supabaseFor({ caseRow: { ...caseRow, conversations: { assigned_user_id: 'int-1' } } });
    const result = await verifyCaseAccess({ supabase, caseId: 'case-1', user: { id: 'int-1', role: 'estagiario', office_id: office } });
    expect(result.allowed).toBe(true);
  });

  test('estagiário não acessa caso sem atribuição direta nem conversa', async () => {
    const supabase = supabaseFor({ caseRow });
    const result = await verifyCaseAccess({ supabase, caseId: 'case-1', user: { id: 'int-1', role: 'estagiario', office_id: office } });
    expect(result.allowed).toBe(false);
  });
});

describe('verifyConversationAccess - limite operacional por escritório', () => {
  const conversationRow = { id: 'conv-1', office_id: 'office-1', assigned_user_id: 'owner-1' };

  test('advogado acessa conversa do escritório', async () => {
    const supabase = supabaseFor({ conversationRow });
    const result = await verifyConversationAccess({ supabase, conversationId: 'conv-1', user: { id: 'law-1', role: 'advogado', office_id: 'office-1' } });
    expect(result.allowed).toBe(true);
  });

  test('estagiário só acessa conversa atribuída', async () => {
    const supabase = supabaseFor({ conversationRow });
    const denied = await verifyConversationAccess({ supabase, conversationId: 'conv-1', user: { id: 'int-1', role: 'estagiario', office_id: 'office-1' } });
    expect(denied.allowed).toBe(false);
    const allowed = await verifyConversationAccess({ supabase, conversationId: 'conv-1', user: { id: 'owner-1', role: 'estagiario', office_id: 'office-1' } });
    expect(allowed.allowed).toBe(true);
  });

  test('ninguém comum acessa conversa de outro escritório', async () => {
    const supabase = supabaseFor({ conversationRow });
    const result = await verifyConversationAccess({ supabase, conversationId: 'conv-1', user: { id: 'admin-1', role: 'admin', office_id: 'office-2' } });
    expect(result.allowed).toBe(false);
  });
});
