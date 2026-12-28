import { withAuth, supabaseAdmin } from '@/lib/auth';
import { validateAnexosPayload, signMessageAnexos } from '@/lib/supportFiles';
import logger from '@/lib/logger';

const MAX_MESSAGE_LENGTH = 2000;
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

async function handler(req, res) {
  const userId = req.user?.id;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });

  try {
    if (req.method === 'GET') {
      const { data: msgs, error } = await supabaseAdmin
        .from('mensagens_admin')
        .select('*')
        .order('criado_em', { ascending: false });
      if (error) throw error;

      const { data: offices } = await supabaseAdmin.from('offices').select('id, name');
      const officeMap = {};
      (offices || []).forEach((o) => { officeMap[o.id] = o.name; });

      const mensagens = (msgs || []).map((m) => ({
        ...m,
        escritorio_nome: m.escritorio_id ? (officeMap[m.escritorio_id] || 'Escritório') : 'Todos os Escritórios'
      }));

      await signMessageAnexos(supabaseAdmin, mensagens);

      return res.status(200).json({ mensagens });
    }

    if (req.method === 'POST') {
      const { escritorio_id } = req.body || {};
      const mensagem = sanitizeText(req.body?.mensagem);
      let assunto = sanitizeText(req.body?.assunto);
      if (assunto.length > MAX_SUBJECT_LENGTH) assunto = assunto.slice(0, MAX_SUBJECT_LENGTH);

      const isBroadcast = !escritorio_id || escritorio_id === 'todos';
      const anexoPrefix = isBroadcast ? 'support/_broadcast/' : `support/${escritorio_id}/`;
      const anexosCheck = validateAnexosPayload(req.body?.anexos, anexoPrefix);
      if (!anexosCheck.ok) return res.status(400).json({ error: anexosCheck.error });
      const anexos = anexosCheck.list;

      if (!mensagem && anexos.length === 0) {
        return res.status(400).json({ error: 'Mensagem é obrigatória' });
      }
      if (mensagem.length > MAX_MESSAGE_LENGTH) {
        return res.status(400).json({ error: `A mensagem deve ter no máximo ${MAX_MESSAGE_LENGTH} caracteres` });
      }

      // Se escritorio_id for null/'todos', envia para todos os escritórios
      if (isBroadcast) {
        const { data: offices } = await supabaseAdmin.from('offices').select('id');
        const inserts = (offices || []).map((o) => ({
          escritorio_id: o.id,
          remetente: 'admin',
          assunto: assunto || 'Comunicado Importante',
          mensagem,
          anexos,
          lida: false,
          sender_user_id: userId || null,
          sender_name: req.user?.name || null,
          sender_email: req.user?.email || null,
          criado_em: new Date().toISOString()
        }));
        if (inserts.length > 0) {
          await supabaseAdmin.from('mensagens_admin').insert(inserts);
        }
        return res.status(201).json({ success: true, count: inserts.length });
      }

      const { data, error } = await supabaseAdmin
        .from('mensagens_admin')
        .insert({
          escritorio_id,
          remetente: 'admin',
          assunto: assunto || 'Mensagem do Administrador',
          mensagem,
          anexos,
          lida: false,
          sender_user_id: userId || null,
          sender_name: req.user?.name || null,
          sender_email: req.user?.email || null,
          criado_em: new Date().toISOString()
        })
        .select()
        .single();
      if (error) throw error;
      await signMessageAnexos(supabaseAdmin, [data]);
      return res.status(201).json({ success: true, mensagem: data });
    }

    if (req.method === 'PATCH') {
      const { id, escritorio_id, lida } = req.body || {};

      // Marcação em massa: todas as mensagens enviadas por um escritório
      // (remetente='escritorio') são marcadas como lidas pelo Admin Master.
      if (escritorio_id && !id) {
        const { error } = await supabaseAdmin
          .from('mensagens_admin')
          .update({ lida: true })
          .eq('escritorio_id', escritorio_id)
          .eq('remetente', 'escritorio')
          .eq('lida', false);
        if (error) throw error;
        return res.status(200).json({ success: true });
      }

      if (!id) return res.status(400).json({ error: 'ID da mensagem é obrigatório' });

      const { data, error } = await supabaseAdmin
        .from('mensagens_admin')
        .update({ lida: lida !== false })
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      return res.status(200).json({ success: true, mensagem: data });
    }

    if (req.method === 'DELETE') {
      const id = req.query.id || req.body?.id;
      if (!id) return res.status(400).json({ error: 'ID da mensagem é obrigatório' });

      const { error } = await supabaseAdmin
        .from('mensagens_admin')
        .delete()
        .eq('id', id);
      if (error) throw error;
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (err) {
    logger('error', 'ADMIN_MENSAGENS_ERROR', { userId, httpStatus: 500, error: err.message });
    return res.status(500).json({ error: 'Erro ao gerenciar mensagens' });
  }
}

export default withAuth(handler, { requireMaster: true });
