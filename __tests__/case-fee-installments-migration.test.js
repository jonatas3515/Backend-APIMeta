import fs from 'fs';
import { getCaseFeeInstallments, mergeFeeManagementConfig, preserveCaseFeeReceiptMetadata } from '../lib/caseFeeHelper';


test('migration 095 cria coluna protegida, RPCs auditáveis e acesso restrito ao service role', () => {
  const sql = fs.readFileSync('supabase/migrations/095_case_fee_installments_and_succumbency.sql', 'utf8');
  expect(sql).toContain('ADD COLUMN IF NOT EXISTS fee_management jsonb');
  expect(sql).toContain('trg_cases_guard_fee_management_receipts');
  expect(sql).toContain('mark_case_fee_installment_received');
  expect(sql).toContain('mark_case_succumbency_fee_received');
  expect(sql).toContain('FOR UPDATE');
  expect(sql).toContain('case_fee_installment_received');
  expect(sql).toContain('case_succumbency_fee_received');
  expect(sql).toContain('TO service_role');
  expect(sql).not.toContain('GRANT EXECUTE ON FUNCTION public.mark_case_fee_installment_received(\n  uuid, uuid, text, timestamptz, text, text, integer\n) TO authenticated');
});

test('migration 096 permite configurar sucumbência não paga sem liberar metadados de recebimento', () => {
  const sql = fs.readFileSync('supabase/migrations/096_fix_fee_management_guard_unpaid_defaults.sql', 'utf8');
  expect(sql).toContain("v_key = 'paid'");
  expect(sql).toContain('jsonb_extract_path_text(OLD.fee_management');
  expect(sql).toContain('23514');
});

test('migration 097 não quita contrato automaticamente quando a entrada ainda está em aberto', () => {
  const sql = fs.readFileSync('supabase/migrations/097_installment_entry_fully_paid_guard.sql', 'utf8');
  expect(sql).toContain('v_entry_paid');
  expect(sql).toContain('v_fully_paid := v_all_paid AND v_entry_paid');
  expect(sql).toContain('IF v_fully_paid THEN');
});

test('extrator grava sucumbência em fee_management e serializa apenas o contratual opt-in em notes', () => {
  const source = fs.readFileSync('components/CaseDecisionExtractorModal.js', 'utf8');
  expect(source).toContain('buildSuccumbencyFeeManagement');
  expect(source).toContain("source: 'ai_extract'");
  // Sucumbência nunca vai para a tag [HONORARIOS:] — ela vive em fee_management.
  // Toda chamada a serializeFeeIntoNotes deve estar dentro de um bloco opt-in applyContractualFee.
  const lines = source.split('\n');
  const optInLines = lines
    .map((line, idx) => (line.includes('if (applyContractualFee)') ? idx : -1))
    .filter((idx) => idx >= 0);
  expect(optInLines.length).toBeGreaterThanOrEqual(2); // caso novo + caso existente
  lines.forEach((line, idx) => {
    if (!line.includes('serializeFeeIntoNotes(')) return;
    const nearestOptIn = Math.max(...optInLines.filter((open) => open < idx));
    expect(nearestOptIn).toBeGreaterThanOrEqual(0);
    expect(idx - nearestOptIn).toBeLessThan(60);
  });
  // fee_management mescla preservando recebimentos, nunca recria do zero
  expect(source).toContain('mergeFeeManagementConfig');
});

test('merge de fee_management preserva recebimentos e permite apenas configuração de sucumbência', () => {
  const existing = {
    version: 1,
    contractual_configured: true,
    installment_receipts: {
      '1': { paid: true, amount: 500, paid_at: '2026-01-01T12:00:00.000Z', received_by: 'user-1' }
    },
    succumbency: { percentage: 20, value: 2000, paid: true, paid_amount: 2000, received_by: 'user-1' }
  };
  const merged = mergeFeeManagementConfig(existing, {
    version: 1,
    contractual_configured: false,
    installment_receipts: {},
    succumbency: { percentage: 25, value: 2500, paid: false, paid_amount: null, received_by: null }
  });
  expect(merged.error).toBeUndefined();
  expect(merged.value.contractual_configured).toBe(false);
  expect(merged.value.installment_receipts['1'].paid).toBe(true);
  expect(merged.value.succumbency.percentage).toBe(25);
  expect(merged.value.succumbency.value).toBe(2500);
  expect(merged.value.succumbency.paid).toBe(true);
  expect(merged.value.succumbency.paid_amount).toBe(2000);
});

