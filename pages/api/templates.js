import { createClient } from '@supabase/supabase-js';
import { withAuth } from '@/lib/auth';
import { verifyCaseAccess } from '@/lib/caseAuth';
import logger from '@/lib/logger';
import { incrementMetric } from '@/lib/metrics';
import { getCache, setCache, clearCacheByPrefix } from '@/lib/cache';
import { normalizeLegalArea } from '@/lib/legalAreas';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

const CACHE_TTL_TEMPLATES = 30_000;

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
    console.error('[TEMPLATES] Erro:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });

const GENERATE_ROLES = ['admin', 'advogado'];

function canGenerateDocuments(user) {
  return user && GENERATE_ROLES.includes(user.role);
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

function canAccessTemplate(template, officeId) {
  return Boolean(template) && (template.office_id === officeId || template.is_global === true);
}

async function handleGet(req, res) {
  const { id, legal_area, case_type, action } = req.query;
  const officeId = getRequestOfficeId(req);

  if (!officeId) {
    return res.status(403).json({ error: 'Escritório não identificado' });
  }

  try {
    if (action === 'generate') {
      const start = Date.now();
      const userId = req.user?.id;
      const { template_id, conversation_id, case_id } = req.query;

      logger('info', 'GENERATED_DOCUMENTS_GENERATE_START', { userId, caseId: case_id, conversationId: conversation_id, templateId: template_id });

      if (!canGenerateDocuments(req.user)) {
        logger('warn', 'GENERATED_DOCUMENTS_GENERATE_FORBIDDEN', { userId, caseId: case_id, httpStatus: 403 });
        return res.status(403).json({ error: 'Apenas advogados e administradores podem gerar documentos.' });
      }


      if (case_id) {
        const { allowed } = await verifyCaseAccess({ supabase, caseId: case_id, user: req.user });
        if (!allowed) {
          return res.status(403).json({ error: 'Acesso nao autorizado ao caso' });
        }
      }

      if (!template_id || !conversation_id) {
        return res.status(400).json({ error: 'template_id e conversation_id são obrigatórios' });
      }

      // Busca template
      const { data: template, error: templateError } = await supabase
        .from('document_templates')
        .select('*')
        .eq('id', template_id)
        .single();

      if (templateError || !template || !canAccessTemplate(template, officeId)) {
        return res.status(404).json({ error: 'Template não encontrado' });
      }

      // Busca conversa para preencher placeholders (isolada por escritório)
      const { data: conversation, error: convError } = await supabase
        .from('conversations')
        .select('*')
        .eq('id', conversation_id)
        .single();

      if (convError || !conversation || !conversation.office_id || conversation.office_id !== officeId) {
        return res.status(404).json({ error: 'Conversa não encontrada' });
      }

      // Substitui placeholders
      let content = template.template_text;
      const intake = conversation.intake_data || {};
      const formattedDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());

      const placeholders = {
        client_name: conversation.client_name || '[Nome do Cliente]',
        client_phone: conversation.client_phone || '[Telefone]',
        municipality: conversation.municipality || intake.municipality || req.user?.office?.address_city || (officeId === '00000000-0000-0000-0000-000000000001' ? 'Itamaraju' : '[Cidade]'),
        agency: conversation.agency || intake.agency || '[Órgão/Entidade]',
        client_role: conversation.client_role || '[Papel do Cliente]',
        case_type: conversation.case_type || template.case_type || '[Tipo de Caso]',
        legal_area: conversation.legal_area || template.legal_area || '[Área Jurídica]',
        case_summary: conversation.case_summary || intake.case_summary || '[Resumo do Caso]',
        cpf: conversation.document_number || intake.cpf || '[CPF]',
        rg: intake.rg || '[RG]',
        rg_expeditor: intake.rg_expeditor || 'SSP/BA',
        marital_status: intake.marital_status || 'solteiro(a)',
        profession: intake.profession || '[Profissão]',
        birth_date: conversation.birth_or_foundation_date || intake.birth_date || '[Data de Nascimento]',
        mother_name: intake.mother_name || '[Nome da Mãe]',
        father_name: intake.father_name || '[Nome do Pai]',
        address: intake.address || '[Endereço]',
        neighborhood: intake.neighborhood || '[Bairro]',
        state: intake.state || 'BA',
        cep: intake.cep || '45.836-000',
        promovido: intake.promovido || intake.empresa_re || '[Parte Ré]',
        lawyer_name: 'JONATAS DO NASCIMENTO COSTA',
        lawyer_oab: 'OAB/BA n.º 69.148',
        date: formattedDate,
        year: new Date().getFullYear().toString()
      };

      Object.entries(placeholders).forEach(([key, value]) => {
        const regex = new RegExp(`{{${key}}}`, 'g');
        content = content.replace(regex, value);
      });

      // Salva documento gerado
      const { data: doc, error: docError } = await supabase
        .from('generated_documents')
        .insert({
          conversation_id,
          case_id: case_id || null,
          template_id,
          title: template.name,
          content,
          status: 'draft'
        })
        .select()
        .single();

      if (docError) throw docError;

      incrementMetric('generated_documents', 'generate');
      logger('info', 'GENERATED_DOCUMENTS_GENERATE_SUCCESS', { userId: req.user?.id, caseId: case_id, conversationId: conversation_id, documentId: doc.id, httpStatus: 200, durationMs: Date.now() - start });
      return res.status(200).json(doc);
    } else if (id) {
      // Retorna template específico (somente do próprio escritório ou global)
      const { data, error } = await supabase
        .from('document_templates')
        .select('*')
        .eq('id', id)
        .single();

      if (error) throw error;
      if (!canAccessTemplate(data, officeId)) {
        return res.status(404).json({ error: 'Template não encontrado' });
      }

      return res.status(200).json(data);
    } else {
      // Lista templates com filtros (isolada por escritório, com globais da plataforma)
      const listKey = `templates:applicable:${officeId}:${legal_area || 'all'}:${case_type || 'all'}`;
      const cached = getCache(listKey);
      if (cached) {
        return res.status(200).json(cached);
      }

      let query = supabase.from('document_templates').select('*');

      if (case_type) query = query.eq('case_type', case_type);
      query = query.eq('is_active', true);
      query = query.or(`office_id.eq.${officeId},is_global.eq.true`);
      query = query.order('created_at', { ascending: false });

      const { data, error } = await query;

      if (error) throw error;

      const wantedArea = normalizeLegalArea(legal_area);
      const result = wantedArea
        ? (data || []).filter((r) => normalizeLegalArea(r.legal_area) === wantedArea)
        : (data || []);
      setCache(listKey, result, CACHE_TTL_TEMPLATES);
      return res.status(200).json(result);
    }
  } catch (error) {
    logger('error', 'GENERATED_DOCUMENTS_GENERATE_ERROR', { userId: req.user?.id, httpStatus: 500 });
    return res.status(500).json({ error: 'Erro ao buscar templates' });
  }
}

async function handlePost(req, res) {
  const { name, description, legal_area, case_type, template_text, placeholders } = req.body;
  const officeId = getRequestOfficeId(req);

  if (!officeId) {
    return res.status(403).json({ error: 'Escritório não identificado' });
  }

  if (!name || !template_text) {
    return res.status(400).json({ error: 'name e template_text são obrigatórios' });
  }

  try {
    const { data, error } = await supabase
      .from('document_templates')
      .insert({
        name,
        description: description || null,
        legal_area: legal_area || null,
        case_type: case_type || null,
        template_text,
        placeholders: placeholders || [],
        is_active: true,
        office_id: officeId,
        is_global: false
      })
      .select()
      .single();

    if (error) throw error;

    clearCacheByPrefix('templates:applicable:');
    console.log(`[TEMPLATES] Template criado: ${data.id}`);
    return res.status(201).json(data);
  } catch (error) {
    console.error('[TEMPLATES] Erro ao criar template:', error);
    return res.status(500).json({ error: 'Erro ao criar template' });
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
      .from('document_templates')
      .update(updates)
      .eq('id', id)
      .eq('office_id', officeId)
      .select()
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return res.status(404).json({ error: 'Template não encontrado' });
    }

    clearCacheByPrefix('templates:applicable:');
    console.log(`[TEMPLATES] Template atualizado: ${id}`);
    return res.status(200).json(data);
  } catch (error) {
    console.error('[TEMPLATES] Erro ao atualizar template:', error);
    return res.status(500).json({ error: 'Erro ao atualizar template' });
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
    // Soft delete: marca como inativo em vez de deletar (somente do próprio escritório)
    const { data, error } = await supabase
      .from('document_templates')
      .update({ is_active: false })
      .eq('id', id)
      .eq('office_id', officeId)
      .select('id');

    if (error) throw error;
    if (!data || data.length === 0) {
      return res.status(404).json({ error: 'Template não encontrado' });
    }

    clearCacheByPrefix('templates:applicable:');
    console.log(`[TEMPLATES] Template desativado: ${id}`);
    return res.status(200).json({ success: true, message: 'Template desativado' });
  } catch (error) {
    console.error('[TEMPLATES] Erro ao deletar template:', error);
    return res.status(500).json({ error: 'Erro ao deletar template' });
  }
}
