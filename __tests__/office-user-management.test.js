import { createMocks } from 'node-mocks-http';
import handler from '../pages/api/auth/users';
import { verifyAuthAndGetUser } from '../lib/auth';

const rpc = jest.fn();
const updateUserById = jest.fn();
const createUser = jest.fn();
const deleteUser = jest.fn();
const lookupMaybeSingle = jest.fn();
const existingMaybeSingle = jest.fn();
const insertSingle = jest.fn();
const deleteEq = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: lookupMaybeSingle }),
        ilike: () => ({ maybeSingle: existingMaybeSingle })
      }),
      insert: () => ({ select: () => ({ single: insertSingle }) }),
      delete: () => ({ eq: (...args) => deleteEq(...args) })
    }),
    rpc: (...args) => rpc(...args),
    auth: { admin: {
      updateUserById: (...args) => updateUserById(...args),
      createUser: (...args) => createUser(...args),
      deleteUser: (...args) => deleteUser(...args)
    } }
  })
}));
jest.mock('../lib/auth', () => ({
  verifyAuthAndGetUser: jest.fn(),
  isMasterAdmin: (profile) => Boolean(profile?.is_master ||
    String(profile?.email || '').toLowerCase().trim() === 'jonatascosta.adv@gmail.com')
}));

const admin = { id: 'actor', office_id: 'office-a', role: 'admin', is_master: false };
const intern = {
  id: 'target', office_id: 'office-a', role: 'estagiario',
  is_active: true, auth_user_id: '11111111-1111-1111-1111-111111111111', is_master: false
};

async function request(method, body, actor = admin, target = intern) {
  verifyAuthAndGetUser.mockResolvedValue({ profile: actor });
  lookupMaybeSingle.mockResolvedValue({ data: target, error: null });
  const { req, res } = createMocks({ method, body });
  await handler(req, res);
  return { status: res._getStatusCode(), data: res._getJSONData() };
}

beforeEach(() => {
  jest.clearAllMocks();
  rpc.mockResolvedValue({ data: { id: 'target', role: 'advogado', is_active: true }, error: null });
  updateUserById.mockResolvedValue({ error: null });
  createUser.mockResolvedValue({ data: { user: { id: 'auth-new' } }, error: null });
  deleteUser.mockResolvedValue({ error: null });
  existingMaybeSingle.mockResolvedValue({ data: null, error: null });
  insertSingle.mockResolvedValue({ data: { id: 'new-user' }, error: null });
  deleteEq.mockResolvedValue({ error: null });
});

