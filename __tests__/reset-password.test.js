import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ResetPassword from '../pages/auth/reset-password';

const getSession = jest.fn();
const getUser = jest.fn();
const updateUser = jest.fn();
const signOut = jest.fn();

jest.mock('../lib/supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: (...args) => getSession(...args),
      getUser: (...args) => getUser(...args),
      updateUser: (...args) => updateUser(...args),
      signOut: (...args) => signOut(...args)
    }
  }
}));

beforeEach(() => {
  jest.clearAllMocks();
  getSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } }, error: null });
  getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  updateUser.mockResolvedValue({ error: null });
  signOut.mockResolvedValue({ error: null });
});

test('não oferece troca de senha sem sessão verificada', async () => {
  getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
  render(<ResetPassword />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/link inválido ou expirado/i);
  expect(updateUser).not.toHaveBeenCalled();
});

test('confirma a identidade antes de oferecer a troca', async () => {
  getUser.mockResolvedValueOnce({ data: { user: { id: 'other-user' } }, error: null });
  render(<ResetPassword />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/link inválido ou expirado/i);
  expect(updateUser).not.toHaveBeenCalled();
});

test('só confirma depois que o Supabase atualiza a senha', async () => {
  render(<ResetPassword />);
  await screen.findByRole('button', { name: /atualizar senha/i });
  fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'Segura8!' } });
  fireEvent.change(screen.getByLabelText('Confirme a nova senha'), { target: { value: 'Segura8!' } });
  fireEvent.click(screen.getByRole('button', { name: /atualizar senha/i }));
  await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ password: 'Segura8!' }));
  expect(await screen.findByRole('status')).toHaveTextContent(/senha atualizada/i);
  expect(signOut).toHaveBeenCalled();
});

test('rejeita sete caracteres antes de chamar o Supabase', async () => {
  render(<ResetPassword />);
  await screen.findByRole('button', { name: /atualizar senha/i });
  fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'Sete123' } });
  fireEvent.change(screen.getByLabelText('Confirme a nova senha'), { target: { value: 'Sete123' } });
  fireEvent.submit(screen.getByRole('button', { name: /atualizar senha/i }).closest('form'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/pelo menos 8 caracteres/i);
  expect(updateUser).not.toHaveBeenCalled();
});

test('falha de atualização não anuncia sucesso', async () => {
  updateUser.mockResolvedValueOnce({ error: new Error('update failed') });
  render(<ResetPassword />);
  await screen.findByRole('button', { name: /atualizar senha/i });
  fireEvent.change(screen.getByLabelText('Nova senha'), { target: { value: 'uma-senha-longa-de-teste' } });
  fireEvent.change(screen.getByLabelText('Confirme a nova senha'), { target: { value: 'uma-senha-longa-de-teste' } });
  fireEvent.click(screen.getByRole('button', { name: /atualizar senha/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/não foi possível atualizar/i);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(signOut).not.toHaveBeenCalled();
});
