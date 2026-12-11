import { withAuth, supabaseAdmin } from '@/lib/auth';
import { DEFAULT_OFFICE_ID } from '@/lib/officeContext';
import { insertConfigurationAuditLog } from '@/lib/officeAdminConfig';
import logger from '@/lib/logger';
import { safeError } from '@/lib/safeLogger';

const TRIAL_STATUSES = new Set(['trial', 'trialing']);

function isMatrixOffice(officeId, office) {
  return officeId === DEFAULT_OFFICE_ID || office?.name?.includes('Neves & Costa');
}

async function handler(req, res) {
  const userId = req.user?.id;
  const officeId = req.user?.office_id;

  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const requestedOfficeId = req.body?.office_id || req.query?.office_id;
  if (requestedOfficeId && requestedOfficeId !== officeId) {
    return res.status(403).json({ error: 'Escritório inválido para esta migração' });
  }

  if (!officeId || req.user?.is_master || isMatrixOffice(officeId, req.user?.office)) {
    return res.status(403).json({ error: 'Migração disponível apenas para admin do próprio escritório em trial' });
  }

  try {
    const [officeResult, basicPlanResult, subscriptionResult] = await Promise.all([
      supabaseAdmin
        .from('offices')
        .select('id, name, plan, status, trial_ends_at')
        .eq('id', officeId)
        .maybeSingle(),
      supabaseAdmin
        .from('planos')
        .select('tipo, preco_mensal, preco_anual, ativo')
        .eq('tipo', 'basico')
        .eq('ativo', true)
        .maybeSingle(),
      supabaseAdmin
        .from('subscriptions')
        .select('id, plan, status, current_period_start, current_period_end, billing_cycle')
        .eq('office_id', officeId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
    ]);

    if (officeResult.error) throw officeResult.error;
    if (basicPlanResult.error) throw basicPlanResult.error;
    if (subscriptionResult.error) throw subscriptionResult.error;

    const office = officeResult.data;
    const basicPlan = basicPlanResult.data;
    const latestSubscription = subscriptionResult.data;

    if (!office || isMatrixOffice(officeId, office)) {
      return res.status(403).json({ error: 'Escritório não elegível para migração' });
    }

    const isTrialOffice =
      office.plan === 'trial' ||
      TRIAL_STATUSES.has(office.status) ||
      latestSubscription?.status === 'trialing';

    if (!isTrialOffice) {
      return res.status(409).json({ error: 'Somente escritórios em trial podem migrar para o Básico gratuito' });
    }

    const basicIsFree = Number(basicPlan?.preco_mensal) === 0 && Number(basicPlan?.preco_anual) === 0;
    if (!basicPlan || !basicIsFree) {
      return res.status(409).json({ error: 'O plano Básico não está configurado como gratuito' });
    }

    const now = new Date().toISOString();
    const subscriptionPayload = {
      office_id: officeId,
      plan: 'basico',
      status: 'active',
      current_period_start: now,
      current_period_end: null,
      billing_cycle: 'monthly'
    };
    const SUBSCRIPTION_SELECT = 'id, office_id, plan, status, current_period_start, current_period_end, billing_cycle';

    // subscriptions possui UNIQUE (office_id): atualiza a linha existente
    // ou insere quando ainda nao ha nenhuma, com rollback seguro abaixo.
    let subscription;
    let previousSubscription = null;
    if (latestSubscription?.id) {
      previousSubscription = {
        plan: latestSubscription.plan,
        status: latestSubscription.status,
        current_period_start: latestSubscription.current_period_start || null,
        current_period_end: latestSubscription.current_period_end || null,
        billing_cycle: latestSubscription.billing_cycle || null
      };
      const { data, error } = await supabaseAdmin
        .from('subscriptions')
        .update(subscriptionPayload)
        .eq('id', latestSubscription.id)
        .select(SUBSCRIPTION_SELECT)
        .single();
      if (error) throw error;
      subscription = data;
    } else {
      const { data, error } = await supabaseAdmin
        .from('subscriptions')
        .insert(subscriptionPayload)
        .select(SUBSCRIPTION_SELECT)
        .single();
      if (error) throw error;
      subscription = data;
    }

    const { data: updatedOffice, error: officeError } = await supabaseAdmin
      .from('offices')
      .update({
        plan: 'basico',
        status: 'active',
        trial_ends_at: null
      })
      .eq('id', officeId)
      .select('id, name, plan, status, trial_ends_at')
      .single();

    if (officeError) {
      if (previousSubscription) {
        await supabaseAdmin
          .from('subscriptions')
          .update(previousSubscription)
          .eq('id', subscription.id);
      } else {
        await supabaseAdmin.from('subscriptions').delete().eq('id', subscription.id);
      }
      throw officeError;
    }

    await insertConfigurationAuditLog(supabaseAdmin, {
      user: req.user,
      entityType: 'offices',
      entityId: officeId,
      action: 'migrate_trial_to_basic_beta',
      details: {
        from: {
          plan: office.plan,
          status: office.status,
          trial_ends_at: office.trial_ends_at,
          subscription_status: latestSubscription?.status || null
        },
        to: {
          plan: 'basico',
          status: 'active',
          trial_ends_at: null,
          subscription_id: subscription.id
        }
      }
    });

    logger('info', 'SUBSCRIPTION_BASIC_MIGRATION_SUCCESS', { userId, officeId, httpStatus: 200 });
    return res.status(200).json({
      success: true,
      message: 'Escritório migrado para o Básico gratuito.',
      office: updatedOffice,
      subscription
    });
  } catch (error) {
    safeError('subscription_basic_migration_error', error, { userId, officeId });
    logger('error', 'SUBSCRIPTION_BASIC_MIGRATION_ERROR', { userId, officeId, httpStatus: 500 });
    return res.status(500).json({ error: 'Erro ao migrar para o Básico gratuito' });
  }
}

export default withAuth(handler, { allowedRoles: ['admin'] });
