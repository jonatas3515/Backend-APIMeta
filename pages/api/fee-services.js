import { createClient } from '@supabase/supabase-js';
import { withAuth, requireRole, getTenantOfficeId } from '@/lib/auth';
import { normalizeLegalArea, normalizeText } from '@/lib/feeSuggestion';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

const supabaseAdmin = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

async function handler(req, res) {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  try {
    const { method } = req;
    const { id, legal_area, case_type, active } = req.query;
    const officeId = getTenantOfficeId(req);

    if (method === 'GET') {
      let query = supabaseAdmin.from('fee_service_catalog').select('*').eq('office_id', officeId);
      if (id) query = query.eq('id', id).single();
      if (case_type) query = query.ilike('case_type', `%${case_type}%`);
      if (active === 'true') query = query.eq('is_active', true);

      const { data, error } = await query.order('name', { ascending: true });
      if (error) throw error;
      let rows = data || [];
      if (legal_area) {
        const areaKey = normalizeLegalArea(legal_area);
        const norm = normalizeText(legal_area);
        rows = areaKey
          ? rows.filter((r) => normalizeLegalArea(r.legal_area) === areaKey)
          : rows.filter((r) => normalizeText(r.legal_area).includes(norm));
      }
      return res.status(200).json(rows);
    }

    if (method === 'POST') {
      requireRole(req.user, ['admin']);
      const body = {
        ...req.body,
        office_id: officeId,
        created_by: req.user.id,
        is_active: req.body.is_active !== undefined ? req.body.is_active : true,
      };
      const { data, error } = await supabaseAdmin
        .from('fee_service_catalog')
        .insert(body)
        .select()
        .single();
      if (error) throw error;

      await logAudit(req.user.id, 'fee_service_catalog', data.id, 'create', null, data);
      return res.status(201).json(data);
    }

    if (method === 'PATCH') {
      requireRole(req.user, ['admin']);
      if (!id) return res.status(400).json({ error: 'ID obrigatório' });
      const { data: old } = await supabaseAdmin.from('fee_service_catalog').select('*').eq('id', id).eq('office_id', officeId).single();
      const { data, error } = await supabaseAdmin
        .from('fee_service_catalog')
        .update(req.body)
        .eq('id', id)
        .eq('office_id', officeId)
        .select()
        .single();
      if (error) throw error;

      await logAudit(req.user.id, 'fee_service_catalog', id, 'update', old, data);
      return res.status(200).json(data);
    }

    if (method === 'DELETE') {
      requireRole(req.user, ['admin']);
      if (!id) return res.status(400).json({ error: 'ID obrigatório' });
      const { data: old } = await supabaseAdmin.from('fee_service_catalog').select('*').eq('id', id).eq('office_id', officeId).single();
      const { error } = await supabaseAdmin.from('fee_service_catalog').delete().eq('id', id).eq('office_id', officeId);
      if (error) throw error;

      await logAudit(req.user.id, 'fee_service_catalog', id, 'delete', old, null);
      return res.status(204).end();
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (error) {
    console.error('[FEE-SERVICES] Erro:', error);
    return res.status(500).json({ error: error.message || 'Erro interno' });
  }
}

async function logAudit(userId, entityType, entityId, action, oldValue, newValue) {
  await supabaseAdmin.from('audit_logs').insert({
    user_id: userId,
    entity_type: entityType,
    entity_id: entityId,
    action,
    old_value: oldValue ? JSON.stringify(oldValue) : null,
    new_value: newValue ? JSON.stringify(newValue) : null,
    created_at: new Date().toISOString()
  });
}

export default withAuth(handler, { minRole: 'estagiario' });
