/**
 * Toggle do sino de notificações + navegação pelo card inteiro
 * - Bell: onOpen alterna isNotificationPanelOpen (abre e fecha pelo sino)
 * - Item: clicar no card (não só no botão) navega para a origem e fecha o painel
 */

import React from 'react';
import fs from 'fs';
import path from 'path';
import { renderWithNotifications, screen, waitFor, fireEvent } from './helpers/renderWithNotificationProvider';
import '@testing-library/jest-dom';
import NotificationPanel from '../components/NotificationPanel';
import NotificationBell from '../components/NotificationBell';
import { useRouter } from 'next/router';

global.fetch = jest.fn();
jest.mock('next/router');

const readSource = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('NotificationBell - toggle abre/fecha', () => {
  test('sino chama onOpen (o estado alterna no pai)', () => {
    const onOpen = jest.fn();
    renderWithNotifications(<NotificationBell onOpen={onOpen} />);
    fireEvent.click(screen.getByTestId('notification-bell'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('notification-bell'));
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  test('pages/index.js liga o sino a um toggle (abre e fecha)', () => {
    const src = readSource('pages/index.js');
    const wiring = src.match(/onOpen=\{[^}]*setIsNotificationPanelOpen[^}]*\}/s);
    expect(wiring).not.toBeNull();
    // Deve alternar (negar o valor anterior), não fixar em true
    expect(wiring[0]).toMatch(/!\s*\w+/);
  });
});

describe('NotificationPanel - clique no card navega', () => {
  let mockPush;
  let mockOnClose;
  let mockTriggerRef;

  const notification = {
    id: 'notif-card-1',
    type: 'deadline',
    title: 'Prazo próximo do caso',
    link: '/?tab=cases&caseId=case-uuid-789',
    priority: 'high',
    createdAt: new Date().toISOString(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch.mockReset();
    mockPush = jest.fn(() => Promise.resolve(true));
    mockOnClose = jest.fn();
    useRouter.mockReturnValue({ push: mockPush, pathname: '/', query: {}, asPath: '/' });
    mockTriggerRef = {
      current: {
        getBoundingClientRect: jest.fn(() => ({ top: 50, right: 1200, bottom: 80, left: 1150, width: 50, height: 30 })),
      },
    };
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1366 });
    global.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ notifications: [notification] }) });
  });

  test('clicar no card inteiro navega para a origem e fecha o painel', async () => {
    renderWithNotifications(
      <NotificationPanel isOpen={true} onClose={mockOnClose} triggerRef={mockTriggerRef} />
    );

    await waitFor(() => expect(screen.getByText(notification.title)).toBeInTheDocument());

    // Clica no corpo do card (não no botão de ação)
    const card = screen.getByText(notification.title).closest('.nc-notif-item');
    expect(card).not.toBeNull();
    fireEvent.click(card);

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(notification.link));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockOnClose).toHaveBeenCalled();
  });

  test('card com link válido é acessível por teclado (role/tabIndex)', async () => {
    renderWithNotifications(
      <NotificationPanel isOpen={true} onClose={mockOnClose} triggerRef={mockTriggerRef} />
    );

    await waitFor(() => expect(screen.getByText(notification.title)).toBeInTheDocument());

    const card = screen.getByText(notification.title).closest('.nc-notif-item');
    expect(card).toHaveAttribute('role', 'button');
    expect(card).toHaveAttribute('tabIndex', '0');

    fireEvent.keyDown(card, { key: 'Enter' });
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(notification.link));
  });

  test('clique no botão de ação não dispara navegação duplicada', async () => {
    renderWithNotifications(
      <NotificationPanel isOpen={true} onClose={mockOnClose} triggerRef={mockTriggerRef} />
    );

    await waitFor(() => expect(screen.getByText(notification.title)).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('notification-action'));
    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    expect(mockPush).toHaveBeenCalledTimes(1);
  });
});
