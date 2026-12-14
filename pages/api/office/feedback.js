import { withAuth, supabaseAdmin } from '@/lib/auth';
import { DEFAULT_OFFICE_ID } from '@/lib/officeContext';
import logger from '@/lib/logger';

const MAX_MESSAGE_LENGTH = 2000;
const MIN_MESSAGE_LENGTH = 10;

const FEEDBACK_TYPES = {
  sugestao: 'Sugestão de melhoria',
  erro: 'Relato de erro'
};

function sanitizeText(value) {
  return String(value || '')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function isFeedbackEligible(user) {
  const officeId = user?.office_id;
  const office = user?.office;
  const isMatrixOffice = officeId === DEFAULT_OFFICE_ID || office?.name?.includes('Neves & Costa');

  // Suporte/feedback é restrito a admin e advogado do escritório
  const allowedRole = user?.role === 'admin' || user?.role === 'advogado';
  if (!officeId || !allowedRole || user?.is_master || isMatrixOffice || office?.plan !== 'basico') {
    return false;
  }

  const { data: basicPlan, error } = await supabaseAdmin
    .from('planos')
    .select('preco_mensal, preco_anual')
    .eq('tipo', 'basico')
    .eq('ativo', true)
    .maybeSingle();

  if (error) throw error;
  return Number(basicPlan?.preco_mensal) === 0 && Number(basicPlan?.preco_anual) === 0;
}

async function handler(req, res) {
  const userId = req.user?.id;
  const officeId = req.user?.office_id;

  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  try {
    const eligible = await isFeedbackEligible(req.user);
    if (!eligible) {
      return res.status(req.method === 'GET' ? 200 : 403).json(
        req.method === 'GET'
          ? { eligible: false }
          : { error: 'Canal disponível apenas para escritórios no plano Básico gratuito' }
      );
    }

    if (req.method === 'GET') {
      return res.status(200).json({ eligible: true });
    }

    const tipo = String(req.body?.tipo || 'sugestao').trim().toLowerCase();
    if (!FEEDBACK_TYPES[tipo]) {
      return res.status(400).json({ error: 'Tipo de mensagem inválido' });
    }

    const mensagem = sanitizeText(req.body?.mensagem);
    if (mensagem.length < MIN_MESSAGE_LENGTH) {
      return res.status(400).json({ error: `A mensagem deve ter pelo menos ${MIN_MESSAGE_LENGTH} caracteres` });
    }
    if (mensagem.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({ error: `A mensagem deve ter no máximo ${MAX_MESSAGE_LENGTH} caracteres` });
    }

    const { data, error } = await supabaseAdmin
      .from('mensagens_admin')
      .insert({
        escritorio_id: officeId,
        remetente: 'escritorio',
        assunto: FEEDBACK_TYPES[tipo],
        mensagem,
        lida: false,
        sender_user_id: userId || null,
        sender_name: req.user?.name || null,
        sender_email: req.user?.email || null,
        criado_em: new Date().toISOString()
      })
      .select('id, escritorio_id, remetente, assunto, lida, criado_em')
      .single();

    if (error) throw error;

    logger('info', 'OFFICE_FEEDBACK_SENT', { userId, officeId, tipo, httpStatus: 201 });
    return res.status(201).json({ success: true, feedback: data });
  } catch (err) {
    logger('error', 'OFFICE_FEEDBACK_ERROR', { userId, officeId, httpStatus: 500, error: err.message });
    return res.status(500).json({ error: 'Erro ao processar mensagem' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
