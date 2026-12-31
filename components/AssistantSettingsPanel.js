import { useEffect, useMemo, useState } from 'react';
import { apiJson } from '../lib/apiClient';
import { useAuth } from '../lib/useAuth';
import { canAccessFeature } from '../lib/plans';
import { NavIcon } from './NavIcons';

const inputClass = 'w-full min-w-0 rounded-lg border border-gray-700 bg-[#111314] px-3 py-2 text-sm text-white placeholder-gray-500 focus:border-nc-yellow focus:outline-none';
const labelClass = 'block text-xs font-medium uppercase tracking-wide text-gray-400';
const cardClass = 'min-w-0 rounded-xl border border-gray-800 bg-[#181A1B] p-4 shadow-sm';

const EMPTY_SETTINGS = {
  assistant_name: '',
  office_display_name: '',
  city: '',
  state: '',
  whatsapp_alerts_phone: '',
  service_area: '',
  website_url: '',
  privacy_policy_url: '',
  identity_notice_image_path: '',
  lgpd_notice_text: '',
  privacy_reply_text: '',
  handoff_reply_text: '',
  cancel_reply_text: '',
  handoff_mode: 'explicit_only',
  identity_notice_enabled: false,
  feature_identity_notice: false,
  feature_labor_calculator: false,
  feature_process_status_inquiry: true,
  feature_document_intake: true,
  feature_handoff_human: true,
  feature_email_deadline_reminder: false,
  feature_email_doc_signed: false,
  djen_sync_enabled: false,
  djen_oab_number: '',
  djen_oab_uf: ''
};

const EMPTY_CHANNEL = {
  display_name: '',
  phone_number_id: '',
  waba_id: '',
  display_phone_number: '',
  status: 'active',
  access_token: '',
  verify_token: '',
  app_secret: ''
};

const FLAG_LABELS = {
  identity_notice_enabled: 'Aviso de identidade por imagem',
  feature_identity_notice: 'Módulo de identidade/homônimo',
  feature_labor_calculator: 'Calculadora trabalhista',
  feature_process_status_inquiry: 'Consulta de andamento processual',
  feature_document_intake: 'Recebimento documental',
  feature_handoff_human: 'Encaminhamento humano',
  feature_email_deadline_reminder: 'E-mail de lembrete de prazo ao cliente (Gmail)',
  feature_email_doc_signed: 'E-mail de documento assinado aos signatários (Gmail)',
  djen_sync_enabled: 'Intimações do DJE por OAB (monitoramento diário)'
};

