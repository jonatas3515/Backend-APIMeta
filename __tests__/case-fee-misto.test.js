import { calculateFeeAmount, parseCaseFee, serializeFeeIntoNotes, preserveCaseFeeReceiptMetadata } from '../lib/caseFeeHelper';

describe('calculateFeeAmount — modalidade fixo', () => {
  test('retorna exatamente o valor fixo contratado', () => {
    expect(calculateFeeAmount({ fee_type: 'fixo', fee_fixed_value: 3000, fee_percentage: 30, awarded_value: 10000 })).toBe(3000);
  });

  test('fixo sem valor retorna 0', () => {
    expect(calculateFeeAmount({ fee_type: 'fixo', fee_fixed_value: null })).toBe(0);
  });
});

describe('calculateFeeAmount — modalidade misto (fixo + percentual)', () => {
  test('soma fixo + percentual sobre condenação', () => {
    // R$ 3.000 fixo + 20% sobre R$ 10.000 = R$ 5.000
    expect(calculateFeeAmount({
      fee_type: 'misto', fee_fixed_value: 3000, fee_percentage: 20,
      fee_basis: 'condenacao', awarded_value: 10000
    })).toBe(5000);
  });

  test('soma fixo + percentual sobre o valor da causa quando basis=causa', () => {
    // R$ 3.000 fixo + 30% sobre causa de R$ 20.000 = R$ 9.000
    expect(calculateFeeAmount({
      fee_type: 'misto', fee_fixed_value: 3000, fee_percentage: 30,
      fee_basis: 'causa', case_value: 20000
    })).toBe(9000);
  });

  test('usa causa como fallback quando condenação ainda não fixada', () => {
    // Sem condenação: estima sobre causa — R$ 3.000 + 20% de R$ 5.000 = R$ 4.000
    expect(calculateFeeAmount({
      fee_type: 'misto', fee_fixed_value: 3000, fee_percentage: 20,
      fee_basis: 'condenacao', awarded_value: null, case_value: 5000
    })).toBe(4000);
  });

  test('misto sem fixo reduz ao percentual puro', () => {
    expect(calculateFeeAmount({
      fee_type: 'misto', fee_fixed_value: null, fee_percentage: 30,
      fee_basis: 'condenacao', awarded_value: 10000
    })).toBe(3000);
  });
});

describe('serializeFeeIntoNotes — persistência misto/fixo', () => {
  test('round-trip misto: parseCaseFee lê tipo, fixo, % e total calculado', () => {
    const serialized = serializeFeeIntoNotes('Nota livre do caso', {
      fee_type: 'misto',
      fee_percentage: 20,
      fee_basis: 'condenacao',
      fee_fixed_value: 3000,
      awarded_value: 10000,
      fee_paid: false
    });
    const parsed = parseCaseFee({ notes: serialized });

    expect(serialized).toContain('Nota livre do caso');
    expect((serialized.match(/\[HONORARIOS:/g) || [])).toHaveLength(1);
    expect(parsed.fee_type).toBe('misto');
    expect(parsed.fee_fixed_value).toBe(3000);
    expect(parsed.fee_percentage).toBe(20);
    // 3000 + 20% * 10000
    expect(parsed.fee_final_value).toBe(5000);
  });

  test('round-trip fixo: fee_final_value = fee_fixed_value', () => {
    const serialized = serializeFeeIntoNotes('', {
      fee_type: 'fixo',
      fee_fixed_value: 4500,
      fee_paid: false
    });
    const parsed = parseCaseFee({ notes: serialized });
    expect(parsed.fee_type).toBe('fixo');
    expect(parsed.fee_fixed_value).toBe(4500);
    expect(parsed.fee_final_value).toBe(4500);
  });

  test('troca percentual → misto preserva metadados de recebimento', () => {
    const original = 'Histórico\n\n[HONORARIOS: {"fee_type":"percentual","fee_percentage":30,"fee_basis":"condenacao","fee_paid":true,"fee_paid_at":"2026-12-04T12:00:00.000Z","fee_received_by":"user-1","fee_receipt_idempotency_key":"fee-receipt:abc","fee_receipt_note":"Pago integral"}]';
    const prev = parseCaseFee({ notes: original });
    const serialized = serializeFeeIntoNotes(original, {
      ...prev,
      fee_type: 'misto',
      fee_fixed_value: 3000,
      fee_percentage: 20,
      awarded_value: 10000
    });
    const after = preserveCaseFeeReceiptMetadata(original, serialized);
    const parsed = parseCaseFee({ notes: after });

    expect(parsed.fee_type).toBe('misto');
    expect(parsed.fee_paid).toBe(true);
    expect(parsed.fee_paid_at).toBe('2026-12-04T12:00:00.000Z');
    expect(parsed.fee_received_by).toBe('user-1');
    expect(parsed.fee_receipt_idempotency_key).toBe('fee-receipt:abc');
    expect(parsed.fee_receipt_note).toBe('Pago integral');
  });

  test('preserveCaseFeeReceiptMetadata re-injeta chaves de recibo removidas', () => {
    const original = 'x\n\n[HONORARIOS: {"fee_type":"fixo","fee_paid":true,"fee_paid_at":"2026-01-01T00:00:00.000Z","fee_received_by":"u1","fee_receipt_idempotency_key":"k1","fee_receipt_note":"ok"}]';
    const tampered = 'x\n\n[HONORARIOS: {"fee_type":"fixo","fee_paid":false}]';
    const restored = preserveCaseFeeReceiptMetadata(original, tampered);
    const parsed = parseCaseFee({ notes: restored });

    expect(parsed.fee_paid).toBe(true);
    expect(parsed.fee_paid_at).toBe('2026-01-01T00:00:00.000Z');
    expect(parsed.fee_receipt_idempotency_key).toBe('k1');
  });
});
