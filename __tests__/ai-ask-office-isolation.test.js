const fs = require('fs');
const path = require('path');

jest.mock('../lib/supabaseServer', () => ({
  supabaseServer: { rpc: jest.fn(), from: jest.fn() }
}));

jest.mock('../lib/safeLogger', () => ({ safeLog: jest.fn(), safeError: jest.fn() }));

const { supabaseServer } = require('../lib/supabaseServer');
const { searchKnowledge } = require('../lib/knowledgeSearch');

describe('searchKnowledge — isolamento por office_id', () => {
  beforeEach(() => jest.clearAllMocks());

  function mockRpc(chunks, officeByDocId) {
    supabaseServer.rpc.mockResolvedValue({ data: chunks, error: null });
    const inOp = jest.fn(async () => ({
      data: Object.entries(officeByDocId).map(([id, office_id]) => ({ id, office_id })),
      error: null
    }));
    const select = jest.fn(() => ({ in: inOp }));
    supabaseServer.from.mockImplementation((table) => {
      expect(table).toBe('knowledge_documents');
      return { select };
    });
    return { inOp, select };
  }

  test('sem officeId retorna tudo (comportamento legado)', async () => {
    mockRpc(
      [{ id: 'c1', document_id: 'd1', title: 'A', content: 'x', rank: 0.9 }],
      { d1: 'office-1' }
    );
    const { results } = await searchKnowledge({ query: 'prazo recurso', limit: 5 });
    expect(results).toHaveLength(1);
  });

  test('com officeId descarta chunks de documentos de outro escritório', async () => {
    mockRpc(
      [
        { id: 'c1', document_id: 'd1', title: 'Doc do escritório', content: 'a', rank: 0.9 },
        { id: 'c2', document_id: 'd2', title: 'Doc de OUTRO escritório', content: 'vazou', rank: 0.95 }
      ],
      { d1: 'office-1', d2: 'office-2' }
    );
    const { results } = await searchKnowledge({ query: 'prazo recurso', limit: 5, officeId: 'office-1' });
    expect(results).toHaveLength(1);
    expect(results[0].document_id).toBe('d1');
    expect(results.map(r => r.content)).not.toContain('vazou');
  });

  test('documento sem office_id não é retornado para outro escritório', async () => {
    mockRpc(
      [{ id: 'c1', document_id: 'd9', title: 'Órfão', content: 'x', rank: 0.9 }],
      {} // doc não existe / sem office
    );
    const { results } = await searchKnowledge({ query: 'prazo recurso', limit: 5, officeId: 'office-1' });
    expect(results).toHaveLength(0);
  });
});

describe('/api/ai/ask — contrato de isolamento (inspeção de fonte)', () => {
  const askSrc = fs.readFileSync(path.join(__dirname, '..', 'pages', 'api', 'ai', 'ask.js'), 'utf8');
  const searchSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'knowledgeSearch.js'), 'utf8');

  test('endpoint busca o office_id do perfil e o passa ao searchKnowledge', () => {
    expect(askSrc).toMatch(/office_id/);
    expect(askSrc).toMatch(/officeId\s*:/);
  });

  test('searchKnowledge aceita officeId e filtra pós-RPC', () => {
    expect(searchSrc).toMatch(/officeId/);
    expect(searchSrc).toMatch(/knowledge_documents/);
  });
});
