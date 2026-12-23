/**
 * Testes de UI do CalendarSettings.
 * Regra: integração com is_active=false NÃO pode aparecer como "Conectado"
 * e deve exibir o motivo da desconexão registrado pelo backend.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import CalendarSettings from '../components/CalendarSettings';

jest.mock('next/router', () => ({
  useRouter: jest.fn()
}));

jest.mock('../lib/api', () => ({
  getAuthHeaders: jest.fn(() => Promise.resolve({ Authorization: 'Bearer test' }))
}));

const mockApiJson = jest.fn();

jest.mock('../lib/apiClient', () => ({
  apiJson: (...args) => mockApiJson(...args),
  apiCall: jest.fn()
}));

describe('CalendarSettings - estado da integração Google', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('integração inativa NÃO aparece como Conectado e mostra motivo + dica OAuth', async () => {
    mockApiJson.mockResolvedValueOnce({
      integrations: [{
        provider: 'google',
        email: 'user@gmail.com',
        is_active: false,
        connected_at: '2026-12-08T23:04:09Z',
        last_sync_error: 'invalid_grant: Token has been expired or revoked.'
      }],
      icalUrl: null
    });

    render(<CalendarSettings />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Conectar Google Calendar/i })).toBeInTheDocument();
    });

    // Não mostra badge "Conectado" para integração morta
    expect(screen.queryByText(/Conectado - user@gmail.com/)).not.toBeInTheDocument();

    // Mostra o motivo e a dica sobre modo Testing/expiração de 7 dias
    expect(screen.getByText(/invalid_grant: Token has been expired or revoked/i)).toBeInTheDocument();
    expect(screen.getByText(/Testing/i)).toBeInTheDocument();
    expect(screen.getByText(/myaccount\.google\.com\/permissions/i)).toBeInTheDocument();
  });

  test('integração ativa mostra badge Conectado', async () => {
    mockApiJson.mockResolvedValueOnce({
      integrations: [{
        provider: 'google',
        email: 'user@gmail.com',
        is_active: true,
        connected_at: '2026-12-08T23:04:09Z'
      }],
      icalUrl: null
    });

    render(<CalendarSettings />);

    await waitFor(() => {
      expect(screen.getAllByText(/Conectado - user@gmail.com/).length).toBeGreaterThan(0);
    });
    expect(screen.getByRole('button', { name: /Desconectar/i })).toBeInTheDocument();
  });

  test('integração inativa sem erro não exibe bloco de motivo', async () => {
    mockApiJson.mockResolvedValueOnce({
      integrations: [{ provider: 'google', is_active: false }],
      icalUrl: null
    });

    render(<CalendarSettings />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Conectar Google Calendar/i })).toBeInTheDocument();
    });
    expect(screen.queryByText(/Motivo registrado/i)).not.toBeInTheDocument();
  });
});
