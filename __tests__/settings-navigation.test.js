/**
 * @jest-environment jsdom
 */

const React = require('react');
require('@testing-library/jest-dom');
const { render, fireEvent } = require('@testing-library/react');

jest.mock('../lib/useAuth', () => ({
  useAuth: jest.fn(() => ({ profile: { role: 'admin' } }))
}));

jest.mock('../components/UserManagement', () => ({
  __esModule: true,
  default: () => React.createElement('div', null, 'UserManagement')
}));
jest.mock('../components/SignatureSettings', () => ({
  __esModule: true,
  default: () => React.createElement('div', null, 'SignatureSettings')
}));
jest.mock('../components/ProfilePanel', () => ({
  __esModule: true,
  default: () => React.createElement('div', null, 'ProfilePanel')
}));
jest.mock('../components/OfficeSettingsPanel', () => ({
  __esModule: true,
  default: () => React.createElement('div', null, 'Configurações do Escritório')
}));
jest.mock('../components/AssistantSettingsPanel', () => ({
  __esModule: true,
  default: () => React.createElement('div', null, 'AssistantSettingsPanel')
}));

const SettingsPanel = require('../components/SettingsPanel').default;
const { useAuth } = require('../lib/useAuth');

describe('SettingsPanel - navegacao de perfil', () => {
  beforeEach(() => {
    useAuth.mockClear();
  });

  test('estagiario ve apenas subaba Perfil', () => {
    useAuth.mockReturnValue({ profile: { role: 'estagiario' } });
    const { container } = render(React.createElement(SettingsPanel, { initialView: 'profile' }));
    expect(container.textContent).toContain('👤 Perfil');
    expect(container.textContent).not.toContain('👥 Usuários');
    expect(container.textContent).not.toContain('✍️ Assinaturas');
    expect(container.textContent).not.toContain('Assistente IA');
  });

  test('advogado ve Usuarios e Perfil, mas nao Assinatura Eletronica (backend exige admin)', () => {
    useAuth.mockReturnValue({ profile: { role: 'advogado' } });
    const { container } = render(React.createElement(SettingsPanel, { initialView: 'users' }));
    expect(container.textContent).toContain('👥 Usuários');
    expect(container.textContent).not.toContain('✍️ Assinaturas');
    expect(container.textContent).toContain('👤 Perfil');
    expect(container.textContent).not.toContain('Assistente IA');
  });

  test('admin ve Usuarios, Assinatura Eletronica e Perfil', () => {
    useAuth.mockReturnValue({ profile: { role: 'admin' } });
    const { container } = render(React.createElement(SettingsPanel, { initialView: 'users' }));
    expect(container.textContent).toContain('👥 Usuários');
    expect(container.textContent).toContain('✍️ Assinaturas');
    expect(container.textContent).toContain('👤 Perfil');
    expect(container.textContent).toContain('Assistente IA');
  });

  test('alternancia entre subabas funciona', () => {
    useAuth.mockReturnValue({ profile: { role: 'admin' } });
    const { container } = render(React.createElement(SettingsPanel, { initialView: 'users' }));

    expect(container.textContent).toContain('UserManagement');

    const clickTab = (label) => {
      const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent.includes(label));
      expect(button).toBeTruthy();
      fireEvent.click(button);
    };

    clickTab('Assinaturas');
    expect(container.textContent).toContain('SignatureSettings');

    clickTab('Escritório');
    expect(container.textContent).toContain('Configurações do Escritório');

    clickTab('Assistente IA');
    expect(container.textContent).toContain('AssistantSettingsPanel');

    clickTab('Perfil');
    expect(container.textContent).toContain('ProfilePanel');
  });
});
