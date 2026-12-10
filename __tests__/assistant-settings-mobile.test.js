import fs from 'fs';
import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import AssistantSettingsPanel from '../components/AssistantSettingsPanel';
import { apiJson } from '../lib/apiClient';

jest.mock('../lib/apiClient', () => ({ apiJson: jest.fn() }));
jest.mock('../lib/useAuth', () => ({
  useAuth: () => ({
    profile: {
      id: 'admin-b',
      role: 'admin',
      office_id: '11111111-1111-4111-8111-111111111111',
      is_master: false
    }
  })
}));

const settingsResponse = {
  office_id: '11111111-1111-4111-8111-111111111111',
  read_only: false,
  settings: {
    assistant_name: 'Clara',
    office_display_name: 'Escritório B Advocacia',
    city: 'Porto Seguro',
    state: 'BA',
    service_area: 'Direito Civil',
    lgpd_notice_text: 'Aviso LGPD estruturado do escritório B.',
    privacy_reply_text: 'Resposta de privacidade do escritório B.',
    handoff_reply_text: 'Resposta de handoff do escritório B.',
    cancel_reply_text: 'Resposta de cancelamento do escritório B.',
    handoff_mode: 'explicit_only',
    feature_document_intake: true,
    feature_handoff_human: true
  }
};

const channelResponse = {
  read_only: false,
  channel: {
    status: 'active',
    display_name: 'WhatsApp principal',
    phone_number_id: '123456789012345',
    credentials: { access_token: 'encrypted', verify_token: 'missing', app_secret: 'encrypted' }
  }
};

describe('Interface do assistente - responsividade mobile 390x844', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 844 });
    apiJson.mockImplementation((endpoint) => {
      if (endpoint.startsWith('/api/office/assistant-settings')) return Promise.resolve(settingsResponse);
      if (endpoint.startsWith('/api/office/whatsapp-channel')) return Promise.resolve(channelResponse);
      return Promise.reject(new Error(`endpoint inesperado: ${endpoint}`));
    });
  });

  test('renderiza campos, preview e credenciais write-only em viewport 390x844', async () => {
    render(<AssistantSettingsPanel />);

    const panel = await screen.findByTestId('assistant-settings-panel');
    expect(panel).toHaveClass('min-w-0');
    expect(panel).toHaveClass('max-w-full');
    expect(panel).toHaveClass('overflow-x-hidden');
    expect(window.innerWidth).toBe(390);
    expect(window.innerHeight).toBe(844);

    expect(screen.getByDisplayValue('Clara')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Escritório B Advocacia')).toBeInTheDocument();
    expect(screen.getByTestId('assistant-preview')).toBeInTheDocument();
    expect(screen.getByTestId('whatsapp-channel-card')).toBeInTheDocument();
    expect(screen.getAllByPlaceholderText(/Novo .*token|Novo app secret/i)).toHaveLength(3);
    expect(screen.queryByText(/aa11|cc33|ciphertext/i)).not.toBeInTheDocument();
  });

  test('container principal evita overflow horizontal e usa largura fluida', () => {
    const source = fs.readFileSync('components/AssistantSettingsPanel.js', 'utf8');
    expect(source).toContain('min-w-0 max-w-full');
    expect(source).toContain('overflow-x-hidden');
    expect(source).toContain('grid min-w-0');
    expect(source).toContain('xl:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]');
  });

  test('inputs, cards e botoes sao mobile-first e confortaveis no celular', () => {
    const source = fs.readFileSync('components/AssistantSettingsPanel.js', 'utf8');
    expect(source).toContain('w-full min-w-0 rounded-lg');
    expect(source).toContain('grid min-w-0 gap-4 sm:grid-cols-2');
    expect(source).toContain('w-full rounded-lg bg-blue-600');
    expect(source).toContain('w-full rounded-lg bg-emerald-600');
    expect(source).toContain('break-words');
  });

  test('painel esta integrado como aba administrativa sem depender de largura fixa', () => {
    const settings = fs.readFileSync('components/SettingsPanel.js', 'utf8');
    expect(settings).toContain("key: 'assistant'");
    expect(settings).toContain('AssistantSettingsPanel');
    expect(settings).toContain('overflow-x-auto');
    expect(settings).toContain('whitespace-nowrap');
  });
});
