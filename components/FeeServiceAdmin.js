import { useState, useEffect } from 'react';
import { apiJson } from '../lib/apiClient';
import FeeTablesManager from './FeeTablesManager';
import { todayDateOnly } from '../lib/dateOnly';
import { LEGAL_AREAS, getLegalAreaLabel, normalizeLegalArea } from '../lib/legalAreas';
import ConfirmModal from './ConfirmModal';
import NavIcon from './NavIcons';

const BILLING_MODELS = ['fixo', 'percentual', 'entrada_parcelas', 'por_etapa', 'sob_consulta'];
const RULE_TYPES = ['complexidade', 'urgencia', 'etapa', 'volume_documental', 'deslocamento', 'desconto'];
const ADJUSTMENT_KINDS = ['percentual', 'valor_fixo'];

export default function FeeServiceAdmin({ viewMode = null }) {
  const [services, setServices] = useState([]);
  const [selected, setSelected] = useState(null);
  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState(null);
  const [form, setForm] = useState({
    name: '', legal_area: '', case_type: '', description: '', base_amount: '',
    min_amount: '', max_amount: '', billing_model: 'fixo', success_fee_percent: '',
    default_installments: '1', is_active: true, effective_from: '', reference_source: 'tabela_interna', notes: ''
  });
  const [ruleForm, setRuleForm] = useState({
    rule_type: 'complexidade', rule_value: '', adjustment_kind: 'percentual', adjustment_value: ''
  });
  const [pendingDelete, setPendingDelete] = useState(null); // { kind: 'service'|'rule', id }

  useEffect(() => {
    fetchServices();
  }, []);

  const fetchServices = async () => {
    setLoading(true);
    try {
      const data = await apiJson('/api/fee-services', { method: 'GET' });
      setServices(Array.isArray(data) ? data : []);
    } catch (err) {
      setMessage({ type: 'error', text: 'Erro ao buscar serviços' });
    } finally {
      setLoading(false);
    }
  };

  const fetchRules = async (serviceId) => {
    try {
      const data = await apiJson(`/api/fee-rules?service_id=${serviceId}`, { method: 'GET' });
      setRules(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('[FEE-ADMIN] Erro ao buscar regras:', err);
    }
  };

  const handleSelect = (svc) => {
    setSelected(svc);
    setForm({
      ...svc,
      legal_area: normalizeLegalArea(svc.legal_area),
      base_amount: svc.base_amount,
      min_amount: svc.min_amount,
      max_amount: svc.max_amount,
      default_installments: svc.default_installments,
      is_active: svc.is_active,
      success_fee_percent: svc.success_fee_percent
    });
    fetchRules(svc.id);
  };

  const handleSaveService = async () => {
    if (!form.name || !form.legal_area || !form.base_amount || !form.min_amount || !form.max_amount) {
      setMessage({ type: 'error', text: 'Preencha campos obrigatórios' });
      return;
    }
    setLoading(true);
    try {
      const payload = {
        ...form,
        base_amount: parseFloat(form.base_amount),
        min_amount: parseFloat(form.min_amount),
        max_amount: parseFloat(form.max_amount),
        success_fee_percent: parseFloat(form.success_fee_percent || 0),
        default_installments: parseInt(form.default_installments || 1),
        effective_from: form.effective_from || todayDateOnly()
      };

      const jsonOptions = (method) => ({
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (selected) {
        await apiJson(`/api/fee-services?id=${selected.id}`, jsonOptions('PATCH'));
      } else {
        await apiJson('/api/fee-services', jsonOptions('POST'));
      }

      setMessage({ type: 'success', text: 'Serviço salvo' });
      setSelected(null);
      resetForm();
      fetchServices();
    } catch (err) {
      const text = err.message || 'Erro ao salvar';
      setMessage({ type: 'error', text });
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteService = (id) => {
    setPendingDelete({ kind: 'service', id });
  };

  const doDeleteService = async (id) => {
    try {
      await apiJson(`/api/fee-services?id=${id}`, { method: 'DELETE' });
      setMessage({ type: 'success', text: 'Serviço removido' });
      fetchServices();
      setSelected(null);
      resetForm();
    } catch (err) {
      setMessage({ type: 'error', text: 'Erro ao remover' });
    }
  };

  const handleSaveRule = async () => {
    if (!selected || !ruleForm.rule_value) return;
    try {
      const payload = {
        service_id: selected.id,
        rule_type: ruleForm.rule_type,
        rule_value: ruleForm.rule_value,
        adjustment_kind: ruleForm.adjustment_kind,
        adjustment_value: parseFloat(ruleForm.adjustment_value)
      };
      await apiJson('/api/fee-rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      setMessage({ type: 'success', text: 'Regra salva' });
      setRuleForm({ rule_type: 'complexidade', rule_value: '', adjustment_kind: 'percentual', adjustment_value: '' });
      fetchRules(selected.id);
    } catch (err) {
      const text = err.message || 'Erro ao salvar regra';
      setMessage({ type: 'error', text });
    }
  };

  const handleDeleteRule = (id) => {
    setPendingDelete({ kind: 'rule', id });
  };

  const doDeleteRule = async (id) => {
    try {
      await apiJson(`/api/fee-rules?id=${id}`, { method: 'DELETE' });
      fetchRules(selected.id);
    } catch (err) {
      setMessage({ type: 'error', text: 'Erro ao remover regra' });
    }
  };

  const resetForm = () => {
    setForm({
      name: '', legal_area: '', case_type: '', description: '', base_amount: '',
      min_amount: '', max_amount: '', billing_model: 'fixo', success_fee_percent: '',
      default_installments: '1', is_active: true, effective_from: '', reference_source: 'tabela_interna', notes: ''
    });
  };

  return (
    <div className="p-4 space-y-4 h-full w-full overflow-y-auto min-w-0">
      <h2 className="font-bold text-base sm:text-lg flex items-center gap-2"><NavIcon name="money" size={18} /> Tabela de Honorários</h2>

      {message && (
        <div className={`p-3 rounded text-sm ${message.type === 'error' ? 'bg-red-950/60 text-red-300 border border-red-800/60' : 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/60'}`}>
          {message.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="border border-gray-800 rounded-xl p-3 bg-[#181A1B]">
          <div className="flex justify-between items-center mb-2">
            <h3 className="font-semibold text-sm text-white">Serviços</h3>
            <button onClick={() => { setSelected(null); resetForm(); setRules([]); }} className="px-2.5 py-1.5 text-xs text-nc-yellow hover:text-yellow-300 hover:bg-gray-800/60 font-semibold rounded-md transition">+ Novo</button>
          </div>
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {services.map((s) => (
              <div
                key={s.id}
                onClick={() => handleSelect(s)}
                className={`p-2.5 rounded-lg cursor-pointer text-sm transition ${selected?.id === s.id ? 'bg-[#1E2022] border border-nc-yellow/80 ring-1 ring-nc-yellow/40 text-white' : 'bg-[#1B1D1E] border border-gray-800 hover:border-gray-700'}`}
              >
                <p className="font-medium">{s.name}</p>
                <p className="text-xs text-gray-400">{getLegalAreaLabel(s.legal_area)} {s.case_type ? `— ${s.case_type}` : ''}</p>
                <p className="text-xs text-gray-400">R$ {Number(s.base_amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
                {!s.is_active && <span className="text-xs text-red-400 font-semibold">Inativo</span>}
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-2 border border-gray-800 rounded-xl p-4 bg-[#1B1D1E] space-y-4">
          <h3 className="font-semibold text-sm text-white">{selected ? 'Editar serviço' : 'Novo serviço'}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input placeholder="Nome" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" />
            <select value={form.legal_area} onChange={(e) => setForm({ ...form, legal_area: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none">
              <option value="">Área jurídica...</option>
              {LEGAL_AREAS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
            </select>
            <input placeholder="Tipo de caso (opcional)" value={form.case_type} onChange={(e) => setForm({ ...form, case_type: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" />
            <select value={form.billing_model} onChange={(e) => setForm({ ...form, billing_model: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none">
              {BILLING_MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <input type="number" placeholder="Valor-base" value={form.base_amount} onChange={(e) => setForm({ ...form, base_amount: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" />
            <input type="number" placeholder="Mínimo" value={form.min_amount} onChange={(e) => setForm({ ...form, min_amount: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" />
            <input type="number" placeholder="Máximo" value={form.max_amount} onChange={(e) => setForm({ ...form, max_amount: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" />
            <input type="number" placeholder="% êxito" value={form.success_fee_percent} onChange={(e) => setForm({ ...form, success_fee_percent: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" />
            <input type="number" placeholder="Parcelas padrão" value={form.default_installments} onChange={(e) => setForm({ ...form, default_installments: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" />
            <input type="date" placeholder="Vigência" value={form.effective_from} onChange={(e) => setForm({ ...form, effective_from: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" />
            <select value={form.reference_source} onChange={(e) => setForm({ ...form, reference_source: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none">
              <option value="tabela_interna">Tabela interna</option>
              <option value="tabela_oab">Tabela da OAB</option>
              <option value="pratica_consolidada">Prática consolidada</option>
            </select>
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} className="rounded border-gray-700 bg-gray-900 text-nc-yellow focus:ring-nc-yellow" />
              Ativo
            </label>
          </div>
          <textarea placeholder="Descrição interna" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" rows={2} />
          <textarea placeholder="Observações" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" rows={2} />

          <div className="flex gap-2">
            <button onClick={handleSaveService} disabled={loading} className="px-4 py-2 nc-btn-accent font-bold rounded-lg disabled:opacity-50 text-sm transition">
              {loading ? 'Salvando...' : 'Salvar serviço'}
            </button>
            {selected && (
              <button onClick={() => handleDeleteService(selected.id)} className="px-4 py-2 nc-btn-danger rounded-lg text-sm font-semibold transition">
                Remover
              </button>
            )}
          </div>

          {selected && (
            <div className="pt-4 border-t border-gray-800">
              <h4 className="font-semibold text-sm mb-2 text-white">Regras de ajuste</h4>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 mb-2">
                <select value={ruleForm.rule_type} onChange={(e) => setRuleForm({ ...ruleForm, rule_type: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none">
                  {RULE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
                <input placeholder="Valor (ex: alta)" value={ruleForm.rule_value} onChange={(e) => setRuleForm({ ...ruleForm, rule_value: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" />
                <select value={ruleForm.adjustment_kind} onChange={(e) => setRuleForm({ ...ruleForm, adjustment_kind: e.target.value })} className="bg-[#181A1B] border border-gray-800 text-gray-100 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none">
                  {ADJUSTMENT_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
                <div className="flex gap-2">
                  <input type="number" placeholder="Valor" value={ruleForm.adjustment_value} onChange={(e) => setRuleForm({ ...ruleForm, adjustment_value: e.target.value })} className="flex-1 min-w-0 bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none" />
                  <button onClick={handleSaveRule} className="px-3 py-2 nc-btn-accent rounded-lg text-sm font-bold flex-shrink-0 transition">+</button>
                </div>
              </div>
              <div className="space-y-1">
                {rules.map((r) => (
                  <div key={r.id} className="flex justify-between items-center p-2.5 bg-[#181A1B] border border-gray-800 rounded-lg text-sm">
                    <span className="text-gray-200">{r.rule_type}={r.rule_value} ({r.adjustment_kind} {r.adjustment_value})</span>
                    <button onClick={() => handleDeleteRule(r.id)} className="text-red-400 text-xs hover:underline font-semibold">Remover</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {!viewMode && <FeeTablesManager />}

      <ConfirmModal
        isOpen={!!pendingDelete}
        title={pendingDelete?.kind === 'service' ? 'Remover serviço' : 'Remover regra'}
        confirmText="Remover"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const { kind, id } = pendingDelete;
          setPendingDelete(null);
          if (kind === 'service') doDeleteService(id);
          else doDeleteRule(id);
        }}
      >
        <p>Tem certeza que deseja remover {pendingDelete?.kind === 'service' ? 'este serviço' : 'esta regra de ajuste'}? Esta ação não pode ser desfeita.</p>
      </ConfirmModal>
    </div>
  );
}

