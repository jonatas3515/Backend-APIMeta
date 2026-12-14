const { createMocks } = require('node-mocks-http');

jest.mock('@/lib/auth', () => ({
  withAuth: (handler) => handler,
  supabaseAdmin: {
    from: jest.fn()
  }
}));

jest.mock('@/lib/logger', () => jest.fn());

const { supabaseAdmin } = require('@/lib/auth');
const feedbackHandler = require('@/pages/api/office/feedback').default;

function mockSupabase({ insertData = { id: 'fb-1' }, basicPlan = { preco_mensal: 0, preco_anual: 0 } } = {}) {
  const insert = jest.fn().mockReturnValue({
    select: jest.fn().mockReturnValue({
      single: jest.fn().mockResolvedValue({ data: insertData, error: null })
    })
  });

  supabaseAdmin.from.mockImplementation((table) => {
    if (table === 'mensagens_admin') return { insert };
    if (table === 'planos') {
      return {
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              maybeSingle: jest.fn().mockResolvedValue({ data: basicPlan, error: null })
            })
          })
        })
      };
    }
    return undefined;
  });

  return insert;
}

function makeRequest({ method = 'POST', body = {}, user }) {
  const { req, res } = createMocks({ method, body });
  req.user = user;
  return { req, res };
}

const basicUser = {
  id: 'user-1',
  name: 'Dr. Beta',
  email: 'beta@escritorio.test',
  role: 'advogado',
  office_id: 'office-basic',
  office: { id: 'office-basic', name: 'Escritório Beta', plan: 'basico', status: 'active' }
};

describe('POST /api/office/feedback', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('envia sugestão/erro do escritório Básico para o canal Admin Master sem aceitar spoofing', async () => {
    const insert = mockSupabase();
    const { req, res } = makeRequest({
      body: {
        tipo: 'erro',
        mensagem: '  Encontrei uma falha\nno filtro\u0007 de casos  ',
        escritorio_id: 'office-spoof'
      },
      user: basicUser
    });

    await feedbackHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      escritorio_id: 'office-basic',
      remetente: 'escritorio',
      assunto: 'Relato de erro',
      mensagem: 'Encontrei uma falha no filtro de casos',
      lida: false
    }));
  });

  it('rejeita mensagem curta, longa ou tipo inválido', async () => {
    mockSupabase();
    const cases = [
      { tipo: 'sugestao', mensagem: 'curta' },
      { tipo: 'sugestao', mensagem: 'x'.repeat(2001) },
      { tipo: 'outro', mensagem: 'Mensagem válida para teste' }
    ];

    for (const body of cases) {
      const { req, res } = makeRequest({ body, user: basicUser });
      await feedbackHandler(req, res);
      expect(res._getStatusCode()).toBe(400);
    }
  });

  it('grava identidade do remetente a partir da sessão', async () => {
    const insert = mockSupabase();
    const { req, res } = makeRequest({
      body: {
        tipo: 'sugestao',
        mensagem: 'Sugestão válida para o canal de suporte',
        sender_name: 'Spoof Name',
        sender_email: 'spoof@evil.test'
      },
      user: basicUser
    });

    await feedbackHandler(req, res);

    expect(res._getStatusCode()).toBe(201);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      sender_user_id: 'user-1',
      sender_name: 'Dr. Beta',
      sender_email: 'beta@escritorio.test'
    }));
  });

  it('bloqueia estagiário (403) — canal restrito a admin e advogado', async () => {
    mockSupabase();
    const estagiario = { ...basicUser, id: 'user-est', role: 'estagiario' };

    const post = makeRequest({
      body: { tipo: 'sugestao', mensagem: 'Mensagem válida para teste' },
      user: estagiario
    });
    await feedbackHandler(post.req, post.res);
    expect(post.res._getStatusCode()).toBe(403);

    const get = makeRequest({ method: 'GET', user: estagiario });
    await feedbackHandler(get.req, get.res);
    expect(get.res._getStatusCode()).toBe(200);
    expect(JSON.parse(get.res._getData()).eligible).toBe(false);
  });

  it('bloqueia matriz, master e planos diferentes do Básico', async () => {
    const blockedUsers = [
      {
        id: 'user-2',
        role: 'admin',
        office_id: '00000000-0000-0000-0000-000000000001',
        office: { id: '00000000-0000-0000-0000-000000000001', name: 'Neves & Costa Advogados', plan: 'basico' }
      },
      {
        id: 'user-3',
        role: 'advogado',
        office_id: 'office-pro',
        office: { id: 'office-pro', name: 'Escritório Pro', plan: 'profissional' }
      },
      {
        id: 'user-4',
        role: 'admin',
        is_master: true,
        office_id: 'office-master',
        office: { id: 'office-master', name: 'Escritório Master', plan: 'basico' }
      }
    ];

    for (const user of blockedUsers) {
      const { req, res } = makeRequest({
        body: { tipo: 'sugestao', mensagem: 'Mensagem válida para teste' },
        user
      });
      await feedbackHandler(req, res);
      expect(res._getStatusCode()).toBe(403);
    }
  });

  it('não habilita o canal quando o plano Básico volta a ser pago', async () => {
    mockSupabase({ basicPlan: { preco_mensal: 24.99, preco_anual: 249.99 } });

    const get = makeRequest({ method: 'GET', user: basicUser });
    await feedbackHandler(get.req, get.res);
    expect(get.res._getStatusCode()).toBe(200);
    expect(JSON.parse(get.res._getData()).eligible).toBe(false);

    const post = makeRequest({
      body: { tipo: 'sugestao', mensagem: 'Mensagem válida para teste' },
      user: basicUser
    });
    await feedbackHandler(post.req, post.res);
    expect(post.res._getStatusCode()).toBe(403);
  });
});
