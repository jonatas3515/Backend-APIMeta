import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import UserManagement from '../components/UserManagement';
import { apiJson } from '../lib/apiClient';

jest.mock('../lib/useAuth', () => ({
  useAuth: () => ({
    profile: { id: 'admin', role: 'admin', is_master: false },
    changePassword: jest.fn()
  })
}));
jest.mock('../lib/apiClient', () => ({ apiJson: jest.fn() }));

const intern = {
  id: 'intern', name: 'Pessoa Estagiária', email: 'intern@example.invalid',
  role: 'estagiario', is_active: true, is_master: false
};

beforeEach(() => {
  jest.clearAllMocks();
  apiJson.mockImplementation(async (endpoint, options = {}) =>
    options.method === 'GET' ? [intern] : { success: true });
});

test('admin promove estagiário sem pedir nova senha nem criar outra conta', async () => {
  render(<UserManagement />);
  await screen.findAllByText('Pessoa Estagiária');
  fireEvent.click(screen.getAllByRole('button', { name: 'Editar' })[0]);
  expect(screen.queryByText('Senha inicial')).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'advogado' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(apiJson).toHaveBeenCalledWith('/api/auth/users', expect.objectContaining({
    method: 'PATCH',
    body: expect.stringContaining('"action":"edit"')
  })));
  expect(apiJson.mock.calls.some(([, options]) => options.method === 'POST')).toBe(false);
});

test('desligamento exige motivo e não apaga a conta', async () => {
  render(<UserManagement />);
  await screen.findAllByText('Pessoa Estagiária');
  fireEvent.click(screen.getAllByRole('button', { name: 'Desligar acesso' })[0]);
  fireEvent.change(screen.getByRole('textbox', { name: 'Justificativa' }),
    { target: { value: 'Saída do escritório' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
  await waitFor(() => expect(apiJson).toHaveBeenCalledWith('/api/auth/users', expect.objectContaining({
    method: 'PATCH',
    body: expect.stringContaining('"reason":"Saída do escritório"')
  })));
  expect(apiJson.mock.calls.some(([, options]) => options.method === 'DELETE')).toBe(false);
});
