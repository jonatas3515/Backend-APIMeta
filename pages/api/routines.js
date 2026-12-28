import { createClient } from '@supabase/supabase-js';
import { withAuth } from '@/lib/auth';
import { verifyCaseAccess } from '@/lib/caseAuth';
import { normalizeLegalArea } from '@/lib/legalAreas';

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
    } else if (method === 'DELETE') {
      return handleDelete(req, res);
    } else {
      return res.status(405).json({ error: 'Método não permitido' });
    }
  } catch (error) {
    console.error('[ROUTINES] Erro:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });

const EXECUTION_ROLES = ['admin', 'advogado'];

function canExecute(profile) {
  return profile && EXECUTION_ROLES.includes(profile.role);
}

function getUserOfficeId(user) {
  return user?.office_id || user?.office?.id || null;
}

function getRequestOfficeId(req) {
  if (req.user?.is_master && req.headers?.['x-office-id']) {
    return String(req.headers['x-office-id']).trim();
  }
  return getUserOfficeId(req.user);
}

function canAccessRoutine(routine, officeId) {
  return Boolean(routine) && (routine.office_id === officeId || routine.is_global === true);
}

async function getConversationOfficeId(conversationId) {
  const { data, error } = await supabase
    .from('conversations')
    .select('id, office_id')
    .eq('id', conversationId)
    .maybeSingle();
  if (error || !data || !data.office_id) return null;
  return data.office_id;
}

async function handleGet(req, res) {
  const { id, legal_area, case_type, funnel_stage, action, conversation_id } = req.query;
  const { user } = req;
  const officeId = getRequestOfficeId(req);

  if (!officeId) {
    return res.status(403).json({ error: 'Escritório não identificado' });
  }

  try {
    if (action === 'execute' && !canExecute(user)) {
      return res.status(403).json({ error: 'Apenas advogados e administradores podem executar rotinas.' });
    }

    if (action === 'suggest') {
      // Sugere rotinas para uma conversa
      if (!conversation_id) {
        return res.status(400).json({ error: 'conversation_id é obrigatório' });
      }

      const { data: conversation, error: convError } = await supabase
        .from('conversations')
        .select('legal_area, case_type, funnel_stage, office_id')
        .eq('id', conversation_id)
        .single();

      if (convError || !conversation || conversation.office_id !== officeId) {
        return res.status(404).json({ error: 'Conversa não encontrada' });
      }

      let query = supabase.from('legal_routines').select('*').eq('is_active', true)
        .or(`office_id.eq.${officeId},is_global.eq.true`);

      if (conversation.case_type) {
        query = query.eq('case_type', conversation.case_type);
      }
      if (conversation.funnel_stage) {
        query = query.eq('funnel_stage', conversation.funnel_stage);
      }

      const { data, error } = await query;

      if (error) throw error;

      // Área livre — casa variantes via normalizeLegalArea
      const wantedArea = normalizeLegalArea(conversation.legal_area);
      const routines = wantedArea
        ? (data || []).filter((r) => normalizeLegalArea(r.legal_area) === wantedArea)
        : (data || []);

      return res.status(200).json(routines);
    } else if (action === 'executions') {
      // Busca execuções de rotinas para uma conversa (somente do próprio escritório)
      if (!conversation_id) {
        return res.status(400).json({ error: 'conversation_id é obrigatório' });
      }

      const conversationOfficeId = await getConversationOfficeId(conversation_id);
      if (conversationOfficeId !== officeId) {
        return res.status(404).json({ error: 'Conversa não encontrada' });
      }

      const { data, error } = await supabase
        .from('routine_executions')
        .select('*, legal_routines(name, description)')
        .eq('conversation_id', conversation_id)
        .order('created_at', { ascending: false });

      if (error) throw error;

      return res.status(200).json(data || []);
    } else if (action === 'execute') {
      // Executa uma rotina para uma conversa
      const { routine_id, conversation_id: convId, case_id, confirmed } = req.query;

      if (!routine_id || !convId) {
        const missing = !convId ? 'conversation_id' : 'routine_id';
        return res.status(400).json({
          error: missing === 'conversation_id'
            ? 'Vincule uma conversa ao caso antes de executar uma rotina.'
            : 'routine_id é obrigatório'
        });
      }

      if (confirmed !== 'true') {
        return res.status(400).json({ error: 'Execucao de rotina requer confirmacao explicita (confirmed=true)' });
      }

      // Valida conversa antes de qualquer escrita (isolada por escritório)
      const { data: conversation, error: convError } = await supabase
        .from('conversations')
        .select('id, office_id')
        .eq('id', convId)
        .single();

      if (convError || !conversation || conversation.office_id !== officeId) {
        return res.status(400).json({ error: 'Vincule uma conversa ao caso antes de executar uma rotina.' });
      }

      if (case_id) {
        const { allowed } = await verifyCaseAccess({ supabase, caseId: case_id, user });
        if (!allowed) {
          return res.status(403).json({ error: 'Acesso não autorizado ao caso' });
        }
      }

      // Busca rotina (somente do próprio escritório ou global)
      const { data: routine, error: routineError } = await supabase
        .from('legal_routines')
        .select('*')
        .eq('id', routine_id)
        .single();

      if (routineError || !routine || !canAccessRoutine(routine, officeId)) {
        return res.status(404).json({ error: 'Rotina não encontrada' });
      }

      // Cria registro de execução
      const { data: execution, error: execError } = await supabase
        .from('routine_executions')
        .insert({
          conversation_id: convId,
          case_id: case_id || null,
          routine_id,
          status: 'in_progress'
        })
        .select()
        .single();

      if (execError) throw execError;

      // Gera documentos
      const documentsGenerated = [];
      if (routine.documents_to_generate && routine.documents_to_generate.length > 0) {
        for (const templateId of routine.documents_to_generate) {
          try {
            const caseIdParam = case_id ? `&case_id=${case_id}` : '';
            const docRes = await fetch(`${process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'}/api/templates?action=generate&template_id=${templateId}&conversation_id=${convId}${caseIdParam}`, {
              method: 'GET',
              headers: {
                'Content-Type': 'application/json',
                ...(req.headers.authorization ? { 'Authorization': req.headers.authorization } : {})
              }
            });

            if (docRes.ok) {
              const doc = await docRes.json();
              documentsGenerated.push(doc.id);
            }
          } catch (err) {
            console.error('[ROUTINES] Erro ao gerar documento:', err);
          }
        }
      }

      // Cria lembretes
      const remindersCreated = [];
      if (routine.reminders_to_create && routine.reminders_to_create.length > 0) {
        for (const reminder of routine.reminders_to_create) {
          try {
            const scheduledFor = new Date();
            scheduledFor.setDate(scheduledFor.getDate() + (reminder.days_from_now || 0));

            const { data: reminderData, error: reminderError } = await supabase
              .from('chat_reminders')
              .insert({
                conversation_id: convId,
                case_id: case_id || null,
                type: reminder.type || 'routine',
                title: reminder.title,
                message: reminder.message,
                scheduled_for: scheduledFor.toISOString(),
                status: 'pending'
              })
              .select()
              .single();

            if (!reminderError && reminderData) {
              remindersCreated.push(reminderData.id);
            }
          } catch (err) {
            console.error('[ROUTINES] Erro ao criar lembrete:', err);
          }
        }
      }

      // Atualiza execução como concluída
      const { data: finalExecution, error: finalError } = await supabase
        .from('routine_executions')
        .update({
          status: 'completed',
          documents_generated: documentsGenerated,
          reminders_created: remindersCreated,
          executed_at: new Date().toISOString()
        })
        .eq('id', execution.id)
        .select()
        .single();

      if (finalError) throw finalError;

      return res.status(200).json({
        execution: finalExecution,
        documentsGenerated,
        remindersCreated
      });
    } else if (id) {
      // Retorna rotina específica (somente do próprio escritório ou global)
      const { data, error } = await supabase
        .from('legal_routines')
        .select('*')
        .eq('id', id)
        .single();

      if (error) throw error;
      if (!canAccessRoutine(data, officeId)) {
        return res.status(404).json({ error: 'Rotina não encontrada' });
      }

      return res.status(200).json(data);
    } else {
      // Lista rotinas com filtros (isolada por escritório, com globais da plataforma)
      let query = supabase.from('legal_routines').select('*').eq('is_active', true)
        .or(`office_id.eq.${officeId},is_global.eq.true`);

      if (case_type) query = query.eq('case_type', case_type);
      if (funnel_stage) query = query.eq('funnel_stage', funnel_stage);

      query = query.order('created_at', { ascending: false });

      const { data, error } = await query;

      if (error) throw error;

      const wantedArea = normalizeLegalArea(legal_area);
      const rows = wantedArea
        ? (data || []).filter((r) => normalizeLegalArea(r.legal_area) === wantedArea)
        : (data || []);
      return res.status(200).json(rows);
    }
  } catch (error) {
    console.error('[ROUTINES] Erro ao buscar:', error);
    return res.status(500).json({ error: 'Erro ao buscar rotinas' });
  }
}

async function handlePost(req, res) {
  const {
    name,
    description,
    legal_area,
    case_type,
    funnel_stage,
    steps,
    documents_to_generate,
    reminders_to_create
  } = req.body;
  const officeId = getRequestOfficeId(req);

  if (!officeId) {
    return res.status(403).json({ error: 'Escritório não identificado' });
  }

  if (!name || !legal_area) {
    return res.status(400).json({ error: 'name e legal_area são obrigatórios' });
  }

  try {
    const { data, error } = await supabase
      .from('legal_routines')
      .insert({
        name,
        description: description || null,
        legal_area,
        case_type: case_type || null,
        funnel_stage: funnel_stage || null,
        steps: steps || [],
        documents_to_generate: documents_to_generate || [],
        reminders_to_create: reminders_to_create || [],
        is_active: true,
        office_id: officeId,
        is_global: false
      })
      .select()
      .single();

    if (error) throw error;

    console.log(`[ROUTINES] Rotina criada: ${data.id}`);
    return res.status(201).json(data);
  } catch (error) {
    console.error('[ROUTINES] Erro ao criar rotina:', error);
    return res.status(500).json({ error: 'Erro ao criar rotina' });
  }
}

async function handlePatch(req, res) {
  const { id } = req.query;
  const updates = req.body;
  const officeId = getRequestOfficeId(req);

  if (!officeId) {
    return res.status(403).json({ error: 'Escritório não identificado' });
  }

  if (!id) {
    return res.status(400).json({ error: 'ID é obrigatório' });
  }

  try {
    // Impede troca de tenant ou promocao a global via body
    ['id', 'office_id', 'is_global', 'created_at', 'updated_at'].forEach((key) => {
      delete updates[key];
    });
    const { data, error } = await supabase
      .from('legal_routines')
      .update(updates)
      .eq('id', id)
      .eq('office_id', officeId)
      .select()
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return res.status(404).json({ error: 'Rotina não encontrada' });
    }

    console.log(`[ROUTINES] Rotina atualizada: ${id}`);
    return res.status(200).json(data);
  } catch (error) {
    console.error('[ROUTINES] Erro ao atualizar rotina:', error);
    return res.status(500).json({ error: 'Erro ao atualizar rotina' });
  }
}

async function handleDelete(req, res) {
  const { id } = req.query;
  const officeId = getRequestOfficeId(req);

  if (!officeId) {
    return res.status(403).json({ error: 'Escritório não identificado' });
  }

  if (!id) {
    return res.status(400).json({ error: 'ID é obrigatório' });
  }

  try {
    // Soft delete: marca como inativo (somente do próprio escritório)
    const { data, error } = await supabase
      .from('legal_routines')
      .update({ is_active: false })
      .eq('id', id)
      .eq('office_id', officeId)
      .select('id');

    if (error) throw error;
    if (!data || data.length === 0) {
      return res.status(404).json({ error: 'Rotina não encontrada' });
    }

    console.log(`[ROUTINES] Rotina desativada: ${id}`);
    return res.status(200).json({ success: true, message: 'Rotina desativada' });
  } catch (error) {
    console.error('[ROUTINES] Erro ao deletar rotina:', error);
    return res.status(500).json({ error: 'Erro ao deletar rotina' });
  }
}
