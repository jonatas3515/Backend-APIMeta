import { DEFAULT_LANDING_CONTENT } from '../lib/legalContent';
import { useEffect, useState, useMemo, useRef } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/router';
import { apiJson } from '../lib/apiClient';
import { useAuth } from '../lib/useAuth';
import ConfirmModal from './ConfirmModal';
import { useThemeMode } from '../lib/themeMode';
import NavIcon from './NavIcons';
import { safeError } from '../lib/safeLogger';
import { calculateTrialDaysRemaining } from '../lib/plans';
import {
  isImageAttachment,
  formatFileSize,
  ALLOWED_EXTENSIONS,
  MAX_ATTACHMENT_SIZE,
  MAX_ATTACHMENTS_PER_MESSAGE
} from '../lib/supportFiles';

const TABS = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'escritorios', label: 'Escritórios' },
  { key: 'planos', label: 'Planos' },
  { key: 'cupons', label: 'Cupons' },
  { key: 'mensagens', label: 'Mensagens' },
  { key: 'pagamentos', label: 'Pagamentos' },
  { key: 'modelos', label: 'Modelos' },
  { key: 'landing', label: 'Landing Page' }
];

const TIPOS_MODELO = {
  peticao_inicial: 'Petição Inicial',
  contestacao: 'Contestação',
  contrato: 'Contrato',
  procuracao: 'Procuração',
  recurso: 'Recurso',
  acordo: 'Acordo',
  outro: 'Outro'
};

const METODOS_PAGAMENTO = {
  pix: 'PIX',
  cartao: 'Cartão de Crédito',
  boleto: 'Boleto',
  admin_isencao: 'Isenção Admin',
  outro: 'Outro'
};

const AREAS_MODELO = {
  trabalhista: 'Trabalhista',
  civel: 'Cível',
  previdenciario: 'Previdenciário',
  tributario: 'Tributário',
  criminal: 'Criminal',
  familia: 'Família',
  outro: 'Outro'
};

const brl = (v) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Matriz N&C (escritório proprietário) — nunca entra nas métricas de contratantes
const MATRIZ_OFFICE_ID = '00000000-0000-0000-0000-000000000001';
const isMatrizOffice = (o) => o?.id === MATRIZ_OFFICE_ID;

const ACCEPT_ATTACHMENTS = ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(',');
const MAX_MSG_LEN = 2000;

function AttachmentList({ anexos }) {
  const list = Array.isArray(anexos) ? anexos : [];
  if (!list.length) return null;
  return (
    <div className="mt-1.5 space-y-1.5">
      {list.map((a, i) => isImageAttachment(a) && a.url ? (
        <a key={i} href={a.url} target="_blank" rel="noopener noreferrer" className="block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={a.url}
            alt={a.name}
            className="max-w-[200px] max-h-36 rounded-lg border border-white/[0.12] object-cover hover:opacity-90 transition"
          />
        </a>
      ) : (
        <a
          key={i}
          href={a.url || '#'}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 rounded-lg border border-white/[0.10] bg-black/20 px-2.5 py-1.5 hover:bg-black/30 transition max-w-[240px]"
          title={a.name}
        >
          <NavIcon name="file" size={13} className="shrink-0 text-gray-400" />
          <span className="truncate text-[11px] text-gray-200">{a.name}</span>
          <span className="shrink-0 text-[10px] text-gray-500">{formatFileSize(a.size)}</span>
        </a>
      ))}
    </div>
  );
}

const QUICK_REPLIES = [
  'Olá! Recebemos sua sugestão e já estamos analisando a implementação.',
  'Olá! Recebemos seu relato de erro e nossa equipe já está verificando.',
  'Olá! Sua mensagem foi recebida. Retornaremos em breve com mais detalhes.'
];

const formatarData = (d) => {
  if (!d) return '-';
  try { return new Date(d).toLocaleDateString('pt-BR'); } catch { return '-'; }
};

