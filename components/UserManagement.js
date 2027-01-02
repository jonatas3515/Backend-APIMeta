import { useState, useEffect } from 'react';
import NavIcon from './NavIcons';
import { useAuth } from '../lib/useAuth';
import { apiJson } from '../lib/apiClient';

export default function UserManagement() {
  const { profile, changePassword } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [actionReason, setActionReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    role: 'estagiario',
    password: ''
  });
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [passwordData, setPasswordData] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [passwordLoading, setPasswordLoading] = useState(false);

  useEffect(() => {
    if (profile?.role && profile.role !== 'estagiario') {
      fetchUsers();
    }
  }, [profile?.role]);

  const fetchUsers = async () => {
    if (profile?.role === 'estagiario') return;
    setLoading(true);
    try {
      const data = await apiJson('/api/auth/users', { method: 'GET' });
      setUsers(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error(err);
      setError(err.message || 'Erro ao conectar com servidor');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setMessage('');
    setError('');

    if (passwordData.newPassword !== passwordData.confirmPassword) {
      setError('As senhas não conferem');
      return;
    }

    if (passwordData.newPassword.length < 8) {
      setError('A nova senha deve ter pelo menos 8 caracteres');
      return;
    }

    setPasswordLoading(true);
    try {
      const result = await changePassword(passwordData.currentPassword, passwordData.newPassword);
      if (result.success) {
        setMessage('Senha alterada com sucesso');
        setPasswordData({ currentPassword: '', newPassword: '', confirmPassword: '' });
        setShowPasswordForm(false);
      } else {
        setError(result.error || 'Erro ao alterar senha');
      }
    } catch (err) {
      setError('Erro ao alterar senha');
    } finally {
      setPasswordLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (!formData.name || (!editingUser && (!formData.email || !formData.password))) {
      setError('Preencha todos os campos');
      return;
    }

    setSaving(true);
    try {
      await apiJson('/api/auth/users', {
        method: editingUser ? 'PATCH' : 'POST',
        body: JSON.stringify(editingUser
          ? { id: editingUser.id, action: 'edit', name: formData.name, role: formData.role,
              expected_role: editingUser.role, expected_active: editingUser.is_active }
          : formData)
      });

      setMessage(editingUser ? 'Usuário atualizado com sucesso' : 'Usuário criado com sucesso');
      setFormData({ name: '', email: '', role: 'estagiario', password: '' });
      setEditingUser(null);
      setShowForm(false);
      await fetchUsers();
    } catch (err) {
      console.error(err);
      setError(err.message || 'Erro ao salvar usuário');
      await fetchUsers();
    } finally {
      setSaving(false);
    }
  };

  const submitStatusChange = async (event) => {
    event.preventDefault();
    if (!pendingAction || !actionReason.trim()) return;
    setSaving(true);
    setError('');
    try {
      await apiJson('/api/auth/users', {
        method: 'PATCH',
        body: JSON.stringify({
          id: pendingAction.id,
          action: pendingAction.is_active ? 'disable' : 'enable',
          expected_role: pendingAction.role,
          expected_active: pendingAction.is_active,
          reason: actionReason.trim()
        })
      });
      setMessage(pendingAction.is_active ? 'Acesso desligado; histórico preservado.' : 'Acesso reativado.');
      setPendingAction(null);
      setActionReason('');
      await fetchUsers();
    } catch (err) {
      console.error(err);
      setError(err.message || 'Erro ao atualizar usuário');
      await fetchUsers();
    } finally {
      setSaving(false);
    }
  };

  const getRoleLabel = (role) => {
    switch (role) {
      case 'admin': return 'Admin';
      case 'advogado': return 'Advogado';
      case 'estagiario': return 'Estagiário';
      default: return role;
    }
  };

  const getRoleColor = (role) => {
    switch (role) {
      case 'admin': return 'nc-badge nc-badge-status-red';
      case 'advogado': return 'nc-badge nc-badge-blue';
      case 'estagiario': return 'nc-badge nc-badge-emerald';
      default: return 'nc-badge nc-badge-neutral';
    }
  };

  const isAdmin = profile?.role === 'admin';
  const isAdvogado = profile?.role === 'advogado';
  const isEstagiario = profile?.role === 'estagiario';
  const canCreateUsers = isAdmin || isAdvogado;
  const canManage = (user) => user.id !== profile?.id &&
    !(user.is_master || (!profile?.is_master && user.role === 'admin')) &&
    (isAdmin || (isAdvogado && user.role === 'estagiario'));
  const startEdit = (user) => {
    setEditingUser(user);
    setFormData({ name: user.name, email: user.email, role: user.role, password: '' });
    setShowForm(true);
    setShowPasswordForm(false);
    setPendingAction(null);
    setMessage('');
    setError('');
  };
  const userActions = (user) => canManage(user) && (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => startEdit(user)}
        className="min-h-11 rounded-lg border border-gray-600 px-3 text-sm text-white">Editar</button>
      <button type="button" onClick={() => { setPendingAction(user); setActionReason(''); setError(''); }}
        className={`min-h-11 rounded-lg border px-3 text-sm ${user.is_active
          ? 'border-red-800 text-red-300' : 'border-emerald-800 text-emerald-300'}`}>
        {user.is_active ? 'Desligar acesso' : 'Reativar'}
      </button>
    </div>
  );

  return (
    <div className="flex-1 flex flex-col bg-[#1B1D1E] overflow-y-auto">
      <div className="flex-1 p-3 sm:p-6 overflow-y-auto">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-6">
        <h2 className="text-2xl font-bold text-white flex items-center gap-2">
          <NavIcon name={isAdmin ? 'users' : isAdvogado ? 'users' : 'user'} size={20} />
          {isAdmin ? 'Gestão de Usuários' : isAdvogado ? 'Gestão de Equipe' : 'Meu Perfil'}
        </h2>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => {
              setShowPasswordForm(!showPasswordForm);
              setShowForm(false);
              setEditingUser(null);
              setMessage('');
              setError('');
            }}
            className="px-2.5 py-1.5 nc-btn rounded-md text-xs font-medium transition inline-flex items-center gap-1.5"
          >
            {showPasswordForm ? 'Cancelar' : <><NavIcon name="lock" size={12} /> Alterar Senha</>}
          </button>
          {canCreateUsers && (
            <button
              onClick={() => {
                setShowForm(!showForm);
                setEditingUser(null);
                setShowPasswordForm(false);
                setMessage('');
                setError('');
                setFormData({ name: '', email: '', role: isAdvogado ? 'estagiario' : 'advogado', password: '' });
              }}
              className="px-2.5 py-1.5 nc-btn-quiet rounded-md text-xs font-medium inline-flex items-center gap-1.5"
            >
              {showForm ? 'Cancelar' : isAdvogado ? '+ Novo Estagiário' : '+ Novo Usuário'}
            </button>
          )}
        </div>
      </div>

      {message && (
        <div className="mb-4 p-3 bg-emerald-950/60 border border-emerald-800/60 text-emerald-300 rounded-lg text-sm">
          {message}
        </div>
      )}

      {error && (
        <div className="mb-4 p-3 bg-red-950/60 border border-red-800/60 text-red-300 rounded-lg text-sm">
          {error}
        </div>
      )}

      {showPasswordForm && (
        <form onSubmit={handlePasswordSubmit} className="mb-6 p-4 border border-gray-800 rounded-xl bg-[#181A1B]">
          <h3 className="font-semibold mb-3 text-white flex items-center gap-1.5"><NavIcon name="lock" size={14} /> Alterar minha senha</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Senha atual</label>
              <input
                type="password"
                value={passwordData.currentPassword}
                onChange={(e) => setPasswordData({ ...passwordData, currentPassword: e.target.value })}
                className="w-full px-3 py-2 bg-[#1B1D1E] border border-gray-800 rounded-lg text-sm text-gray-100 focus:border-nc-yellow focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Nova senha</label>
              <input
                type="password"
                value={passwordData.newPassword}
                onChange={(e) => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                className="w-full px-3 py-2 bg-[#1B1D1E] border border-gray-800 rounded-lg text-sm text-gray-100 focus:border-nc-yellow focus:outline-none"
                required
                minLength={8}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Confirmar nova senha</label>
              <input
                type="password"
                value={passwordData.confirmPassword}
                onChange={(e) => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
                className="w-full px-3 py-2 bg-[#1B1D1E] border border-gray-800 rounded-lg text-sm text-gray-100 focus:border-nc-yellow focus:outline-none"
                required
                minLength={8}
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={passwordLoading}
            className="px-4 py-2 nc-btn-accent font-bold rounded-lg text-sm disabled:opacity-50 transition"
          >
            {passwordLoading ? 'Salvando...' : 'Salvar nova senha'}
          </button>
        </form>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="mb-6 p-4 border border-gray-800 rounded-xl bg-[#181A1B]">
          <h3 className="font-semibold mb-3 text-white">{editingUser ? 'Editar usuário' : 'Criar novo usuário'}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Nome</label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className="w-full px-3 py-2 bg-[#1B1D1E] border border-gray-800 rounded-lg text-sm text-gray-100 focus:border-nc-yellow focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Email</label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                disabled={!!editingUser}
                className="w-full px-3 py-2 bg-[#1B1D1E] border border-gray-800 rounded-lg text-sm text-gray-100 focus:border-nc-yellow focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Papel</label>
              <select
                value={formData.role}
                onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                className="w-full px-3 py-2 bg-[#1B1D1E] border border-gray-800 rounded-lg text-sm text-gray-100 focus:border-nc-yellow focus:outline-none"
              >
                {profile?.is_master && <option value="admin">Admin</option>}
                {isAdmin && <option value="advogado">Advogado</option>}
                <option value="estagiario">Estagiário</option>
              </select>
            </div>
            {!editingUser && <div>
              <label className="block text-sm font-medium text-gray-300 mb-1">Senha inicial</label>
              <input
                type="password"
                value={formData.password}
                onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                className="w-full px-3 py-2 bg-[#1B1D1E] border border-gray-800 rounded-lg text-sm text-gray-100 focus:border-nc-yellow focus:outline-none"
                required
                minLength={8}
              />
            </div>}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-11 px-4 py-2 nc-btn-accent font-bold rounded-lg text-sm disabled:opacity-50 transition"
          >
            {saving ? 'Salvando...' : editingUser ? 'Salvar alterações' : 'Criar Usuário'}
          </button>
        </form>
      )}

      {pendingAction && (
        <form onSubmit={submitStatusChange} className="mb-6 rounded-xl border border-amber-700 p-4 bg-[#181A1B]">
          <h3 className="font-semibold text-white mb-2">
            {pendingAction.is_active ? 'Desligar acesso' : 'Reativar acesso'}: {pendingAction.name}
          </h3>
          <p className="text-sm text-gray-300 mb-3">
            {pendingAction.is_active
              ? 'O acesso será bloqueado; os registros e a autoria serão preservados.'
              : 'O integrante voltará a ter acesso ao escritório.'}
          </p>
          <label className="block text-sm text-gray-300 mb-3">
            Justificativa
            <textarea value={actionReason} onChange={(event) => setActionReason(event.target.value)}
              required maxLength={500} rows={2}
              className="mt-1 block w-full rounded-lg border border-gray-700 bg-[#1B1D1E] p-3 text-white" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving} className="min-h-11 px-4 rounded-lg nc-btn-accent font-semibold disabled:opacity-50">
              {saving ? 'Salvando...' : 'Confirmar'}
            </button>
            <button type="button" onClick={() => setPendingAction(null)}
              className="min-h-11 px-4 rounded-lg border border-gray-600 text-white">Cancelar</button>
          </div>
        </form>
      )}

      {isEstagiario ? (
        <div className="p-4 bg-[#181A1B] border border-gray-800 text-gray-300 rounded-xl text-sm flex items-start gap-2">
          <NavIcon name="graduation" size={16} className="mt-0.5 flex-shrink-0" />
          <span>Seu acesso como <strong className="text-white">Estagiário</strong> permite visualizar e atuar nos casos atribuídos a você. Apenas administradores e advogados têm permissão para cadastrar e gerenciar membros da equipe.</span>
        </div>
      ) : loading ? (
        <p className="text-gray-500">Carregando...</p>
      ) : (
        <>
        <div className="space-y-3 md:hidden">
          {users.length === 0 && <p className="p-4 text-gray-400">Nenhum usuário encontrado</p>}
          {users.map(user => (
            <article key={user.id} className="rounded-xl border border-gray-700 bg-[#181A1B] p-4 text-sm">
              <p className="font-semibold text-white break-words">{user.name}</p>
              <p className="text-gray-400 break-all">{user.email}</p>
              <p className="my-3 text-gray-300">{getRoleLabel(user.role)} · {user.is_active ? 'Ativo' : 'Inativo'}</p>
              {userActions(user)}
            </article>
          ))}
        </div>
        <table className="hidden md:table w-full text-sm">
          <thead>
            <tr className="border-b border-gray-800 bg-[#181A1B]">
              <th className="text-left p-3 font-semibold text-gray-400">Nome</th>
              <th className="text-left p-3 font-semibold text-gray-400">Email</th>
              <th className="text-left p-3 font-semibold text-gray-400">Papel</th>
              <th className="text-left p-3 font-semibold text-gray-400">Status</th>
              <th className="text-left p-3 font-semibold text-gray-400">Ações</th>
            </tr>
          </thead>
          <tbody>
            {users.length === 0 ? (
              <tr>
                <td colSpan="5" className="text-center p-6 text-gray-500">
                  Nenhum usuário encontrado
                </td>
              </tr>
            ) : (
              users.map(user => (
                <tr key={user.id} className="border-b border-gray-800 hover:bg-[#1E2022] transition">
                  <td className="p-3">{user.name}</td>
                  <td className="p-3 text-gray-400">{user.email}</td>
                  <td className="p-3">
                    <span className={`px-2 py-1 rounded text-xs font-medium ${getRoleColor(user.role)}`}>
                      {getRoleLabel(user.role)}
                    </span>
                  </td>
                  <td className="p-3">
                    <span className={`px-2 py-1 rounded text-xs font-medium ${user.is_active ? 'nc-badge nc-badge-status-green' : 'nc-badge nc-badge-status-red'}`}>
                      {user.is_active ? 'Ativo' : 'Inativo'}
                    </span>
                  </td>
                  <td className="p-3">
                    {userActions(user)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        </>
      )}
      </div>
    </div>
  );
}
