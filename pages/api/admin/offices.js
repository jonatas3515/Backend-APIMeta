import { withAuth, supabaseAdmin } from '@/lib/auth';
import { DEFAULT_OFFICE_ID } from '@/lib/officeContext';
import logger from '@/lib/logger';
import { PLANS } from '@/lib/plans';

const VALID_PLANS = ['trial', 'pro', 'basico', 'profissional', 'enterprise'];

async function listOffices(res, userId) {
  const { data: offices, error } = await supabaseAdmin
    .from('offices')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;

  const { data: subs, error: subError } = await supabaseAdmin
    .from('subscriptions')
    .select('*')
    .order('created_at', { ascending: false });
  if (subError && !/subscriptions/i.test(subError.message || '')) throw subError;

  const subByOffice = {};
  for (const s of subs || []) {
    if (!subByOffice[s.office_id]) subByOffice[s.office_id] = s;
  }

  logger('info', 'ADMIN_OFFICES_LIST', { userId, httpStatus: 200, count: (offices || []).length });
  return res.status(200).json({
    offices: (offices || []).map((o) => ({ ...o, subscription: subByOffice[o.id] || null }))
  });
}

async function handler(req, res) {
  const userId = req.user?.id;

  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  try {
    if (req.method === 'GET') {
      return await listOffices(res, userId);
    }

    if (req.method === 'POST') {
      const { name, phone, cnpj, plan } = req.body || {};
      if (!name || !String(name).trim()) {
        return res.status(400).json({ error: 'Nome do escritório é obrigatório' });
      }

      const officePlan = plan && VALID_PLANS.includes(plan) ? plan : 'trial';
      const trialEnds = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

      const { data: office, error: createError } = await supabaseAdmin
        .from('offices')
        .insert({
          name: String(name).trim(),
          phone: phone ? String(phone).trim() : null,
          cnpj: cnpj ? String(cnpj).trim() : null,
          plan: officePlan,
          status: 'active',
          trial_ends_at: officePlan === 'trial' ? trialEnds : null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .select()
        .single();

      if (createError) throw createError;

      // Criar assinatura inicial
      await supabaseAdmin.from('subscriptions').insert({
        office_id: office.id,
        plan: officePlan,
        status: officePlan === 'trial' ? 'trialing' : 'active',
        current_period_end: officePlan === 'trial' ? trialEnds : null,
        created_at: new Date().toISOString()
      }).catch(() => null);

      logger('info', 'ADMIN_OFFICE_CREATED', { userId, officeId: office.id, httpStatus: 201 });
      return res.status(201).json({ success: true, office });
    }

    if (req.method === 'DELETE') {
      const officeId = req.query.id || req.body?.office_id;
      if (!officeId) {
        return res.status(400).json({ error: 'ID do escritório é obrigatório' });
      }

      // A matriz N&C nunca pode ser excluída pelo painel
      if (officeId === DEFAULT_OFFICE_ID) {
        return res.status(403).json({ error: 'O escritório matriz não pode ser excluído' });
      }

      const { error: delError } = await supabaseAdmin
        .from('offices')
        .delete()
        .eq('id', officeId);

      if (delError) throw delError;

      logger('info', 'ADMIN_OFFICE_DELETED', { userId, officeId, httpStatus: 200 });
      return res.status(200).json({ success: true });
    }

    if (req.method !== 'PATCH') {
      return res.status(405).json({ error: 'Método não permitido' });
    }

    const { office_id, action, plan, days, name, phone, cnpj, valor, metodo, meses, motivo } = req.body || {};
    if (!office_id || !action) {
      return res.status(400).json({ error: 'office_id e action são obrigatórios' });
    }

    // A matriz só aceita edição de dados cadastrais — suspender, bloquear, mudar
    // plano ou registrar pagamento nela quebraria o próprio escritório do dono.
    if (office_id === DEFAULT_OFFICE_ID && action !== 'edit') {
      return res.status(403).json({ error: 'Ação não permitida no escritório matriz' });
    }

    const updates = { updated_at: new Date().toISOString() };
    let syncSubscription = null;
    let trialAudit = null;

    if (action === 'activate' || action === 'unblock') {
      updates.status = 'active';
      syncSubscription = { status: 'active' };
    } else if (action === 'suspend' || action === 'block') {
      updates.status = 'blocked';
      syncSubscription = { status: 'cancelled' };
    } else if (action === 'set_plan') {
      if (!VALID_PLANS.includes(plan)) {
        return res.status(400).json({ error: `Plano inválido. Válidos: ${VALID_PLANS.join(', ')}` });
      }
      updates.plan = plan;
      syncSubscription = { plan, status: plan === 'trial' ? 'trialing' : 'active' };
    } else if (action === 'extend_trial' || action === 'grant_trial') {
      const addDays = Number.isFinite(Number(days))
        ? Math.min(Math.max(Math.floor(Number(days)), 1), 365)
        : 30;
      const { data: office, error: findError } = await supabaseAdmin
        .from('offices')
        .select('trial_ends_at, name, plan')
        .eq('id', office_id)
        .single();
      if (findError || !office) {
        return res.status(404).json({ error: 'Escritório não encontrado' });
      }
      // Nunca concede trial na matriz Neves & Costa
      if (office_id === DEFAULT_OFFICE_ID || office.name?.includes('Neves & Costa')) {
        return res.status(403).json({ error: 'Ação não permitida no escritório matriz' });
      }
      if (plan && !VALID_PLANS.includes(plan)) {
        return res.status(400).json({ error: `Plano inválido. Válidos: ${VALID_PLANS.join(', ')}` });
      }
      const base = action === 'grant_trial'
        ? new Date()
        : (office.trial_ends_at && new Date(office.trial_ends_at) > new Date() ? new Date(office.trial_ends_at) : new Date());
      updates.trial_ends_at = new Date(base.getTime() + addDays * 24 * 60 * 60 * 1000).toISOString();
      updates.status = 'trial';
      if (plan) updates.plan = plan;
      syncSubscription = {
        ...(plan ? { plan } : {}),
        status: 'trialing',
        current_period_end: updates.trial_ends_at
      };
      trialAudit = { days: addDays, plan: plan || office.plan, motivo: String(motivo || '').slice(0, 500) };
    } else if (action === 'add_payment') {
      const METODOS_PAGAMENTO = new Set(['pix', 'cartao', 'boleto', 'admin_isencao', 'outro']);
      const valorNum = Number(valor);
      const mesesNum = Number(meses);
      if (!Number.isFinite(valorNum) || valorNum <= 0 || valorNum > 999999) {
        return res.status(400).json({ error: 'Valor inválido' });
      }
      if (!Number.isInteger(mesesNum) || mesesNum < 1 || mesesNum > 36) {
        return res.status(400).json({ error: 'Meses deve ser inteiro entre 1 e 36' });
      }
      if (metodo && !METODOS_PAGAMENTO.has(metodo)) {
        return res.status(400).json({ error: 'Método inválido' });
      }
      const fim = new Date(Date.now() + mesesNum * 30 * 24 * 60 * 60 * 1000).toISOString();

      await supabaseAdmin.from('pagamentos').insert({
        escritorio_id: office_id,
        valor: valorNum * mesesNum,
        metodo: metodo || 'pix',
        status: 'aprovado',
        periodo_inicio: new Date().toISOString(),
        periodo_fim: fim,
        criado_em: new Date().toISOString(),
        aprovado_em: new Date().toISOString(),
        observacoes: `Pagamento registrado pelo Admin (${mesesNum} mês/meses)`
      });

      updates.status = 'active';
      syncSubscription = { status: 'active', current_period_end: fim };
    } else if (action === 'edit') {
      if (name && String(name).trim()) updates.name = String(name).trim();
      if (phone !== undefined) updates.phone = phone ? String(phone).trim() : null;
      if (cnpj !== undefined) updates.cnpj = cnpj ? String(cnpj).trim() : null;
    } else {
      return res.status(400).json({ error: `Ação inválida: ${action}` });
    }

    const { data: office, error: updateError } = await supabaseAdmin
      .from('offices')
      .update(updates)
      .eq('id', office_id)
      .select()
      .single();

    if (updateError) {
      logger('error', 'ADMIN_OFFICES_UPDATE_ERROR', { userId, httpStatus: 500 });
      return res.status(500).json({ error: 'Erro ao atualizar escritório' });
    }

    if (syncSubscription) {
      // Upsert seguro respeitando UNIQUE (office_id): atualiza a assinatura
      // existente ou insere caso o escritório ainda não tenha registro.
      const { data: existingSub } = await supabaseAdmin
        .from('subscriptions')
        .select('id')
        .eq('office_id', office_id)
        .maybeSingle();
      const syncError = existingSub
        ? (await supabaseAdmin
            .from('subscriptions')
            .update({ ...syncSubscription, updated_at: new Date().toISOString() })
            .eq('office_id', office_id)).error
        : (await supabaseAdmin
            .from('subscriptions')
            .insert({ office_id, ...syncSubscription, created_at: new Date().toISOString() })).error;
      if (syncError && !/subscriptions/i.test(syncError.message || '')) {
        logger('warn', 'ADMIN_SUB_SYNC_WARN', { userId });
      }
    }

    if (trialAudit) {
      try {
        await supabaseAdmin.from('audit_logs').insert({
          user_id: userId || null,
          entity_type: 'offices',
          entity_id: office_id,
          action: 'grant_trial',
          details: trialAudit,
          created_at: new Date().toISOString()
        });
      } catch (auditErr) {
        logger('warn', 'ADMIN_TRIAL_AUDIT_WARN', { userId });
      }
    }

    logger('info', 'ADMIN_OFFICES_PATCH', { userId, officeId: office_id, action, httpStatus: 200 });
    return res.status(200).json({ success: true, office });
  } catch (error) {
    logger('error', 'ADMIN_OFFICES_ERROR', { userId, httpStatus: 500 });
    return res.status(500).json({ error: 'Erro ao processar escritórios' });
  }
}

export default withAuth(handler, { requireMaster: true });
