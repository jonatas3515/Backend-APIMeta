import { createMocks } from 'node-mocks-http';
import handler from '../pages/api/cases/finalize';

const mockRpc = jest.fn();
const mockCaseLookup = jest.fn();
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: (...args) => mockRpc(...args),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => mockCaseLookup() }) }) })
  })
}));
jest.mock('../lib/auth', () => ({
  withAuth: (fn) => (req, res) => {
    req.user = req.__testUser || { id: 'actor-1', role: 'advogado', office_id: 'office-1' };
    return fn(req, res);
  }
}));

const request = {
  case_id: 'case-1', expected_status: 'em_execucao', expected_notes: null,
  expected_updated_at: '2026-11-30T12:00:00.000Z',
  notes: 'Encerramento', expected_task_ids: ['task-1'],
  actions: [{ id: 'task-1', action: 'manter', reason: null }]
};

beforeEach(() => {
  mockRpc.mockReset();
  mockCaseLookup.mockReset();
  mockCaseLookup.mockResolvedValue({ data: { office_id: 'office-1' }, error: null });
});

test('finaliza somente por RPC e retorna confirmacao do banco', async () => {
  mockRpc.mockResolvedValueOnce({ data: { id: 'case-1', status: 'encerrado' }, error: null });
  const { req, res } = createMocks({ method: 'POST', body: request });
  await handler(req, res);
  expect(res._getStatusCode()).toBe(200);
  expect(mockRpc).toHaveBeenCalledWith('finalize_case_with_revision', {
    p_case_id: 'case-1', p_actor_id: 'actor-1',
    p_expected_status: 'em_execucao', p_expected_notes: null,
    p_expected_updated_at: '2026-11-30T12:00:00.000Z',
    p_notes: 'Encerramento', p_expected_task_ids: ['task-1'],
    p_actions: request.actions
  });
});

test('nao envia escrita ao banco para usuario sem permissao', async () => {
  const { req, res } = createMocks({
    method: 'POST', body: request,
    __testUser: { id: 'intern-1', role: 'estagiario', office_id: 'office-1' }
  });
  await handler(req, res);
  expect(res._getStatusCode()).toBe(403);
  expect(mockRpc).not.toHaveBeenCalled();
});

test('conflito de estado exige recarregar e nao anuncia sucesso', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: { code: '40001' } });
  const { req, res } = createMocks({ method: 'POST', body: request });
  await handler(req, res);
  expect(res._getStatusCode()).toBe(409);
  expect(res._getJSONData().error).toMatch(/recarregue/i);
});

test('nega tentativa de encerrar caso de outro escritorio', async () => {
  mockCaseLookup.mockResolvedValueOnce({ data: { office_id: 'office-2' }, error: null });
  const { req, res } = createMocks({ method: 'POST', body: request });
  await handler(req, res);
  expect(res._getStatusCode()).toBe(403);
  expect(mockRpc).not.toHaveBeenCalled();
});

test('falha fechado quando a verificacao do escritorio falha', async () => {
  mockCaseLookup.mockResolvedValueOnce({ data: null, error: new Error('database unavailable') });
  const { req, res } = createMocks({ method: 'POST', body: request });
  await handler(req, res);
  expect(res._getStatusCode()).toBe(503);
  expect(mockRpc).not.toHaveBeenCalled();
});
