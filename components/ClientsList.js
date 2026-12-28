import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { formatPhone } from '../lib/formatters';
import { displayClientName } from '../lib/clientDisplay';
import { apiJson } from '../lib/apiClient';
import { useAuth } from '../lib/useAuth';
import NavIcon from './NavIcons';

function calcAge(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - d.getFullYear();
  const m = today.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < d.getDate())) {
    age--;
  }
  return age >= 0 ? age : null;
}

function formatBirthday(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '-';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const age = calcAge(dateStr);
  return age !== null ? `${day}/${month} (${age} anos)` : `${day}/${month}`;
}


export default function ClientsList({ onSelectClient }) {
  const { office } = useAuth();
  const defaultState = office?.address_state || 'BA';
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [letterFilter, setLetterFilter] = useState('');
  const [editingClient, setEditingClient] = useState(null);
  const [editingName, setEditingName] = useState('');
  const [editingBirthDate, setEditingBirthDate] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [expandedId, setExpandedId] = useState(null);

  // Modal Novo Cliente
  const [showNewModal, setShowNewModal] = useState(false);
  const [savingNew, setSavingNew] = useState(false);
  const [newClientError, setNewClientError] = useState('');
  const [editClientError, setEditClientError] = useState('');
  const [newClient, setNewClient] = useState({
    client_name: '',
    client_phone: '',
    person_type: 'fisica',
    document_number: '',
    email: '',
    birth_or_foundation_date: '',
    municipality: '',
    state: defaultState
  });

  useEffect(() => {
    fetchClients();

    let debounceTimer = null;
    const subscription = supabase
      .channel('chat-clients-changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversations' },
        () => {
          clearTimeout(debounceTimer);
          debounceTimer = setTimeout(fetchClients, 800);
        }
      )
      .subscribe();

    return () => {
      clearTimeout(debounceTimer);
      subscription.unsubscribe();
    };
  }, []);

  const fetchClients = async () => {
    try {
      const { data, error } = await supabase
        .from('conversations')
        .select('id, client_name, client_phone, person_type, document_number, email, birth_or_foundation_date, municipality, state, created_at, updated_at, msg_count:messages(count), last_msg:messages(created_at)')
        .order('created_at', { referencedTable: 'last_msg', ascending: false })
        .limit(1, { referencedTable: 'last_msg' })
        .order('client_name', { ascending: true });

      if (error) throw error;
      setClients(data || []);
      setLoading(false);
    } catch (error) {
      console.error('Erro ao buscar clientes:', error);
      setLoading(false);
    }
  };

  const handleCreateClient = async (e) => {
    e.preventDefault();
    setNewClientError('');
    if (!newClient.client_name.trim() || !newClient.client_phone.trim()) {
      setNewClientError('Nome e WhatsApp são obrigatórios');
      return;
    }

    setSavingNew(true);
    try {
      const data = await apiJson('/api/clients', {
        method: 'POST',
        body: JSON.stringify({
          client_name: newClient.client_name.trim(),
          client_phone: newClient.client_phone,
          person_type: newClient.person_type,
          document_number: newClient.document_number.trim() || null,
          email: newClient.email.trim() || null,
          birth_or_foundation_date: newClient.birth_or_foundation_date || null,
          municipality: newClient.municipality.trim() || null,
          state: newClient.state || defaultState
        })
      });

      setShowNewModal(false);
      setNewClient({
        client_name: '',
        client_phone: '',
        person_type: 'fisica',
        document_number: '',
        email: '',
        birth_or_foundation_date: '',
        municipality: '',
        state: defaultState
      });

      await fetchClients();
      if (onSelectClient && data?.client) {
        onSelectClient(data.client);
      }
    } catch (err) {
      console.error('Erro ao criar cliente:', err);
      setNewClientError(err.message || 'Erro ao cadastrar cliente. Tente novamente.');
    } finally {
      setSavingNew(false);
    }
  };

  const handleSaveEditClient = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!editingClient || !editingName.trim() || savingEdit) return;
    setEditClientError('');
    setSavingEdit(true);
    try {
      const { error } = await supabase
        .from('conversations')
        .update({
          client_name: editingName.trim(),
          birth_or_foundation_date: editingBirthDate || null
        })
        .eq('id', editingClient.id);

      if (error) throw error;
      setEditingClient(null);
      await fetchClients();
    } catch (error) {
      console.error('Erro ao atualizar dados do cliente:', error);
      setEditClientError('Erro ao atualizar dados do cliente. Tente novamente.');
    } finally {
      setSavingEdit(false);
    }
  };

  const filteredClients = clients.filter(client => {
    const search = searchTerm.toLowerCase();
    const searchDigits = searchTerm.replace(/\D/g, '');
    const name = client.client_name?.toLowerCase() || '';
    const phone = client.client_phone || '';
    const phoneDigits = phone.replace(/\D/g, '');
    const email = client.email?.toLowerCase() || '';
    const documentDigits = (client.document_number || '').replace(/\D/g, '');

    const matchesPhone = searchDigits.length >= 4 && (
      phoneDigits.includes(searchDigits) ||
      (searchDigits.length >= 8 && phoneDigits.endsWith(searchDigits.slice(-8)))
    );

    const matchesSearch =
      name.includes(search) ||
      phone.includes(search) ||
      matchesPhone ||
      email.includes(search) ||
      (searchDigits.length > 0 && documentDigits.includes(searchDigits));

    const matchesLetter = !letterFilter || name.startsWith(letterFilter.toLowerCase());

    return matchesSearch && matchesLetter;
  });

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-nc-surface">
        <p className="text-gray-400">Carregando clientes...</p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-[#181A1B] text-gray-100 min-h-0">
      {/* Header */}
      <div className="bg-[#1B1D1E] border-b border-white/[0.06] p-4">
        <div className="flex items-center justify-between mb-3">
          <h1 className="text-xl md:text-2xl font-bold text-white flex items-center gap-2">
            <NavIcon name="people" size={20} /> Lista de Clientes
          </h1>
          <button
            onClick={() => { setNewClientError(''); setShowNewModal(true); }}
            className="px-2.5 py-1.5 rounded-md nc-btn-accent font-semibold text-xs hover:brightness-110 transition shadow-sm flex items-center gap-1"
            data-testid="btn-novo-cliente"
          >
            <NavIcon name="plus" size={13} /> Novo Cliente
          </button>
        </div>

        {/* Barra de pesquisa */}
        <div className="mb-3">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Pesquisar por nome, telefone, CPF/CNPJ ou e-mail..."
            className="w-full px-3 py-2 bg-[#1E2022] border border-white/[0.10] rounded-xl text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-[var(--office-accent)]"
          />
        </div>

        {/* Filtro por letra */}
        <div className="flex gap-1 flex-wrap">
          <button
            onClick={() => setLetterFilter('')}
            className={`px-2 py-1 text-xs font-medium rounded transition ${
              letterFilter === ''
                ? 'nc-btn-accent font-bold shadow-sm'
                : 'bg-[#1E2022] text-gray-300 border border-white/[0.10] hover:text-white hover:border-white/[0.20]'
            }`}
          >
            Todos
          </button>
          {alphabet.map(letter => (
            <button
              key={letter}
              onClick={() => setLetterFilter(letter)}
              className={`px-2 py-1 text-xs font-medium rounded transition ${
                letterFilter === letter
                  ? 'nc-btn-accent font-bold shadow-sm'
                  : 'bg-[#1E2022] text-gray-300 border border-white/[0.10] hover:text-white hover:border-white/[0.20]'
              }`}
            >
              {letter}
            </button>
          ))}
        </div>
      </div>

      {/* Lista de clientes - UMA LINHA POR CLIENTE */}
      <div className="flex-1 overflow-y-auto">
        {filteredClients.length === 0 ? (
          <div className="text-center text-gray-500 mt-10">
            <p className="text-xl text-gray-500"><NavIcon name="people" size={24} className="inline-block" /></p>
            <p className="mt-2">
              {searchTerm || letterFilter ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado ainda'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.04]">
            {/* Header da tabela */}
            <div className="sticky top-0 bg-[#1E2022] px-4 py-2.5 text-xs font-bold text-gray-400 grid grid-cols-12 gap-2 border-b border-white/[0.06]">
              <div className="col-span-1">#</div>
              <div className="col-span-5 md:col-span-3">Nome</div>
              <div className="col-span-5 md:col-span-2">Telefone</div>
              <div className="hidden md:col-span-2 md:block"><span className="inline-flex items-center gap-1"><NavIcon name="cake" size={12} /> Aniversário / Idade</span></div>
              <div className="hidden md:col-span-2 md:block">Último Contato</div>
              <div className="hidden md:col-span-1 md:block">Msgs</div>
              <div className="col-span-1">Ações</div>
            </div>

            {/* Linhas de clientes */}
            {filteredClients.map((client, index) => (
              <div
                key={client.id}
                onClick={() => onSelectClient && onSelectClient(client)}
                className="px-4 py-2.5 hover:bg-[#1E2022]/70 transition grid grid-cols-12 gap-2 items-center text-sm cursor-pointer border-b border-white/[0.04] text-gray-200"
              >
                <div className="col-span-1 font-semibold text-gray-400">{index + 1}</div>

                <div className="col-span-5 md:col-span-3">
                  <span
                    className="text-white font-semibold cursor-pointer md:cursor-default"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedId(expandedId === client.id ? null : client.id);
                    }}
                  >
                    {displayClientName(client, { formatPhone })}
                    <span
                      className={`ml-1.5 text-[10px] px-1 py-0.5 rounded font-medium align-middle ${
                        client.person_type === 'juridica'
                          ? 'bg-neutral-800/80 text-neutral-300 border border-white/[0.10] font-bold'
                          : 'bg-neutral-800/80 text-neutral-300 border border-white/[0.10] font-bold'
                      }`}
                    >
                      {client.person_type === 'juridica' ? 'PJ' : 'PF'}
                    </span>
                  </span>
                </div>

                <div className="col-span-5 md:col-span-2 text-gray-300">
                  <span className="inline-flex items-center gap-1"><NavIcon name="phone" size={12} className="text-gray-500" /> {formatPhone(client.client_phone) || <span className="text-gray-500 italic text-xs">Não informado</span>}</span>
                </div>

                <div className="hidden md:col-span-2 md:block text-xs font-medium text-gray-300">
                  {formatBirthday(client.birth_or_foundation_date)}
                </div>

                <div className="hidden md:col-span-2 md:block text-gray-400 text-xs">
                  {client.last_msg?.[0]?.created_at
                    ? new Date(client.last_msg[0].created_at).toLocaleDateString('pt-BR')
                    : '—'}
                </div>

                <div className="hidden md:col-span-1 md:block text-center">
                  <span className="inline-block bg-[var(--office-accent-soft)] text-[var(--office-accent-fg)] border border-[var(--office-accent-border)] px-2 py-0.5 rounded text-xs font-medium">
                    {client.msg_count?.[0]?.count || 0}
                  </span>
                </div>

                <div className="col-span-1">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingClient(client);
                      setEditClientError('');
                      setEditingName(client.client_name || '');
                      setEditingBirthDate(client.birth_or_foundation_date ? client.birth_or_foundation_date.slice(0, 10) : '');
                    }}
                    className="text-gray-400 hover:text-[var(--office-accent-fg)] text-xs font-medium p-1.5 hover:bg-white/[0.08] rounded transition inline-flex"
                    title="Editar nome e data de nascimento"
                  >
                    <NavIcon name="pencil" size={14} />
                  </button>
                </div>

                {expandedId === client.id && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="col-span-12 md:hidden bg-[#181A1B] rounded p-2 mt-1"
                  >
                    <div className="grid grid-cols-3 gap-2 text-xs text-gray-400">
                      <div>
                        <span className="block text-gray-400 text-[10px]">Primeiro Contato</span>
                        {new Date(client.created_at).toLocaleDateString('pt-BR')}
                      </div>
                      <div>
                        <span className="block text-gray-400 text-[10px]">Último Contato</span>
                        {client.last_msg?.[0]?.created_at
                          ? new Date(client.last_msg[0].created_at).toLocaleDateString('pt-BR')
                          : '—'}
                      </div>
                      <div>
                        <span className="block text-gray-400 text-[10px]">Mensagens</span>
                        <span className="inline-block bg-[var(--office-accent-soft)] text-[var(--office-accent-fg)] border border-[var(--office-accent-border)] px-2 py-0.5 rounded text-xs font-medium">
                          {client.msg_count?.[0]?.count || 0}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer com estatísticas */}
      <div className="bg-[#181A1B] border-t border-white/[0.06] px-4 py-3 text-sm text-gray-400">
        <span>Total: <strong>{clients.length}</strong> | Exibindo: <strong>{filteredClients.length}</strong></span>
      </div>

      {/* Modal Novo Cliente */}
      {showNewModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={() => setShowNewModal(false)}>
          <div className="bg-[#1B1D1E] rounded-xl shadow-2xl w-full max-w-lg overflow-hidden border border-white/[0.06]" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 bg-[#1B1D1E] border-b border-white/[0.06] flex justify-between items-center text-white">
              <h3 className="font-bold text-base text-white flex items-center gap-2">
                <NavIcon name="plus" size={15} /> Cadastrar Novo Cliente
              </h3>
              <button onClick={() => setShowNewModal(false)} className="text-gray-400 hover:text-white"><NavIcon name="x" size={16} /></button>
            </div>
            <form onSubmit={handleCreateClient} className="p-5 space-y-3">
              {newClientError && (
                <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200" role="alert">
                  {newClientError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-gray-300 mb-1">Nome Completo *</label>
                <input
                  type="text"
                  required
                  placeholder="Nome do cliente ou razão social"
                  value={newClient.client_name}
                  onChange={(e) => setNewClient({ ...newClient, client_name: e.target.value })}
                  className="w-full px-3 py-2 bg-[#1E2022] border border-white/[0.10] rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-[var(--office-accent)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-1">WhatsApp / Telefone *</label>
                  <input
                    type="tel"
                    required
                    placeholder="73999999999"
                    value={newClient.client_phone}
                    onChange={(e) => setNewClient({ ...newClient, client_phone: e.target.value })}
                    className="w-full px-3 py-2 bg-[#1E2022] border border-white/[0.10] rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-[var(--office-accent)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-1">Tipo de Pessoa</label>
                  <select
                    value={newClient.person_type}
                    onChange={(e) => setNewClient({ ...newClient, person_type: e.target.value })}
                    className="w-full px-3 py-2 bg-[#1E2022] border border-white/[0.10] rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-[var(--office-accent)]"
                  >
                    <option value="fisica">Pessoa Física (CPF)</option>
                    <option value="juridica">Pessoa Jurídica (CNPJ)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-1">
                    {newClient.person_type === 'juridica' ? 'CNPJ' : 'CPF'}
                  </label>
                  <input
                    type="text"
                    placeholder={newClient.person_type === 'juridica' ? '00.000.000/0001-00' : '000.000.000-00'}
                    value={newClient.document_number}
                    onChange={(e) => setNewClient({ ...newClient, document_number: e.target.value })}
                    className="w-full px-3 py-2 bg-[#1E2022] border border-white/[0.10] rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-[var(--office-accent)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-1">
                    {newClient.person_type === 'juridica' ? 'Data de Fundação' : 'Data de Nascimento'}
                  </label>
                  <input
                    type="date"
                    value={newClient.birth_or_foundation_date}
                    onChange={(e) => setNewClient({ ...newClient, birth_or_foundation_date: e.target.value })}
                    className="w-full px-3 py-2 bg-[#1E2022] border border-white/[0.10] rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-[var(--office-accent)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-gray-300 mb-1">E-mail</label>
                  <input
                    type="email"
                    placeholder="cliente@exemplo.com"
                    value={newClient.email}
                    onChange={(e) => setNewClient({ ...newClient, email: e.target.value })}
                    className="w-full px-3 py-2 bg-[#1E2022] border border-white/[0.10] rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-[var(--office-accent)]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-300 mb-1">Município/UF</label>
                  <input
                    type="text"
                    placeholder="Ilhéus / BA"
                    value={newClient.municipality}
                    onChange={(e) => setNewClient({ ...newClient, municipality: e.target.value })}
                    className="w-full px-3 py-2 bg-[#1E2022] border border-white/[0.10] rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-[var(--office-accent)]"
                  />
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={savingNew}
                  className="w-full py-2.5 rounded-lg nc-btn-accent font-bold text-sm hover:brightness-110 disabled:opacity-60 transition"
                >
                  {savingNew ? 'Cadastrando...' : 'Cadastrar Cliente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Editar Cliente */}
      {editingClient && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4" onClick={() => setEditingClient(null)}>
          <div className="bg-[#1B1D1E] rounded-xl shadow-2xl w-full max-w-md overflow-hidden border border-white/[0.06] text-gray-100 animate-fadeIn" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 bg-[#1B1D1E] border-b border-white/[0.06] flex justify-between items-center text-white">
              <h3 className="font-bold text-base text-white flex items-center gap-2">
                <NavIcon name="pencil" size={15} /> Editar Dados do Cliente
              </h3>
              <button onClick={() => setEditingClient(null)} className="text-gray-400 hover:text-white text-lg"><NavIcon name="x" size={16} /></button>
            </div>
            <form onSubmit={handleSaveEditClient} className="p-5 space-y-4">
              {editClientError && (
                <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200" role="alert">
                  {editClientError}
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-gray-300 mb-1">Nome Completo *</label>
                <input
                  type="text"
                  required
                  value={editingName}
                  onChange={(e) => setEditingName(e.target.value)}
                  className="w-full px-3 py-2 bg-[#1E2022] border border-white/[0.10] rounded-lg text-sm text-gray-100 placeholder-gray-500 focus:outline-none focus:border-[var(--office-accent)] font-medium"
                  placeholder="Nome do cliente"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-300 mb-1">Data de Nascimento / Fundação</label>
                <input
                  type="date"
                  value={editingBirthDate}
                  onChange={(e) => setEditingBirthDate(e.target.value)}
                  className="w-full px-3 py-2 bg-[#1E2022] border border-white/[0.10] rounded-lg text-sm text-gray-100 focus:outline-none focus:border-[var(--office-accent)]"
                />
                <p className="text-[11px] text-gray-500 mt-1">Usada para calcular a idade e identificar aniversariantes.</p>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingClient(null)}
                  className="px-4 py-2 border border-white/[0.10] rounded-lg text-xs font-semibold text-gray-300 hover:bg-white/[0.08]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingEdit || !editingName.trim()}
                  className="px-5 py-2 nc-btn-accent hover:brightness-110 font-bold rounded-lg text-xs shadow-sm transition disabled:opacity-50"
                >
                  {savingEdit ? 'Salvando...' : 'Salvar Alterações'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
