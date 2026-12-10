import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import SubscriptionModal from '../components/SubscriptionModal';
import { apiJson } from '../lib/apiClient';

jest.mock('../lib/apiClient', () => ({
  apiJson: jest.fn()
}));

const OFFICE_ID = '11111111-1111-4111-8111-111111111111';
const trialEndsAt = '2030-01-15T00:00:00.000Z';

const currentTrial = {
  office: { id: OFFICE_ID, name: 'Nascimento Advogados', plan: 'trial', status: 'trial', trial_ends_at: trialEndsAt },
  subscription: null,
  plan: 'trial',
  trial: { active: true, days_remaining: 14, ends_at: trialEndsAt }
};

const planCatalog = [
  {
    tipo: 'basico',
    nome: 'Básico',
    precoMensal: 0,
    precoAnual: 0,
    precoReferenciaMensal: 24.99,
    precoReferenciaAnual: 249.99,
    seloPromocional: 'Grátis na fase de testes',
    descricaoLanding: 'Beta Aberto',
    funcionalidades: ['calendario', 'ia']
  },
  {
    tipo: 'profissional',
    nome: 'Profissional',
    precoMensal: 49.99,
    precoAnual: 499.99,
    descricaoLanding: 'Plano profissional',
    funcionalidades: ['zapsign', 'multi_usuarios']
  },
  {
    tipo: 'enterprise',
    nome: 'Enterprise',
    precoMensal: 74.99,
    precoAnual: 749.99,
    descricaoLanding: 'Plano enterprise',
    funcionalidades: ['api']
  }
];

function mockApi({ migrateResult = null } = {}) {
  apiJson.mockImplementation((endpoint, options = {}) => {
    if (endpoint === '/api/subscriptions/current') return Promise.resolve(currentTrial);
    if (endpoint === '/api/admin/landing-content') return Promise.resolve({ content: { planos: planCatalog } });
    if (endpoint === '/api/subscriptions/migrate-basic') {
      return Promise.resolve(migrateResult || {
        success: true,
        message: 'Escritório migrado para o Básico gratuito.',
        office: { id: OFFICE_ID, name: 'Nascimento Advogados', plan: 'basico', status: 'active', trial_ends_at: null },
        subscription: { id: 'sub-basic', office_id: OFFICE_ID, plan: 'basico', status: 'active' }
      });
    }
    if (endpoint === '/api/subscriptions/create-checkout') return Promise.resolve({ simulated: true, message: 'Stripe em modo demonstração' });
    return Promise.reject(new Error(`Endpoint inesperado: ${endpoint}`));
  });
}

describe('SubscriptionModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('alterna preços mensal/anual, usa preço riscado do Básico e formata funcionalidades', async () => {
    mockApi();
    render(<SubscriptionModal open onClose={jest.fn()} />);

    expect(await screen.findByText('14 dia(s) restante(s)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mensal' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('R$ 49,99')).toBeInTheDocument();
    expect(screen.getByText('de R$ 24,99/mês')).toBeInTheDocument();
    expect(screen.getByText('Calendário Jurídico')).toBeInTheDocument();
    expect(screen.getByText('Assistente IA')).toBeInTheDocument();
    expect(screen.getByText('Assinatura Eletrônica')).toBeInTheDocument();
    expect(screen.getByText('Múltiplos Usuários')).toBeInTheDocument();
    expect(screen.getByText('Integração API')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Anual' }));

    expect(screen.getByText('R$ 499,99')).toBeInTheDocument();
    expect(screen.getByText('R$ 749,99')).toBeInTheDocument();
    expect(screen.getByText('de R$ 249,99/ano')).toBeInTheDocument();
    expect(screen.getAllByText('/ano')).toHaveLength(3);
  });

  test('migra escritório trial para Básico sem chamar checkout Stripe', async () => {
    mockApi();
    render(<SubscriptionModal open onClose={jest.fn()} />);

    const migrateButton = await screen.findByRole('button', { name: 'Migrar para Básico' });
    fireEvent.click(migrateButton);

    await waitFor(() => {
      expect(apiJson).toHaveBeenCalledWith('/api/subscriptions/migrate-basic', { method: 'POST' });
    });
    expect(apiJson).not.toHaveBeenCalledWith('/api/subscriptions/create-checkout', expect.anything());
    expect(await screen.findByText('Escritório migrado para o Básico gratuito.')).toBeInTheDocument();
    expect(screen.queryByText(/dia\(s\) restante\(s\)/)).not.toBeInTheDocument();
    expect(screen.getByText('PLANO ATUAL')).toBeInTheDocument();
    expect(screen.getByText('basico')).toBeInTheDocument();
  });

  test('envia billing_cycle yearly para checkout do plano pago', async () => {
    mockApi();
    render(<SubscriptionModal open onClose={jest.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Anual' }));
    fireEvent.click(screen.getByRole('button', { name: 'Contratar Profissional' }));

    await waitFor(() => {
      expect(apiJson).toHaveBeenCalledWith('/api/subscriptions/create-checkout', {
        method: 'POST',
        body: JSON.stringify({ plan: 'profissional', billing_cycle: 'yearly' })
      });
    });
  });
});
