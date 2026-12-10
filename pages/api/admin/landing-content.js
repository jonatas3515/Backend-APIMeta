import { withAuth, supabaseAdmin } from '@/lib/auth';
import { DEFAULT_LANDING_CONTENT, PLANOS_PADRAO } from '@/lib/legalContent';
import { safeError } from '@/lib/safeLogger';

const PUBLIC_PLAN_FIELDS = 'tipo,nome,preco_mensal,preco_anual,preco_referencia_mensal,preco_referencia_anual,selo_promocional,subtitulo_landing,descricao_landing,tag_destaque,texto_botao,funcionalidades,ordem';

function toLandingPlan(plano) {
  return {
    id: plano.id,
    tipo: plano.tipo,
    nome: plano.nome,
    descricao: plano.descricao,
    precoMensal: Number(plano.preco_mensal) || 0,
    precoAnual: Number(plano.preco_anual) || 0,
    precoReferenciaMensal: plano.preco_referencia_mensal === null || plano.preco_referencia_mensal === undefined ? null : Number(plano.preco_referencia_mensal),
    precoReferenciaAnual: plano.preco_referencia_anual === null || plano.preco_referencia_anual === undefined ? null : Number(plano.preco_referencia_anual),
    seloPromocional: plano.selo_promocional || '',
    subtituloLanding: plano.subtitulo_landing || '',
    descricaoLanding: plano.descricao_landing || '',
    tagDestaque: plano.tag_destaque || '',
    textoBotao: plano.texto_botao || 'Assinar plano',
    funcionalidades: Array.isArray(plano.funcionalidades) ? plano.funcionalidades : [],
    ordem: plano.ordem ?? 0
  };
}

async function getPublicPlans() {
  const { data, error } = await supabaseAdmin
    .from('planos')
    .select(PUBLIC_PLAN_FIELDS)
    .eq('ativo', true)
    .order('ordem', { ascending: true });
  if (error) throw error;
  return (data || []).map(toLandingPlan);
}

async function handler(req, res) {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  try {
    if (req.method === 'GET') {
      const { data, error } = await supabaseAdmin
        .from('site_content')
        .select('*')
        .eq('key', 'landing_page')
        .maybeSingle();

      if (error) {
        safeError('landing_content_get_error', error);
      }

      let planos = PLANOS_PADRAO;
      try {
        planos = await getPublicPlans();
      } catch (plansError) {
        safeError('landing_plans_fallback_error', plansError);
      }

      const { planos: _storedPlanos, ...storedContent } = data?.data || {};
      const merged = { ...DEFAULT_LANDING_CONTENT, ...storedContent, planos };
      return res.status(200).json({ success: true, content: merged });
    }

    if (req.method === 'POST' || req.method === 'PUT') {
      const { planos: _ignoredPlanos, ...payload } = req.body || {};
      const { data, error } = await supabaseAdmin
        .from('site_content')
        .upsert(
          {
            key: 'landing_page',
            data: payload,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'key' }
        )
        .select()
        .single();

      if (error) throw error;
      return res.status(200).json({ success: true, content: data.data });
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (err) {
    safeError('landing_content_handler_error', err);
    return res.status(500).json({ error: 'Erro interno ao processar conteúdo da landing' });
  }
}

export default async function route(req, res) {
  if (req.method === 'GET') {
    return handler(req, res);
  }
  return withAuth(handler, { requireMaster: true })(req, res);
}
