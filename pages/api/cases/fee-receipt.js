import { createClient } from '@supabase/supabase-js';
import { withAuth } from '@/lib/auth';
import { verifyCaseAccess } from '@/lib/caseAuth';
import { clearCacheByPrefix } from '@/lib/cache';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const supabase = url && key ? createClient(url, key) : null;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IDEMPOTENCY_RE = /^[A-Za-z0-9:_-]{8,100}$/;

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  if (!supabase) return res.status(500).json({ error: 'Supabase não configurado' });
  if (req.user?.role !== 'admin' && req.user?.role !== 'advogado' && !req.user?.is_master) {
    return res.status(403).json({ error: 'Sem permissão para registrar recebimento' });
  }

  const {
    case_id,
    expected_notes = null,
    expected_updated_at = null,
    idempotency_key,
    receipt_note = null,
    receipt_scope = 'contractual_full',
    installment_number = null
  } = req.body || {};

  if (!UUID_RE.test(String(case_id || '')) ||
      (expected_notes !== null && typeof expected_notes !== 'string') ||
      (expected_updated_at !== null && (typeof expected_updated_at !== 'string' || !Number.isFinite(Date.parse(expected_updated_at)))) ||
      !IDEMPOTENCY_RE.test(String(idempotency_key || '')) ||
      (receipt_note !== null && typeof receipt_note !== 'string') ||
      (typeof receipt_note === 'string' && receipt_note.length > 1000) ||
      !['contractual_full', 'contractual_installment', 'succumbency'].includes(receipt_scope) ||
      (receipt_scope === 'contractual_installment' && (!Number.isInteger(Number(installment_number)) || Number(installment_number) < 1 || Number(installment_number) > 60)) ||
      (receipt_scope !== 'contractual_installment' && installment_number != null)) {
    return res.status(400).json({ error: 'Dados de recebimento incompletos ou inválidos' });
  }

  const access = await verifyCaseAccess({ supabase, caseId: case_id, user: req.user });
  if (!access.allowed) {
    return res.status(403).json({ error: 'Sem permissão neste escritório' });
  }

  const rpcBaseParams = {
    p_case_id: case_id,
    p_actor_id: req.user.id,
    p_expected_notes: expected_notes,
    p_expected_updated_at: expected_updated_at,
    p_idempotency_key: idempotency_key,
    p_receipt_note: receipt_note?.trim().replace(/[\[\]]/g, '') || null
  };
  const rpcName = receipt_scope === 'contractual_installment'
    ? 'mark_case_fee_installment_received'
    : receipt_scope === 'succumbency'
      ? 'mark_case_succumbency_fee_received'
      : 'mark_case_fee_received';
  const rpcParams = receipt_scope === 'contractual_installment'
    ? { ...rpcBaseParams, p_installment_number: Number(installment_number) }
    : rpcBaseParams;
  const { data, error } = await supabase.rpc(rpcName, rpcParams);

  if (error) {
    if (error.code === '42501') return res.status(403).json({ error: 'Sem permissão neste escritório' });
    if (error.code === '40001') {
      return res.status(409).json({ error: 'O caso mudou durante a revisão. Recarregue antes de registrar o recebimento.' });
    }
    if (error.code === '23514') return res.status(422).json({ error: error.message });
    console.error('[CASES] Falha na transação de recebimento:', error.code);
    return res.status(500).json({ error: 'Não foi possível registrar o recebimento; nenhuma alteração foi confirmada.' });
  }

  const confirmed = data && data.id === case_id && (
    receipt_scope === 'contractual_installment'
      ? data.installment_paid === true
      : receipt_scope === 'succumbency'
        ? data.succumbency_paid === true
        : data.fee_paid === true
  );
  if (!confirmed) {
    return res.status(500).json({ error: 'O recebimento não foi confirmado pelo banco.' });
  }

  clearCacheByPrefix('cases:');
  return res.status(200).json(data);
}

export default withAuth(handler, { minRole: 'estagiario' });
