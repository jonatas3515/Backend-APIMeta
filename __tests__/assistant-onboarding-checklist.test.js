import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import AssistantSettingsPanel from '../components/AssistantSettingsPanel';
import { apiJson } from '../lib/apiClient';

jest.mock('../lib/apiClient', () => ({ apiJson: jest.fn() }));

const OFFICE_ID = '22222222-2222-4222-8222-222222222222';

const authProfile = {
  id: 'admin-1',
  role: 'admin',
  office_id: OFFICE_ID,
  is_master: false,
  office: { id: OFFICE_ID, plan: 'basico' }
};

jest.mock('../lib/useAuth', () => ({
  useAuth: () => ({ profile: authProfile })
}));

const genericSettings = {
  office_id: OFFICE_ID,
  read_only: false,
  settings: {
    assistant_name: 'Assistente',
    office_display_name: 'Escritório Novo',
    city: '',
    state: '',
    service_area: '',
    lgpd_notice_text: '',
    privacy_reply_text: '',
    handoff_reply_text: '',
    cancel_reply_text: '',
    handoff_mode: 'explicit_only',
    feature_document_intake: true,
    feature_handoff_human: true
  }
};

const configuredSettings = {
  office_id: OFFICE_ID,
  read_only: false,
  settings: {
    assistant_name: 'Clara',
    office_display_name: 'Escritório Novo',
    city: 'Salvador',
    state: 'BA',
    service_area: 'Direito do Consumidor',
    lgpd_notice_text: 'Aviso LGPD personalizado do escritório.',
    privacy_reply_text: 'Resposta de privacidade.',
    handoff_reply_text: 'Resposta de handoff.',
    cancel_reply_text: 'Resposta de cancelamento.',
    handoff_mode: 'explicit_only',
    feature_document_intake: true,
    feature_handoff_human: true
  }
};

const activeChannel = {
  read_only: false,
  channel: { status: 'active', display_name: 'WhatsApp', phone_number_id: '12345', credentials: {} }
};

const emptyChannel = { read_only: false, channel: null };

function mockApi(settings, channel, documents) {
  apiJson.mockImplementation((endpoint) => {
    if (endpoint.startsWith('/api/office/assistant-settings')) return Promise.resolve(settings);
    if (endpoint.startsWith('/api/office/whatsapp-channel')) return Promise.resolve(channel);
    if (endpoint.startsWith('/api/knowledge/documents')) return Promise.resolve(documents || { documents: [] });
    return Promise.reject(new Error(`endpoint inesperado: ${endpoint}`));
  });
}

describe('AssistantSettingsPanel - checklist de onboarding', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    authProfile.office = { id: OFFICE_ID, plan: 'basico' };
    authProfile.is_master = false;
  });

  test('escritório recém-cadastrado vê o checklist com etapas pendentes', async () => {
    mockApi(genericSettings, emptyChannel);
    render(<AssistantSettingsPanel />);

    const card = await screen.findByTestId('assistant-onboarding');
    expect(card).toBeInTheDocument();
    expect(screen.getByText(/0 de 5 etapas concluídas/)).toBeInTheDocument();
    expect(screen.getByText('Nome personalizado do assistente')).toBeInTheDocument();
    expect(screen.getByText('Canal WhatsApp conectado e ativo')).toBeInTheDocument();
    // Plano básico não tem Base de Conhecimento — item não deve aparecer
    expect(screen.queryByText(/Base de Conhecimento/)).not.toBeInTheDocument();
  });

  test('escritório enterprise recebe item da Base de Conhecimento e conta documentos', async () => {
    authProfile.office = { id: OFFICE_ID, plan: 'enterprise' };
    mockApi(genericSettings, emptyChannel, { documents: [{ id: 'd1' }] });
    render(<AssistantSettingsPanel />);

    await screen.findByTestId('assistant-onboarding');
    expect(screen.getByText(/1\+ documento na Base de Conhecimento/)).toBeInTheDocument();
    await screen.findByText(/1 de 6 etapas concluídas/);
  });

  test('escritório totalmente configurado vê mensagem de conclusão', async () => {
    mockApi(configuredSettings, activeChannel);
    render(<AssistantSettingsPanel />);

    const done = await screen.findByTestId('assistant-onboarding-done');
    expect(done).toHaveTextContent(/Configuração concluída/);
    expect(screen.queryByTestId('assistant-onboarding')).not.toBeInTheDocument();
  });

  test('botão "Fazer depois" oculta o card e persiste no localStorage', async () => {
    mockApi(genericSettings, emptyChannel);
    render(<AssistantSettingsPanel />);

    await screen.findByTestId('assistant-onboarding');
    fireEvent.click(screen.getByRole('button', { name: 'Fazer depois' }));

    expect(screen.queryByTestId('assistant-onboarding')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(`jusjnc_assistant_onboarding_${OFFICE_ID}`)).toBe('1');
  });

  test('checklist dispensado não reaparece em nova renderização', async () => {
    window.localStorage.setItem(`jusjnc_assistant_onboarding_${OFFICE_ID}`, '1');
    mockApi(genericSettings, emptyChannel);
    render(<AssistantSettingsPanel />);

    await screen.findByTestId('assistant-settings-panel');
    expect(screen.queryByTestId('assistant-onboarding')).not.toBeInTheDocument();
  });

  test('perfil somente-leitura (matriz) não exibe checklist', async () => {
    mockApi({ ...genericSettings, read_only: true }, emptyChannel);
    render(<AssistantSettingsPanel />);

    await screen.findByTestId('assistant-settings-panel');
    expect(screen.queryByTestId('assistant-onboarding')).not.toBeInTheDocument();
    expect(screen.queryByTestId('assistant-onboarding-done')).not.toBeInTheDocument();
  });
});
