import { withAuth, supabaseAdmin } from '@/lib/auth';
import { DEFAULT_OFFICE_ID } from '@/lib/officeContext';
import { validateAnexosPayload, signMessageAnexos } from '@/lib/supportFiles';
import logger from '@/lib/logger';

const MAX_MESSAGE_LENGTH = 2000;
const MIN_MESSAGE_LENGTH = 10;
const MAX_SUBJECT_LENGTH = 120;

// Remove caracteres de controle preservando quebras de linha e parágrafos.
function sanitizeText(value) {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Canal de suporte bidirecional Escritório <-> Admin Master.
// Isolamento estrito: o escritório só enxerga/escreve no próprio
// req.user.office_id — nunca via body/query (anti-spoofing).
async function handler(req, res) {
  const userId = req.user?.id;
  const officeId = req.user?.office_id;

  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });
  if (!officeId) return res.status(403).json({ error: 'Usuário sem escritório vinculado' });

  // O escritório matriz e o Admin Master usam o painel /admin
  if (req.user?.is_master || officeId === DEFAULT_OFFICE_ID) {
    return res.status(403).json({ error: 'Canal exclusivo para escritórios assinantes' });
  }

  // Suporte/feedback é restrito a admin e advogado do escritório
  if (req.user?.role !== 'admin' && req.user?.role !== 'advogado') {
    return res.status(403).json({ error: 'Canal de suporte restrito a administradores e advogados do escritório' });
  }

  try {
    if (req.method === 'GET') {
      const { data: msgs, error } = await supabaseAdmin
        .from('mensagens_admin')
        .select('id, remetente, assunto, mensagem, anexos, lida, criado_em, sender_user_id, sender_name, sender_email')
        .eq('escritorio_id', officeId)
        .order('criado_em', { ascending: true });
      if (error) throw error;

      await signMessageAnexos(supabaseAdmin, msgs || []);

      const nao_lidas_admin = (msgs || []).filter(
        (m) => m.remetente === 'admin' && m.lida === false
      ).length;

      return res.status(200).json({ mensagens: msgs || [], nao_lidas_admin });
    }

    if (req.method === 'POST') {
      const mensagem = sanitizeText(req.body?.mensagem);

      // Anexos precisam apontar para o namespace do próprio escritório
      const anexosCheck = validateAnexosPayload(req.body?.anexos, `support/${officeId}/`);
      if (!anexosCheck.ok) return res.status(400).json({ error: anexosCheck.error });
      const anexos = anexosCheck.list;

      if (anexos.length === 0 && mensagem.length < MIN_MESSAGE_LENGTH) {
        return res.status(400).json({ error: `A mensagem deve ter pelo menos ${MIN_MESSAGE_LENGTH} caracteres` });
      }
      if (mensagem.length > MAX_MESSAGE_LENGTH) {
        return res.status(400).json({ error: `A mensagem deve ter no máximo ${MAX_MESSAGE_LENGTH} caracteres` });
      }

      let assunto = sanitizeText(req.body?.assunto) || 'Mensagem do Escritório';
      if (assunto.length > MAX_SUBJECT_LENGTH) assunto = assunto.slice(0, MAX_SUBJECT_LENGTH);

      const { data, error } = await supabaseAdmin
        .from('mensagens_admin')
        .insert({
          escritorio_id: officeId,
          remetente: 'escritorio',
          assunto,
          mensagem,
          anexos,
          lida: false,
          sender_user_id: userId || null,
          sender_name: req.user?.name || null,
          sender_email: req.user?.email || null,
          criado_em: new Date().toISOString()
        })
        .select('id, remetente, assunto, mensagem, anexos, lida, criado_em, sender_name, sender_email')
        .single();

      if (error) throw error;

      // Devolve os anexos já com URL assinada para renderização imediata
      await signMessageAnexos(supabaseAdmin, [data]);

      logger('info', 'OFFICE_MESSAGE_SENT', { userId, officeId, httpStatus: 201 });
      return res.status(201).json({ success: true, mensagem: data });
    }

    if (req.method === 'PATCH') {
      // Marca como lidas apenas as respostas do Admin Master do próprio escritório
      const { error } = await supabaseAdmin
        .from('mensagens_admin')
        .update({ lida: true })
        .eq('escritorio_id', officeId)
        .eq('remetente', 'admin')
        .eq('lida', false);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (err) {
    logger('error', 'OFFICE_MESSAGES_ERROR', { userId, officeId, httpStatus: 500, error: err.message });
    return res.status(500).json({ error: 'Erro ao processar mensagens' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
