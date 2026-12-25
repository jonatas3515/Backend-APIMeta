import React from 'react';
import { render, act, waitFor } from '@testing-library/react';
import { AuthProvider, useAuth } from '../lib/useAuth';

const mockUsersSingle = jest.fn();
const mockOfficeMaybeSingle = jest.fn();
const mockSignInWithPassword = jest.fn();
const mockSetSession = jest.fn();
const mockSignOut = jest.fn();
const mockGetSession = jest.fn();

jest.mock('../lib/supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: (...args) => mockGetSession(...args),
      signInWithPassword: (...args) => mockSignInWithPassword(...args),
      setSession: (...args) => mockSetSession(...args),
      signOut: (...args) => mockSignOut(...args),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: jest.fn() } } })
    },
    from: (table) => ({
      select: () => ({
        eq: () => table === 'users'
          ? { single: mockUsersSingle }
          : { maybeSingle: mockOfficeMaybeSingle }
      })
    })
  }
}));

let authContext;
function Probe() {
  authContext = useAuth();
  return React.createElement('div', null, authContext.profile ? authContext.profile.email : 'sem-perfil');
}

async function renderAuth() {
  render(React.createElement(AuthProvider, null, React.createElement(Probe)));
  await waitFor(() => expect(authContext.loading).toBe(false));
}

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  sessionStorage.setItem('jusjnc_session_active', 'true');
  authContext = null;
  mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
  mockSignInWithPassword.mockResolvedValue({
    data: { user: { id: 'auth-1' }, session: { access_token: 'token' } }, error: null
  });
  mockSetSession.mockResolvedValue({
    data: { user: { id: 'auth-1' }, session: { access_token: 'token' } }, error: null
  });
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ success: true, token: 'access-token', refreshToken: 'refresh-token' })
  });
  mockSignOut.mockResolvedValue({ error: null });
  mockOfficeMaybeSingle.mockResolvedValue({ data: { id: 'office-a', name: 'Escritório' }, error: null });
});

test('perfil inativo não conclui login e encerra a sessão Auth', async () => {
  mockUsersSingle.mockResolvedValue({
    data: { id: 'user-1', email: 'advogado@example.com', role: 'advogado', is_active: false, office_id: 'office-a' },
    error: null
  });
  await renderAuth();
  let result;
  await act(async () => { result = await authContext.signIn('advogado@example.com', 'senha'); });
  expect(result.success).toBe(false);
  expect(result.error).toMatch(/Conta inativa/);
  expect(authContext.profile).toBeNull();
  expect(authContext.authUser).toBeNull();
  await waitFor(() => expect(mockSignOut).toHaveBeenCalled());
  expect(sessionStorage.getItem('jusjnc_session_active')).toBeNull();
});

test('perfil ativo conclui login e carrega escritório', async () => {
  mockUsersSingle.mockResolvedValue({
    data: { id: 'user-1', email: 'advogado@example.com', role: 'advogado', is_active: true, office_id: 'office-a' },
    error: null
  });
  await renderAuth();
  let result;
  await act(async () => { result = await authContext.signIn('advogado@example.com', 'senha'); });
  expect(result.success).toBe(true);
  await waitFor(() => expect(authContext.profile?.email).toBe('advogado@example.com'));
  expect(authContext.office?.id).toBe('office-a');
  expect(mockSignOut).not.toHaveBeenCalled();
});
