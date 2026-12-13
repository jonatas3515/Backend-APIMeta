/**
 * Testes - theme_color por escritório (Etapa Visual 2)
 * Cobre o helper de tema, a API /api/office/current (validação, permissão e
 * auditoria) e a quebra do nome do escritório em 2 linhas na sidebar.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { OFFICE_THEME_COLORS, OFFICE_THEMES, normalizeThemeColor, officeThemeVars } from '../lib/officeTheme';

const MATRIX_ID = '00000000-0000-0000-0000-000000000001';

function supabaseBuilder() {
  const chain = {
    from: jest.fn(() => chain),
    select: jest.fn(() => chain),
    order: jest.fn(() => chain),
    eq: jest.fn(() => chain),
    update: jest.fn((payload) => {
      global.__supabaseUpdate = payload;
      return chain;
    }),
    insert: jest.fn((payload) => {
      global.__supabaseInsert = payload;
      return chain;
    }),
    maybeSingle: jest.fn(() => chain),
    single: jest.fn(() => chain),
    then: (onFulfilled) => {
      const next = global.__supabaseQueue ? global.__supabaseQueue.shift() : { data: null, error: null };
      return onFulfilled ? onFulfilled(next) : Promise.resolve(next);
    }
  };
  return chain;
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => supabaseBuilder())
}));

jest.mock('../lib/auth', () => ({
  withAuth: (fn) => (req, res) => {
    req.user = req.__testUser || { role: 'advogado', id: 'user-1' };
    return fn(req, res);
  },
  getTenantOfficeId: (req) => (req?.user?.is_master && (req?.headers?.['x-office-id'] || req?.body?.office_id || req?.query?.office_id)) || req?.user?.office_id || '00000000-0000-0000-0000-000000000001',
  hasMinimumRole: () => true,
  supabaseAdmin: supabaseBuilder()
}));

jest.mock('../lib/apiClient', () => ({
  apiJson: jest.fn((url) => {
    if (url === '/api/office/current') {
      return Promise.resolve(global.__officeData || { id: 'o1', name: 'Neves & Costa Advogados', plan: 'enterprise' });
    }
    return Promise.resolve({});
  })
}));

jest.mock('../lib/useAuth', () => ({
  useAuth: jest.fn(() => ({ profile: { role: 'admin', id: 'u1', office_id: 'o1' } }))
}));

jest.mock('../components/SubscriptionModal', () => () => null);

const officeCurrentHandler = require('../pages/api/office/current').default;
const OfficeBadge = require('../components/OfficeBadge').default;

const { createMocks } = require('node-mocks-http');

describe('officeTheme helper', () => {
  test('lista as 5 cores permitidas', () => {
    expect(OFFICE_THEME_COLORS).toEqual(['red', 'yellow', 'gold', 'blue', 'green']);
    OFFICE_THEME_COLORS.forEach((c) => expect(OFFICE_THEMES[c]).toBeDefined());
  });

  test('normalizeThemeColor faz fallback para yellow em valores inválidos', () => {
    expect(normalizeThemeColor('blue')).toBe('blue');
    expect(normalizeThemeColor('GOLD')).toBe('gold');
    expect(normalizeThemeColor('pink')).toBe('yellow');
    expect(normalizeThemeColor(null)).toBe('yellow');
  });

  test('officeThemeVars retorna os 6 tokens com contraste legível', () => {
    const vars = officeThemeVars('red');
    expect(vars['--office-accent']).toBe('#DC2626');
    expect(vars['--office-accent-soft']).toMatch(/rgba/);
    expect(vars['--office-accent-border']).toMatch(/rgba/);
    expect(vars['--office-accent-text']).toBe('#FFFFFF');
    expect(vars['--office-accent-fg']).toBe('#DC2626');
    expect(vars['--office-accent-fg-light']).toBe('#B91C1C');
    expect(officeThemeVars('gold')['--office-accent-text']).toBe('#111827');
    expect(officeThemeVars('yellow')['--office-accent']).toBe('#FFE600');
    expect(officeThemeVars('yellow')['--office-accent-text']).toBe('#111827');
    // Amarelo/dourado precisam de tom mais fechado para texto sobre fundo branco
    expect(officeThemeVars('yellow')['--office-accent-fg-light']).toBe('#8A6D00');
    expect(officeThemeVars('gold')['--office-accent-fg-light']).toBe('#7A5510');
  });
});

describe('PUT /api/office/current - theme_color', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    global.__supabaseQueue = [];
    global.__supabaseUpdate = undefined;
    global.__supabaseInsert = undefined;
  });

  test('admin do escritório atualiza theme_color e grava auditoria', async () => {
    global.__supabaseQueue = [
      { data: { id: 'o1', theme_color: 'blue' }, error: null },
      { data: null, error: null }
    ];
    const { req, res } = createMocks({
      method: 'PUT',
      body: { theme_color: 'blue' },
      __testUser: { role: 'admin', id: 'u1', office_id: 'o1' }
    });
    await officeCurrentHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(global.__supabaseUpdate.theme_color).toBe('blue');
    expect(global.__supabaseInsert).toMatchObject({
      entity_type: 'office',
      action: 'update_theme_color'
    });
  });

  test('rejeita cor fora da lista com 400', async () => {
    const { req, res } = createMocks({
      method: 'PUT',
      body: { theme_color: 'purple' },
      __testUser: { role: 'admin', id: 'u1', office_id: 'o1' }
    });
    await officeCurrentHandler(req, res);
    expect(res._getStatusCode()).toBe(400);
  });

  test('admin sem office_id não pode alterar a cor da matriz', async () => {
    const { req, res } = createMocks({
      method: 'PUT',
      body: { theme_color: 'red' },
      __testUser: { role: 'admin', id: 'u1' }
    });
    await officeCurrentHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
  });

  test('master pode alterar cor da matriz via x-office-id', async () => {
    global.__supabaseQueue = [
      { data: { id: MATRIX_ID, theme_color: 'yellow' }, error: null },
      { data: null, error: null }
    ];
    const { req, res } = createMocks({
      method: 'PUT',
      body: { theme_color: 'yellow' },
      headers: { 'x-office-id': MATRIX_ID },
      __testUser: { role: 'admin', id: 'u1', is_master: true, office_id: MATRIX_ID }
    });
    await officeCurrentHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(global.__supabaseUpdate.theme_color).toBe('yellow');
  });

  test('advogado do escritório atualiza theme_color (200) e grava auditoria', async () => {
    global.__supabaseQueue = [
      { data: { id: 'o1', theme_color: 'green' }, error: null },
      { data: null, error: null }
    ];
    const { req, res } = createMocks({
      method: 'PUT',
      body: { theme_color: 'green' },
      __testUser: { role: 'advogado', id: 'u2', office_id: 'o1' }
    });
    await officeCurrentHandler(req, res);
    expect(res._getStatusCode()).toBe(200);
    expect(global.__supabaseUpdate.theme_color).toBe('green');
    expect(global.__supabaseInsert).toMatchObject({
      entity_type: 'office',
      action: 'update_theme_color'
    });
  });

  test('advogado NÃO altera outros campos do escritório (403)', async () => {
    const { req, res } = createMocks({
      method: 'PUT',
      body: { theme_color: 'green', name: 'Outro Nome' },
      __testUser: { role: 'advogado', id: 'u2', office_id: 'o1' }
    });
    await officeCurrentHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
    expect(global.__supabaseUpdate).toBeUndefined();
  });

  test('advogado sem office_id não pode alterar a cor da matriz (403)', async () => {
    const { req, res } = createMocks({
      method: 'PUT',
      body: { theme_color: 'green' },
      __testUser: { role: 'advogado', id: 'u2' }
    });
    await officeCurrentHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
    expect(global.__supabaseUpdate).toBeUndefined();
  });

  test('estagiario continua recebendo 403 no theme_color', async () => {
    const { req, res } = createMocks({
      method: 'PUT',
      body: { theme_color: 'green' },
      __testUser: { role: 'estagiario', id: 'u3', office_id: 'o1' }
    });
    await officeCurrentHandler(req, res);
    expect(res._getStatusCode()).toBe(403);
    expect(global.__supabaseUpdate).toBeUndefined();
  });
});

describe('OfficeBadge - nome do escritório em 2 linhas (header)', () => {
  beforeEach(() => { global.__officeData = null; });

  test('separa sufixo na 2ª linha e badge na 3ª', async () => {
    global.__officeData = { id: 'o1', name: 'Neves & Costa Advogados', plan: 'enterprise', status: 'active' };
    render(<OfficeBadge layout="header" />);
    await waitFor(() => expect(screen.getByTestId('office-name-lines')).toBeInTheDocument());
    expect(screen.getByText('Neves & Costa')).toBeInTheDocument();
    expect(screen.getByText('Advogados')).toBeInTheDocument();
    expect(screen.getByTestId('office-plan-badge')).toHaveTextContent('ENTERPRISE');
  });

  test('nome curto também quebra na última palavra', async () => {
    global.__officeData = { id: 'o2', name: 'Nascimento Advogados', plan: 'basico', status: 'active' };
    render(<OfficeBadge layout="header" />);
    await waitFor(() => expect(screen.getByText('Nascimento')).toBeInTheDocument());
    expect(screen.getByText('Advogados')).toBeInTheDocument();
    expect(screen.getByTestId('office-plan-badge')).toHaveTextContent('BÁSICO');
  });

  test('nome de uma palavra exibe apenas uma linha', async () => {
    global.__officeData = { id: 'o3', name: 'AdvocaciaXYZ', plan: 'profissional', status: 'active' };
    render(<OfficeBadge layout="header" />);
    await waitFor(() => expect(screen.getByText('AdvocaciaXYZ')).toBeInTheDocument());
    expect(screen.getByTestId('office-plan-badge')).toHaveTextContent('PRO');
  });
});
