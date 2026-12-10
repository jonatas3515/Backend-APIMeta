import { withAuth, supabaseAdmin } from '@/lib/auth';
import logger from '@/lib/logger';
import { safeError } from '@/lib/safeLogger';

const ALLOWED_FIELDS = new Set([
  'tipo',
  'nome',
  'descricao',
  'preco_mensal',
  'preco_anual',
  'preco_referencia_mensal',
  'preco_referencia_anual',
  'selo_promocional',
  'subtitulo_landing',
  'descricao_landing',
  'tag_destaque',
  'texto_botao',
  'funcionalidades',
  'limite_clientes',
  'ordem',
  'ativo'
]);
const TEXT_LIMITS = {
  tipo: 50,
  nome: 120,
  descricao: 1000,
  subtitulo_landing: 200,
  descricao_landing: 1000,
  tag_destaque: 80,
  texto_botao: 120,
  selo_promocional: 120
};

function badRequest(res, error) {
  return res.status(400).json({ error });
}

function cleanText(value, field, maxLength, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`${field} é obrigatório`);
    return null;
  }
  if (typeof value !== 'string') throw new Error(`${field} deve ser texto`);
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned && required) throw new Error(`${field} é obrigatório`);
  if (cleaned.length > maxLength) throw new Error(`${field} excede ${maxLength} caracteres`);
  return cleaned || null;
}

function parsePlanNumber(value, field, { optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    throw new Error(`${field} é obrigatório`);
  }
  if (typeof value === 'number') {
    const cents = Math.round(value * 100);
    if (!Number.isFinite(value) || value < 0 || Math.abs(value * 100 - cents) > 1e-9) {
      throw new Error(`${field} deve ser um valor monetário válido`);
    }
    return cents / 100;
  }
  if (typeof value !== 'string') throw new Error(`${field} deve ser numérico`);
  const cleaned = value.trim().replace(/\s/g, '');
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) throw new Error(`${field} deve ser um valor monetário válido`);
  return Number(normalized);
}

function parsePlanInteger(value, field, { allowMinusOne = false } = {}) {
  if (value === undefined || value === null || value === '') return null;
  const number = typeof value === 'number' ? value : Number(String(value).trim().replace(',', '.'));
  const invalidNegative = number < 0 && !(allowMinusOne && number === -1);
  if (!Number.isInteger(number) || invalidNegative) {
    throw new Error(`${field} deve ser um inteiro não negativo${allowMinusOne ? ' ou -1' : ''}`);
  }
  return number;
}

function normalizeFeatures(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error('funcionalidades deve ser uma lista');
  return value.map((item) => {
    const cleaned = cleanText(item, 'funcionalidade', 200);
    if (!cleaned) throw new Error('funcionalidades não pode conter itens vazios');
    return cleaned;
  }).slice(0, 50);
}

function validatePlanPayload(body, { partial = false } = {}) {
  const unknown = Object.keys(body || {}).filter((key) => key !== 'id' && !ALLOWED_FIELDS.has(key));
  if (unknown.length) throw new Error(`Campos não permitidos: ${unknown.join(', ')}`);

  const data = {};
  for (const field of ALLOWED_FIELDS) {
    if (!(field in body)) continue;
    if (field === 'preco_mensal' || field === 'preco_anual' || field === 'preco_referencia_mensal' || field === 'preco_referencia_anual') {
      data[field] = parsePlanNumber(body[field], field, { optional: field.startsWith('preco_referencia') });
    } else if (field === 'limite_clientes' || field === 'ordem') {
      data[field] = parsePlanInteger(body[field], field, { allowMinusOne: field === 'limite_clientes' });
    } else if (field === 'funcionalidades') {
      data[field] = normalizeFeatures(body[field]);
    } else if (field === 'ativo') {
      if (typeof body[field] !== 'boolean') throw new Error('ativo deve ser booleano');
      data[field] = body[field];
    } else {
      data[field] = cleanText(body[field], field, TEXT_LIMITS[field], { required: field === 'nome' || field === 'tipo' });
      if (field === 'tipo' && data[field] && !/^[a-z0-9_-]+$/i.test(data[field])) {
        throw new Error('tipo deve conter apenas letras, números, hífen ou underline');
      }
    }
  }

  if (!partial && !data.nome) throw new Error('Nome do plano é obrigatório');
  return data;
}

