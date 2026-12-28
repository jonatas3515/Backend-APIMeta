import { withAuth, supabaseAdmin } from '@/lib/auth';
import logger from '@/lib/logger';

async function handler(req, res) {
  const userId = req.user?.id;
  if (!supabaseAdmin) return res.status(500).json({ error: 'Supabase não configurado' });

  try {
    if (req.method === 'GET') {
      const { status } = req.query || {};
      let query = supabaseAdmin
        .from('pagamentos')
        .select('*')
        .order('criado_em', { ascending: false });

      if (status && status !== 'todos') {
        query = query.eq('status', status);
      }

      const { data: pags, error } = await query;
      if (error) throw error;

      const { data: offices } = await supabaseAdmin.from('offices').select('id, name');
      const officeMap = {};
      (offices || []).forEach((o) => { officeMap[o.id] = o.name; });

      const pagamentos = (pags || []).map((p) => ({
        ...p,
        escritorio_nome: officeMap[p.escritorio_id] || 'Escritório'
      }));

      return res.status(200).json({ pagamentos });
    }

    if (req.method === 'POST') {
      const { escritorio_id, valor, metodo, status, meses, observacoes } = req.body || {};

      const MATRIZ = '00000000-0000-0000-0000-000000000001';
      const METODOS = new Set(['pix', 'cartao', 'boleto', 'admin_isencao', 'outro']);
      const STATUS = new Set(['aprovado', 'pendente', 'recusado', 'cancelado']);

      const valorNum = Number(valor);
      const mesesNum = Number(meses);

      if (!escritorio_id || escritorio_id === MATRIZ) {
        return res.status(400).json({ error: 'Escritório inválido' });
      }
      if (!Number.isFinite(valorNum) || valorNum <= 0 || valorNum > 999999) {
        return res.status(400).json({ error: 'Valor inválido' });
      }
      if (!Number.isInteger(mesesNum) || mesesNum < 1 || mesesNum > 36) {
        return res.status(400).json({ error: 'Meses deve ser inteiro entre 1 e 36' });
      }
      if (metodo && !METODOS.has(metodo)) {
        return res.status(400).json({ error: 'Método inválido' });
      }
      if (status && !STATUS.has(status)) {
        return res.status(400).json({ error: 'Status inválido' });
      }

      const { data: office } = await supabaseAdmin
        .from('offices').select('id').eq('id', escritorio_id).maybeSingle();
      if (!office) return res.status(404).json({ error: 'Escritório não encontrado' });

      const fim = new Date(Date.now() + mesesNum * 30 * 24 * 60 * 60 * 1000).toISOString();
      const statusFinal = status || 'aprovado';

      const { data, error } = await supabaseAdmin
        .from('pagamentos')
        .insert({
          escritorio_id,
          valor: valorNum * mesesNum,
          metodo: metodo || 'pix',
          status: statusFinal,
          periodo_inicio: new Date().toISOString(),
          periodo_fim: fim,
          criado_em: new Date().toISOString(),
          aprovado_em: statusFinal === 'aprovado' ? new Date().toISOString() : null,
          observacoes: observacoes || `Pagamento manual registrado pelo Admin (${mesesNum} mês/meses)`
        })
        .select()
        .single();
      if (error) throw error;

      // Somente pagamento aprovado ativa o escritório (pendente/recusado não ativam)
      if (statusFinal === 'aprovado') {
        await supabaseAdmin.from('offices').update({
          status: 'active',
          updated_at: new Date().toISOString()
        }).eq('id', escritorio_id);
      }

      return res.status(201).json({ success: true, pagamento: data });
    }

    return res.status(405).json({ error: 'Método não permitido' });
  } catch (err) {
    logger('error', 'ADMIN_PAGAMENTOS_ERROR', { userId, httpStatus: 500, error: err.message });
    return res.status(500).json({ error: 'Erro ao gerenciar pagamentos' });
  }
}

export default withAuth(handler, { requireMaster: true });