test('divisão de parcelas preserva centavos no total e usa vencimentos mensais consistentes', () => {
  const installments = getCaseFeeInstallments({
    notes: '[HONORARIOS: {"fee_type":"fixo","fee_fixed_value":1000.01,"fee_final_value":1000.01,"fee_paid":false,"fee_is_installment":true,"fee_installments_count":3,"fee_due_date":"2026-01-31"}]'
  });
  expect(installments.map((i) => i.amount)).toEqual([333.33, 333.33, 333.35]);
  expect(installments.map((i) => i.due_date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  expect(installments.reduce((sum, i) => sum + i.amount, 0)).toBeCloseTo(1000.01, 2);
});

test('merge de fee_management não sintetiza chaves de recebimento ausentes (edição de caso encerrado)', () => {
  // Cenário do 500 em produção: caso encerrado com fee_management = {} e recibo
  // apenas em notes. A normalização criava installment_receipts:{} e um objeto
  // succumbency novo, o que disparava o trigger de recebimentos (IS DISTINCT FROM).
  const merged = mergeFeeManagementConfig({}, { version: 1, contractual_configured: true });
  expect(merged.error).toBeUndefined();
  expect(merged.value.contractual_configured).toBe(true);
  expect(Object.prototype.hasOwnProperty.call(merged.value, 'installment_receipts')).toBe(false);
  expect(Object.prototype.hasOwnProperty.call(merged.value, 'succumbency')).toBe(false);
});

test('merge de fee_management mantém recebimentos existentes verbatim', () => {
  const existing = {
    version: 1,
    installment_receipts: { '1': { paid: true, amount: 500, paid_at: '2026-01-01T00:00:00.000Z' } },
    succumbency: { paid: true, paid_amount: 200, paid_at: '2026-01-02T00:00:00.000Z' }
  };
  const merged = mergeFeeManagementConfig(existing, { version: 1, contractual_configured: false });
  expect(merged.error).toBeUndefined();
  expect(merged.value.installment_receipts).toEqual(existing.installment_receipts);
  expect(merged.value.succumbency.paid).toBe(true);
  expect(merged.value.succumbency.paid_amount).toBe(200);
});

test('edição de notes preserva metadados de recebimento do caso pago', () => {
  const existingNotes = 'Observações antigas.\n\n[HONORARIOS: {"fee_type":"percentual","fee_percentage":30,"fee_paid":true,"fee_paid_at":"2026-01-02T10:00:00.000Z","fee_received_by":"user-1","fee_receipt_idempotency_key":"key-1","fee_receipt_note":"pix"}]';
  // O cliente re-serializa a tag sem as chaves de recibo (ou com fee_paid revertido)
  const incoming = 'Observações antigas.\n\n[HONORARIOS: {"fee_type":"percentual","fee_percentage":30,"fee_paid":false}]';
  const result = preserveCaseFeeReceiptMetadata(existingNotes, incoming);
  const tag = JSON.parse(result.match(/\[HONORARIOS:\s*({.*?})\]/s)[1]);
  expect(tag.fee_paid).toBe(true);
  expect(tag.fee_paid_at).toBe('2026-01-02T10:00:00.000Z');
  expect(tag.fee_received_by).toBe('user-1');
  expect(tag.fee_receipt_idempotency_key).toBe('key-1');
  expect(tag.fee_receipt_note).toBe('pix');
});

test('edição que remove a tag de honorários mantém os metadados de recebimento', () => {
  const existingNotes = '[HONORARIOS: {"fee_type":"fixo","fee_paid":true,"fee_paid_at":"2026-01-02T10:00:00.000Z","fee_received_by":"user-1","fee_receipt_idempotency_key":"key-1"}]';
  const result = preserveCaseFeeReceiptMetadata(existingNotes, 'nota sem honorarios');
  const tag = JSON.parse(result.match(/\[HONORARIOS:\s*({.*?})\]/s)[1]);
  expect(tag.fee_paid).toBe(true);
  expect(tag.fee_receipt_idempotency_key).toBe('key-1');
  expect(Object.prototype.hasOwnProperty.call(tag, 'fee_type')).toBe(false);
});

test('edição de notes sem metadados de recebimento passa intacta', () => {
  expect(preserveCaseFeeReceiptMetadata('nota antiga', 'nova nota')).toBe('nova nota');
  expect(preserveCaseFeeReceiptMetadata('[HONORARIOS: {"fee_paid":false,"fee_percentage":30}]', 'abc')).toBe('abc');
  expect(preserveCaseFeeReceiptMetadata(null, 'abc')).toBe('abc');
});
