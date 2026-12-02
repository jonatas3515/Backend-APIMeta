import { createClient } from '@supabase/supabase-js';
import { withAuth } from '@/lib/auth';
import { verifyCaseAccess, verifyConversationAccess } from '@/lib/caseAuth';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

async function handler(req, res) {
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  const { method } = req;

  try {
    if (method === 'GET') {
      return handleGet(req, res);
    } else if (method === 'POST') {
      return handlePost(req, res);
    } else if (method === 'PATCH') {
      return handlePatch(req, res);
    } else {
      return res.status(405).json({ error: 'Método não permitido' });
    }
  } catch (error) {
    console.error('[COLLABORATION] Erro:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });

async function ensureEntityAccess(req, res, { conversationId = null, caseId = null }) {
  if (caseId) {
    const { allowed } = await verifyCaseAccess({ supabase, caseId, user: req.user });
    if (!allowed) {
      res.status(403).json({ error: 'Acesso negado ao caso' });
      return false;
    }
  }

  if (conversationId) {
    const { allowed } = await verifyConversationAccess({ supabase, conversationId, user: req.user });
    if (!allowed) {
      res.status(403).json({ error: 'Acesso negado à conversa' });
      return false;
    }
  }

  if (caseId && conversationId) {
    const { data: caseRow, error } = await supabase
      .from('cases')
      .select('conversation_id')
      .eq('id', caseId)
      .maybeSingle();
    if (error || !caseRow || caseRow.conversation_id !== conversationId) {
      res.status(400).json({ error: 'Caso e conversa não correspondem' });
      return false;
    }
  }

  return true;
}

async function getAssignableEntity(entityType, entityId) {
  const table = entityType === 'conversation' ? 'conversations' : 'cases';
  const { data, error } = await supabase
    .from(table)
    .select('id, office_id, assigned_user_id')
    .eq('id', entityId)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}


async function handleGet(req, res) {
  const { action, conversation_id, case_id } = req.query;

  try {
    if (action === 'users') {
      // Lista usuários ativos estritamente do escritório do usuário
      const officeId = req.user?.office_id || req.user?.office?.id;
      let query = supabase
        .from('users')
        .select('id, name, email, role')
        .eq('is_active', true);

      if (officeId) {
        query = query.eq('office_id', officeId);
      }

      const { data, error } = await query.order('name');

      if (error) throw error;
      return res.status(200).json(data || []);
    } else if (action === 'notes') {
      // Lista notas de conversa/caso
      if (!conversation_id && !case_id) {
        return res.status(400).json({ error: 'conversation_id ou case_id é obrigatório' });
      }

      const convId = conversation_id && conversation_id !== 'null' ? conversation_id : null;
      const cId = case_id && case_id !== 'null' ? case_id : null;

      if (!convId && !cId) {
        return res.status(200).json([]);
      }

      if (!(await ensureEntityAccess(req, res, { conversationId: convId, caseId: cId }))) {
        return;
      }

      let query = supabase.from('internal_notes').select(`
        id, text, is_visible_to_client, created_at, updated_at,
        user_id, users(name, email)
      `);

      if (convId) query = query.eq('conversation_id', convId);
      if (cId) query = query.eq('case_id', cId);

      const { data, error } = await query.order('created_at', { ascending: false });

      if (error) throw error;
      return res.status(200).json(data || []);
    } else if (action === 'audit') {
      // Lista histórico de auditoria
      const { entity_type, entity_id, limit = 50 } = req.query;

      if (!entity_type || !entity_id) {
        return res.status(400).json({ error: 'entity_type e entity_id são obrigatórios' });
      }
      if (!['case', 'conversation'].includes(entity_type)) {
        return res.status(400).json({ error: 'entity_type inválido' });
      }
      if (!(await ensureEntityAccess(req, res, entity_type === 'case'
        ? { caseId: entity_id }
        : { conversationId: entity_id }
      ))) {
        return;
      }

      const { data, error } = await supabase
        .from('audit_logs')
        .select(`
          id, action, old_value, new_value, created_at,
          user_id, users(name, email)
        `)
        .eq('entity_type', entity_type)
        .eq('entity_id', entity_id)
        .order('created_at', { ascending: false })
        .limit(parseInt(limit));

      if (error) throw error;
      return res.status(200).json(data || []);
    }
  } catch (error) {
    console.error('[COLLABORATION] Erro ao buscar:', error);
    return res.status(500).json({ error: 'Erro ao buscar dados' });
  }
}

async function handlePost(req, res) {
  const { action } = req.body;

  try {
    if (action === 'add_note') {
      const { conversation_id, case_id, text, is_visible_to_client, user_id } = req.body;

      if (!text) {
        return res.status(400).json({ error: 'text é obrigatório' });
      }

      if (!conversation_id && !case_id) {
        return res.status(400).json({ error: 'conversation_id ou case_id é obrigatório' });
      }

      if (!(await ensureEntityAccess(req, res, { conversationId: conversation_id, caseId: case_id }))) {
        return;
      }

      const { data, error } = await supabase
        .from('internal_notes')
        .insert({
          conversation_id: conversation_id || null,
          case_id: case_id || null,
          user_id: req.user.id,
          text,
          is_visible_to_client: is_visible_to_client || false
        })
        .select()
        .single();

      if (error) throw error;

      console.log(`[COLLABORATION] Nota adicionada: ${data.id}`);
      return res.status(201).json(data);
    } else if (action === 'assign_user') {
      const { entity_type, entity_id, user_id } = req.body;

      if (!['case', 'conversation'].includes(entity_type) || !entity_id || !user_id) {
        return res.status(400).json({ error: 'entity_type, entity_id e user_id são obrigatórios' });
      }

      if (!req.user?.is_master && !['admin', 'advogado'].includes(req.user?.role)) {
        return res.status(403).json({ error: 'Somente admin ou advogado podem atribuir responsáveis' });
      }

      const entity = await getAssignableEntity(entity_type, entity_id);
      if (!entity) {
        return res.status(404).json({ error: 'Registro não encontrado' });
      }

      if (!(await ensureEntityAccess(req, res, entity_type === 'case'
        ? { caseId: entity_id }
        : { conversationId: entity_id }
      ))) {
        return;
      }

      const { data: targetUser, error: targetError } = await supabase
        .from('users')
        .select('id, office_id, is_active')
        .eq('id', user_id)
        .maybeSingle();

      if (targetError || !targetUser || targetUser.is_active !== true || targetUser.office_id !== entity.office_id) {
        return res.status(400).json({ error: 'Usuário de destino inválido para este escritório' });
      }

      const table = entity_type === 'conversation' ? 'conversations' : 'cases';
      const { error: updateError } = await supabase
        .from(table)
        .update({ assigned_user_id: user_id })
        .eq('id', entity_id)
        .eq('office_id', entity.office_id);

      if (updateError) throw updateError;

      await supabase.rpc('log_audit', {
        p_user_id: req.user.id,
        p_entity_type: entity_type,
        p_entity_id: entity_id,
        p_action: 'change_assigned_user',
        p_old_value: entity.assigned_user_id?.toString() || null,
        p_new_value: user_id
      });

      console.log('[COLLABORATION] Responsável alterado');
      return res.status(200).json({ success: true, message: 'Usuário atribuído com sucesso' });
    }
  } catch (error) {
    console.error('[COLLABORATION] Erro ao processar:', error);
    return res.status(500).json({ error: 'Erro ao processar ação' });
  }
}

async function handlePatch(req, res) {
  const { action } = req.body;

  try {
    if (action === 'update_note') {
      const { note_id, text, is_visible_to_client } = req.body;

      if (!note_id) {
        return res.status(400).json({ error: 'note_id é obrigatório' });
      }

      const { data: note, error: noteError } = await supabase
        .from('internal_notes')
        .select('id, case_id, conversation_id')
        .eq('id', note_id)
        .maybeSingle();

      if (noteError || !note) {
        return res.status(404).json({ error: 'Nota não encontrada' });
      }

      if (!(await ensureEntityAccess(req, res, { conversationId: note.conversation_id, caseId: note.case_id }))) {
        return;
      }

      const { data, error } = await supabase
        .from('internal_notes')
        .update({ text, is_visible_to_client })
        .eq('id', note_id)
        .select()
        .single();

      if (error) throw error;

      console.log(`[COLLABORATION] Nota atualizada: ${note_id}`);
      return res.status(200).json(data);
    }
  } catch (error) {
    console.error('[COLLABORATION] Erro ao atualizar:', error);
    return res.status(500).json({ error: 'Erro ao atualizar' });
  }
}
