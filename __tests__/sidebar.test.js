/**
 * @jest-environment jsdom
 */

const React = require('react');
require('@testing-library/jest-dom');
const { render } = require('@testing-library/react');

let mockRole = 'advogado';
jest.mock('../lib/useAuth', () => ({
  useAuth: () => ({
    canAccess: (minRole) => {
      const order = { estagiario: 1, advogado: 2, admin: 3 };
      return order[mockRole] >= (order[minRole] || 1);
    },
    signOut: jest.fn()
  })
}));

const Sidebar = require('../components/Sidebar').default;

describe('Sidebar - navegacao mobile e desktop', () => {
  test('advogado ve itens de NAV_ITEMS incluindo Honorarios', () => {
    mockRole = 'advogado';
    const { container } = render(React.createElement(Sidebar, { activeTab: 'chat', widthClass: 'w-56' }));
    const buttons = container.querySelectorAll('button');
    const labels = Array.from(buttons).map((b) => b.textContent);
    expect(labels).toContain('Chat');
    expect(labels).toContain('Casos');
    expect(labels).toContain('Honorários');
  });

  test('estagiario nao ve Honorarios (minRole advogado)', () => {
    mockRole = 'estagiario';
    const { container } = render(React.createElement(Sidebar, { activeTab: 'chat', widthClass: 'w-56' }));
    const buttons = container.querySelectorAll('button');
    const labels = Array.from(buttons).map((b) => b.textContent);
    expect(labels).toContain('Chat');
    expect(labels).toContain('Casos');
    expect(labels).not.toContain('Honorários');
  });

  test('item ativo usa destaque neutro e icones SVG lineares', () => {
    mockRole = 'advogado';
    const { container } = render(React.createElement(Sidebar, { activeTab: 'chat', widthClass: 'w-56' }));
    const desktopNav = container.querySelector('nav.flex-1.flex-col');
    const activeButton = Array.from(desktopNav.querySelectorAll('button')).find((button) => button.title === 'Chat');

    expect(activeButton).toHaveClass('text-white');
    expect(activeButton).toHaveClass('bg-white/[0.04]');
    expect(activeButton).toHaveClass('border-l-[3px]');
    expect(activeButton).toHaveClass('border-l-[var(--office-accent)]');
    expect(activeButton).not.toHaveClass('border');
    expect(activeButton).not.toHaveClass('text-nc-yellow');
    expect(activeButton).not.toHaveClass('border-nc-yellow/30');
    expect(activeButton).toHaveClass('min-h-[44px]');

    const icon = activeButton.querySelector('svg');
    expect(icon).toBeTruthy();
    expect(icon.getAttribute('stroke-width')).toBe('1.75');
    expect(icon.getAttribute('stroke')).toBe('currentColor');

    const label = activeButton.querySelector('span');
    expect(label.textContent).toBe('Chat');
    expect(activeButton).toHaveClass('items-center');
    expect(activeButton).toHaveClass('gap-2.5');
    expect(activeButton).not.toHaveClass('flex-col');
  });
});