function SecretState({ label, state }) {
  const styles = {
    encrypted: 'nc-badge nc-badge-emerald',
    legacy_env: 'nc-badge nc-badge-amber',
    missing: 'nc-badge nc-badge-red'
  };
  const text = {
    encrypted: 'cifrado',
    legacy_env: 'variável legada',
    missing: 'ausente'
  };
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs ${styles[state] || styles.missing}`}>
      <span className="block font-semibold">{label}</span>
      <span>{text[state] || 'ausente'}</span>
    </div>
  );
}

function PreviewCard({ form }) {
  const assistant = form.assistant_name || 'Assistente';
  const office = form.office_display_name || 'Escritório de advocacia';
  return (
    <div className={`${cardClass} space-y-3`} data-testid="assistant-preview">
      <div>
        <h3 className="text-sm font-semibold text-white">Preview textual</h3>
        <p className="mt-1 text-xs text-gray-400">Prévia das mensagens operacionais, sem alterar regras globais.</p>
      </div>
      <div className="rounded-lg border border-gray-800 bg-[#111314] p-3 text-sm text-gray-200">
        <p className="font-medium text-white">{assistant} · {office}</p>
        <p className="mt-2 whitespace-pre-wrap break-words">{form.lgpd_notice_text || 'A mensagem LGPD aparecerá aqui.'}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg bg-[#111314] p-3">
          <p className="text-xs font-semibold text-gray-400">Privacidade</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-300">{form.privacy_reply_text || '—'}</p>
        </div>
        <div className="rounded-lg bg-[#111314] p-3">
          <p className="text-xs font-semibold text-gray-400">Cancelamento</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-300">{form.cancel_reply_text || '—'}</p>
        </div>
      </div>
      <div className="rounded-lg bg-[#111314] p-3">
        <p className="text-xs font-semibold text-gray-400">Handoff humano</p>
        <p className="mt-1 whitespace-pre-wrap break-words text-xs text-gray-300">{form.handoff_reply_text || '—'}</p>
      </div>
    </div>
  );
}

export default function AssistantSettingsPanel() {
  const { profile } = useAuth();
  const isMaster = profile?.is_master === true;
  const [offices, setOffices] = useState([]);
  const [selectedOfficeId, setSelectedOfficeId] = useState(profile?.office_id || '');
  const [form, setForm] = useState(EMPTY_SETTINGS);
  const [channelForm, setChannelForm] = useState(EMPTY_CHANNEL);
  const [channel, setChannel] = useState(null);
  const [readOnly, setReadOnly] = useState(false);
  const [channelReadOnly, setChannelReadOnly] = useState(false);
  const [notice, setNotice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(null);
  const [message, setMessage] = useState(null);
  const [knowledgeCount, setKnowledgeCount] = useState(null);
  const [checklistDismissed, setChecklistDismissed] = useState(false);

  useEffect(() => {
    if (profile?.office_id && !selectedOfficeId) setSelectedOfficeId(profile.office_id);
  }, [profile?.office_id, selectedOfficeId]);

  useEffect(() => {
    if (!isMaster) return;
    apiJson('/api/admin/offices')
      .then((data) => setOffices(data?.offices || []))
      .catch(() => setOffices([]));
  }, [isMaster]);

  const query = useMemo(() => {
    if (!isMaster || !selectedOfficeId || selectedOfficeId === profile?.office_id) return '';
    return `?office_id=${encodeURIComponent(selectedOfficeId)}`;
  }, [isMaster, selectedOfficeId, profile?.office_id]);

  const targetOffice = useMemo(() => {
    if (!isMaster || !selectedOfficeId || selectedOfficeId === profile?.office_id) return profile?.office || null;
    return offices.find((o) => o.id === selectedOfficeId) || null;
  }, [isMaster, selectedOfficeId, profile?.office, profile?.office_id, offices]);

  const hasRagAccess = useMemo(() => {
    if (isMaster) return true;
    return canAccessFeature(targetOffice?.plan, 'rag_custom', targetOffice);
  }, [isMaster, targetOffice]);

  useEffect(() => {
    if (!selectedOfficeId || !hasRagAccess) { setKnowledgeCount(null); return; }
    let mounted = true;
    apiJson(`/api/knowledge/documents?status=all${isMaster && selectedOfficeId !== profile?.office_id ? `&office_id=${encodeURIComponent(selectedOfficeId)}` : ''}`)
      .then((data) => { if (mounted) setKnowledgeCount((data?.documents || []).length); })
      .catch(() => { if (mounted) setKnowledgeCount(null); });
    return () => { mounted = false; };
  }, [selectedOfficeId, hasRagAccess, isMaster, profile?.office_id]);

  useEffect(() => {
    if (!selectedOfficeId || typeof window === 'undefined') { setChecklistDismissed(false); return; }
    setChecklistDismissed(window.localStorage.getItem(`jusjnc_assistant_onboarding_${selectedOfficeId}`) === '1');
  }, [selectedOfficeId]);

  useEffect(() => {
    if (!selectedOfficeId) return;
    let mounted = true;
    setLoading(true);
    setMessage(null);
    Promise.all([
      apiJson(`/api/office/assistant-settings${query}`),
      apiJson(`/api/office/whatsapp-channel${query}`)
    ]).then(([settingsResponse, channelResponse]) => {
      if (!mounted) return;
      const settings = settingsResponse?.settings || {};
      setForm({ ...EMPTY_SETTINGS, ...Object.fromEntries(Object.keys(EMPTY_SETTINGS).map((key) => [key, settings[key] ?? EMPTY_SETTINGS[key]])) });
      setReadOnly(settingsResponse?.read_only === true);
      setNotice(settingsResponse?.notice || null);
      const ch = channelResponse?.channel;
      setChannel(ch || null);
      setChannelReadOnly(channelResponse?.read_only === true);
      setChannelForm({
        ...EMPTY_CHANNEL,
        display_name: ch?.display_name || '',
        phone_number_id: ch?.phone_number_id || '',
        waba_id: ch?.waba_id || '',
        display_phone_number: ch?.display_phone_number || '',
        status: ch?.status || 'active'
      });
    }).catch((error) => {
      if (mounted) setMessage({ type: 'error', text: error?.message || 'Não foi possível carregar as configurações.' });
    }).finally(() => {
      if (mounted) setLoading(false);
    });
    return () => { mounted = false; };
  }, [selectedOfficeId, query]);

  const updateForm = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const updateChannelForm = (key, value) => setChannelForm((current) => ({ ...current, [key]: value }));

  const checklistItems = useMemo(() => {
    const items = [
      { done: !!form.assistant_name?.trim() && form.assistant_name.trim().toLowerCase() !== 'assistente', label: 'Nome personalizado do assistente', hint: 'Identidade estruturada' },
      { done: !!form.service_area?.trim(), label: 'Área de atendimento definida', hint: 'Ex.: Trabalhista, Consumidor' },
      { done: !!(form.city?.trim() && form.state?.trim()), label: 'Cidade e UF informadas', hint: 'Identidade estruturada' },
      { done: !!form.lgpd_notice_text?.trim(), label: 'Aviso LGPD personalizado', hint: 'Mensagens operacionais' },
      { done: !!channel?.phone_number_id && channel?.status === 'active', label: 'Canal WhatsApp conectado e ativo', hint: 'Card "Canal WhatsApp" ao lado' }
    ];
    if (hasRagAccess) {
      items.push({ done: (knowledgeCount ?? 0) > 0, label: '1+ documento na Base de Conhecimento', hint: 'A IA usa a Base para responder dúvidas específicas' });
    }
    return items;
  }, [form, channel, hasRagAccess, knowledgeCount]);

  const checklistDone = checklistItems.filter((item) => item.done).length;
  const checklistComplete = checklistDone === checklistItems.length;
  const showChecklist = !readOnly && !checklistDismissed;

  const dismissChecklist = () => {
    setChecklistDismissed(true);
    if (typeof window !== 'undefined' && selectedOfficeId) {
      window.localStorage.setItem(`jusjnc_assistant_onboarding_${selectedOfficeId}`, '1');
    }
  };

  const saveSettings = async () => {
    setSaving('settings');
    setMessage(null);
    try {
      const payload = { ...form };
      const response = await apiJson(`/api/office/assistant-settings${query}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      const settings = response?.settings || {};
      setForm({ ...EMPTY_SETTINGS, ...Object.fromEntries(Object.keys(EMPTY_SETTINGS).map((key) => [key, settings[key] ?? EMPTY_SETTINGS[key]])) });
      setMessage({ type: 'success', text: 'Configurações do assistente salvas com auditoria.' });
    } catch (error) {
      setMessage({ type: 'error', text: error?.message || 'Erro ao salvar configurações do assistente.' });
    } finally {
      setSaving(null);
    }
  };

  const saveChannel = async () => {
    setSaving('channel');
    setMessage(null);
    try {
      const payload = {
        display_name: channelForm.display_name,
        phone_number_id: channelForm.phone_number_id,
        waba_id: channelForm.waba_id || null,
        display_phone_number: channelForm.display_phone_number || null,
        status: channelForm.status
      };
      for (const key of ['access_token', 'verify_token', 'app_secret']) {
        if (channelForm[key]) payload[key] = channelForm[key];
      }
      const response = await apiJson(`/api/office/whatsapp-channel${query}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      setChannel(response?.channel || null);
      setChannelForm((current) => ({ ...current, access_token: '', verify_token: '', app_secret: '' }));
      setMessage({ type: 'success', text: 'Canal WhatsApp salvo. Credenciais foram enviadas write-only e cifradas no servidor.' });
    } catch (error) {
      setMessage({ type: 'error', text: error?.message || 'Erro ao salvar canal WhatsApp.' });
    } finally {
      setSaving(null);
    }
  };

  if (loading) {
    return <div className="p-4 text-sm text-gray-400" data-testid="assistant-settings-loading">Carregando configurações do assistente...</div>;
  }

  return (
    <div className="min-w-0 max-w-full space-y-4 overflow-x-hidden p-4 md:p-6" data-testid="assistant-settings-panel">
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-white">Assistente e WhatsApp</h2>
          <p className="mt-1 text-sm text-gray-400">Configure campos estruturados, mensagens operacionais e credenciais sem expor segredos.</p>
        </div>
        {isMaster && offices.length > 0 && (
          <label className="w-full min-w-0 sm:max-w-xs">
            <span className={labelClass}>Escritório</span>
            <select className={`${inputClass} mt-1`} value={selectedOfficeId} onChange={(event) => setSelectedOfficeId(event.target.value)}>
              {offices.map((office) => <option key={office.id} value={office.id}>{office.name}</option>)}
            </select>
          </label>
        )}
      </div>

      {message && (
        <div className={`rounded-lg px-3 py-2 text-sm ${message.type === 'success' ? 'nc-badge nc-badge-emerald' : 'nc-badge nc-badge-red'}`}>
          {message.text}
        </div>
      )}
      {notice && (
        <div className="rounded-lg nc-badge nc-badge-amber px-3 py-2 text-sm">{notice}</div>
      )}

      {showChecklist && (
        checklistComplete ? (
          <div className="flex items-center gap-2 rounded-lg nc-badge nc-badge-emerald px-3 py-2 text-sm" data-testid="assistant-onboarding-done">
            <NavIcon name="check" size={16} className="shrink-0" /> Configuração concluída — o assistente está pronto para atender com a identidade do escritório.
          </div>
        ) : (
          <section className={cardClass} data-testid="assistant-onboarding">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white">Deixe o assistente com a cara do escritório</h3>
                <p className="mt-1 text-xs text-gray-400">
                  {checklistDone} de {checklistItems.length} etapas concluídas — cada item deixa as respostas automáticas mais precisas.
                </p>
              </div>
              <button type="button" onClick={dismissChecklist} className="shrink-0 rounded-lg border border-gray-700 px-3 py-1.5 text-xs text-gray-400 transition hover:border-gray-500 hover:text-gray-200">
                Fazer depois
              </button>
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#111314]">
              <div className="h-full rounded-full transition-all" style={{ width: `${Math.round((checklistDone / checklistItems.length) * 100)}%`, backgroundColor: 'var(--office-accent)' }} />
            </div>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {checklistItems.map((item) => (
                <li key={item.label} className={`flex min-w-0 items-start gap-2 rounded-lg border p-2.5 text-xs ${item.done ? 'border-emerald-900/60 bg-emerald-950/30 text-gray-400' : 'border-gray-800 bg-[#111314] text-gray-200'}`}>
                  {item.done
                    ? <NavIcon name="check" size={15} className="mt-px shrink-0 text-emerald-400" />
                    : <span className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border-2 border-gray-600" aria-hidden="true" />}
                  <span className="min-w-0">
                    <span className={`block font-medium ${item.done ? 'line-through opacity-70' : ''}`}>{item.label}</span>
                    {!item.done && <span className="block text-[11px] text-gray-500">{item.hint}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )
      )}

      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]">
        <div className="min-w-0 space-y-4">
          <section className={cardClass}>
            <h3 className="text-sm font-semibold text-white">Identidade estruturada</h3>
            <div className="mt-4 grid min-w-0 gap-4 sm:grid-cols-2">
              <label><span className={labelClass}>Nome do assistente</span><input className={`${inputClass} mt-1`} value={form.assistant_name} disabled={readOnly} onChange={(e) => updateForm('assistant_name', e.target.value)} /></label>
              <label><span className={labelClass}>Nome exibido do escritório</span><input className={`${inputClass} mt-1`} value={form.office_display_name} disabled={readOnly} onChange={(e) => updateForm('office_display_name', e.target.value)} /></label>
              <label><span className={labelClass}>Cidade</span><input className={`${inputClass} mt-1`} value={form.city} disabled={readOnly} onChange={(e) => updateForm('city', e.target.value)} /></label>
              <label><span className={labelClass}>UF</span><input className={`${inputClass} mt-1 uppercase`} maxLength={2} value={form.state} disabled={readOnly} onChange={(e) => updateForm('state', e.target.value.toUpperCase())} /></label>
              <label className="sm:col-span-2"><span className={labelClass}>Área de atendimento</span><input className={`${inputClass} mt-1`} value={form.service_area} disabled={readOnly} placeholder="Ex.: Direito Trabalhista e Previdenciário" onChange={(e) => updateForm('service_area', e.target.value)} /></label>
              <label><span className={labelClass}>WhatsApp de alertas (prazos/agenda)</span><input className={`${inputClass} mt-1`} value={form.whatsapp_alerts_phone || ''} disabled={readOnly} placeholder="Ex.: 5573999887766" onChange={(e) => updateForm('whatsapp_alerts_phone', e.target.value)} /></label>
              <label><span className={labelClass}>OAB(s) — intimações do DJE</span><input className={`${inputClass} mt-1`} value={form.djen_oab_number || ''} disabled={readOnly} placeholder="Ex.: 69148, 58799" onChange={(e) => updateForm('djen_oab_number', e.target.value)} /></label>
              <label><span className={labelClass}>UF(s) da OAB</span><input className={`${inputClass} mt-1 uppercase`} value={form.djen_oab_uf || ''} disabled={readOnly} placeholder="Ex.: BA (uma só vale para todas)" onChange={(e) => updateForm('djen_oab_uf', e.target.value.toUpperCase())} /></label>
              <label><span className={labelClass}>Site HTTPS</span><input className={`${inputClass} mt-1`} value={form.website_url || ''} disabled={readOnly} placeholder="https://..." onChange={(e) => updateForm('website_url', e.target.value)} /></label>
              <label><span className={labelClass}>Política de privacidade HTTPS</span><input className={`${inputClass} mt-1`} value={form.privacy_policy_url || ''} disabled={readOnly} placeholder="https://..." onChange={(e) => updateForm('privacy_policy_url', e.target.value)} /></label>
              <label className="sm:col-span-2"><span className={labelClass}>Imagem institucional segura</span><input className={`${inputClass} mt-1`} value={form.identity_notice_image_path || ''} disabled={readOnly} placeholder="/Aviso.jpg" onChange={(e) => updateForm('identity_notice_image_path', e.target.value)} /></label>
            </div>
          </section>

          <section className={cardClass}>
            <h3 className="text-sm font-semibold text-white">Mensagens operacionais</h3>
            <div className="mt-4 grid min-w-0 gap-4">
              {[
                ['lgpd_notice_text', 'Aviso inicial LGPD'],
                ['privacy_reply_text', 'Resposta sobre privacidade'],
                ['handoff_reply_text', 'Resposta de handoff humano'],
                ['cancel_reply_text', 'Resposta de cancelamento/revogação']
              ].map(([key, label]) => (
                <label key={key} className="block min-w-0">
                  <span className={labelClass}>{label}</span>
                  <textarea className={`${inputClass} mt-1 min-h-24 resize-y`} value={form[key] || ''} disabled={readOnly} onChange={(e) => updateForm(key, e.target.value)} />
                </label>
              ))}
              <label className="block sm:max-w-sm">
                <span className={labelClass}>Modo de handoff</span>
                <select className={`${inputClass} mt-1`} value={form.handoff_mode} disabled={readOnly} onChange={(e) => updateForm('handoff_mode', e.target.value)}>
                  <option value="explicit_only">Somente quando solicitado explicitamente</option>
                  <option value="disabled">Desativado</option>
                </select>
              </label>
            </div>
          </section>

          <section className={cardClass}>
            <h3 className="text-sm font-semibold text-white">Feature flags permitidas</h3>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {Object.entries(FLAG_LABELS).map(([key, label]) => (
                <label key={key} className="flex min-w-0 items-start gap-3 rounded-lg border border-gray-800 bg-[#111314] p-3 text-sm text-gray-200">
                  <input type="checkbox" className="mt-1 h-4 w-4 accent-[#FFE600]" checked={form[key] === true} disabled={readOnly} onChange={(e) => updateForm(key, e.target.checked)} />
                  <span className="min-w-0">{label}</span>
                </label>
              ))}
            </div>
            <button type="button" disabled={readOnly || saving === 'settings'} onClick={saveSettings} className="mt-4 w-full rounded-lg nc-btn-accent px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto">
              {saving === 'settings' ? 'Salvando...' : readOnly ? 'Perfil da matriz protegido' : 'Salvar assistente'}
            </button>
          </section>
        </div>

        <div className="min-w-0 space-y-4">
          <PreviewCard form={form} />

          <section className={cardClass} data-testid="whatsapp-channel-card">
            <h3 className="text-sm font-semibold text-white">Canal WhatsApp</h3>
            <p className="mt-1 text-xs text-gray-400">Leitura mascarada. Tokens nunca retornam para o navegador.</p>
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3 xl:grid-cols-1 2xl:grid-cols-3">
              <SecretState label="Access token" state={channel?.credentials?.access_token} />
              <SecretState label="Verify token" state={channel?.credentials?.verify_token} />
              <SecretState label="App secret" state={channel?.credentials?.app_secret} />
            </div>
            <div className="mt-3 rounded-lg bg-[#111314] p-3 text-xs text-gray-300">
              <p>Status: <span className="font-semibold text-white">{channel?.status || 'não configurado'}</span></p>
              <p className="mt-1 break-all">Phone number ID: <span className="font-mono">{channel?.phone_number_id || '—'}</span></p>
              <p className="mt-1">Último webhook: {channel?.last_webhook_at ? new Date(channel.last_webhook_at).toLocaleString('pt-BR') : '—'}</p>
              <p className="mt-1">Último erro: {channel?.last_error_code || '—'}</p>
            </div>
            {channelReadOnly ? (
              <div className="mt-3 rounded-lg nc-badge nc-badge-amber p-3 text-xs">Canal legacy da matriz protegido contra substituição acidental.</div>
            ) : (
              <div className="mt-4 grid min-w-0 gap-3">
                <label><span className={labelClass}>Nome do canal</span><input className={`${inputClass} mt-1`} value={channelForm.display_name} onChange={(e) => updateChannelForm('display_name', e.target.value)} /></label>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                  <label><span className={labelClass}>Phone number ID</span><input className={`${inputClass} mt-1`} value={channelForm.phone_number_id} onChange={(e) => updateChannelForm('phone_number_id', e.target.value)} /></label>
                  <label><span className={labelClass}>WABA ID</span><input className={`${inputClass} mt-1`} value={channelForm.waba_id} onChange={(e) => updateChannelForm('waba_id', e.target.value)} /></label>
                </div>
                <label><span className={labelClass}>Telefone exibido</span><input className={`${inputClass} mt-1`} value={channelForm.display_phone_number} onChange={(e) => updateChannelForm('display_phone_number', e.target.value)} /></label>
                <label><span className={labelClass}>Status</span><select className={`${inputClass} mt-1`} value={channelForm.status} onChange={(e) => updateChannelForm('status', e.target.value)}><option value="active">Ativo</option><option value="inactive">Inativo</option><option value="disabled">Desativado</option></select></label>
                <div className="rounded-lg border border-gray-800 p-3">
                  <p className="text-xs font-semibold text-gray-300">Rotacionar credenciais (write-only)</p>
                  <div className="mt-3 grid gap-3">
                    <input type="password" autoComplete="new-password" className={inputClass} placeholder="Novo access token" value={channelForm.access_token} onChange={(e) => updateChannelForm('access_token', e.target.value)} />
                    <input type="password" autoComplete="new-password" className={inputClass} placeholder="Novo verify token" value={channelForm.verify_token} onChange={(e) => updateChannelForm('verify_token', e.target.value)} />
                    <input type="password" autoComplete="new-password" className={inputClass} placeholder="Novo app secret" value={channelForm.app_secret} onChange={(e) => updateChannelForm('app_secret', e.target.value)} />
                  </div>
                  <p className="mt-2 text-xs text-gray-500">Campos vazios não alteram a credencial correspondente.</p>
                </div>
                <button type="button" disabled={saving === 'channel'} onClick={saveChannel} className="w-full rounded-lg nc-btn-accent px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50">
                  {saving === 'channel' ? 'Salvando...' : 'Salvar canal'}
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