export default function AdminMasterPanel() {
  const router = useRouter();
  const { profile, authUser, loading: authLoading, signOut, isMaster } = useAuth();
  const { themeMode, toggleThemeMode } = useThemeMode();
  const [tab, setTab] = useState('dashboard');
  const [offices, setOffices] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [planos, setPlanos] = useState([]);
  const [showInactivePlanos, setShowInactivePlanos] = useState(false);
  const [cupons, setCupons] = useState([]);
  const [mensagens, setMensagens] = useState([]);
  const [pagamentos, setPagamentos] = useState([]);
  const [modelos, setModelos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null); // { kind: 'office'|'cupom'|'modelo', id, label }

  // Modais de Escritório
  const [modalOfficeForm, setModalOfficeForm] = useState(false);
  const [editingOffice, setEditingOffice] = useState(null);
  const [officeFormData, setOfficeFormData] = useState({ name: '', phone: '', cnpj: '', plan: 'trial' });

  // Detalhes do Escritório Selecionado (Página individual)
  const [selectedOfficeDetail, setSelectedOfficeDetail] = useState(null);
  const [officeUsers, setOfficeUsers] = useState([]);
  const [officeUsersLoading, setOfficeUsersLoading] = useState(false);
  const [officeUsage, setOfficeUsage] = useState(null);
  const [officeUsageLoading, setOfficeUsageLoading] = useState(false);
  const [officeDetailTab, setOfficeDetailTab] = useState('equipe');

  // Modal de Período Grátis
  const [modalPeriodoGratis, setModalPeriodoGratis] = useState({ show: false, office: null, plano: 'profissional', dias: 30, motivo: '' });

  // Modal de Pagamento Manual
  const [modalPagamento, setModalPagamento] = useState({ show: false, office: null, metodo: 'pix', valor: 99, meses: 1 });

  // Modais de Planos, Cupons, Mensagens, Modelos
  const [modalPlano, setModalPlano] = useState({ show: false, data: null });
  const [modalCupom, setModalCupom] = useState({ show: false, data: null });
  const [modalMensagem, setModalMensagem] = useState(false);
  const [msgForm, setMsgForm] = useState({ escritorio_id: 'todos', assunto: '', mensagem: '' });
  const [modalModelo, setModalModelo] = useState({ show: false, data: null });
  const [viewingModelo, setViewingModelo] = useState(null);

  // Conversa por escritório (abrir histórico e responder)
  const [threadOffice, setThreadOffice] = useState(null); // { id, nome }
  const [replyText, setReplyText] = useState('');
  const [replyFiles, setReplyFiles] = useState([]);
  const [broadcastFiles, setBroadcastFiles] = useState([]);
  const [sendingReply, setSendingReply] = useState(false);
  const threadScrollRef = useRef(null);
  const replyFileInputRef = useRef(null);
  const broadcastFileInputRef = useRef(null);

  // Filtros
  const [filtroPagamento, setFiltroPagamento] = useState('todos');
  const [filtroModeloArea, setFiltroModeloArea] = useState('');
  const [filtroModeloTipo, setFiltroModeloTipo] = useState('');
  const [buscaModelo, setBuscaModelo] = useState('');
  const [landingData, setLandingData] = useState(DEFAULT_LANDING_CONTENT);
  const [landingBaseline, setLandingBaseline] = useState(null);
  const [savingLanding, setSavingLanding] = useState(false);

  const isMasterUser = Boolean(isMaster?.() || profile?.is_master || profile?.email === 'jonatascosta.adv@gmail.com');

  useEffect(() => {
    if (authLoading || !isMasterUser) return;
    carregarTudo();
  }, [authLoading, isMasterUser]);

  // Carrega integrantes do escritório quando a página de detalhes for aberta
  useEffect(() => {
    if (!selectedOfficeDetail?.id) {
      setOfficeUsers([]);
      setOfficeUsage(null);
      return;
    }
    let mounted = true;
    const officeId = selectedOfficeDetail.id;
    setOfficeUsersLoading(true);
    apiJson(`/api/auth/users?office_id=${officeId}`)
      .then((users) => {
        if (mounted) setOfficeUsers(Array.isArray(users) ? users : []);
      })
      .catch((err) => {
        safeError('admin_office_users_load_error', err, { officeId });
      })
      .finally(() => {
        if (mounted) setOfficeUsersLoading(false);
      });

    // Métricas reais de uso do escritório (master inspeciona via x-office-id)
    setOfficeUsageLoading(true);
    const headers = { 'x-office-id': officeId };
    Promise.allSettled([
      apiJson('/api/cases', { headers }),
      apiJson('/api/conversations', { headers }),
      apiJson('/api/agenda', { headers }),
      apiJson(`/api/knowledge/documents?status=all&office_id=${officeId}`, { headers })
    ]).then(([cases, convs, agenda, docs]) => {
      if (!mounted) return;
      const count = (v, pick) => {
        if (v.status !== 'fulfilled') return null;
        const d = v.value;
        if (Array.isArray(d)) return d.length;
        return pick ? pick(d) : null;
      };
      setOfficeUsage({
        cases: count(cases),
        conversations: count(convs),
        agenda: count(agenda, (d) => d?.total_items ?? Object.values(d?.by_day || {}).reduce((a, b) => a + (Array.isArray(b) ? b.length : 0), 0)),
        knowledge: count(docs, (d) => (Array.isArray(d?.documents) ? d.documents.length : null))
      });
      setOfficeUsageLoading(false);
    });
    return () => { mounted = false; };
  }, [selectedOfficeDetail?.id]);

  const showFeedback = (type, text) => {
    setActionMsg({ type, text });
    setTimeout(() => setActionMsg(null), 4000);
  };

  const carregarTudo = async () => {
    setLoading(true);
    try {
      const [o, m, p, c, msg, pag, mod, lnd] = await Promise.allSettled([
        apiJson('/api/admin/offices'),
        apiJson('/api/admin/metrics'),
        apiJson('/api/admin/planos'),
        apiJson('/api/admin/cupons'),
        apiJson('/api/admin/mensagens'),
        apiJson('/api/admin/pagamentos'),
        apiJson('/api/admin/modelos'),
        apiJson('/api/admin/landing-content')
      ]);

      if (o.status === 'fulfilled') setOffices(o.value?.offices || []);
      if (m.status === 'fulfilled') setMetrics(m.value);
      if (p.status === 'fulfilled') setPlanos(p.value?.planos || []);
      if (c.status === 'fulfilled') setCupons(c.value?.cupons || []);
      if (msg.status === 'fulfilled') setMensagens(msg.value?.mensagens || []);
      if (pag.status === 'fulfilled') setPagamentos(pag.value?.pagamentos || []);
      if (mod.status === 'fulfilled') setModelos(mod.value?.modelos || []);
      if (lnd.status === 'fulfilled' && lnd.value?.content) {
        setLandingData(lnd.value.content);
        setLandingBaseline(lnd.value.content);
      }
    } catch (err) {
      safeError('admin_carregar_error', err, { component: 'AdminMasterPanel' });
    } finally {
      setLoading(false);
    }
  };

  // Handlers Escritórios
  const handleSaveOffice = async (e) => {
    e.preventDefault();
    try {
      if (editingOffice) {
        await apiJson('/api/admin/offices', {
          method: 'PATCH',
          body: JSON.stringify({ office_id: editingOffice.id, action: 'edit', ...officeFormData })
        });
        showFeedback('success', 'Escritório atualizado com sucesso!');
      } else {
        await apiJson('/api/admin/offices', {
          method: 'POST',
          body: JSON.stringify(officeFormData)
        });
        showFeedback('success', 'Escritório criado com sucesso!');
      }
      setModalOfficeForm(false);
      setEditingOffice(null);
      await carregarTudo();
    } catch (err) {
      showFeedback('error', err.message || 'Erro ao salvar escritório');
    }
  };

  const handleDeleteOffice = (id, name) => {
    setPendingDelete({ kind: 'office', id, label: name });
  };

  const doDeleteOffice = async (id) => {
    try {
      await apiJson(`/api/admin/offices?id=${id}`, { method: 'DELETE' });
      showFeedback('success', 'Escritório excluído com sucesso!');
      await carregarTudo();
    } catch (err) {
      showFeedback('error', err.message || 'Erro ao excluir escritório');
    }
  };

  const handleOfficeAction = async (officeId, action, extra = {}) => {
    try {
      await apiJson('/api/admin/offices', {
        method: 'PATCH',
        body: JSON.stringify({ office_id: officeId, action, ...extra })
      });
      showFeedback('success', 'Ação executada com sucesso!');
      await carregarTudo();
    } catch (err) {
      showFeedback('error', err.message || 'Erro ao processar ação');
    }
  };

  const handleConfirmarPeriodoGratis = async () => {
    if (!modalPeriodoGratis.office) return;
    await handleOfficeAction(modalPeriodoGratis.office.id, 'grant_trial', {
      days: modalPeriodoGratis.dias,
      plan: modalPeriodoGratis.plano,
      motivo: modalPeriodoGratis.motivo
    });
    setModalPeriodoGratis({ show: false, office: null, plano: 'profissional', dias: 30, motivo: '' });
  };

  const handleConfirmarPagamento = async () => {
    if (!modalPagamento.office) return;
    await handleOfficeAction(modalPagamento.office.id, 'add_payment', {
      valor: modalPagamento.valor,
      metodo: modalPagamento.metodo,
      meses: modalPagamento.meses
    });
    setModalPagamento({ show: false, office: null, metodo: 'pix', valor: 99, meses: 1 });
  };

  // Handlers Planos
  const normalizePlanPrice = (value) => {
    const text = String(value ?? '').trim().replace(/\s/g, '');
    if (!text) return null;
    const normalized = text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  };

  const buildPlanoPayload = (data) => {
    const allowed = ['tipo', 'nome', 'descricao', 'subtitulo_landing', 'descricao_landing', 'tag_destaque', 'texto_botao', 'selo_promocional', 'funcionalidades', 'limite_clientes', 'ordem', 'ativo'];
    const payload = {};
    for (const field of allowed) {
      if (data?.[field] !== undefined) payload[field] = data[field];
    }
    payload.preco_mensal = normalizePlanPrice(data?.preco_mensal);
    payload.preco_anual = normalizePlanPrice(data?.preco_anual);
    payload.preco_referencia_mensal = normalizePlanPrice(data?.preco_referencia_mensal);
    payload.preco_referencia_anual = normalizePlanPrice(data?.preco_referencia_anual);
    if (payload.preco_mensal === null || payload.preco_anual === null) {
      throw new Error('Informe preços mensal e anual válidos, usando vírgula ou ponto.');
    }
    if ((data?.preco_referencia_mensal !== undefined && data?.preco_referencia_mensal !== '' && payload.preco_referencia_mensal === null) ||
        (data?.preco_referencia_anual !== undefined && data?.preco_referencia_anual !== '' && payload.preco_referencia_anual === null)) {
      throw new Error('Informe preços de referência válidos ou deixe-os em branco.');
    }
    return payload;
  };

  const handleSavePlano = async (e) => {
    e.preventDefault();
    const data = modalPlano.data;
    try {
      const payload = buildPlanoPayload(data);
      const method = data.id ? 'PATCH' : 'POST';
      const result = await apiJson('/api/admin/planos', {
        method,
        body: JSON.stringify(data.id ? { id: data.id, ...payload } : payload)
      });
      if (!result?.plano?.id) throw new Error('O banco não confirmou a gravação do plano.');
      showFeedback('success', data.id ? 'Plano atualizado com sucesso!' : 'Plano criado com sucesso!');
      setModalPlano({ show: false, data: null });
      await carregarTudo();
    } catch (err) {
      showFeedback('error', err.message || 'Erro ao salvar plano');
    }
  };

  const handleTogglePlano = async (plano) => {
    try {
      await apiJson('/api/admin/planos', { method: 'PATCH', body: JSON.stringify({ id: plano.id, ativo: !plano.ativo }) });
      await carregarTudo();
    } catch (err) {
      showFeedback('error', 'Erro ao alterar status do plano');
    }
  };

  // Handlers Cupons
  const handleSaveCupom = async (e) => {
    e.preventDefault();
    const data = modalCupom.data;
    try {
      if (data.id) {
        await apiJson('/api/admin/cupons', { method: 'PATCH', body: JSON.stringify(data) });
        showFeedback('success', 'Cupom atualizado!');
      } else {
        await apiJson('/api/admin/cupons', { method: 'POST', body: JSON.stringify(data) });
        showFeedback('success', 'Cupom criado com sucesso!');
      }
      setModalCupom({ show: false, data: null });
      await carregarTudo();
    } catch (err) {
      showFeedback('error', err.message || 'Erro ao salvar cupom');
    }
  };

  const handleDeleteCupom = (id) => {
    setPendingDelete({ kind: 'cupom', id });
  };

  const doDeleteCupom = async (id) => {
    try {
      await apiJson(`/api/admin/cupons?id=${id}`, { method: 'DELETE' });
      showFeedback('success', 'Cupom excluído!');
      await carregarTudo();
    } catch (err) {
      showFeedback('error', 'Erro ao excluir cupom');
    }
  };

  // Anexos do canal de suporte: validação client-side + upload via URL assinada.
  const addMsgFiles = (fileList, setter, current) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    const merged = [...current];
    for (const f of incoming) {
      if (merged.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
        showFeedback('error', `Máximo de ${MAX_ATTACHMENTS_PER_MESSAGE} anexos por mensagem.`);
        break;
      }
      const ext = String(f.name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
      if (!ALLOWED_EXTENSIONS.includes(ext)) {
        showFeedback('error', `Tipo de arquivo não permitido: ${f.name}`);
        continue;
      }
      if (f.size > MAX_ATTACHMENT_SIZE) {
        showFeedback('error', `${f.name} excede o limite de 15 MB.`);
        continue;
      }
      merged.push(f);
    }
    setter(merged);
  };

  const uploadSupportFiles = async (files, escritorioId) => {
    const metas = [];
    for (const f of files) {
      const prep = await apiJson('/api/support/attachment-url', {
        method: 'POST',
        body: JSON.stringify({
          fileName: f.name,
          fileType: f.type,
          fileSize: f.size,
          escritorio_id: escritorioId
        })
      });
      const up = await fetch(prep.signedUrl, {
        method: 'PUT',
        body: f,
        headers: { 'Content-Type': f.type || 'application/octet-stream' }
      });
      if (!up.ok) throw new Error(`Falha no upload de ${f.name}`);
      metas.push({ name: prep.name, path: prep.path, type: prep.type, size: prep.size || f.size });
    }
    return metas;
  };

  // Handlers Mensagens
  const handleSendMensagem = async (e) => {
    e.preventDefault();
    try {
      const scope = msgForm.escritorio_id === 'todos' ? 'broadcast' : msgForm.escritorio_id;
      const anexos = broadcastFiles.length ? await uploadSupportFiles(broadcastFiles, scope) : [];
      await apiJson('/api/admin/mensagens', {
        method: 'POST',
        body: JSON.stringify({ ...msgForm, anexos })
      });
      showFeedback('success', 'Mensagem enviada com sucesso!');
      setModalMensagem(false);
      setMsgForm({ escritorio_id: 'todos', assunto: '', mensagem: '' });
      setBroadcastFiles([]);
      if (broadcastFileInputRef.current) broadcastFileInputRef.current.value = '';
      await carregarTudo();
    } catch (err) {
      showFeedback('error', err.message || 'Erro ao enviar mensagem');
    }
  };

  // Abre o histórico da conversa com o escritório e marca as mensagens
  // recebidas (remetente='escritorio') como lidas.
  const openMessageThread = async (m) => {
    if (!m?.escritorio_id) return;
    setThreadOffice({ id: m.escritorio_id, nome: m.escritorio_nome });
    setReplyText('');
    setReplyFiles([]);
    try {
      await apiJson('/api/admin/mensagens', {
        method: 'PATCH',
        body: JSON.stringify({ escritorio_id: m.escritorio_id })
      });
      setMensagens((prev) => prev.map((x) => (
        x.escritorio_id === m.escritorio_id && x.remetente === 'escritorio'
          ? { ...x, lida: true }
          : x
      )));
    } catch (err) {
      safeError('admin_mensagens_mark_read_error', err, { component: 'AdminMasterPanel' });
    }
  };

  const sendThreadReply = async (e) => {
    e?.preventDefault?.();
    const text = replyText.trim();
    if (!threadOffice?.id || (!text && replyFiles.length === 0)) return;
    setSendingReply(true);
    try {
      const lastOfficeMsg = [...mensagens]
        .filter((x) => x.escritorio_id === threadOffice.id && x.remetente === 'escritorio')
        .sort((a, b) => new Date(b.criado_em) - new Date(a.criado_em))[0];
      const baseAssunto = String(lastOfficeMsg?.assunto || '').replace(/^Re:\s*/i, '').trim();
      const anexos = replyFiles.length ? await uploadSupportFiles(replyFiles, threadOffice.id) : [];
      const res = await apiJson('/api/admin/mensagens', {
        method: 'POST',
        body: JSON.stringify({
          escritorio_id: threadOffice.id,
          assunto: baseAssunto ? `Re: ${baseAssunto}` : 'Resposta do Administrador',
          mensagem: text,
          anexos
        })
      });
      if (res?.mensagem) {
        setMensagens((prev) => [{ ...res.mensagem, escritorio_nome: threadOffice.nome }, ...prev]);
      }
      setReplyText('');
      setReplyFiles([]);
      if (replyFileInputRef.current) replyFileInputRef.current.value = '';
      showFeedback('success', 'Resposta enviada ao escritório!');
    } catch (err) {
      showFeedback('error', err.message || 'Erro ao responder mensagem');
    } finally {
      setSendingReply(false);
    }
  };

  // Aba Mensagens agrupada por escritório: 1 linha por escritório, ordenada
  // pela última mensagem, com contagem de não lidas (remetente='escritorio').
  const messageThreads = (() => {
    const map = new Map();
    (mensagens || []).forEach((m) => {
      const key = m.escritorio_id || 'sem-escritorio';
      const cur = map.get(key) || {
        escritorio_id: m.escritorio_id,
        escritorio_nome: m.escritorio_nome || 'Escritório',
        last: null,
        unread: 0
      };
      if (m.remetente === 'escritorio' && !m.lida) cur.unread += 1;
      if (!cur.last || new Date(m.criado_em) > new Date(cur.last.criado_em)) cur.last = m;
      map.set(key, cur);
    });
    return [...map.values()].sort(
      (a, b) => new Date(b.last?.criado_em || 0) - new Date(a.last?.criado_em || 0)
    );
  })();
  const unreadMsgTotal = (mensagens || []).filter(
    (m) => m.remetente === 'escritorio' && !m.lida
  ).length;

  // Rola a conversa aberta para a mensagem mais recente
  useEffect(() => {
    if (!threadOffice?.id) return;
    const el = threadScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [threadOffice?.id, mensagens.length]);

  // Handlers Modelos
  const handleSaveModelo = async (e) => {
    e.preventDefault();
    const data = modalModelo.data;
    try {
      if (data.id) {
        await apiJson('/api/admin/modelos', { method: 'PATCH', body: JSON.stringify(data) });
        showFeedback('success', 'Modelo atualizado com sucesso!');
      } else {
        await apiJson('/api/admin/modelos', { method: 'POST', body: JSON.stringify(data) });
        showFeedback('success', 'Modelo criado com sucesso!');
      }
      setModalModelo({ show: false, data: null });
      await carregarTudo();
    } catch (err) {
      showFeedback('error', err.message || 'Erro ao salvar modelo');
    }
  };

  // Handlers CMS Landing Page
  const handleUpdateRecurso = (idx, field, value) => {
    const list = [...(landingData.recursos || [])];
    list[idx] = { ...list[idx], [field]: value };
    setLandingData({ ...landingData, recursos: list });
  };

  const handleAddRecurso = () => {
    const list = [...(landingData.recursos || [])];
    list.push({
      id: Date.now().toString(),
      titulo: 'Novo Recurso',
      descricao: 'Descrição do novo recurso...'
    });
    setLandingData({ ...landingData, recursos: list });
  };

  const handleRemoveRecurso = (idx) => {
    const list = (landingData.recursos || []).filter((_, i) => i !== idx);
    setLandingData({ ...landingData, recursos: list });
  };

  const landingDirty = landingBaseline !== null && JSON.stringify(landingData) !== JSON.stringify(landingBaseline);

  const handleSaveLandingContent = async (e) => {
    if (e) e.preventDefault();
    setSavingLanding(true);
    try {
      await apiJson('/api/admin/landing-content', {
        method: 'POST',
        body: JSON.stringify(landingData)
      });
      showFeedback('success', 'Conteúdo da Landing Page atualizado com sucesso!');
      setLandingBaseline(landingData);
    } catch (err) {
      showFeedback('error', err.message || 'Erro ao salvar conteúdo da Landing Page');
    } finally {
      setSavingLanding(false);
    }
  };

  const handleDeleteModelo = (id) => {
    setPendingDelete({ kind: 'modelo', id });
  };

  const doDeleteModelo = async (id) => {
    try {
      await apiJson(`/api/admin/modelos?id=${id}`, { method: 'DELETE' });
      showFeedback('success', 'Modelo excluído com sucesso!');
      await carregarTudo();
    } catch (err) {
      showFeedback('error', 'Erro ao excluir modelo');
    }
  };

  const modelosFiltrados = useMemo(() => {
    return modelos.filter((m) => {
      if (filtroModeloArea && m.area !== filtroModeloArea) return false;
      if (filtroModeloTipo && m.tipo !== filtroModeloTipo) return false;
      if (buscaModelo) {
        const b = buscaModelo.toLowerCase();
        return (m.nome || '').toLowerCase().includes(b) || (m.descricao || '').toLowerCase().includes(b);
      }
      return true;
    });
  }, [modelos, filtroModeloArea, filtroModeloTipo, buscaModelo]);

  const pagamentosFiltrados = useMemo(() => {
    if (filtroPagamento === 'todos') return pagamentos;
    return pagamentos.filter((p) => p.status === filtroPagamento);
  }, [pagamentos, filtroPagamento]);

  if (authLoading) {
    return <div className="nc-internal min-h-screen bg-[#0b0f17] flex items-center justify-center text-gray-400">Carregando painel admin...</div>;
  }

  if (!authUser || !isMasterUser) {
    return (
      <div className="nc-internal min-h-screen bg-[#0b0f17] flex items-center justify-center text-white p-4">
        <div className="text-center p-8 bg-gray-900 border border-gray-800 rounded-2xl max-w-md w-full">
          <div className="mb-4 flex justify-center"><NavIcon name="lock" size={36} className="text-gray-400" /></div>
          <h2 className="text-xl font-bold mb-2">Acesso Restrito</h2>
          <p className="text-gray-400 text-sm mb-6">
            {!authUser
              ? 'Sua sessão não está ativa. Entre novamente para acessar o painel.'
              : 'Apenas administradores master do SaaS JusJNC possuem acesso a este painel global.'}
          </p>
          <a
            href={!authUser ? '/?login=1' : '/'}
            className="inline-block bg-red-600 hover:bg-red-700 text-white font-medium px-2.5 py-1.5 rounded-md text-xs transition"
          >
            {!authUser ? 'Ir para o login' : 'Voltar ao Meu Escritório'}
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="nc-internal min-h-screen bg-[#0b0f17] text-white flex flex-col font-sans" data-testid="admin-master-panel">
      {/* Header Fiel ao Legado */}
      <header className="bg-gray-900/90 backdrop-blur border-b border-gray-800 sticky top-0 z-40">
        <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Image src="/JusJNC_White.png" alt="JusJNC" width={38} height={32} className="h-8 w-auto object-contain" />
            <span className="text-sm font-bold text-red-500 tracking-wide">Painel Admin</span>
          </div>
          <div className="flex items-center gap-3">
            <a
              href="/"
              className="bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-600 hover:to-rose-700 text-white text-xs font-medium px-2.5 py-1.5 rounded-md transition shadow-sm shadow-red-500/20"
              data-testid="admin-meu-escritorio"
            >
              Meu Escritório
            </a>
            <button
              onClick={toggleThemeMode}
              className="p-2 text-gray-400 hover:text-white rounded-full hover:bg-white/[0.08] transition"
              title={themeMode === 'dark' ? 'Tema claro' : 'Tema escuro'}
              aria-label={themeMode === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}
              data-testid="admin-theme-toggle"
              suppressHydrationWarning
            >
              <NavIcon name={themeMode === 'dark' ? 'sun' : 'moon'} size={16} />
            </button>
            <button
              onClick={() => signOut && signOut()}
              className="bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white text-xs font-medium px-2.5 py-1.5 rounded-md transition border border-gray-700"
            >
              Sair
            </button>
          </div>
        </div>
      </header>

      {/* Navegação por Pílulas (Pills) Fiel às Telas do Legado */}
      <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 pt-6 w-full">
        <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`px-5 py-2.5 rounded-xl text-xs md:text-sm font-medium whitespace-nowrap transition-all ${
                tab === t.key
                  ? 'bg-gradient-to-r from-red-500 to-rose-600 text-white shadow-lg shadow-red-500/20 font-bold'
                  : 'bg-gray-800/80 hover:bg-gray-700 text-gray-300 hover:text-white border border-gray-700/60'
              }`}
              data-testid={`admin-tab-${t.key}`}
            >
              {t.label}
              {t.key === 'mensagens' && unreadMsgTotal > 0 && (
                <span
                  className="ml-1.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-black align-middle"
                  data-testid="admin-mensagens-unread-badge"
                >
                  {unreadMsgTotal}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      <main className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-6 flex-1 w-full space-y-6">
        {loading && (
          <div className="h-0.5 w-full bg-gray-800 rounded overflow-hidden" role="status" aria-label="Carregando dados">
            <div className="h-full w-1/3 bg-red-500 rounded animate-pulse" />
          </div>
        )}
        {actionMsg && (
          <div className={`p-4 rounded-xl text-sm border flex items-center justify-between ${
            actionMsg.type === 'error'
              ? 'bg-red-950/40 border-red-800 text-red-300'
              : 'bg-neutral-800/60 border-neutral-600 text-neutral-200'
          }`} role="status">
            <span>{actionMsg.text}</span>
            <button onClick={() => setActionMsg(null)} className="text-gray-400 hover:text-white"><NavIcon name="x" size={14} /></button>
          </div>
        )}

        {/* 1. ABA DASHBOARD (Fiel à Imagem 2) */}
        {tab === 'dashboard' && (
          <div className="bg-gray-800/40 border border-gray-700/60 rounded-2xl p-6 shadow-xl space-y-6">
            <div>
              <h2 className="text-xl font-bold text-white">Dashboard Financeiro</h2>
              <p className="text-gray-400 text-xs md:text-sm mt-1">Visão geral de receitas, escritórios e conversão</p>
            </div>

            {/* Banner Resumo dos últimos 30 dias */}
            <div className="bg-gray-900/90 border border-gray-700 rounded-xl p-5 shadow">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold text-white flex items-center gap-2">
                    <NavIcon name="chart" size={16} className="text-gray-300" /> Resumo dos contratantes
                  </h3>
                  <p className="text-gray-300 text-xs md:text-sm mt-1">
                    Recebido nos últimos 30 dias: <span className="text-white font-bold">{metrics ? brl(metrics.revenue_30d ?? 0) : '—'}</span>
                  </p>
                </div>
                <div className="flex gap-4">
                  <div className="px-4 py-2 bg-gray-900/60 border border-gray-700/50 rounded-xl text-center min-w-[70px]">
                    <p className="text-xl font-bold text-white">{metrics?.active_count ?? offices.filter(o => o.status === 'active' && o.id !== MATRIZ_OFFICE_ID).length}</p>
                    <p className="text-[11px] text-gray-400">Ativos</p>
                  </div>
                  <div className="px-4 py-2 bg-gray-900/60 border border-gray-700/50 rounded-xl text-center min-w-[70px]">
                    <p className="text-xl font-bold text-red-300">{metrics?.trial_count ?? offices.filter(o => o.status === 'trial' || o.status === 'trialing').length}</p>
                    <p className="text-[11px] text-gray-400">Em Trial</p>
                  </div>
                  <div className="px-4 py-2 bg-gray-900/60 border border-gray-700/50 rounded-xl text-center min-w-[70px]">
                    <p className="text-xl font-bold text-white">{metrics ? `${metrics.conversion_rate}%` : '—'}</p>
                    <p className="text-[11px] text-gray-400">Conversão</p>
                  </div>
                </div>
              </div>
            </div>

            {/* 4 Cards de Métricas */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-gray-850/80 border border-gray-700 rounded-xl p-5">
                <div className="flex items-center gap-3 mb-2">
                  <span className="p-2 bg-red-500/15 text-red-300 rounded-lg text-sm font-bold">$</span>
                  <span className="text-gray-400 text-xs font-medium">Receita Mensal</span>
                </div>
                <p className="text-2xl font-bold text-white">{brl(metrics?.mrr || 0)}</p>
              </div>

              <div className="bg-gray-850/80 border border-gray-700 rounded-xl p-5">
                <div className="flex items-center gap-3 mb-2">
                  <span className="p-2 bg-neutral-700/70 text-neutral-200 rounded-lg"><NavIcon name="chart" size={14} /></span>
                  <span className="text-gray-400 text-xs font-medium">Receita Anual</span>
                </div>
                <p className="text-2xl font-bold text-white">{brl(metrics?.arr || 0)}</p>
              </div>

              <div className="bg-gray-850/80 border border-gray-700 rounded-xl p-5">
                <div className="flex items-center gap-3 mb-2">
                  <span className="p-2 bg-neutral-700/70 text-neutral-200 rounded-lg"><NavIcon name="people" size={14} /></span>
                  <span className="text-gray-400 text-xs font-medium">Escritórios</span>
                </div>
                <p className="text-2xl font-bold text-white">{metrics?.total_offices ?? offices.filter(o => o.id !== MATRIZ_OFFICE_ID).length}</p>
                <p className="text-[11px] text-gray-500 mt-1">
                  {metrics?.trial_count ?? 0} em trial • {metrics?.blocked_count ?? 0} bloqueados
                </p>
              </div>

              <div className="bg-gray-850/80 border border-gray-700 rounded-xl p-5">
                <div className="flex items-center gap-3 mb-2">
                  <span className="p-2 bg-red-500/15 text-red-300 rounded-lg"><NavIcon name="chart" size={14} /></span>
                  <span className="text-gray-400 text-xs font-medium">Taxa de Conversão</span>
                </div>
                <p className="text-2xl font-bold text-white">{metrics ? `${metrics.conversion_rate}%` : '—'}</p>
                <p className="text-[11px] text-gray-500 mt-1">Trial → Ativo</p>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                onClick={carregarTudo}
                disabled={loading}
                className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white rounded-md text-xs font-medium flex items-center gap-1.5 border border-gray-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <NavIcon name="refresh" size={13} /> {loading ? 'Atualizando...' : 'Atualizar'}
              </button>
            </div>
          </div>
        )}

        {/* 2. ABA ESCRITÓRIOS */}
        {tab === 'escritorios' && (
          selectedOfficeDetail ? (
            /* VISÃO DETALHADA DO ESCRITÓRIO */
            <div className="bg-gray-800/40 border border-gray-700/60 rounded-2xl overflow-hidden shadow-xl" data-testid="office-details-view">
              <div className="p-6 border-b border-gray-700/60">
                <button
                  onClick={() => setSelectedOfficeDetail(null)}
                  className="flex items-center gap-2 text-xs md:text-sm text-gray-400 hover:text-white transition mb-4 group font-medium"
                >
                  <span className="px-2 py-0.5 rounded bg-gray-800 group-hover:bg-gray-700 transition">←</span>
                  <span>Voltar para Gestão de Escritórios</span>
                </button>

                {/* Banner de informações do escritório */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 bg-gray-900/90 border border-gray-700/80 rounded-2xl p-6 shadow-inner">
                  <div className="flex items-start gap-4">
                    <div className="w-16 h-16 rounded-2xl bg-gray-800 border border-gray-700 flex items-center justify-center text-3xl overflow-hidden flex-shrink-0">
                      {selectedOfficeDetail.logo_url ? (
                        <Image src={selectedOfficeDetail.logo_url} alt="Logo" width={64} height={64} className="w-full h-full object-contain" />
                      ) : (
                        <NavIcon name="landmark" size={30} className="text-gray-400" />
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-xl md:text-2xl font-bold text-white">{selectedOfficeDetail.name}</h2>
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                          selectedOfficeDetail.status === 'active' ? 'bg-neutral-700/60 text-neutral-200 border border-neutral-600' :
                          selectedOfficeDetail.status === 'trial' || selectedOfficeDetail.status === 'trialing' ? 'bg-red-500/10 text-red-300 border border-red-500/30' :
                          'bg-red-950/60 text-red-300 border border-red-800/60'
                        }`}>
                          {selectedOfficeDetail.status === 'active' ? 'Ativo' : (selectedOfficeDetail.status === 'trial' || selectedOfficeDetail.status === 'trialing') ? 'Trial' : 'Suspenso'}
                        </span>
                        {isMatrizOffice(selectedOfficeDetail) ? (
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-500/15 text-red-300 border border-red-500/30">
                            <NavIcon name="crown" size={11} className="inline" /> Enterprise (Matriz)
                          </span>
                        ) : selectedOfficeDetail.plan === 'trial' || (!selectedOfficeDetail.plan && (selectedOfficeDetail.status === 'trial' || selectedOfficeDetail.status === 'trialing')) ? (
                          (() => {
                            const days = calculateTrialDaysRemaining(selectedOfficeDetail.trial_ends_at);
                            return days > 0 ? (
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-500/10 text-red-300 border border-red-500/30">
                                Trial ({days} dias restantes)
                              </span>
                            ) : (
                              <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-red-950/60 text-red-300 border border-red-800/60">
                                Trial (expirado)
                              </span>
                            );
                          })()
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-neutral-700/60 text-neutral-200 border border-neutral-600 capitalize">
                            Plano {selectedOfficeDetail.plan}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-400 mt-2 flex flex-wrap gap-x-4 gap-y-1">
                        <span><strong>CNPJ:</strong> {selectedOfficeDetail.cnpj || 'Não informado'}</span>
                        <span><strong>Celular / WhatsApp:</strong> {selectedOfficeDetail.phone || 'Não informado'}</span>
                        <span><strong>Cadastrado em:</strong> {formatarData(selectedOfficeDetail.created_at)}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={() => {
                        setEditingOffice(selectedOfficeDetail);
                        setOfficeFormData({
                          name: selectedOfficeDetail.name,
                          phone: selectedOfficeDetail.phone || '',
                          cnpj: selectedOfficeDetail.cnpj || '',
                          plan: selectedOfficeDetail.plan || 'trial'
                        });
                        setModalOfficeForm(true);
                      }}
                      className="px-3 py-1.5 bg-neutral-700/70 hover:bg-neutral-600 text-neutral-100 rounded-lg text-xs font-semibold transition"
                    >
                      <NavIcon name="pencil" size={12} className="inline" /> Editar
                    </button>
                    {!isMatrizOffice(selectedOfficeDetail) && (
                      <>
                        <button
                          onClick={() => setModalPeriodoGratis({ show: true, office: selectedOfficeDetail, plano: selectedOfficeDetail.plan && selectedOfficeDetail.plan !== 'trial' ? selectedOfficeDetail.plan : 'profissional', dias: 30, motivo: '' })}
                          className="px-3 py-1.5 bg-neutral-700/70 hover:bg-neutral-600 text-neutral-100 rounded-lg text-xs font-semibold transition inline-flex items-center gap-1.5"
                          title="Liberar período de teste grátis"
                        >
                          <NavIcon name="rocket" size={12} /> Liberar Teste Grátis
                        </button>
                        <button
                          onClick={() => setModalPagamento({ show: true, office: selectedOfficeDetail, metodo: 'pix', valor: 99, meses: 1 })}
                          className="px-3 py-1.5 bg-red-500/15 hover:bg-red-500/25 text-red-300 rounded-lg text-xs font-semibold transition"
                        >
                          <NavIcon name="money" size={12} className="inline" /> Registrar Pagamento
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Sub-abas da página individual */}
                <div className="flex border-b border-gray-700/60 mt-6 gap-2 overflow-x-auto">
                  <button
                    onClick={() => setOfficeDetailTab('equipe')}
                    className={`px-4 py-2.5 text-xs md:text-sm font-semibold border-b-2 transition whitespace-nowrap ${
                      officeDetailTab === 'equipe'
                        ? 'border-red-500 text-red-300'
                        : 'border-transparent text-gray-400 hover:text-white'
                    }`}
                  >
                    <NavIcon name="people" size={13} className="inline" /> Integrantes da Equipe ({officeUsers.length})
                  </button>
                  <button
                    onClick={() => setOfficeDetailTab('assinatura')}
                    className={`px-4 py-2.5 text-xs md:text-sm font-semibold border-b-2 transition whitespace-nowrap ${
                      officeDetailTab === 'assinatura'
                        ? 'border-red-500 text-red-300'
                        : 'border-transparent text-gray-400 hover:text-white'
                    }`}
                  >
                    <NavIcon name="file" size={13} className="inline" /> Histórico & Assinatura
                  </button>
                  <button
                    onClick={() => setOfficeDetailTab('pagamentos')}
                    className={`px-4 py-2.5 text-xs md:text-sm font-semibold border-b-2 transition whitespace-nowrap ${
                      officeDetailTab === 'pagamentos'
                        ? 'border-red-500 text-red-300'
                        : 'border-transparent text-gray-400 hover:text-white'
                    }`}
                  >
                    <NavIcon name="money" size={13} className="inline" /> Pagamentos & Faturas
                  </button>
                  <button
                    onClick={() => setOfficeDetailTab('metricas')}
                    className={`px-4 py-2.5 text-xs md:text-sm font-semibold border-b-2 transition whitespace-nowrap ${
                      officeDetailTab === 'metricas'
                        ? 'border-red-500 text-red-300'
                        : 'border-transparent text-gray-400 hover:text-white'
                    }`}
                  >
                    <NavIcon name="chart" size={13} className="inline" /> Relatórios & Utilização
                  </button>
                </div>
              </div>

              {/* Sub-aba 1: Integrantes da Equipe */}
              {officeDetailTab === 'equipe' && (
                <div className="p-6">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h3 className="text-base font-bold text-white">Integrantes Cadastrados</h3>
                      <p className="text-xs text-gray-400">Usuários pertencentes estritamente a este escritório</p>
                    </div>
                    <span className="text-xs px-2.5 py-1 rounded-full bg-gray-800 text-gray-300 border border-gray-700">
                      Total: {officeUsers.length} membro(s)
                    </span>
                  </div>

                  {officeUsersLoading ? (
                    <div className="py-12 text-center text-gray-400 text-sm">Carregando integrantes...</div>
                  ) : officeUsers.length === 0 ? (
                    <div className="py-12 text-center text-gray-500 text-sm bg-gray-900/40 rounded-xl border border-gray-800">
                      Nenhum integrante cadastrado neste escritório até o momento.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-gray-700/60">
                      <table className="w-full text-left text-xs md:text-sm">
                        <thead className="bg-gray-900/80 text-gray-400 uppercase text-[11px] font-semibold">
                          <tr>
                            <th className="px-5 py-3">Nome</th>
                            <th className="px-5 py-3">E-mail</th>
                            <th className="px-5 py-3">Papel</th>
                            <th className="px-5 py-3">Status</th>
                            <th className="px-5 py-3">Cadastro</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-800">
                          {officeUsers.map((u) => (
                            <tr key={u.id} className="hover:bg-gray-800/40 transition">
                              <td className="px-5 py-3.5 font-medium text-white">{u.name}</td>
                              <td className="px-5 py-3.5 text-gray-400">{u.email}</td>
                              <td className="px-5 py-3.5">
                                <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                                  u.role === 'admin' ? 'bg-red-500/15 text-red-300' :
                                  u.role === 'estagiario' ? 'bg-neutral-700/60 text-neutral-200' :
                                  'bg-neutral-700/60 text-neutral-200'
                                }`}>
                                  {u.role === 'admin' ? 'Admin' : u.role === 'estagiario' ? 'Estagiário' : 'Advogado'}
                                </span>
                              </td>
                              <td className="px-5 py-3.5">
                                <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                                  u.is_active !== false ? 'text-neutral-200' : 'text-red-400'
                                }`}>
                                  {u.is_active !== false ? '● Ativo' : '● Inativo'}
                                </span>
                              </td>
                              <td className="px-5 py-3.5 text-gray-400">{formatarData(u.created_at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Sub-aba 2: Histórico & Assinatura */}
              {officeDetailTab === 'assinatura' && (
                <div className="p-6 space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="p-4 rounded-xl bg-gray-900/60 border border-gray-700/80">
                      <span className="text-xs text-gray-400 block mb-1">Tempo de Uso do Sistema</span>
                      <div className="text-xl font-bold text-white">
                        {Math.max(1, Math.ceil((Date.now() - new Date(selectedOfficeDetail.created_at).getTime()) / (1000 * 60 * 60 * 24)))} dias
                      </div>
                      <span className="text-[11px] text-gray-500">Desde {formatarData(selectedOfficeDetail.created_at)}</span>
                    </div>
                    <div className="p-4 rounded-xl bg-gray-900/60 border border-gray-700/80">
                      <span className="text-xs text-gray-400 block mb-1">Plano Atual</span>
                      <div className="text-xl font-bold text-white capitalize">
                        {isMatrizOffice(selectedOfficeDetail) ? 'Enterprise (Matriz)' : selectedOfficeDetail.plan || 'Trial'}
                      </div>
                      <span className="text-[11px] text-gray-500">Status atual: {selectedOfficeDetail.status}</span>
                    </div>
                    <div className="p-4 rounded-xl bg-gray-900/60 border border-gray-700/80">
                      <span className="text-xs text-gray-400 block mb-1">Término de Teste / Renovação</span>
                      <div className="text-xl font-bold text-white">
                        {selectedOfficeDetail.trial_ends_at ? formatarData(selectedOfficeDetail.trial_ends_at) : 'Sem expiração'}
                      </div>
                      <span className="text-[11px] text-gray-500">
                        {calculateTrialDaysRemaining(selectedOfficeDetail.trial_ends_at)} dias restantes
                      </span>
                    </div>
                  </div>

                  <div className="bg-gray-900/60 border border-gray-700/80 rounded-xl p-5">
                    <h4 className="text-sm font-bold text-white mb-3">Histórico de Planos e Mudanças</h4>
                    <div className="space-y-4">
                      <div className="flex items-start gap-3 text-xs">
                        <div className="w-2.5 h-2.5 rounded-full bg-red-500 mt-1 flex-shrink-0" />
                        <div>
                          <p className="font-semibold text-white">Cadastro inicial e ativação do Trial (30 dias)</p>
                          <p className="text-gray-400">Registrado em {formatarData(selectedOfficeDetail.created_at)} • Acesso completo liberado</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3 text-xs opacity-60">
                        <div className="w-2.5 h-2.5 rounded-full bg-gray-600 mt-1 flex-shrink-0" />
                        <div>
                          <p className="font-semibold text-gray-300">Estrutura preparada para histórico de assinaturas</p>
                          <p className="text-gray-500">Transições de plano, upgrades via checkout e renovações serão gravadas cronologicamente aqui.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Sub-aba 3: Pagamentos & Faturas */}
              {officeDetailTab === 'pagamentos' && (
                <div className="p-6 space-y-6">
                  {(() => {
                    const officePayments = pagamentos.filter((p) => p.escritorio_id === selectedOfficeDetail.id);
                    const totalPaid = officePayments.filter((p) => p.status === 'aprovado').reduce((acc, p) => acc + (Number(p.valor) || 0), 0);
                    return (
                      <>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div>
                            <h3 className="text-base font-bold text-white">Faturas & Pagamentos</h3>
                            <p className="text-xs text-gray-400">Total pago: <strong className="text-neutral-100">{brl(totalPaid)}</strong> em {officePayments.length} lançamento(s)</p>
                          </div>
                          {!isMatrizOffice(selectedOfficeDetail) && (
                            <button
                              onClick={() => setModalPagamento({ show: true, office: selectedOfficeDetail, metodo: 'pix', valor: 99, meses: 1 })}
                              className="px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-medium flex items-center gap-1.5 shadow-sm shadow-red-600/20 self-start sm:self-auto transition"
                            >
                              <span>+</span> Registrar Pagamento
                            </button>
                          )}
                        </div>

                        {officePayments.length === 0 ? (
                          <div className="py-12 text-center text-gray-500 text-sm bg-gray-900/40 rounded-xl border border-gray-800">
                            Nenhum pagamento registrado para este escritório até o momento.
                          </div>
                        ) : (
                          <div className="overflow-x-auto rounded-xl border border-gray-700/60">
                            <table className="w-full text-left text-xs md:text-sm">
                              <thead className="bg-gray-900/80 text-gray-400 uppercase text-[11px] font-semibold">
                                <tr>
                                  <th className="px-5 py-3">Data</th>
                                  <th className="px-5 py-3">Valor</th>
                                  <th className="px-5 py-3">Método</th>
                                  <th className="px-5 py-3">Período</th>
                                  <th className="px-5 py-3">Status</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gray-800">
                                {officePayments.map((p) => (
                                  <tr key={p.id} className="hover:bg-gray-800/40 transition">
                                    <td className="px-5 py-3.5 text-gray-300">{formatarData(p.criado_em)}</td>
                                    <td className="px-5 py-3.5 font-bold text-neutral-100">{brl(p.valor)}</td>
                                    <td className="px-5 py-3.5 text-gray-300 uppercase">{p.metodo || 'PIX'}</td>
                                    <td className="px-5 py-3.5 text-gray-400">{formatarData(p.periodo_inicio)} → {formatarData(p.periodo_fim)}</td>
                                    <td className="px-5 py-3.5">
                                      <span className={`px-2 py-0.5 rounded text-[11px] font-bold capitalize ${
                                        p.status === 'aprovado' ? 'bg-green-500/20 text-green-400' :
                                        p.status === 'pendente' ? 'bg-yellow-500/20 text-yellow-400' :
                                        'bg-red-500/20 text-red-400'
                                      }`}>
                                        {p.status || 'aprovado'}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}

              {/* Sub-aba 4: Relatórios & Utilização */}
              {officeDetailTab === 'metricas' && (
                <div className="p-6 space-y-6">
                  <div>
                    <h3 className="text-base font-bold text-white">Uso do Sistema</h3>
                    <p className="text-xs text-gray-400">Dados reais deste escritório, consultados em tempo real</p>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="p-4 rounded-xl bg-gray-900/60 border border-gray-700/80 text-center">
                      <span className="text-2xl font-bold text-white block mb-1">
                        {officeUsageLoading ? '…' : (officeUsage?.cases ?? '—')}
                      </span>
                      <span className="text-xs text-gray-400">Casos Cadastrados</span>
                    </div>
                    <div className="p-4 rounded-xl bg-gray-900/60 border border-gray-700/80 text-center">
                      <span className="text-2xl font-bold text-white block mb-1">
                        {officeUsageLoading ? '…' : (officeUsage?.conversations ?? '—')}
                      </span>
                      <span className="text-xs text-gray-400">Contatos WhatsApp</span>
                    </div>
                    <div className="p-4 rounded-xl bg-gray-900/60 border border-gray-700/80 text-center">
                      <span className="text-2xl font-bold text-white block mb-1">
                        {officeUsageLoading ? '…' : (officeUsage?.agenda ?? '—')}
                      </span>
                      <span className="text-xs text-gray-400">Itens na Agenda</span>
                    </div>
                    <div className="p-4 rounded-xl bg-gray-900/60 border border-gray-700/80 text-center">
                      <span className="text-2xl font-bold text-white block mb-1">
                        {officeUsageLoading ? '…' : (officeUsage?.knowledge ?? '—')}
                      </span>
                      <span className="text-xs text-gray-400">Docs na Base de Conhecimento</span>
                    </div>
                  </div>

                  <div className="p-5 rounded-xl bg-gray-900/60 border border-gray-700/60 text-xs text-gray-300">
                    <h5 className="font-bold mb-1 flex items-center gap-1.5 text-sm text-neutral-100">
                      <NavIcon name="people" size={14} className="text-gray-400" /> Engajamento
                    </h5>
                    <p className="text-gray-400 leading-relaxed">
                      {officeUsers.length} integrante(s) ativos no escritório · cadastrado há {Math.max(1, Math.ceil((Date.now() - new Date(selectedOfficeDetail.created_at).getTime()) / (1000 * 60 * 60 * 24)))} dias.
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* TABELA GERAL DE ESCRITÓRIOS */
            <div className="bg-gray-800/40 border border-gray-700/60 rounded-2xl overflow-hidden shadow-xl w-full">
              <div className="p-6 border-b border-gray-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl font-bold text-white">Gestão de Escritórios</h2>
                  <p className="text-gray-400 text-xs md:text-sm mt-1">Aprove, bloqueie ou exclua escritórios cadastrados</p>
                </div>
                <button
                  onClick={() => {
                    setEditingOffice(null);
                    setOfficeFormData({ name: '', phone: '', cnpj: '', plan: 'trial' });
                    setModalOfficeForm(true);
                  }}
                  className="bg-red-600 hover:bg-red-700 text-white font-medium px-2.5 py-1.5 rounded-md text-xs flex items-center gap-1.5 transition shadow-sm shadow-red-600/20 self-start sm:self-auto"
                >
                  <span>+</span> Novo Escritório
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs md:text-sm">
                  <thead className="bg-gray-900/60 text-gray-400 uppercase text-[11px] font-semibold tracking-wider">
                    <tr>
                      <th className="px-4 py-3.5">Nome</th>
                      <th className="px-4 py-3.5">Celular</th>
                      <th className="px-4 py-3.5">CNPJ</th>
                      <th className="px-4 py-3.5">Status</th>
                      <th className="px-4 py-3.5">Plano</th>
                      <th className="px-4 py-3.5">Cadastro</th>
                      <th className="px-4 py-3.5 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-700/50">
                    {offices.map((o) => {
                      const isMatriz = isMatrizOffice(o);
                      return (
                        <tr key={o.id} className="hover:bg-gray-800/30 transition">
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <button
                              onClick={() => setSelectedOfficeDetail(o)}
                              className="font-semibold text-white hover:text-red-300 text-left transition flex items-center gap-1.5 group"
                              title="Clique para ver equipe e histórico deste escritório"
                            >
                              <span>{o.name}</span>
                              <span className="text-[10px] text-gray-500 group-hover:text-red-300 transition">↗</span>
                            </button>
                          </td>
                          <td className="px-4 py-3.5 text-gray-400 whitespace-nowrap">{o.phone || '-'}</td>
                          <td className="px-4 py-3.5 text-gray-400 whitespace-nowrap">{o.cnpj || '-'}</td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                              o.status === 'active' ? 'bg-neutral-700/60 text-neutral-200 border border-neutral-600' :
                              o.status === 'trial' || o.status === 'trialing' ? 'bg-red-500/10 text-red-300 border border-red-500/30' :
                              'bg-red-950/60 text-red-300 border border-red-800/60'
                            }`}>
                              {o.status === 'active' ? 'Ativo' : (o.status === 'trial' || o.status === 'trialing') ? 'Trial' : 'Suspenso'}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            {isMatriz ? (
                              <span className="text-red-300 font-bold flex items-center gap-1">Enterprise (Matriz)</span>
                            ) : o.plan === 'trial' || (!o.plan && (o.status === 'trial' || o.status === 'trialing')) ? (
                              (() => {
                                const days = calculateTrialDaysRemaining(o.trial_ends_at);
                                return days > 0 ? (
                                  <span className="text-red-300 font-semibold flex items-center gap-1">
                                    Trial ({days}d restantes)
                                  </span>
                                ) : (
                                  <span className="text-red-400 font-medium">Trial (expirado)</span>
                                );
                              })()
                            ) : (
                              <span className="text-neutral-200 font-semibold capitalize">{o.plan || 'Básico'}</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-gray-400 whitespace-nowrap">{formatarData(o.created_at)}</td>
                          <td className="px-4 py-3.5 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => setSelectedOfficeDetail(o)}
                                className="px-2 py-1 bg-neutral-700/70 hover:bg-neutral-600 text-neutral-100 rounded-md text-[11px] font-semibold transition"
                                title="Abrir página deste escritório"
                              >
                                Detalhes
                              </button>
                              <button
                                onClick={() => {
                                  setEditingOffice(o);
                                  setOfficeFormData({ name: o.name, phone: o.phone || '', cnpj: o.cnpj || '', plan: o.plan || 'trial' });
                                  setModalOfficeForm(true);
                                }}
                                className="px-2 py-1 bg-neutral-700/70 hover:bg-neutral-600 text-neutral-100 rounded-md text-[11px] font-semibold transition"
                              >
                                Editar
                              </button>
                              {!isMatriz && (o.status === 'active' ? (
                                <button
                                  onClick={() => handleOfficeAction(o.id, 'suspend')}
                                  className="px-2 py-1 bg-red-500/15 hover:bg-red-500/25 text-red-300 rounded-md text-[11px] font-semibold transition"
                                >
                                  Suspender
                                </button>
                              ) : (
                                <button
                                  onClick={() => handleOfficeAction(o.id, 'activate')}
                                  className="px-2 py-1 bg-neutral-700/70 hover:bg-neutral-600 text-neutral-100 rounded-md text-[11px] font-semibold transition"
                                >
                                  Ativar
                                </button>
                              ))}

                              {!isMatriz && (
                                <>
                                  <button
                                    onClick={() => setModalPeriodoGratis({ show: true, office: o, plano: o.plan && o.plan !== 'trial' ? o.plan : 'profissional', dias: 30, motivo: '' })}
                                    className="p-1.5 bg-neutral-700/70 hover:bg-neutral-600 text-neutral-200 rounded-md transition"
                                    title="Liberar período grátis"
                                  >
                                    <NavIcon name="rocket" size={13} />
                                  </button>
                                  <button
                                    onClick={() => setModalPagamento({ show: true, office: o, metodo: 'pix', valor: 99, meses: 1 })}
                                    className="p-1.5 bg-neutral-700/70 hover:bg-neutral-600 text-neutral-200 rounded-md transition"
                                    title="Registrar pagamento manual"
                                  >
                                    <NavIcon name="money" size={13} />
                                  </button>
                                  <button
                                    onClick={() => handleOfficeAction(o.id, o.status === 'blocked' ? 'unblock' : 'block')}
                                    className="p-1.5 bg-red-500/15 hover:bg-red-500/25 text-red-300 rounded-md transition"
                                    title={o.status === 'blocked' ? 'Desbloquear' : 'Bloquear'}
                                  >
                                    {o.status === 'blocked' ? <NavIcon name="unlock" size={13} /> : <NavIcon name="lock" size={13} />}
                                  </button>
                                </>
                              )}

                              {!isMatriz && (
                                <button
                                  onClick={() => handleDeleteOffice(o.id, o.name)}
                                  className="p-1.5 bg-red-600/20 hover:bg-red-600/40 text-red-400 rounded-md transition"
                                  title="Excluir escritório"
                                >
                                  <NavIcon name="trash" size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {offices.length === 0 && (
                      <tr>
                        <td colSpan={7} className="text-center py-8 text-gray-500">Nenhum escritório cadastrado.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )
        )}

        {/* 3. ABA PLANOS (Fiel à Imagem 3) */}
        {tab === 'planos' && (
          <div className="bg-gray-800/40 border border-gray-700/60 rounded-2xl overflow-hidden shadow-xl">
            <div className="p-6 border-b border-gray-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white">Gestão de Planos</h2>
                <p className="text-gray-400 text-xs md:text-sm mt-1">Configure os planos e textos da Landing Page</p>
              </div>
              <div className="flex items-center gap-3 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setShowInactivePlanos((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium border transition ${
                    showInactivePlanos
                      ? 'bg-neutral-700 text-neutral-100 border-neutral-500'
                      : 'bg-transparent text-gray-400 border-gray-700 hover:text-neutral-200'
                  }`}
                >
                  {showInactivePlanos ? 'Ocultar inativos' : 'Mostrar inativos'}
                </button>
                <button
                  onClick={() => setModalPlano({
                    show: true,
                    data: { tipo: 'novo', nome: '', descricao: '', preco_mensal: 49, preco_anual: 490, preco_referencia_mensal: '', preco_referencia_anual: '', selo_promocional: '', subtitulo_landing: '', descricao_landing: '', tag_destaque: '', texto_botao: 'Assinar plano', ativo: true }
                  })}
                  className="bg-red-600 hover:bg-red-700 text-white font-medium px-2.5 py-1.5 rounded-md text-xs flex items-center gap-1.5 transition shadow-sm shadow-red-600/20"
                >
                  <span>+</span> Novo Plano
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs md:text-sm">
                <thead className="bg-gray-900/60 text-gray-400 uppercase text-[11px] font-semibold tracking-wider">
                  <tr>
                    <th className="px-6 py-3.5">Plano</th>
                    <th className="px-6 py-3.5">Preços</th>
                    <th className="px-6 py-3.5">Landing</th>
                    <th className="px-6 py-3.5">Status</th>
                    <th className="px-6 py-3.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-700/50">
                  {planos.filter((p) => showInactivePlanos || p.ativo !== false).map((p) => (
                    <tr key={p.id} className="hover:bg-gray-800/30 transition">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-gray-700 text-gray-300 text-[10px] font-mono lowercase">{p.tipo || 'plano'}</span>
                          <span className="font-bold text-white">{p.nome}</span>
                        </div>
                        <p className="text-xs text-gray-400 mt-1">{p.subtitulo_landing || p.descricao}</p>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <p className="text-neutral-100 font-bold">
                          {brl(p.preco_mensal)}/mês
                          {Number(p.preco_referencia_mensal) > 0 && (
                            <span className="ml-1 text-[10px] text-gray-500 line-through font-normal">de {brl(p.preco_referencia_mensal)}</span>
                          )}
                        </p>
                        <p className="text-gray-400 text-xs">
                          {brl(p.preco_anual)}/ano
                          {Number(p.preco_referencia_anual) > 0 && (
                            <span className="ml-1 line-through">de {brl(p.preco_referencia_anual)}</span>
                          )}
                        </p>
                      </td>
                      <td className="px-6 py-4">
                        {p.tag_destaque && (
                          <span className="inline-block px-2 py-0.5 rounded bg-red-500/15 text-red-300 text-[10px] font-bold mb-1 border border-red-500/30">
                            {p.tag_destaque}
                          </span>
                        )}
                        <p className="text-xs text-gray-300">{p.texto_botao || 'Começar teste grátis'}</p>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${p.ativo !== false ? 'bg-neutral-700/60 text-neutral-200 border border-neutral-600' : 'bg-gray-800 text-gray-500 border border-gray-700'}`}>
                          {p.ativo !== false ? 'Ativo' : 'Inativo'}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => setModalPlano({ show: true, data: { ...p } })}
                            className="px-3 py-1 bg-neutral-700/70 hover:bg-neutral-600 text-neutral-100 rounded-md text-xs font-semibold transition"
                          >
                            Editar
                          </button>
                          <button
                            onClick={() => handleTogglePlano(p)}
                            className="px-3 py-1 bg-neutral-800 hover:bg-neutral-700 text-gray-300 rounded-md text-xs font-semibold transition"
                          >
                            {p.ativo !== false ? 'Desativar' : 'Ativar'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {planos.filter((p) => showInactivePlanos || p.ativo !== false).length === 0 && (
                    <tr>
                      <td colSpan={5} className="text-center py-8 text-gray-500">Nenhum plano {showInactivePlanos ? 'cadastrado' : 'ativo'}.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 4. ABA CUPONS */}
        {tab === 'cupons' && (
          <div className="bg-gray-800/40 border border-gray-700/60 rounded-2xl overflow-hidden shadow-xl">
            <div className="p-6 border-b border-gray-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white">Gestão de Cupons</h2>
                <p className="text-gray-400 text-xs md:text-sm mt-1">Crie e gerencie cupons de desconto promocionais</p>
              </div>
              <button
                onClick={() => setModalCupom({
                  show: true,
                  data: { codigo: '', descricao: '', tipo_desconto: 'percentual', valor_desconto: 20, validade: '', uso_maximo: 50, ativo: true }
                })}
                className="bg-red-600 hover:bg-red-700 text-white font-medium px-2.5 py-1.5 rounded-md text-xs flex items-center gap-1.5 transition shadow-sm shadow-red-600/20 self-start sm:self-auto"
              >
                <span>+</span> Novo Cupom
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs md:text-sm">
                <thead className="bg-gray-900/60 text-gray-400 uppercase text-[11px] font-semibold tracking-wider">
                  <tr>
                    <th className="px-6 py-3.5">Código</th>
                    <th className="px-6 py-3.5">Descrição</th>
                    <th className="px-6 py-3.5">Desconto</th>
                    <th className="px-6 py-3.5">Validade</th>
                    <th className="px-6 py-3.5">Usos</th>
                    <th className="px-6 py-3.5">Status</th>
                    <th className="px-6 py-3.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-700/50">
                  {cupons.map((c) => (
                    <tr key={c.id} className="hover:bg-gray-800/30 transition">
                      <td className="px-6 py-4 font-mono font-bold text-yellow-400 whitespace-nowrap">{c.codigo}</td>
                      <td className="px-6 py-4 text-gray-300">{c.descricao || '-'}</td>
                      <td className="px-6 py-4 text-green-400 font-bold whitespace-nowrap">
                        {c.tipo_desconto === 'percentual' ? `${c.valor_desconto}%` : brl(c.valor_desconto)}
                      </td>
                      <td className="px-6 py-4 text-gray-400 whitespace-nowrap">{formatarData(c.validade)}</td>
                      <td className="px-6 py-4 text-gray-400 whitespace-nowrap">{c.usos_realizados || 0} / {c.uso_maximo}</td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        {(() => {
                          const expirado = c.validade && new Date(c.validade) < new Date();
                          const esgotado = Number(c.uso_maximo) > 0 && Number(c.usos_realizados || 0) >= Number(c.uso_maximo);
                          const label = !c.ativo ? 'Inativo' : expirado ? 'Expirado' : esgotado ? 'Esgotado' : 'Ativo';
                          const cls = label === 'Ativo' ? 'bg-green-500/20 text-green-400' : label === 'Inativo' ? 'bg-gray-700 text-gray-400' : 'bg-red-500/15 text-red-300';
                          return <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${cls}`}>{label}</span>;
                        })()}
                      </td>
                      <td className="px-6 py-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => setModalCupom({ show: true, data: { ...c } })}
                            className="px-2.5 py-1 bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 rounded-lg text-xs font-semibold"
                          >
                            Editar
                          </button>
                          <button
                            onClick={() => handleDeleteCupom(c.id)}
                            className="p-1 bg-red-600/20 hover:bg-red-600/40 text-red-400 rounded-lg"
                            title="Excluir"
                          >
                            <NavIcon name="trash" size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {cupons.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center py-8 text-gray-500">Nenhum cupom cadastrado.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 5. ABA MENSAGENS */}
        {tab === 'mensagens' && (
          <div className="bg-gray-800/40 border border-gray-700/60 rounded-2xl overflow-hidden shadow-xl">
            <div className="p-6 border-b border-gray-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white">Mensagens Administrativas</h2>
                <p className="text-gray-400 text-xs md:text-sm mt-1">Comunicação direta e avisos para os escritórios assinantes</p>
              </div>
              <button
                onClick={() => setModalMensagem(true)}
                className="bg-red-600 hover:bg-red-700 text-white font-medium px-2.5 py-1.5 rounded-md text-xs flex items-center gap-1.5 transition shadow-sm shadow-red-600/20 self-start sm:self-auto"
              >
                <span>+</span> Nova Mensagem
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs md:text-sm">
                <thead className="bg-gray-900/60 text-gray-400 uppercase text-[11px] font-semibold tracking-wider">
                  <tr>
                    <th className="px-6 py-3.5">Escritório</th>
                    <th className="px-6 py-3.5">Último remetente</th>
                    <th className="px-6 py-3.5">Assunto / Prévia</th>
                    <th className="px-6 py-3.5">Data</th>
                    <th className="px-6 py-3.5">Status</th>
                    <th className="px-6 py-3.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-700/50">
                  {messageThreads.map((t) => {
                    const last = t.last || {};
                    const lastFromOffice = last.remetente === 'escritorio';
                    const senderLabel = lastFromOffice
                      ? (last.sender_name || t.escritorio_nome || 'Escritório')
                      : (last.sender_name ? `Admin Master — ${last.sender_name}` : 'Admin Master');
                    return (
                      <tr
                        key={t.escritorio_id || t.escritorio_nome}
                        className="hover:bg-gray-800/30 transition cursor-pointer"
                        onClick={() => openMessageThread(last)}
                        data-testid="msg-thread-row"
                      >
                        <td className="px-6 py-4 font-semibold text-white whitespace-nowrap">{t.escritorio_nome}</td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <p className="text-gray-200 font-medium">{senderLabel}</p>
                          {lastFromOffice && last.sender_email && (
                            <p className="text-[10px] text-gray-500">{last.sender_email}</p>
                          )}
                        </td>
                        <td className="px-6 py-4 max-w-md">
                          {last.assunto && <p className="text-red-300 font-medium truncate">{last.assunto}</p>}
                          <p className="text-gray-400 truncate flex items-center gap-1">
                            {Array.isArray(last.anexos) && last.anexos.length > 0 && (
                              <NavIcon name="paperclip" size={11} className="shrink-0 text-gray-500" />
                            )}
                            {last.mensagem || (last.anexos?.length ? `${last.anexos.length} anexo${last.anexos.length > 1 ? 's' : ''}` : '')}
                          </p>
                        </td>
                        <td className="px-6 py-4 text-gray-400 whitespace-nowrap">{formatarData(last.criado_em)}</td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${t.unread > 0 ? 'bg-red-500/10 text-red-300 border-red-500/30' : 'bg-neutral-800 text-neutral-300 border-neutral-700'}`}>
                            {t.unread > 0 ? `${t.unread} não lida${t.unread > 1 ? 's' : ''}` : 'Lida'}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-right">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); openMessageThread(last); }}
                            className="px-2.5 py-1 rounded-md bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-200 text-[11px] font-semibold transition"
                          >
                            Abrir / Responder
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {messageThreads.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-8 text-gray-500">Nenhuma mensagem registrada.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 6. ABA PAGAMENTOS */}
        {tab === 'pagamentos' && (
          <div className="bg-gray-800/40 border border-gray-700/60 rounded-2xl overflow-hidden shadow-xl space-y-4 p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white">Histórico de Pagamentos</h2>
                <p className="text-gray-400 text-xs md:text-sm mt-1">Extrato financeiro de assinaturas e pagamentos de escritórios</p>
              </div>

              {/* Filtro por status */}
              <div className="flex gap-1.5 bg-gray-900 p-1 rounded-xl border border-gray-700/60 self-start sm:self-auto">
                {['todos', 'aprovado', 'pendente', 'recusado', 'cancelado'].map((st) => (
                  <button
                    key={st}
                    onClick={() => setFiltroPagamento(st)}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold capitalize transition ${
                      filtroPagamento === st ? 'bg-red-600 text-white' : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto -mx-6">
              <table className="w-full text-left text-xs md:text-sm">
                <thead className="bg-gray-900/60 text-gray-400 uppercase text-[11px] font-semibold tracking-wider">
                  <tr>
                    <th className="px-6 py-3.5">Escritório</th>
                    <th className="px-6 py-3.5">Valor</th>
                    <th className="px-6 py-3.5">Método</th>
                    <th className="px-6 py-3.5">Status</th>
                    <th className="px-6 py-3.5">Período</th>
                    <th className="px-6 py-3.5">Data</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-700/50">
                  {pagamentosFiltrados.map((p) => (
                    <tr key={p.id} className="hover:bg-gray-800/30 transition">
                      <td className="px-6 py-4 font-semibold text-white whitespace-nowrap">{p.escritorio_nome}</td>
                      <td className="px-6 py-4 font-bold text-green-400 whitespace-nowrap">{brl(p.valor)}</td>
                      <td className="px-6 py-4 text-gray-300 text-xs whitespace-nowrap">{METODOS_PAGAMENTO[p.metodo] || p.metodo || '—'}</td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          p.status === 'aprovado' ? 'bg-green-500/20 text-green-400' :
                          p.status === 'pendente' ? 'bg-yellow-500/20 text-yellow-400' :
                          'bg-red-500/20 text-red-400'
                        }`}>
                          {p.status}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-gray-400 text-xs whitespace-nowrap">
                        {formatarData(p.periodo_inicio)} até {formatarData(p.periodo_fim)}
                      </td>
                      <td className="px-6 py-4 text-gray-400 text-xs whitespace-nowrap">{formatarData(p.criado_em)}</td>
                    </tr>
                  ))}
                  {pagamentosFiltrados.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-8 text-gray-500">Nenhum pagamento encontrado.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Rodapé: resumo do filtro atual */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-700/60 pt-4 text-xs">
              <span className="text-gray-400">
                {pagamentosFiltrados.length} pagamento{pagamentosFiltrados.length !== 1 ? 's' : ''} exibido{pagamentosFiltrados.length !== 1 ? 's' : ''}
                {filtroPagamento !== 'todos' ? ` · status: ${filtroPagamento}` : ''}
              </span>
              <span className="text-gray-300 font-semibold">
                Total aprovado:{' '}
                <span className="text-green-400">
                  {brl(pagamentosFiltrados.filter((p) => p.status === 'aprovado').reduce((acc, p) => acc + (Number(p.valor) || 0), 0))}
                </span>
              </span>
            </div>
          </div>
        )}

        {/* 7. ABA MODELOS */}
        {tab === 'modelos' && (
          <div className="bg-gray-800/40 border border-gray-700/60 rounded-2xl p-6 shadow-xl space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-white">Modelos de Documentos</h2>
                <p className="text-gray-400 text-xs md:text-sm mt-1">
                  Biblioteca <span className="text-red-300 font-semibold">global</span> da plataforma — tudo aqui aparece na lista de modelos de <strong>todos os escritórios</strong> (somente leitura para eles)
                </p>
              </div>
              <button
                onClick={() => setModalModelo({
                  show: true,
                  data: { nome: '', tipo: 'peticao_inicial', area: 'trabalhista', descricao: '', link_arquivo: '', texto_base: '', ativo: true }
                })}
                className="bg-red-600 hover:bg-red-700 text-white font-medium px-2.5 py-1.5 rounded-md text-xs flex items-center gap-1.5 transition shadow-sm shadow-red-600/20 self-start sm:self-auto"
              >
                <span>+</span> Novo Modelo
              </button>
            </div>

            {/* Barra de Busca e Filtros */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                placeholder="Buscar modelo por título ou descrição..."
                value={buscaModelo}
                onChange={(e) => setBuscaModelo(e.target.value)}
                className="px-4 py-2 bg-gray-900 border border-gray-700 rounded-xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-red-500"
              />
              <select
                value={filtroModeloArea}
                onChange={(e) => setFiltroModeloArea(e.target.value)}
                className="px-3 py-2 bg-gray-900 border border-gray-700 rounded-xl text-xs text-white focus:outline-none focus:border-red-500"
              >
                <option value="">Todas as Áreas</option>
                {Object.entries(AREAS_MODELO).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
              <select
                value={filtroModeloTipo}
                onChange={(e) => setFiltroModeloTipo(e.target.value)}
                className="px-3 py-2 bg-gray-900 border border-gray-700 rounded-xl text-xs text-white focus:outline-none focus:border-red-500"
              >
                <option value="">Todos os Tipos</option>
                {Object.entries(TIPOS_MODELO).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>

            {/* Grid de Modelos */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {modelosFiltrados.map((m) => (
                <div key={m.id} className="bg-gray-850/80 border border-gray-700 rounded-xl p-5 flex flex-col justify-between hover:border-red-500/40 transition">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="px-2 py-0.5 rounded bg-red-600/20 text-red-400 text-[10px] font-bold border border-red-500/30 uppercase">
                        {AREAS_MODELO[m.area] || m.area}
                      </span>
                      <span className="text-[11px] text-gray-400 capitalize">
                        {TIPOS_MODELO[m.tipo] || m.tipo}
                      </span>
                    </div>
                    <h4 className="font-bold text-white text-sm mb-1">{m.nome}</h4>
                    <p className="text-gray-400 text-xs line-clamp-2 mb-4">{m.descricao || 'Sem descrição.'}</p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-gray-750">
                    <button
                      onClick={() => setViewingModelo(m)}
                      className="text-xs text-blue-400 hover:underline font-medium"
                    >
                      Ver Conteúdo →
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setModalModelo({ show: true, data: { ...m } })}
                        className="p-1 text-gray-400 hover:text-white"
                        title="Editar"
                      >
                        <NavIcon name="pencil" size={13} />
                      </button>
                      <button
                        onClick={() => handleDeleteModelo(m.id)}
                        className="p-1 text-gray-400 hover:text-red-400"
                        title="Excluir"
                      >
                        <NavIcon name="trash" size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              {modelosFiltrados.length === 0 && (
                <div className="col-span-full py-12 text-center text-gray-500">
                  Nenhum modelo de documento encontrado.
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'landing' && (
          <div className="bg-gray-800/40 border border-gray-700/60 rounded-2xl p-6 shadow-xl space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-700/60 pb-4">
              <div>
                <h2 className="text-xl font-bold text-white flex items-center gap-2">
                  <NavIcon name="sparkles" size={15} className="text-gray-300" /> Editor Completo da Landing Page & CMS
                </h2>
                <p className="text-gray-400 text-xs md:text-sm mt-1">
                  Gerencie todos os textos, dias de teste, ano de copyright, recursos (adicionar/excluir), planos e documentos legais
                </p>
              </div>
              <div className="flex items-center gap-3 self-start sm:self-auto">
                <a
                  href="/landing"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-2 rounded-xl border border-gray-700 bg-gray-800 hover:bg-gray-700 text-gray-300 hover:text-white text-xs font-semibold transition inline-flex items-center gap-1.5"
                >
                  <NavIcon name="eye" size={13} /> Ver página ao vivo
                </a>
                <div className="flex flex-col items-end gap-1">
                  <button
                    type="button"
                    onClick={handleSaveLandingContent}
                    disabled={savingLanding}
                    className="bg-red-600 hover:bg-red-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs md:text-sm flex items-center gap-2 transition shadow-lg shadow-red-600/30 disabled:opacity-50"
                  >
                    <NavIcon name="save" size={14} className="inline" /> {savingLanding ? 'Salvando...' : 'Salvar Todas as Alterações'}
                  </button>
                  {landingDirty && (
                    <span className="text-[10px] text-amber-400 font-semibold" data-testid="landing-dirty-badge">● Alterações não salvas</span>
                  )}
                </div>
              </div>
            </div>

            <form onSubmit={handleSaveLandingContent} className="space-y-6">
              {/* Card 1: Configurações Gerais & Dias de Teste */}
              <div className="bg-gray-900/60 border border-gray-700/60 rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-neutral-100 uppercase tracking-wider flex items-center gap-2">
                  <NavIcon name="users" size={15} className="text-gray-300" /> 1. Configurações Gerais, Dias de Teste & Rodapé
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Dias de Teste Grátis (Trial)</label>
                    <input
                      type="number"
                      value={landingData.dias_teste ?? 30}
                      onChange={(e) => setLandingData({ ...landingData, dias_teste: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                    <span className="text-[10px] text-gray-500 mt-0.5 block">Aparece nos botões e no cadastro</span>
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Ano do Copyright no Rodapé</label>
                    <input
                      type="number"
                      value={landingData.copyright_ano ?? 2026}
                      onChange={(e) => setLandingData({ ...landingData, copyright_ano: Number(e.target.value) })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                    <span className="text-[10px] text-gray-500 mt-0.5 block">Exibido após o símbolo &copy;</span>
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Texto de Copyright</label>
                    <input
                      type="text"
                      value={landingData.copyright_texto || 'Jus JNC. Todos os direitos reservados.'}
                      onChange={(e) => setLandingData({ ...landingData, copyright_texto: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                    <span className="text-[10px] text-gray-500 mt-0.5 block">Texto da linha de copyright</span>
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Título Bloco de Logos Parceiros</label>
                    <input
                      type="text"
                      value={landingData.footer_dev_title || 'Desenvolvidos por JNC Tecnologia.'}
                      onChange={(e) => setLandingData({ ...landingData, footer_dev_title: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                    <span className="text-[10px] text-gray-500 mt-0.5 block">Título acima das logos</span>
                  </div>
                </div>
              </div>

              {/* Card 2: Hero & Apresentação */}
              <div className="bg-gray-900/60 border border-gray-700/60 rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-neutral-100 uppercase tracking-wider flex items-center gap-2">
                  <NavIcon name="rocket" size={15} className="text-gray-300" /> 2. Hero & Apresentação Principal
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2">
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Badge Pulsante Superior</label>
                    <input
                      type="text"
                      value={landingData.hero_badge || ''}
                      onChange={(e) => setLandingData({ ...landingData, hero_badge: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Título - Prefixo</label>
                    <input
                      type="text"
                      value={landingData.hero_title_prefix || ''}
                      onChange={(e) => setLandingData({ ...landingData, hero_title_prefix: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Título - Destaque em Vermelho</label>
                    <input
                      type="text"
                      value={landingData.hero_title_highlight || ''}
                      onChange={(e) => setLandingData({ ...landingData, hero_title_highlight: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Subtítulo / Proposta de Valor</label>
                    <textarea
                      rows={2}
                      value={landingData.hero_subtitle || ''}
                      onChange={(e) => setLandingData({ ...landingData, hero_subtitle: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Botão Primário (CTA)</label>
                    <input
                      type="text"
                      value={landingData.cta_primary || ''}
                      onChange={(e) => setLandingData({ ...landingData, cta_primary: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Botão Secundário</label>
                    <input
                      type="text"
                      value={landingData.cta_secondary || ''}
                      onChange={(e) => setLandingData({ ...landingData, cta_secondary: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                </div>
              </div>

              {/* Card 3: Contatos Oficiais & Foro Jurídico */}
              <div className="bg-gray-900/60 border border-gray-700/60 rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-neutral-100 uppercase tracking-wider flex items-center gap-2">
                  <NavIcon name="building" size={15} className="text-gray-300" /> 3. Informações de Contato Oficiais & Foro de Eleição
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">E-mail Principal</label>
                    <input
                      type="email"
                      value={landingData.contact_email || ''}
                      onChange={(e) => setLandingData({ ...landingData, contact_email: e.target.value })}
                      placeholder="ex: contato@nevesecosta.com.br"
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">E-mail DPO / Privacidade (LGPD)</label>
                    <input
                      type="email"
                      value={landingData.contact_dpo_email || ''}
                      onChange={(e) => setLandingData({ ...landingData, contact_dpo_email: e.target.value })}
                      placeholder="ex: dpo@nevesecosta.com.br"
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Telefone / WhatsApp</label>
                    <input
                      type="text"
                      value={landingData.contact_phone || ''}
                      onChange={(e) => setLandingData({ ...landingData, contact_phone: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">Foro de Eleição (Termos)</label>
                    <input
                      type="text"
                      value={landingData.contact_forum || ''}
                      onChange={(e) => setLandingData({ ...landingData, contact_forum: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    />
                  </div>
                </div>
              </div>

              {/* Card 4: Recursos / Features da Landing (Editar, Adicionar, Excluir) */}
              <div className="bg-gray-900/60 border border-gray-700/60 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-neutral-100 uppercase tracking-wider flex items-center gap-2">
                      <NavIcon name="sparkles" size={15} className="text-gray-300" /> 4. Recursos da Landing Page (Features)
                    </h3>
                    <p className="text-gray-400 text-xs mt-0.5">Adicione, edite textos ou exclua recursos exibidos aos clientes</p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddRecurso}
                    className="px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-medium transition flex items-center gap-1 shadow-sm"
                  >
                    <span>+</span> Novo Recurso
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {(landingData.recursos || []).map((rec, idx) => (
                    <div key={rec.id || idx} className="p-4 bg-gray-800/80 border border-gray-700 rounded-xl relative space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider">Recurso #{idx + 1}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveRecurso(idx)}
                          className="text-red-400 hover:text-red-300 p-1 text-xs rounded hover:bg-red-500/10 transition"
                          title="Excluir recurso"
                        >
                          <NavIcon name="trash" size={12} className="inline" /> Excluir
                        </button>
                      </div>

                      <div>
                        <label className="text-[10px] text-gray-400 block font-semibold mb-1">Título do Recurso</label>
                        <input
                          type="text"
                          value={rec.titulo || ''}
                          onChange={(e) => handleUpdateRecurso(idx, 'titulo', e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-gray-700 border border-gray-600 rounded text-xs text-white"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-gray-400 block font-semibold mb-1">Descrição</label>
                        <textarea
                          rows={2}
                          value={rec.descricao || ''}
                          onChange={(e) => handleUpdateRecurso(idx, 'descricao', e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-gray-700 border border-gray-600 rounded text-xs text-white"
                        />
                      </div>

                    </div>
                  ))}
                  {(landingData.recursos || []).length === 0 && (
                    <div className="col-span-full py-8 text-center text-gray-500 text-xs">
                      Nenhum recurso cadastrado. Clique em "+ Novo Recurso" para adicionar.
                    </div>
                  )}
                </div>
              </div>

              {/* Card 5: Planos da Landing Page */}
              <div className="bg-gray-900/60 border border-gray-700/60 rounded-xl p-5 space-y-4">
                <div className="border-b border-gray-800 pb-3">
                  <h3 className="text-sm font-bold text-neutral-100 uppercase tracking-wider flex items-center gap-2">
                    <NavIcon name="money" size={15} className="text-gray-300" /> 5. Planos da Landing Page
                  </h3>
                  <p className="text-gray-400 text-xs mt-0.5">
                    Os preços e funcionalidades exibidos na Landing Page e na assinatura são gerenciados na tabela de planos.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {planos.filter((plano) => plano.ativo !== false).map((plano) => (
                    <div key={plano.id} className="p-4 rounded-xl border border-gray-700 bg-gray-800/80">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="text-xs font-bold text-white">{plano.nome}</span>
                        {plano.tag_destaque && (
                          <span className="text-[10px] bg-red-500/15 text-red-300 border border-red-500/40 px-2 py-0.5 rounded-full font-bold">
                            {plano.tag_destaque}
                          </span>
                        )}
                      </div>
                      <p className="text-neutral-100 font-bold">
                        {brl(plano.preco_mensal)}/mês
                        {Number(plano.preco_referencia_mensal) > 0 && (
                          <span className="ml-1 text-[10px] text-gray-500 line-through font-normal">de {brl(plano.preco_referencia_mensal)}</span>
                        )}
                      </p>
                      <p className="text-gray-400 text-xs">{brl(plano.preco_anual)}/ano</p>
                      {plano.selo_promocional && <p className="mt-2 text-[10px] text-red-300">{plano.selo_promocional}</p>}
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setTab('planos')}
                  className="px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-medium transition"
                >
                  Gerenciar Planos
                </button>
              </div>

              {/* Card 6: Documentos Legais com Scroll */}
              <div className="bg-gray-900/60 border border-gray-700/60 rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-neutral-100 uppercase tracking-wider flex items-center gap-2">
                  <NavIcon name="scale" size={15} className="text-gray-300" /> 6. Documentos Legais Integrados
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">
                      Texto dos Termos de Uso (Editável)
                    </label>
                    <textarea
                      rows={10}
                      value={landingData.termos_de_uso || ''}
                      onChange={(e) => setLandingData({ ...landingData, termos_de_uso: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white font-mono focus:outline-none focus:border-red-500 leading-relaxed"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 font-semibold mb-1 block">
                      Texto da Política de Privacidade (Editável)
                    </label>
                    <textarea
                      rows={10}
                      value={landingData.politica_privacidade || ''}
                      onChange={(e) => setLandingData({ ...landingData, politica_privacidade: e.target.value })}
                      className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white font-mono focus:outline-none focus:border-red-500 leading-relaxed"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={savingLanding}
                  className="bg-red-600 hover:bg-red-700 text-white font-bold px-6 py-3 rounded-xl text-sm flex items-center gap-2 transition shadow-lg shadow-red-600/30 disabled:opacity-50"
                >
                  <NavIcon name="save" size={14} className="inline" /> {savingLanding ? 'Salvando Alterações...' : 'Salvar Todas as Alterações na Landing Page'}
                </button>
              </div>
            </form>
          </div>
        )}
      </main>

      {/* Modal Criar / Editar Escritório */}
      {modalOfficeForm && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-gray-800 pb-3">
              <h3 className="font-bold text-lg text-white">
                {editingOffice ? 'Editar Escritório' : 'Novo Escritório'}
              </h3>
              <button onClick={() => setModalOfficeForm(false)} className="text-gray-400 hover:text-white"><NavIcon name="x" size={14} /></button>
            </div>
            <form onSubmit={handleSaveOffice} className="space-y-3">
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Nome do Escritório *</label>
                <input
                  required
                  type="text"
                  value={officeFormData.name}
                  onChange={(e) => setOfficeFormData({ ...officeFormData, name: e.target.value })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white focus:outline-none focus:border-red-500"
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Telefone / WhatsApp</label>
                <input
                  type="text"
                  value={officeFormData.phone}
                  onChange={(e) => setOfficeFormData({ ...officeFormData, phone: e.target.value })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white focus:outline-none focus:border-red-500"
                  placeholder="(00) 00000-0000"
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">CNPJ</label>
                <input
                  type="text"
                  value={officeFormData.cnpj}
                  onChange={(e) => setOfficeFormData({ ...officeFormData, cnpj: e.target.value })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white focus:outline-none focus:border-red-500"
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Plano Inicial</label>
                <select
                  value={officeFormData.plan}
                  onChange={(e) => setOfficeFormData({ ...officeFormData, plan: e.target.value })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white focus:outline-none focus:border-red-500"
                  data-testid="office-plan-select"
                >
                  {(planos.length > 0
                    ? planos.filter((p) => p.ativo || p.tipo === 'trial')
                    : [{ tipo: 'trial', nome: 'Trial', preco_mensal: 0 }]
                  ).map((p) => (
                    <option key={p.tipo} value={p.tipo}>
                      {p.tipo === 'trial' ? 'Trial (30 dias grátis)' : `${p.nome || p.tipo} (${brl(p.preco_mensal)}/mês)`}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setModalOfficeForm(false)}
                  className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl text-xs font-semibold shadow-md"
                >
                  Salvar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Liberar Teste Grátis */}
      {modalPeriodoGratis.show && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4">
            <h3 className="font-bold text-lg text-white flex items-center gap-2">
              <NavIcon name="rocket" size={18} className="text-red-300" /> Liberar Teste Grátis
            </h3>
            <p className="text-xs text-gray-400">
              Escritório: <strong className="text-white">{modalPeriodoGratis.office?.name}</strong>
            </p>
            <div>
              <label className="text-xs text-gray-400 font-semibold mb-1 block">Plano liberado no período</label>
              <select
                value={modalPeriodoGratis.plano}
                onChange={(e) => setModalPeriodoGratis({ ...modalPeriodoGratis, plano: e.target.value })}
                className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white"
                data-testid="trial-plan-select"
              >
                {(planos.length > 0
                  ? planos.filter((p) => p.ativo || p.tipo === 'trial')
                  : [{ tipo: 'profissional', nome: 'Profissional', preco_mensal: 0 }]
                ).map((p) => (
                  <option key={p.tipo} value={p.tipo}>
                    {p.nome || p.tipo} ({brl(p.preco_mensal)}/mês)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs text-gray-400 font-semibold mb-1 block">Duração do teste (dias)</label>
              <div className="flex flex-wrap gap-1.5 mb-2">
                {[7, 15, 30, 60].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setModalPeriodoGratis({ ...modalPeriodoGratis, dias: d })}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                      modalPeriodoGratis.dias === d
                        ? 'bg-red-600 text-white border-red-500'
                        : 'bg-gray-800 text-gray-300 border-gray-700 hover:bg-gray-700'
                    }`}
                  >
                    {d} dias
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={1}
                max={365}
                value={modalPeriodoGratis.dias}
                onChange={(e) => {
                  const v = Math.min(Math.max(Math.floor(Number(e.target.value) || 1), 1), 365);
                  setModalPeriodoGratis({ ...modalPeriodoGratis, dias: v });
                }}
                className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white"
                data-testid="trial-days-input"
              />
              <p className="text-[10px] text-gray-500 mt-1">De 1 a 365 dias. O teste começa hoje e expira em {modalPeriodoGratis.dias} dia(s).</p>
            </div>
            <div>
              <label className="text-xs text-gray-400 font-semibold mb-1 block">Motivo / observação (opcional)</label>
              <textarea
                rows={2}
                value={modalPeriodoGratis.motivo}
                onChange={(e) => setModalPeriodoGratis({ ...modalPeriodoGratis, motivo: e.target.value })}
                className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                placeholder="Ex.: onboarding guiado, parceria comercial..."
                data-testid="trial-motivo-input"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setModalPeriodoGratis({ show: false, office: null, plano: 'profissional', dias: 30, motivo: '' })}
                className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmarPeriodoGratis}
                className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-semibold"
                data-testid="trial-confirm-btn"
              >
                Liberar Período
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Registrar Pagamento Manual */}
      {modalPagamento.show && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4">
            <h3 className="font-bold text-lg text-white flex items-center gap-2">
              <NavIcon name="money" size={18} className="text-red-300" /> Registrar Pagamento Manual
            </h3>
            <p className="text-xs text-gray-400">
              Escritório: <strong className="text-white">{modalPagamento.office?.name}</strong>
            </p>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Método</label>
                <select
                  value={modalPagamento.metodo}
                  onChange={(e) => setModalPagamento({ ...modalPagamento, metodo: e.target.value })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white"
                >
                  <option value="pix">PIX</option>
                  <option value="cartao">Cartão de Crédito</option>
                  <option value="admin_isencao">Isenção Admin</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Valor Mensal (R$)</label>
                <input
                  type="number"
                  value={modalPagamento.valor}
                  onChange={(e) => setModalPagamento({ ...modalPagamento, valor: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white"
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Meses Pagos</label>
                <input
                  type="number"
                  min="1"
                  max="24"
                  value={modalPagamento.meses}
                  onChange={(e) => setModalPagamento({ ...modalPagamento, meses: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-white"
                />
              </div>
              <p className="text-xs text-green-400 font-bold">
                Total: {brl(modalPagamento.valor * modalPagamento.meses)}
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setModalPagamento({ show: false, office: null, metodo: 'pix', valor: 99, meses: 1 })}
                className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmarPagamento}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl text-xs font-semibold"
              >
                Registrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Criar / Editar Plano */}
      {modalPlano.show && modalPlano.data && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-3 sm:p-4 z-50">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto p-4 sm:p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-gray-800 pb-3">
              <h3 className="font-bold text-lg text-white">
                {modalPlano.data.id ? 'Editar Plano' : 'Novo Plano'}
              </h3>
              <button onClick={() => setModalPlano({ show: false, data: null })} className="text-gray-400 hover:text-white"><NavIcon name="x" size={14} /></button>
            </div>
            <form onSubmit={handleSavePlano} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Nome do Plano *</label>
                  <input
                    required
                    type="text"
                    value={modalPlano.data.nome || ''}
                    onChange={(e) => setModalPlano({ ...modalPlano, data: { ...modalPlano.data, nome: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Identificador (tipo)</label>
                  <input
                    type="text"
                    value={modalPlano.data.tipo || ''}
                    onChange={(e) => setModalPlano({ ...modalPlano, data: { ...modalPlano.data, tipo: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Preço Mensal (R$)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={modalPlano.data.preco_mensal ?? ''}
                    onChange={(e) => setModalPlano({ ...modalPlano, data: { ...modalPlano.data, preco_mensal: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Preço Anual (R$)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={modalPlano.data.preco_anual ?? ''}
                    onChange={(e) => setModalPlano({ ...modalPlano, data: { ...modalPlano.data, preco_anual: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Preço referência mensal (opcional)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Ex: 24,99"
                    value={modalPlano.data.preco_referencia_mensal ?? ''}
                    onChange={(e) => setModalPlano({ ...modalPlano, data: { ...modalPlano.data, preco_referencia_mensal: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Preço referência anual (opcional)</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Ex: 249,99"
                    value={modalPlano.data.preco_referencia_anual ?? ''}
                    onChange={(e) => setModalPlano({ ...modalPlano, data: { ...modalPlano.data, preco_referencia_anual: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Selo promocional (opcional)</label>
                <input
                  type="text"
                  placeholder="Ex: Grátis na fase de testes"
                  value={modalPlano.data.selo_promocional || ''}
                  onChange={(e) => setModalPlano({ ...modalPlano, data: { ...modalPlano.data, selo_promocional: e.target.value } })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Subtítulo na Landing</label>
                <input
                  type="text"
                  value={modalPlano.data.subtitulo_landing || ''}
                  onChange={(e) => setModalPlano({ ...modalPlano, data: { ...modalPlano.data, subtitulo_landing: e.target.value } })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Tag Destaque (ex: Mais escolhido)</label>
                  <input
                    type="text"
                    value={modalPlano.data.tag_destaque || ''}
                    onChange={(e) => setModalPlano({ ...modalPlano, data: { ...modalPlano.data, tag_destaque: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Texto do Botão</label>
                  <input
                    type="text"
                    value={modalPlano.data.texto_botao || 'Começar 30 dias grátis'}
                    onChange={(e) => setModalPlano({ ...modalPlano, data: { ...modalPlano.data, texto_botao: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setModalPlano({ show: false, data: null })}
                  className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-semibold"
                >
                  Salvar Plano
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Criar / Editar Cupom */}
      {modalCupom.show && modalCupom.data && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl max-w-sm w-full p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-gray-800 pb-3">
              <h3 className="font-bold text-lg text-white">
                {modalCupom.data.id ? 'Editar Cupom' : 'Novo Cupom'}
              </h3>
              <button onClick={() => setModalCupom({ show: false, data: null })} className="text-gray-400 hover:text-white"><NavIcon name="x" size={14} /></button>
            </div>
            <form onSubmit={handleSaveCupom} className="space-y-3">
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Código do Cupom *</label>
                <input
                  required
                  type="text"
                  value={modalCupom.data.codigo || ''}
                  onChange={(e) => setModalCupom({ ...modalCupom, data: { ...modalCupom.data, codigo: e.target.value.toUpperCase() } })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-sm text-yellow-400 font-mono font-bold"
                  placeholder="EX: PROMO50"
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Descrição</label>
                <input
                  type="text"
                  value={modalCupom.data.descricao || ''}
                  onChange={(e) => setModalCupom({ ...modalCupom, data: { ...modalCupom.data, descricao: e.target.value } })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Tipo</label>
                  <select
                    value={modalCupom.data.tipo_desconto || 'percentual'}
                    onChange={(e) => setModalCupom({ ...modalCupom, data: { ...modalCupom.data, tipo_desconto: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  >
                    <option value="percentual">Percentual (%)</option>
                    <option value="fixo">Fixo (R$)</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Valor</label>
                  <input
                    required
                    type="number"
                    value={modalCupom.data.valor_desconto || 0}
                    onChange={(e) => setModalCupom({ ...modalCupom, data: { ...modalCupom.data, valor_desconto: Number(e.target.value) } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Uso Máximo</label>
                  <input
                    type="number"
                    value={modalCupom.data.uso_maximo || 1}
                    onChange={(e) => setModalCupom({ ...modalCupom, data: { ...modalCupom.data, uso_maximo: Number(e.target.value) } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Validade</label>
                  <input
                    type="date"
                    value={modalCupom.data.validade || ''}
                    onChange={(e) => setModalCupom({ ...modalCupom, data: { ...modalCupom.data, validade: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setModalCupom({ show: false, data: null })}
                  className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-semibold"
                >
                  Salvar Cupom
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Nova Mensagem */}
      {modalMensagem && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex justify-between items-center border-b border-gray-800 pb-3">
              <h3 className="font-bold text-lg text-white">Nova Mensagem Administrativa</h3>
              <button onClick={() => { setModalMensagem(false); setBroadcastFiles([]); }} className="text-gray-400 hover:text-white"><NavIcon name="x" size={14} /></button>
            </div>
            <form onSubmit={handleSendMensagem} className="space-y-3">
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Destinatário</label>
                <select
                  value={msgForm.escritorio_id}
                  onChange={(e) => setMsgForm({ ...msgForm, escritorio_id: e.target.value })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                >
                  <option value="todos">Todos os Escritórios</option>
                  {offices.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Assunto</label>
                <input
                  type="text"
                  required
                  value={msgForm.assunto}
                  onChange={(e) => setMsgForm({ ...msgForm, assunto: e.target.value })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  placeholder="Ex: Atualização do Sistema"
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Mensagem</label>
                <textarea
                  required={broadcastFiles.length === 0}
                  rows={4}
                  maxLength={MAX_MSG_LEN}
                  value={msgForm.mensagem}
                  onChange={(e) => setMsgForm({ ...msgForm, mensagem: e.target.value })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                  placeholder="Escreva a mensagem..."
                />
                <div className="flex justify-end mt-0.5">
                  <span className="text-[10px] text-gray-600">{msgForm.mensagem.length}/{MAX_MSG_LEN}</span>
                </div>
              </div>
              <div>
                <input
                  ref={broadcastFileInputRef}
                  type="file"
                  multiple
                  accept={ACCEPT_ATTACHMENTS}
                  className="hidden"
                  onChange={(e) => { addMsgFiles(e.target.files, setBroadcastFiles, broadcastFiles); e.target.value = ''; }}
                  data-testid="admin-broadcast-file-input"
                />
                <button
                  type="button"
                  onClick={() => broadcastFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-gray-700 bg-gray-800 px-2.5 py-1.5 text-[11px] font-medium text-gray-300 hover:border-gray-500 hover:text-white transition"
                  data-testid="admin-broadcast-attach"
                >
                  <NavIcon name="paperclip" size={12} /> Anexar arquivos
                </button>
                {broadcastFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {broadcastFiles.map((f, i) => (
                      <span key={i} className="inline-flex items-center gap-1.5 rounded-full border border-gray-700 bg-gray-800 px-2.5 py-1 text-[11px] text-gray-300 max-w-[220px]">
                        <NavIcon name="file" size={11} className="shrink-0 text-gray-500" />
                        <span className="truncate">{f.name}</span>
                        <span className="shrink-0 text-gray-500">{formatFileSize(f.size)}</span>
                        <button type="button" onClick={() => setBroadcastFiles((prev) => prev.filter((_, j) => j !== i))} className="shrink-0 text-gray-500 hover:text-red-300 transition" aria-label={`Remover ${f.name}`}>
                          <NavIcon name="x" size={10} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => { setModalMensagem(false); setBroadcastFiles([]); }}
                  className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-semibold"
                >
                  Enviar Mensagem
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Conversa com Escritório (histórico + resposta) */}
      {threadOffice && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center border-b border-gray-800 pb-3 mb-4">
              <div>
                <h3 className="font-bold text-lg text-white">Conversa — {threadOffice.nome || 'Escritório'}</h3>
                <p className="text-xs text-gray-500 mt-0.5">Histórico completo de mensagens trocadas com este escritório</p>
              </div>
              <button type="button" onClick={() => setThreadOffice(null)} className="text-gray-400 hover:text-white"><NavIcon name="x" size={14} /></button>
            </div>

            <div ref={threadScrollRef} className="flex-1 overflow-y-auto space-y-3 pr-1 min-h-[200px]" data-testid="admin-thread-messages">
              {mensagens
                .filter((x) => x.escritorio_id === threadOffice.id)
                .sort((a, b) => new Date(a.criado_em) - new Date(b.criado_em))
                .map((x) => {
                  const fromOffice = x.remetente === 'escritorio';
                  return (
                    <div key={x.id} className={`flex ${fromOffice ? 'justify-start' : 'justify-end'}`}>
                      <div className={`max-w-[80%] rounded-xl px-3.5 py-2.5 border text-xs ${
                        fromOffice
                          ? 'bg-gray-800/80 border-gray-700 text-gray-200'
                          : 'bg-red-500/10 border-red-500/30 text-gray-100'
                      }`}>
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <span className={`text-[10px] font-bold uppercase tracking-wide ${fromOffice ? 'text-gray-400' : 'text-red-300'}`}>
                            {fromOffice ? (x.sender_name || x.escritorio_nome || 'Escritório') : (x.sender_name ? `Admin Master — ${x.sender_name}` : 'Admin Master')}
                          </span>
                          {fromOffice && x.sender_email && (
                            <span className="text-[10px] text-gray-500">{x.sender_email}</span>
                          )}
                          <span className="text-[10px] text-gray-500">{formatarData(x.criado_em)}</span>
                        </div>
                        {x.assunto && <p className="font-semibold text-[11px] mb-1 text-gray-300">{x.assunto}</p>}
                        {x.mensagem && <p className="whitespace-pre-wrap leading-relaxed">{x.mensagem}</p>}
                        <AttachmentList anexos={x.anexos} />
                      </div>
                    </div>
                  );
                })}
              {mensagens.filter((x) => x.escritorio_id === threadOffice.id).length === 0 && (
                <p className="text-center text-gray-500 text-sm py-8">Nenhuma mensagem nesta conversa.</p>
              )}
            </div>

            <form onSubmit={sendThreadReply} className="mt-4 pt-4 border-t border-gray-800 space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                {QUICK_REPLIES.map((qr, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setReplyText(qr)}
                    className="px-2.5 py-1 rounded-full bg-gray-800 hover:bg-gray-700 border border-gray-700 text-gray-300 text-[11px] font-medium transition"
                    title={qr}
                  >
                    {qr.length > 52 ? `${qr.slice(0, 52)}…` : qr}
                  </button>
                ))}
              </div>

              {replyFiles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {replyFiles.map((f, i) => (
                    <span key={i} className="inline-flex items-center gap-1.5 rounded-full border border-gray-700 bg-gray-800 px-2.5 py-1 text-[11px] text-gray-300 max-w-[220px]">
                      <NavIcon name="file" size={11} className="shrink-0 text-gray-500" />
                      <span className="truncate">{f.name}</span>
                      <span className="shrink-0 text-gray-500">{formatFileSize(f.size)}</span>
                      <button type="button" onClick={() => setReplyFiles((prev) => prev.filter((_, j) => j !== i))} className="shrink-0 text-gray-500 hover:text-red-300 transition" aria-label={`Remover ${f.name}`}>
                        <NavIcon name="x" size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex items-end gap-2">
                <input
                  ref={replyFileInputRef}
                  type="file"
                  multiple
                  accept={ACCEPT_ATTACHMENTS}
                  className="hidden"
                  onChange={(e) => { addMsgFiles(e.target.files, setReplyFiles, replyFiles); e.target.value = ''; }}
                  data-testid="admin-reply-file-input"
                />
                <button
                  type="button"
                  onClick={() => replyFileInputRef.current?.click()}
                  className="shrink-0 rounded-md border border-gray-700 bg-gray-800 p-2 text-gray-400 hover:text-gray-200 hover:border-gray-500 transition"
                  title="Anexar arquivos (imagens, PDF, Word, PowerPoint, texto)"
                  aria-label="Anexar arquivos"
                  data-testid="admin-reply-attach"
                >
                  <NavIcon name="paperclip" size={15} />
                </button>
                <div className="w-full">
                  <textarea
                    rows={3}
                    maxLength={MAX_MSG_LEN}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (!sendingReply && (replyText.trim() || replyFiles.length)) sendThreadReply(e);
                      }
                    }}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white focus:outline-none focus:border-red-500"
                    placeholder="Escreva a resposta para o escritório... (Enter envia, Shift+Enter quebra linha)"
                    data-testid="admin-reply-textarea"
                  />
                  <div className="flex justify-between items-center mt-1">
                    <span className="text-[10px] text-gray-600">Anexos: imagens, PDF, Word, PowerPoint e texto — até 15 MB.</span>
                    <span className="text-[10px] text-gray-600">{replyText.length}/{MAX_MSG_LEN}</span>
                  </div>
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={sendingReply || (!replyText.trim() && replyFiles.length === 0)}
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
                >
                  <NavIcon name="send" size={13} /> {sendingReply ? 'Enviando...' : 'Responder'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Criar / Editar Modelo */}
      {modalModelo.show && modalModelo.data && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-gray-800 pb-3">
              <h3 className="font-bold text-lg text-white">
                {modalModelo.data.id ? 'Editar Modelo' : 'Novo Modelo de Documento'}
              </h3>
              <button onClick={() => setModalModelo({ show: false, data: null })} className="text-gray-400 hover:text-white"><NavIcon name="x" size={14} /></button>
            </div>
            <form onSubmit={handleSaveModelo} className="space-y-3">
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Nome do Modelo *</label>
                <input
                  required
                  type="text"
                  value={modalModelo.data.nome || ''}
                  onChange={(e) => setModalModelo({ ...modalModelo, data: { ...modalModelo.data, nome: e.target.value } })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Área</label>
                  <select
                    value={modalModelo.data.area || 'trabalhista'}
                    onChange={(e) => setModalModelo({ ...modalModelo, data: { ...modalModelo.data, area: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  >
                    {Object.entries(AREAS_MODELO).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-400 font-semibold mb-1 block">Tipo de Peça</label>
                  <select
                    value={modalModelo.data.tipo || 'peticao_inicial'}
                    onChange={(e) => setModalModelo({ ...modalModelo, data: { ...modalModelo.data, tipo: e.target.value } })}
                    className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  >
                    {Object.entries(TIPOS_MODELO).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Descrição do Modelo</label>
                <input
                  type="text"
                  value={modalModelo.data.descricao || ''}
                  onChange={(e) => setModalModelo({ ...modalModelo, data: { ...modalModelo.data, descricao: e.target.value } })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Link do Arquivo (Google Drive / Word / PDF)</label>
                <input
                  type="url"
                  value={modalModelo.data.link_arquivo || ''}
                  onChange={(e) => setModalModelo({ ...modalModelo, data: { ...modalModelo.data, link_arquivo: e.target.value } })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white"
                  placeholder="https://docs.google.com/..."
                />
              </div>
              <div>
                <label className="text-xs text-gray-400 font-semibold mb-1 block">Texto Base / Minuta</label>
                <textarea
                  rows={6}
                  value={modalModelo.data.texto_base || ''}
                  onChange={(e) => setModalModelo({ ...modalModelo, data: { ...modalModelo.data, texto_base: e.target.value } })}
                  className="w-full px-3 py-2 bg-gray-800 border border-gray-700 rounded-lg text-xs text-white font-mono focus:outline-none focus:border-red-500"
                  placeholder="Cole aqui o texto da minuta com variáveis como [Nome do Cliente], [CPF]..."
                />
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setModalModelo({ show: false, data: null })}
                  className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-semibold"
                >
                  Salvar Modelo
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Visualizar Modelo */}
      {viewingModelo && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50">
          <div className="bg-gray-900 border border-gray-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-center border-b border-gray-800 pb-3">
              <div>
                <h3 className="font-bold text-lg text-white">{viewingModelo.nome}</h3>
                <span className="text-xs text-red-400 uppercase font-bold">{AREAS_MODELO[viewingModelo.area] || viewingModelo.area} • {TIPOS_MODELO[viewingModelo.tipo] || viewingModelo.tipo}</span>
              </div>
              <button onClick={() => setViewingModelo(null)} className="text-gray-400 hover:text-white"><NavIcon name="x" size={14} /></button>
            </div>
            {viewingModelo.link_arquivo && (
              <a
                href={viewingModelo.link_arquivo}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-blue-400 hover:underline flex items-center gap-1 font-medium"
              >
                <NavIcon name="link" size={12} className="inline" /> Abrir arquivo externo ({viewingModelo.link_arquivo})
              </a>
            )}
            <div className="flex-1 overflow-y-auto bg-gray-950 p-4 rounded-xl border border-gray-800 text-xs text-gray-200 font-mono whitespace-pre-wrap">
              {viewingModelo.texto_base || 'Sem texto cadastrado neste modelo.'}
            </div>
            <div className="flex justify-between items-center pt-2">
              <button
                onClick={() => {
                  navigator.clipboard.writeText(viewingModelo.texto_base || '');
                  showFeedback('success', 'Texto copiado para a área de transferência!');
                }}
                className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-lg text-xs font-semibold"
              >
                <NavIcon name="copy" size={12} className="inline" /> Copiar Texto
              </button>
              <button
                onClick={() => setViewingModelo(null)}
                className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-xl text-xs font-semibold"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={!!pendingDelete}
        title={pendingDelete?.kind === 'office' ? 'Excluir escritório' : pendingDelete?.kind === 'cupom' ? 'Excluir cupom' : 'Excluir modelo'}
        confirmText="Excluir"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const { kind, id } = pendingDelete;
          setPendingDelete(null);
          if (kind === 'office') doDeleteOffice(id);
          else if (kind === 'cupom') doDeleteCupom(id);
          else doDeleteModelo(id);
        }}
      >
        {pendingDelete?.kind === 'office' ? (
          <p>Deseja realmente excluir o escritório <strong>"{pendingDelete?.label}"</strong>? Esta ação é <strong>irreversível</strong>.</p>
        ) : (
          <p>Deseja excluir {pendingDelete?.kind === 'cupom' ? 'este cupom' : 'este modelo'}? Esta ação não pode ser desfeita.</p>
        )}
      </ConfirmModal>
    </div>
  );
}