test('administrador pode promover estagiário por RPC auditada, sem mudar identidade Auth', async () => {
  const result = await request('PATCH', {
    id: 'target', action: 'edit', name: 'Nova advogada', role: 'advogado',
    expected_role: 'estagiario', expected_active: true
  });
  expect(result.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith('manage_office_user', expect.objectContaining({
    p_actor_id: 'actor', p_target_id: 'target', p_action: 'edit',
    p_expected_role: 'estagiario', p_role: 'advogado'
  }));
  expect(updateUserById).not.toHaveBeenCalled();
});

test('estagiário e advogado não podem promover; escritório alheio não pode ser editado', async () => {
  const body = { id: 'target', action: 'edit', name: 'Advogada', role: 'advogado',
    expected_role: 'estagiario', expected_active: true };
  expect((await request('PATCH', body, { ...admin, role: 'estagiario' })).status).toBe(403);
  expect((await request('PATCH', body, { ...admin, role: 'advogado' })).status).toBe(400);
  expect((await request('PATCH', body, admin, { ...intern, office_id: 'office-b' })).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

test('não permite forjar master nem desligar a si mesmo', async () => {
  const body = { id: 'target', action: 'edit', name: 'Nome', role: 'admin',
    expected_role: 'estagiario', expected_active: true };
  expect((await request('PATCH', body)).status).toBe(400);
  expect((await request('PATCH', { ...body, role: 'advogado' }, admin, { ...intern, is_master: true })).status).toBe(403);
  expect((await request('PATCH', { ...body, role: 'advogado' }, admin, { ...intern, id: 'actor' })).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});

test('desligamento exige motivo e só bloqueia Auth depois da transação auditada', async () => {
  const body = { id: 'target', action: 'disable', expected_role: 'estagiario',
    expected_active: true, reason: 'Desligamento do escritório' };
  expect((await request('PATCH', { ...body, reason: '' })).status).toBe(400);
  rpc.mockResolvedValueOnce({ data: { id: 'target', role: 'estagiario', is_active: false }, error: null });
  expect((await request('PATCH', body)).status).toBe(200);
  expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(updateUserById.mock.invocationCallOrder[0]);
  expect(updateUserById).toHaveBeenCalledWith(intern.auth_user_id, { ban_duration: '876000h' });
});

test('falha no bloqueio Auth é reportada como parcial, sem falso sucesso', async () => {
  rpc.mockResolvedValueOnce({ data: { id: 'target', is_active: false }, error: null });
  updateUserById.mockResolvedValueOnce({ error: new Error('Auth unavailable') });
  const result = await request('PATCH', {
    id: 'target', action: 'disable', expected_role: 'estagiario',
    expected_active: true, reason: 'Desligamento'
  });
  expect(result.status).toBe(503);
  expect(result.data.partial).toBe(true);
});

test('rejeita estado desatualizado antes de alterar banco ou Auth', async () => {
  const result = await request('PATCH', {
    id: 'target', action: 'enable', expected_role: 'estagiario',
    expected_active: false, reason: 'Retorno'
  });
  expect(result.status).toBe(409);
  expect(rpc).not.toHaveBeenCalled();
  expect(updateUserById).not.toHaveBeenCalled();
});

test('desliga usuário legado sem vínculo Auth e mantém proteção pelo perfil inativo', async () => {
  rpc.mockResolvedValueOnce({ data: { id: 'target', is_active: false }, error: null });
  const result = await request('PATCH', {
    id: 'target', action: 'disable', expected_role: 'estagiario',
    expected_active: true, reason: 'Desligamento'
  }, admin, { ...intern, auth_user_id: null });
  expect(result.status).toBe(200);
  expect(rpc).toHaveBeenCalled();
  expect(updateUserById).not.toHaveBeenCalled();
});


test('criação registra auditoria e normaliza e-mail antes de concluir', async () => {
  verifyAuthAndGetUser.mockResolvedValue({ profile: admin });
  const { req, res } = createMocks({ method: 'POST', body: {
    name: ' Nova Advogada ', email: ' PESSOA@EXEMPLO.COM ', role: 'advogado', password: 'senha-segura'
  }});
  await handler(req, res);
  expect(res._getStatusCode()).toBe(201);
  expect(createUser).toHaveBeenCalledWith(expect.objectContaining({
    email: 'pessoa@exemplo.com', email_confirm: true,
    user_metadata: { name: 'Nova Advogada' }
  }));
  expect(insertSingle).toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledWith('log_audit', expect.objectContaining({
    p_entity_id: 'new-user', p_action: 'create'
  }));
  expect(deleteUser).not.toHaveBeenCalled();
});

test('falha de auditoria na criação remove apenas a conta recém-criada', async () => {
  verifyAuthAndGetUser.mockResolvedValue({ profile: admin });
  rpc.mockResolvedValueOnce({ data: null, error: new Error('audit failed') });
  const { req, res } = createMocks({ method: 'POST', body: {
    name: 'Nova Advogada', email: 'pessoa@exemplo.com', role: 'advogado', password: 'senha-segura'
  }});
  await handler(req, res);
  expect(res._getStatusCode()).toBe(500);
  expect(deleteEq).toHaveBeenCalledWith('id', 'new-user');
  expect(deleteUser).toHaveBeenCalledWith('auth-new');
});


test('conta master identificada pelo e-mail não pode ser gerida mesmo sem flag no perfil', async () => {
  const result = await request('PATCH', {
    id: 'target', action: 'edit', name: 'Nome', role: 'advogado',
    expected_role: 'estagiario', expected_active: true
  }, admin, { ...intern, is_master: false, email: 'jonatascosta.adv@gmail.com' });
  expect(result.status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
});