async function auditPlanChange(userId, action, planId, details) {
  try {
    await supabaseAdmin.from('audit_logs').insert({
      user_id: userId || null,
      entity_type: 'planos',
      entity_id: planId,
      action,
      details,
      created_at: new Date().toISOString()
    });
  } catch (error) {
    safeError('admin_planos_audit_error', error, { action });
  }
}

async function handler(req, res) {
  const userId = req.user?.id;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });

  try {
    if (req.method === 'GET') {
      const { data, error } = await supabaseAdmin
        .from('planos')
        .select('*')
        .order('ordem', { ascending: true });
      if (error) throw error;
      return res.status(200).json({ planos: data || [] });
    }

    if (req.method === 'POST') {
      let planData;
      try {
        planData = validatePlanPayload(req.body || {});
      } catch (error) {
        return badRequest(res, error.message);
      }

      const payload = {
        tipo: planData.tipo || 'basico',
        nome: planData.nome,
        descricao: planData.descricao,
        preco_mensal: planData.preco_mensal ?? 0,
        preco_anual: planData.preco_anual ?? 0,
        preco_referencia_mensal: planData.preco_referencia_mensal,
        preco_referencia_anual: planData.preco_referencia_anual,
        selo_promocional: planData.selo_promocional,
        subtitulo_landing: planData.subtitulo_landing,
        descricao_landing: planData.descricao_landing,
        tag_destaque: planData.tag_destaque,
        texto_botao: planData.texto_botao || 'Assinar plano',
        funcionalidades: planData.funcionalidades ?? [],
        limite_clientes: planData.limite_clientes ?? 50,
        ordem: planData.ordem ?? 0,
        ativo: planData.ativo ?? true,
        criado_em: new Date().toISOString(),
        atualizado_em: new Date().toISOString()
      };

      const { data, error } = await supabaseAdmin
        .from('planos')
        .insert(payload)
        .select()
        .single();
      if (error) throw error;
      await auditPlanChange(userId, 'create', data.id, { fields: Object.keys(planData) });
      return res.status(201).json({ success: true, plano: data });
    }

    if (req.method === 'PATCH' || req.method === 'PUT') {
      const { id } = req.body || {};
      if (!id || typeof id !== 'string') return badRequest(res, 'ID do plano é obrigatório');

      let updates;
      try {
        updates = validatePlanPayload(req.body || {}, { partial: true });
      } catch (error) {
        return badRequest(res, error.message);
      }
      if (!Object.keys(updates).length) return badRequest(res, 'Nenhum campo permitido para atualizar');

      updates.atualizado_em = new Date().toISOString();
      const { data, error } = await supabaseAdmin
        .from('planos')
        .update(updates)
        .eq('id', id)
        .select()
        .single();
      if (error) throw error;
      await auditPlanChange(userId, 'update', id, { fields: Object.keys(updates).filter((key) => key !== 'atualizado_em') });
      return res.status(200).json({ success: true, plano: data });
    }

    if (req.method === 'DELETE') {
      const id = req.query.id || req.body?.id;
      if (!id) return badRequest(res, 'ID do plano é obrigatório');

      const { error } = await supabaseAdmin
        .from('planos')
        .delete()
        .eq('id', id);
      if (error) throw error;
      await auditPlanChange(userId, 'delete', id, {});
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (err) {
    logger('error', 'ADMIN_PLANOS_ERROR', { userId, httpStatus: 500, error: err.message });
    return res.status(500).json({ error: 'Erro ao gerenciar planos' });
  }
}

export default withAuth(handler, { requireMaster: true });
