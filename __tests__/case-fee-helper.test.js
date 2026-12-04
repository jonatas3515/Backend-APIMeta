import { parseCaseFee, serializeFeeIntoNotes } from '../lib/caseFeeHelper';

test('serializeFeeIntoNotes preserva metadados auditáveis de recebimento', () => {
  const original = 'Nota do cliente\n\n[HONORARIOS: {"fee_type":"percentual","fee_percentage":30,"fee_basis":"condenacao","fee_paid":true,"fee_paid_at":"2026-12-04T12:00:00.000Z","fee_received_by":"user-1","fee_receipt_idempotency_key":"fee-receipt:test","fee_receipt_note":"Pago"}]';
  const serialized = serializeFeeIntoNotes(original, {
    fee_type: 'percentual',
    fee_percentage: 20,
    fee_basis: 'condenacao',
    fee_paid: true,
    fee_notify_due: true
  });
  const parsed = parseCaseFee({ notes: serialized });

  expect(serialized).toContain('Nota do cliente');
  expect((serialized.match(/\[HONORARIOS:/g) || [])).toHaveLength(1);
  expect(parsed.fee_percentage).toBe(20);
  expect(parsed.fee_paid).toBe(true);
  expect(parsed.fee_paid_at).toBe('2026-12-04T12:00:00.000Z');
  expect(parsed.fee_received_by).toBe('user-1');
  expect(parsed.fee_receipt_idempotency_key).toBe('fee-receipt:test');
  expect(parsed.fee_receipt_note).toBe('Pago');
});
