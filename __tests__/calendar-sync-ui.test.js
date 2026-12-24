/**
 * Testes de UI do CaseCalendarSync.
 * Foco na clareza entre data interna e último sync manual.
 */

import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import CaseCalendarSync from '../components/CaseCalendarSync';
import CalendarConnectionNotice from '../components/CalendarConnectionNotice';
import { invalidateCalendarIntegrationCache } from '../lib/calendarIntegrationStatus';

jest.mock('next/router', () => ({
  useRouter: jest.fn()
}));

jest.mock('../lib/api', () => ({
  getAuthHeaders: jest.fn(() => Promise.resolve({ Authorization: 'Bearer test' }))
}));

jest.mock('../lib/safeLogger', () => ({
  safeError: jest.fn()
}));

const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock('../lib/apiClient', () => ({
  apiJson: (url, options = {}) => {
    if ((options.method || 'GET').toUpperCase() === 'GET') {
      return mockGet(url);
    }
    return mockPost(url, options.body);
  },
  apiCall: jest.fn()
}));

const mockGetData = (data) => mockGet.mockResolvedValueOnce(data);

describe('CaseCalendarSync - estados de sincronização', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockReset();
    mockPost.mockReset();
    invalidateCalendarIntegrationCache();
    mockGet.mockResolvedValue({
      integrations: [
        { provider: 'google', is_active: true }
      ]
    });
  });

  const renderComponent = (props = {}) =>
    render(
      <CaseCalendarSync
        eventId="case-001"
        table="cases"
        deadlineDate="2026-09-15"
        title="Prazo de recurso"
        {...props}
      />
    );

  test('nunca sincronizado exibe mensagem adequada', async () => {
    mockGetData({ integrations: [{ provider: 'google', is_active: true }] });
    mockGetData({ synced: false, provider: null, synced_at: null, last_sync_status: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('sync-status')).toHaveTextContent(
        'Ainda não sincronizado com o Google Calendar.'
      );
    });
  });

  test('synced e não alterado não mostra aviso de desatualizado', async () => {
    mockGetData({ integrations: [{ provider: 'google', is_active: true }] });
    mockGetData({
      synced: true,
      provider: 'google',
      synced_at: '2026-09-10T10:00:00.000Z',
      last_sync_status: 'success'
    });

    renderComponent({ internalUpdatedAt: '2026-09-09T12:00:00.000Z' });

    await waitFor(() => {
      expect(screen.getByTestId('sync-status')).toHaveTextContent(
        'Última sincronização com o Google Calendar'
      );
    });

    expect(screen.queryByTestId('outdated-warning')).not.toBeInTheDocument();
    expect(screen.getByTestId('sync-status')).toHaveTextContent(
      'Alterações no sistema são enviadas automaticamente ao Google Calendar.'
    );
  });

  test('alterado depois do sync mostra badge de desatualizado', async () => {
    mockGetData({ integrations: [{ provider: 'google', is_active: true }] });
    mockGetData({
      synced: true,
      provider: 'google',
      synced_at: '2026-09-10T10:00:00.000Z',
      last_sync_status: 'success'
    });

    renderComponent({ internalUpdatedAt: '2026-09-11T12:00:00.000Z' });

    await waitFor(() => {
      expect(screen.getByTestId('outdated-warning')).toHaveTextContent(
        'Google Calendar desatualizado'
      );
    });

    expect(screen.getByTestId('sync-status')).toHaveTextContent(
      'Este item foi alterado no sistema depois da última sincronização com o Google Calendar.'
    );
  });

  test('dados insuficientes não afirma desatualização', async () => {
    mockGetData({ integrations: [{ provider: 'google', is_active: true }] });
    mockGetData({
      synced: true,
      provider: 'google',
      synced_at: '2026-09-10T10:00:00.000Z',
      last_sync_status: 'success'
    });

    renderComponent({ internalUpdatedAt: null });

    await waitFor(() => {
      expect(screen.getByTestId('sync-status')).toHaveTextContent(
        'Última sincronização com o Google Calendar'
      );
    });

    expect(screen.queryByTestId('outdated-warning')).not.toBeInTheDocument();
  });

  test('clique em sincronizar dispara apenas uma chamada', async () => {
    mockGetData({ integrations: [{ provider: 'google', is_active: true }] });
    mockGetData({ synced: false, provider: null, synced_at: null, last_sync_status: null });
    mockPost.mockResolvedValue({ success: true, action: 'sync' });

    renderComponent({ internalUpdatedAt: '2026-09-11T12:00:00.000Z' });

    await waitFor(() => {
      expect(screen.getByTestId('sync-button')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('sync-button'));
    fireEvent.click(screen.getByTestId('sync-button'));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByTestId('sync-message')).toHaveTextContent(
      'Sincronizado com o Google Calendar'
    );
  });

  test('erro mantém estado anterior e exibe mensagem genérica', async () => {
    mockGetData({ integrations: [{ provider: 'google', is_active: true }] });
    mockGetData({
      synced: true,
      provider: 'google',
      synced_at: '2026-09-10T10:00:00.000Z',
      last_sync_status: 'success'
    });
    mockPost.mockRejectedValueOnce(new Error('Google Calendar indisponível'));

    renderComponent({ internalUpdatedAt: '2026-09-11T12:00:00.000Z' });

    await waitFor(() => {
      expect(screen.getByTestId('sync-button')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('sync-button'));

    await waitFor(() => {
      expect(screen.getByTestId('sync-message')).toHaveTextContent(
        'Não foi possível sincronizar com o Google Calendar. Tente novamente.'
      );
    });

    expect(screen.getByTestId('outdated-warning')).toBeInTheDocument();
  });

  test('integração inativa mostra só o botão Conectar e o aviso único exibe o motivo', async () => {
    mockGetData({
      integrations: [{
        provider: 'google',
        is_active: false,
        last_sync_error: 'invalid_grant: Token has been expired or revoked.'
      }]
    });
    mockGetData({ synced: false, provider: null, synced_at: null, last_sync_status: null });

    render(
      <>
        <CalendarConnectionNotice />
        <CaseCalendarSync eventId="case-001" table="cases" deadlineDate="2026-09-15" title="Prazo de recurso" />
      </>
    );

    await waitFor(() => {
      const notice = screen.getByTestId('calendar-connection-notice');
      expect(notice).toHaveTextContent('Google Calendar desconectado');
      expect(notice).toHaveTextContent('invalid_grant');
    });

    const connectButton = screen.getByTestId('connect-button');
    expect(connectButton).toBeInTheDocument();
    expect(connectButton.title).toContain('invalid_grant');
    expect(screen.queryByTestId('disconnect-reason')).not.toBeInTheDocument();
  });

  test('integração inativa sem erro usa motivo genérico no aviso único', async () => {
    mockGetData({ integrations: [{ provider: 'google', is_active: false }] });
    mockGetData({ synced: false, provider: null, synced_at: null, last_sync_status: null });

    render(
      <>
        <CalendarConnectionNotice />
        <CaseCalendarSync eventId="case-001" table="cases" deadlineDate="2026-09-15" title="Prazo de recurso" />
      </>
    );

    await waitFor(() => {
      expect(screen.getByTestId('calendar-connection-notice')).toHaveTextContent('Conexão encerrada');
    });
    expect(screen.getByTestId('connect-button')).toBeInTheDocument();
  });

  test('integração ativa não exibe aviso de desconexão', async () => {
    mockGetData({ integrations: [{ provider: 'google', is_active: true }] });
    mockGetData({ synced: false, provider: null, synced_at: null, last_sync_status: null });

    render(<CalendarConnectionNotice />);

    await waitFor(() => {
      expect(mockGet).toHaveBeenCalled();
    });
    expect(screen.queryByTestId('calendar-connection-notice')).not.toBeInTheDocument();
  });

  test('sem integração alguma exibe só o botão Conectar', async () => {
    mockGetData({ integrations: [] });
    mockGetData({ synced: false, provider: null, synced_at: null, last_sync_status: null });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByTestId('connect-button')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('disconnect-reason')).not.toBeInTheDocument();
  });

  test('várias linhas compartilham uma única consulta de integração', async () => {
    mockGetData({ integrations: [{ provider: 'google', is_active: true }] });
    mockGetData({ synced: false, provider: null, synced_at: null, last_sync_status: null });
    mockGetData({ synced: false, provider: null, synced_at: null, last_sync_status: null });
    mockGetData({ synced: false, provider: null, synced_at: null, last_sync_status: null });

    render(
      <>
        <CaseCalendarSync eventId="c1" table="cases" deadlineDate="2026-09-15" title="A" />
        <CaseCalendarSync eventId="c2" table="cases" deadlineDate="2026-09-16" title="B" />
        <CaseCalendarSync eventId="c3" table="cases" deadlineDate="2026-09-17" title="C" />
      </>
    );

    await waitFor(() => {
      expect(screen.getAllByTestId('sync-button')).toHaveLength(3);
    });

    const integrationCalls = mockGet.mock.calls.filter(([url]) => url === '/api/calendar-integrations');
    expect(integrationCalls).toHaveLength(1);
  });

  test('DOM não contém IDs ou URLs sensíveis do calendário', async () => {
    mockGetData({ integrations: [{ provider: 'google', is_active: true }] });
    mockGetData({
      synced: true,
      provider: 'google',
      synced_at: '2026-09-10T10:00:00.000Z',
      last_sync_status: 'success'
    });

    renderComponent({ internalUpdatedAt: '2026-09-11T12:00:00.000Z' });

    await waitFor(() => {
      expect(screen.getByTestId('sync-status')).toBeInTheDocument();
    });

    const container = document.body.textContent;
    expect(container).not.toContain('calendar.google.com');
    expect(container).not.toContain('eventId-');
    expect(container).not.toContain('external_event_id');
    expect(container).not.toContain('html_link');
  });
});

describe('CaseCalendarSync - falha de carregamento', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockReset();
    mockPost.mockReset();
    invalidateCalendarIntegrationCache();
  });

  test('falha transitória mostra retry em vez de "Conectar"', async () => {
    mockGet.mockImplementation((url) => {
      if (url.includes('sync-status')) return Promise.reject(new Error('network'));
      return Promise.resolve({ integrations: [{ provider: 'google', is_active: true }] });
    });

    render(
      <CaseCalendarSync eventId="case-err" table="cases" deadlineDate="2026-09-15" title="x" />
    );

    await waitFor(() => expect(screen.getByTestId('retry-button')).toBeInTheDocument());
    expect(screen.queryByTestId('connect-button')).not.toBeInTheDocument();

    // retry com sucesso → volta ao estado conectado
    mockGet.mockImplementation((url) => {
      if (url.includes('sync-status')) return Promise.resolve({ synced: false });
      return Promise.resolve({ integrations: [{ provider: 'google', is_active: true }] });
    });
    fireEvent.click(screen.getByTestId('retry-button'));
    await waitFor(() => expect(screen.getByTestId('sync-button')).toBeInTheDocument());
  });
});
