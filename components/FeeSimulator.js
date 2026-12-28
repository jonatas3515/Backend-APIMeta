import { useState, useEffect, useRef } from 'react';
import { useToast } from '../lib/useToast';
import { apiJson } from '../lib/apiClient';
import { getErrorMessage } from '../lib/errorMessage';

import { calculateRegionalSuggestion, calculateOabDiscount, calculateSuggestionRange, rankServiceMatches } from '../lib/feeSuggestion';
import { getLegalAreaLabel } from '../lib/legalAreas';
import NavIcon from './NavIcons';

export default function FeeSimulator({ caseId, caseData, userRole, isAdminOrLawyer = null, showTracking = false, hideForm = false }) {
  const { addToast } = useToast();
  const [services, setServices] = useState([]);
  const [simulations, setSimulations] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [message, setMessage] = useState(null);
  const [selectedService, setSelectedService] = useState('');
  const [caseOptions, setCaseOptions] = useState([]);
  const [selectedCaseId, setSelectedCaseId] = useState('');
  const [oabReference, setOabReference] = useState(null);
  const [oabAmbiguous, setOabAmbiguous] = useState(false);
  const [oabCandidates, setOabCandidates] = useState([]);
  const [useOabBase, setUseOabBase] = useState(false);
  const oabRequestId = useRef(0);
  const [form, setForm] = useState({
    complexity: 'media',
    urgency: 'normal',
    service_stage: 'consulta',
    document_volume: 'padrao',
    estimated_economic_value: '',
    internal_notes: '',
    final_amount: '',
    out_of_range_justification: '',
    proposal_valid_until: ''
  });

  const isAdminOrLawyerFinal = isAdminOrLawyer !== null ? isAdminOrLawyer : (userRole === 'admin' || userRole === 'advogado');

  useEffect(() => {
    fetchServices();
    fetchSimulations();
    if (!caseId) fetchActiveCases();
  }, [caseId]);

  const fetchActiveCases = async () => {
    try {
      const data = await apiJson('/api/cases');
      const list = Array.isArray(data) ? data : [];
      setCaseOptions(list.filter((c) => c.status !== 'encerrado' && c.status !== 'cancelado'));
    } catch (err) {
      console.error('[FEE-SIMULATOR] Erro ao buscar casos ativos:', err);
      setCaseOptions([]);
    }
  };

  const fetchServices = async () => {
    try {
      
      let url = `/api/fee-services?active=true`;
      if (caseData?.legal_area) {
        url += `&legal_area=${encodeURIComponent(caseData.legal_area)}`;
      }
      
      const data = await apiJson(url);
      
      // Se não encontrou serviços com filtro de área, busca todos ativos
      if ((!data || data.length === 0) && caseData?.legal_area) {
        const allServices = await apiJson(`/api/fee-services?active=true`);
        setServices(Array.isArray(allServices) ? allServices : []);
      } else {
        setServices(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error('[FEE-SIMULATOR] Erro ao buscar serviços:', err);
    }
  };

  const fetchOabReference = async (service, caseInfo = caseData) => {
    if (!service?.name) return { ref: null, ambiguous: false, candidates: [] };
    try {
      // Escolhe o melhor candidato; empate de pontuacao = ambiguo (nao auto-seleciona)
      const pick = (list) => {
        const candidates = Array.isArray(list) ? list : [];
        if (candidates.length === 0) return { ref: null, ambiguous: false, candidates: [] };
        const top = candidates[0];
        const topScore = top.match_score ?? 0;
        const tied = candidates.filter((c) => (c.match_score ?? 0) === topScore);
        if (tied.length > 1) return { ref: null, ambiguous: true, candidates: tied };
        return { ref: top, ambiguous: false, candidates: [top] };
      };

      // 1a tentativa: servico + area do caso (ou do servico), sem case_type
      const area = caseInfo?.legal_area || service?.legal_area;
      const params = new URLSearchParams();
      if (area) params.set('legal_area', area);
      params.set('service', service.name);
      let data = await apiJson(`/api/fee-reference?${params.toString()}`);
      let outcome = pick(data);
      if (outcome.ref || outcome.ambiguous) return outcome;


      // 2a tentativa: somente servico, sem herdar area nem tipo
      const serviceOnly = new URLSearchParams();
      serviceOnly.set('service', service.name);
      data = await apiJson(`/api/fee-reference?${serviceOnly.toString()}`);
      outcome = pick(data);
      if (outcome.ref || outcome.ambiguous) return outcome;

      // 3a tentativa: ranking local sobre todas as referencias ativas
      const all = await apiJson('/api/fee-reference');
      return pick(rankServiceMatches(service.name, Array.isArray(all) ? all : []));
    } catch (err) {
      console.error('[FEE-SIMULATOR] Erro ao buscar referência OAB:', err);
      return { ref: null, ambiguous: false, candidates: [] };
    }
  };

  const loadOabReference = async (service) => {
    const requestId = ++oabRequestId.current;
    if (!service?.id) {
      setOabReference(null);
      setOabAmbiguous(false);
      setOabCandidates([]);
      return null;
    }
    const { ref, ambiguous, candidates } = await fetchOabReference(service);
    if (requestId !== oabRequestId.current) return ref;
    setOabReference(ref);
    setOabAmbiguous(ambiguous);
    setOabCandidates(candidates || []);
    if (ref) setUseOabBase(true);
    if (ambiguous) setUseOabBase(true);
    return ref;
  };

  const oabCandidateKey = (c) => (c?.table_id ? `${c.table_id}:${c.id}` : c?.id);

  const handleSelectOabCandidate = (key) => {
    const chosen = oabCandidates.find((c) => oabCandidateKey(c) === key);
    if (!chosen) return;
    setOabReference(chosen);
    setUseOabBase(true);
    setMessage(null);
  };

  useEffect(() => {
    if (!selectedService) {
      setOabReference(null);
      setOabAmbiguous(false);
      setOabCandidates([]);
      setUseOabBase(false);
      return;
    }
    const selected = services.find((s) => s.id === selectedService);
    if (selected) {
      loadOabReference(selected);
    }
  }, [selectedService, caseData?.legal_area, caseData?.case_type]);

  const fetchSimulations = async () => {
    try {
      const url = caseId ? `/api/fee-simulations?case_id=${caseId}` : '/api/fee-simulations';
      const data = await apiJson(url);
      setSimulations(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('[FEE-SIMULATOR] Erro ao buscar simulações:', err);
    }
  };

  const buildResultFromOab = (ref, service) => {
    const range = calculateSuggestionRange(ref);
    const installments = service?.default_installments || 1;
    const down = parseFloat((range.suggested * 0.3).toFixed(2));
    const remaining = parseFloat((range.suggested - down).toFixed(2));
    const installmentAmount = installments > 1 ? parseFloat((remaining / installments).toFixed(2)) : remaining;

    return {
      base_amount: Number(ref?.suggested_amount || 0),
      suggested_amount: range.suggested,
      min_amount: range.min,
      max_amount: range.max,
      applied_rules: [],
      billing_model: service?.billing_model || 'fixo',
      down_payment: down,
      installments_count: installments,
      installment_amount: installmentAmount,
      estimated_economic_value: form.estimated_economic_value ? parseFloat(form.estimated_economic_value) : null,
      oab_factor: range.factor
    };
  };

  const handleCalculate = async () => {
    if (!selectedService) {
      setMessage({ type: 'error', text: 'Selecione um serviço da tabela interna.' });
      return;
    }
    const selected = services.find((s) => s.id === selectedService);
    const ref = oabReference;

    if (useOabBase && oabAmbiguous && !ref) {
      setMessage({ type: 'error', text: 'Foram encontradas várias referências OAB. Selecione a que corresponde ao caso ou desmarque "Usar tabela OAB" para calcular pelo catálogo interno.' });
      return;
    }

    let effectiveUseOab = useOabBase;
    if (useOabBase && !ref) {
      effectiveUseOab = false;
      setMessage({ type: 'warning', text: 'Nenhuma referência OAB foi encontrada para este serviço. O cálculo está usando o catálogo interno.' });
    } else {
      setMessage(null);
    }

    setLoading(true);
    setMessage(null);
    setResult(null);

    try {
      let data;
      if (effectiveUseOab) {
        data = buildResultFromOab(ref, selected);
      } else {
        
        const payload = {
          action: 'calculate',
          service_id: selectedService,
          complexity: form.complexity,
          urgency: form.urgency,
          service_stage: form.service_stage,
          document_volume: form.document_volume,
          estimated_economic_value: form.estimated_economic_value ? parseFloat(form.estimated_economic_value) : null
        };
        const calc = await apiJson('/api/fee-simulations', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        data = calc;
      }

      setResult(data);
      const defaultFinal = ref?.regional_suggestion || data.suggested_amount;
      setForm((prev) => ({
        ...prev,
        final_amount: defaultFinal,
        proposal_valid_until: ''
      }));
      addToast('Cálculo de honorários concluído.', 'success');
    } catch (err) {
      const text = getErrorMessage(err, 'Erro ao calcular honorários.');
      setMessage({ type: 'error', text });
      addToast(text, 'error');
    } finally {
      setLoading(false);
    }
  };

  const effectiveCaseId = caseId || selectedCaseId;

  const handleSave = async (status = 'rascunho') => {
    if (!result) return;
    if (!effectiveCaseId) {
      setMessage({ type: 'error', text: 'Selecione um caso para salvar a simulação.' });
      return;
    }
    setSaving(true);
    try {
      
      const final = form.final_amount ? parseFloat(form.final_amount) : (oabReference?.regional_suggestion || result.suggested_amount);
      const payload = {
        case_id: effectiveCaseId,
        service_id: selectedService,
        complexity: form.complexity,
        urgency: form.urgency,
        service_stage: form.service_stage,
        document_volume: form.document_volume,
        estimated_economic_value: form.estimated_economic_value ? parseFloat(form.estimated_economic_value) : null,
        internal_notes: form.internal_notes,
        base_amount: result.base_amount,
        suggested_amount: result.suggested_amount,
        min_amount_snapshot: result.min_amount,
        max_amount_snapshot: result.max_amount,
        final_amount: final,
        oab_reference: oabReference ? {
          min_amount: oabReference.min_amount,
          suggested_amount: oabReference.suggested_amount,
          max_amount: oabReference.max_amount,
          regional_suggestion: oabReference.regional_suggestion,
          discount_percent: calculateOabDiscount(oabReference.suggested_amount, final)
        } : null,
        out_of_range_justification: form.out_of_range_justification,
        proposal_valid_until: form.proposal_valid_until || null,
        status
      };

      const data = await apiJson('/api/fee-simulations', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      setMessage({ type: 'success', text: 'Simulação salva com sucesso.' });
      addToast('Simulação salva com sucesso.', 'success');
      setResult(null);
      setForm({
        complexity: 'media',
        urgency: 'normal',
        service_stage: 'consulta',
        document_volume: 'padrao',
        estimated_economic_value: '',
        internal_notes: '',
        final_amount: '',
        out_of_range_justification: '',
        proposal_valid_until: ''
      });
      setSelectedService('');
      setSelectedCaseId('');
      fetchSimulations();
    } catch (err) {
      const text = getErrorMessage(err, 'Erro ao salvar simulação. Tente novamente.');
      setMessage({ type: 'error', text });
      addToast(text, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async (id, action) => {
    try {
      const status = action === 'approve' ? 'aprovada' : 'rejeitada';
      const extra = action === 'reject' ? { rejection_reason: 'Rejeitada pelo responsável' } : {};
      await apiJson(`/api/fee-simulations?id=${id}`, { method: 'PATCH', body: JSON.stringify({ status, ...extra }) });
      fetchSimulations();
      addToast(`Simulação ${status} com sucesso.`, 'success');
    } catch (err) {
      const text = getErrorMessage(err, 'Erro ao atualizar situação da simulação.');
      setMessage({ type: 'error', text });
      addToast(text, 'error');
    }
  };

  const selected = services.find((s) => s.id === selectedService);

  return (
    <div className="p-4 bg-[#1B1D1E] rounded-lg border border-gray-800 shadow-sm space-y-4 max-h-[80vh] overflow-y-auto">
      <h3 className="font-bold text-base sm:text-lg flex items-center gap-2"><NavIcon name="money" size={18} /> Simular Honorários</h3>

      {services.length === 0 && (
        <div className="p-3 bg-[#1E2022] border border-amber-500/40 rounded text-sm">
          <p className="font-semibold mb-1 flex items-center gap-1.5"><NavIcon name="warning" size={13} /> Nenhum serviço ativo encontrado</p>
          <p className="text-xs">
            Verifique se há serviços cadastrados na aba <strong>Honorários</strong> e se estão marcados como <strong>Ativos</strong>.
            {caseData?.legal_area && (
              <span> Área do caso: <strong>{getLegalAreaLabel(caseData.legal_area)}</strong>.</span>
            )}
          </p>
        </div>
      )}

      {message && (
        <div
          className={`p-3 rounded text-sm ${
            message.type === 'error' ? 'bg-red-950/60 text-red-300 border border-red-800/60' :
            message.type === 'warning' ? 'bg-yellow-950/60 text-yellow-300 border border-yellow-800/60' :
            'bg-emerald-950/60 text-emerald-300 border border-emerald-800/60'
          }`}
          role={message.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          {message.text}
        </div>
      )}

      {!hideForm && (
      <div className="space-y-3">
        {!caseId && (
          <div>
            <label className="block text-sm font-medium text-gray-300">Caso vinculado</label>
            <select
              value={selectedCaseId}
              onChange={(e) => setSelectedCaseId(e.target.value)}
              className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none"
              data-testid="select-case"
            >
              <option value="">Selecione um caso ativo...</option>
              {caseOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title || `Caso ${c.id}`}
                </option>
              ))}
            </select>
            <p className="text-xs text-gray-500 mt-1">Obrigatório para salvar o rascunho ou gerar a proposta.</p>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-gray-300">Serviço</label>
          <select
            value={selectedService}
            onChange={(e) => setSelectedService(e.target.value)}
            className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none"
          >
            <option value="">Selecione...</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} — R$ {Number(s.base_amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} ({s.billing_model})
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="flex items-center gap-2 text-sm font-medium text-gray-300">
            <input
              type="checkbox"
              checked={useOabBase}
              onChange={(e) => setUseOabBase(e.target.checked)}
              disabled={!oabReference && oabCandidates.length === 0}
            />
            Usar tabela OAB como base para este cálculo
          </label>
          <p className="text-xs text-gray-500 pl-6">
            Quando ativo, o valor sugerido será calculado com base na tabela da OAB, com desconto regional de 20–30%.
          </p>
          {selectedService && oabAmbiguous && oabCandidates.length > 1 && (
            <div className="ml-6 p-3 bg-yellow-950/40 border border-yellow-800/60 rounded-xl space-y-2">
              <p className="text-xs font-semibold text-yellow-300">
                Foram encontradas várias referências OAB. Selecione a que corresponde ao caso:
              </p>
              <div className="space-y-1">
                {oabCandidates.map((c) => {
                  const key = oabCandidateKey(c);
                  const checked = oabReference && oabCandidateKey(oabReference) === key;
                  return (
                    <label key={key} className={`flex items-start gap-2 p-2 rounded-lg border text-xs cursor-pointer ${checked ? 'bg-emerald-950/60 border-emerald-700 text-white' : 'bg-[#1B1D1E] border-gray-800 hover:bg-[#181A1B]'}`}>
                      <input
                        type="radio"
                        name="oab-candidate"
                        value={key}
                        checked={!!checked}
                        onChange={() => handleSelectOabCandidate(key)}
                        className="mt-0.5"
                      />
                      <span className="flex-1">
                        <span className="block font-medium text-gray-100">{c.service}</span>
                        <span className="block text-gray-400">
                          Área: {c.legal_area ? getLegalAreaLabel(c.legal_area) : '—'}
                          {c.id ? ` | Código: ${c.id}` : ''}
                        </span>
                        <span className="block text-gray-300">
                          Mín: R$ {Number(c.min_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                          {' | '}Sug: R$ {Number(c.suggested_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                          {c.max_amount != null && ` | Máx: R$ ${Number(c.max_amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              {!oabReference && (
                <p className="text-xs text-yellow-400">
                  Nenhuma referência selecionada — o cálculo pela OAB ficará indisponível até escolher uma opção ou desmarcar "Usar tabela OAB".
                </p>
              )}
            </div>
          )}
          {selectedService && !oabReference && !oabAmbiguous && (
            <p className="text-xs text-yellow-400 pl-6">
              Nenhuma referência OAB foi encontrada para este serviço. O cálculo está usando o catálogo interno.
            </p>
          )}
        </div>

        {oabReference && (
          <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 rounded-xl space-y-1">
            <p className="text-xs font-semibold text-emerald-400 uppercase flex items-center gap-1">
              <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
              Referência OAB
            </p>
            <p className="text-sm"><strong>Serviço:</strong> {oabReference.service}</p>
            <p className="text-sm text-gray-300">
              <span className="font-medium text-emerald-300">Mínimo (OAB):</span> R$ {Number(oabReference.min_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}&nbsp;|&nbsp;
              <span className="font-medium text-emerald-300">Sugerido (OAB):</span> R$ {Number(oabReference.suggested_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}&nbsp;|&nbsp;
              <span className="font-medium text-emerald-300">Máximo (OAB):</span> R$ {Number(oabReference.max_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </p>
            <p className="text-sm font-semibold text-emerald-400">
              Sugestão regional (70-80% OAB): R$ {Number(oabReference.regional_suggestion || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-sm font-medium text-gray-300">Complexidade</label>
            <select value={form.complexity} onChange={(e) => setForm({ ...form, complexity: e.target.value })} className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none">
              <option value="baixa">Baixa</option>
              <option value="media">Média</option>
              <option value="alta">Alta</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-300">Urgência</label>
            <select value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value })} className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none">
              <option value="normal">Normal</option>
              <option value="prazo_curto">Prazo curto</option>
              <option value="urgente">Urgente</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-300">Etapa</label>
            <select value={form.service_stage} onChange={(e) => setForm({ ...form, service_stage: e.target.value })} className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none">
              <option value="consulta">Consulta</option>
              <option value="extrajudicial">Extrajudicial</option>
              <option value="administrativo">Administrativo</option>
              <option value="peticao_inicial">Petição inicial</option>
              <option value="defesa">Defesa</option>
              <option value="recurso">Recurso</option>
              <option value="execucao">Execução</option>
              <option value="cumprimento_sentenca">Cumprimento de sentença</option>
              <option value="acompanhamento">Acompanhamento</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-300">Volume documental</label>
            <select value={form.document_volume} onChange={(e) => setForm({ ...form, document_volume: e.target.value })} className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none">
              <option value="reduzido">Reduzido</option>
              <option value="padrao">Padrão</option>
              <option value="elevado">Elevado</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-300">Valor econômico estimado (R$)</label>
          <input
            type="number"
            value={form.estimated_economic_value}
            onChange={(e) => setForm({ ...form, estimated_economic_value: e.target.value })}
            className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none"
            placeholder="Ex: 10000"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-300">Observações internas</label>
          <textarea
            value={form.internal_notes}
            onChange={(e) => setForm({ ...form, internal_notes: e.target.value })}
            className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none"
            rows={2}
          />
        </div>

        <div className="flex gap-2">
          <button
            onClick={handleCalculate}
            disabled={loading || !selectedService || (useOabBase && oabAmbiguous && !oabReference)}
            className="flex-1 px-4 py-2 nc-btn-accent rounded font-bold disabled:opacity-50 text-sm"
          >
            {loading ? 'Calculando...' : 'Calcular sugestão'}
          </button>
        </div>
      </div>
      )}

      {!hideForm && result && (
        <div className={`p-4 border rounded space-y-3 ${useOabBase ? 'bg-emerald-950/40 border-emerald-800/60' : 'bg-blue-950/40 border-blue-800/60'}`}>
          <div className="flex items-center justify-between">
            <p className={`text-xs font-semibold uppercase flex items-center gap-1 ${useOabBase ? 'text-emerald-400' : 'text-blue-400'}`}>
              <span className={`inline-block w-2 h-2 rounded-full ${useOabBase ? 'bg-green-500' : 'bg-blue-500'}`} />
              {useOabBase ? 'Cálculo baseado na tabela OAB' : 'Cálculo baseado no catálogo interno'}
            </p>
            {useOabBase && oabReference && (
              <span className="text-xs nc-badge nc-badge-emerald px-2 py-0.5 rounded">OAB</span>
            )}
            {!useOabBase && (
              <span className="text-xs nc-badge nc-badge-blue px-2 py-0.5 rounded">Catálogo</span>
            )}
          </div>
          <div className="text-sm space-y-1">
            <p>
              <strong>Valor base {useOabBase ? '(OAB)' : '(catálogo)'}:</strong> R$ {Number(result.base_amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </p>
            {!useOabBase && result.applied_rules.map((r, i) => (
              <p key={i} className="text-gray-400">
                {r.rule_type} ({r.rule_value}): {r.adjustment_kind === 'percentual' ? `${r.adjustment_value}%` : `R$ ${Number(r.adjustment_value).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`} → {r.amount >= 0 ? '+' : ''} R$ {Number(r.amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </p>
            ))}
            <p className="font-semibold text-lg">
              Valor sugerido: R$ {Number(result.suggested_amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </p>
            <p className="text-gray-400">
              Faixa permitida: R$ {Number(result.min_amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} a R$ {Number(result.max_amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </p>
            <p className="text-gray-400">
              Pagamento sugerido: entrada R$ {Number(result.down_payment).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} + {result.installments_count}x R$ {Number(result.installment_amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
            </p>
          </div>

          {useOabBase && oabReference && (
            <div className="p-3 bg-[#1B1D1E] border border-emerald-800/60 rounded space-y-1">
              <p className="text-xs font-semibold text-emerald-400 uppercase">Valores OAB</p>
              <p className="text-sm text-gray-300">
                <span className="font-medium text-green-800">Mínimo (OAB):</span> R$ {Number(oabReference.min_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}&nbsp;|&nbsp;
                <span className="font-medium text-green-800">Sugerido (OAB):</span> R$ {Number(oabReference.suggested_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}&nbsp;|&nbsp;
                <span className="font-medium text-green-800">Máximo (OAB):</span> R$ {Number(oabReference.max_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </p>
              <p className="text-sm font-semibold text-emerald-400">
                Sugestão regional (70-80% OAB): R$ {Number(oabReference.regional_suggestion || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
              </p>
            </div>
          )}

          <div className="p-2.5 bg-yellow-950/60 text-yellow-300 border border-yellow-800/60 rounded text-xs">
            {useOabBase
              ? 'Sugestão baseada na tabela OAB com desconto regional. O valor final depende de revisão e aprovação.'
              : 'Sugestão interna. O valor final depende de revisão e aprovação de advogado ou administrador.'}
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300">Valor proposto (R$)</label>
            <input
              type="number"
              value={form.final_amount}
              onChange={(e) => setForm({ ...form, final_amount: e.target.value })}
              className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none"
              placeholder={oabReference ? 'Sugestão regional preenchida' : 'Valor sugerido preenchido'}
            />
          </div>

          {form.final_amount && (parseFloat(form.final_amount) < result.min_amount || parseFloat(form.final_amount) > result.max_amount) && (
            <div>
              <label className="block text-sm font-medium text-red-700">Justificativa obrigatória (valor fora da faixa)</label>
              <textarea
                value={form.out_of_range_justification}
                onChange={(e) => setForm({ ...form, out_of_range_justification: e.target.value })}
                className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none"
                rows={2}
                placeholder="Explique a divergência..."
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-300">Validade da proposta</label>
            <input
              type="date"
              value={form.proposal_valid_until}
              onChange={(e) => setForm({ ...form, proposal_valid_until: e.target.value })}
              className="w-full mt-1 border border-gray-800 rounded-lg p-2 text-sm bg-[#111213] text-white focus:border-nc-yellow focus:outline-none"
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              onClick={() => handleSave('rascunho')}
              disabled={saving}
              title={saving ? 'Salvando...' : 'Salvar rascunho da simulação'}
              className="flex-1 px-4 py-2 bg-[#1E2022] text-gray-200 border border-[#2A2D2F] rounded hover:bg-[#2A2D2F] disabled:opacity-50 text-sm transition"
            >
              {saving ? 'Salvando...' : 'Salvar rascunho'}
            </button>
            {isAdminOrLawyerFinal && (
              <>
                <button
                  onClick={() => handleSave('enviada')}
                  disabled={saving}
                  title={saving ? 'Salvando...' : 'Enviar proposta ao cliente'}
                  className="flex-1 px-4 py-2 nc-btn-accent rounded font-semibold disabled:opacity-50 text-sm"
                >
                  {saving ? 'Salvando...' : 'Enviar proposta'}
                </button>
                <button
                  onClick={() => handleSave('convertida_em_proposta')}
                  disabled={saving}
                  title={saving ? 'Salvando...' : 'Gerar proposta final'}
                  className="flex-1 px-4 py-2 nc-btn-accent rounded font-semibold disabled:opacity-50 text-sm"
                >
                  {saving ? 'Salvando...' : 'Gerar proposta'}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <div className="pt-4 border-t border-gray-800">
        <div className="flex items-center justify-between mb-2">
          <h4 className="font-semibold text-sm">Histórico de simulações</h4>
          {isAdminOrLawyerFinal && (
            <button
              onClick={() => {
                setResult(null);
                setSelectedService('');
                setMessage(null);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="text-xs px-2 py-1 nc-btn rounded font-semibold"
            >
              Nova simulação
            </button>
          )}
        </div>
        {simulations.length === 0 ? (
          <div className="p-4 bg-[#181A1B] border border-gray-800 rounded-lg text-center space-y-2">
            <p className="text-sm text-gray-400">Nenhuma simulação encontrada.</p>
            {isAdminOrLawyerFinal && (
              <button
                onClick={() => {
                  setResult(null);
                  setSelectedService('');
                  setMessage(null);
                }}
                className="text-xs px-3 py-1.5 nc-btn rounded font-semibold"
              >
                Nova simulação
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            {simulations.map((sim) => (
              <div key={sim.id} className="p-3 border border-gray-800 rounded-lg text-sm bg-[#181A1B]">
                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-2">
                  <div>
                    <p className="font-medium">{sim.fee_service_catalog?.name || 'Serviço'}</p>
                    {sim.cases?.title && (
                      <p className="text-gray-400">Caso: {sim.cases.title}</p>
                    )}
                    <p className="text-gray-400">Status: <span className="capitalize font-semibold">{sim.status}</span></p>
                    <p className="text-gray-400">Sugerido: R$ {Number(sim.suggested_amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
                    {sim.final_amount && sim.final_amount !== sim.suggested_amount && (
                      <p className="text-gray-400">Final: R$ {Number(sim.final_amount).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
                    )}
                  </div>
                  {isAdminOrLawyerFinal && sim.status === 'aguardando_aprovacao' && (
                    <div className="flex gap-2">
                      <button
                        onClick={() => handleApprove(sim.id, 'approve')}
                        className="px-2 py-1 nc-btn-accent rounded text-xs font-semibold"
                      >
                        Aprovar
                      </button>
                      <button
                        onClick={() => handleApprove(sim.id, 'reject')}
                        className="px-2 py-1 nc-btn-danger rounded text-xs"
                      >
                        Rejeitar
                      </button>
                    </div>
                  )}
                  {sim.status === 'aprovada' && (
                    <span className="text-xs nc-badge nc-badge-emerald px-2 py-1 rounded">Aprovada</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}



