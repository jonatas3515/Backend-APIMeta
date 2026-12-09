const { createMocks } = require('node-mocks-http');

const mockRpc = jest.fn();
const mockVerifyCaseAccess = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({
    rpc: mockRpc,
    from: jest.fn()
  }))
}));

jest.mock('../lib/auth', () => ({
  withAuth: (handler) => async (req, res) => {
    req.user = req.__testUser || { id: 'user-1', role: 'admin', office_id: 'office-1' };
    return handler(req, res);
  }
}));

jest.mock('../lib/caseAuth', () => ({
  verifyCaseAccess: (...args) => mockVerifyCaseAccess(...args)
}));

jest.mock('../lib/cache', () => ({
  clearCacheByPrefix: jest.fn()
}));

const handler = require('../pages/api/cases/fee-receipt').default;

const validBody = {
  case_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  expected_notes: 'notas atuais',
  expected_updated_at: '2026-12-04T12:00:00.000Z',
  idempotency_key: 'fee-receipt:test-0001',
  receipt_note: 'Recebido por transferência'
};

function call(body = validBody, user) {
  const { req, res } = createMocks({
    method: 'POST',
    body,
    __testUser: user
  });
  return handler(req, res).then(() => res);
}

describe('/api/cases/fee-receipt', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockVerifyCaseAccess.mockResolvedValue({ allowed: true, caseId: validBody.case_id });
    mockRpc.mockResolvedValue({
      data: {
        id: validBody.case_id,
        status: 'em_execucao',
        fee_paid: true,
        duplicate: false
      },
      error: null
    });
  });

  test('registra recebimento sem alterar status processual', async () => {
    const res = await call();
    expect(res._getStatusCode()).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('mark_case_fee_received', expect.objectContaining({
      p_case_id: validBody.case_id,
      p_actor_id: 'user-1',
      p_expected_notes: validBody.expected_notes,
      p_expected_updated_at: validBody.expected_updated_at,
      p_idempotency_key: validBody.idempotency_key,
      p_receipt_note: 'Recebido por transferência'
    }));
    expect(res._getJSONData().status).toBe('em_execucao');
  });

  test('retorna duplicate sem tratar como erro', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { id: validBody.case_id, status: 'em_execucao', fee_paid: true, duplicate: true },
      error: null
    });
    const res = await call();
    expect(res._getStatusCode()).toBe(200);
    expect(res._getJSONData().duplicate).toBe(true);
  });

  test('estagiário não registra recebimento', async () => {
    const res = await call(validBody, { id: 'intern-1', role: 'estagiario', office_id: 'office-1' });
    expect(res._getStatusCode()).toBe(403);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test('sem acesso ao caso retorna 403 antes da RPC', async () => {
    mockVerifyCaseAccess.mockResolvedValueOnce({ allowed: false, caseId: null });
    const res = await call();
    expect(res._getStatusCode()).toBe(403);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test('conflito de revisão retorna 409', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '40001', message: 'stale' } });
    const res = await call();
    expect(res._getStatusCode()).toBe(409);
  });


  test('parcela usa RPC transacional específica e confirma apenas a parcela', async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        id: validBody.case_id,
        status: 'em_execucao',
        fee_paid: false,
        installment_number: 1,
        installment_paid: true,
        all_installments_paid: false,
        duplicate: false
      },
      error: null
    });
    const res = await call({ ...validBody, receipt_scope: 'contractual_installment', installment_number: 1 });
    expect(res._getStatusCode()).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('mark_case_fee_installment_received', expect.objectContaining({
      p_case_id: validBody.case_id,
      p_installment_number: 1
    }));
    expect(res._getJSONData().all_installments_paid).toBe(false);
  });

  test('sucumbência usa RPC independente e exige confirmação real do banco', async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        id: validBody.case_id,
        status: 'em_execucao',
        fee_paid: false,
        succumbency_paid: true,
        received_amount: 2000,
        duplicate: false
      },
      error: null
    });
    const res = await call({ ...validBody, receipt_scope: 'succumbency' });
    expect(res._getStatusCode()).toBe(200);
    expect(mockRpc).toHaveBeenCalledWith('mark_case_succumbency_fee_received', expect.objectContaining({
      p_case_id: validBody.case_id
    }));
    expect(res._getJSONData().succumbency_paid).toBe(true);
  });

  test('falso sucesso em parcela não é aceito pela API', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { id: validBody.case_id, installment_paid: false },
      error: null
    });
    const res = await call({ ...validBody, receipt_scope: 'contractual_installment', installment_number: 2 });
    expect(res._getStatusCode()).toBe(500);
  });

  test('rejeita parcela inválida antes da RPC', async () => {
    const res = await call({ ...validBody, receipt_scope: 'contractual_installment', installment_number: 0 });
    expect(res._getStatusCode()).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test('rejeita idempotency_key inválida', async () => {
    const res = await call({ ...validBody, idempotency_key: 'x' });
    expect(res._getStatusCode()).toBe(400);
    expect(mockRpc).not.toHaveBeenCalled();
  });
});
