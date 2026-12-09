import {
  buildSuccumbencyFeeManagement,
  serializeAwardedValueIntoNotes,
  getCaseFeeFinancials,
  getCaseFeeInstallments,
  parseCaseFee,
  serializeFeeIntoNotes
} from '../lib/caseFeeHelper';

function legacyInstallmentCase(overrides = {}) {
  const notes = serializeFeeIntoNotes('Notas do caso', {
    fee_type: 'fixo',
    fee_fixed_value: 3000,
    fee_final_value: 3000,
    fee_paid: false,
    fee_is_installment: true,
    fee_installments_count: 2,
    fee_due_date: '2026-01-10',
    fee_notify_due: true
  });
  return { id: 'case-1', notes, case_value: 10000, ...overrides };
}

test('caso legado parcelado sem fee_management deriva parcelas mensais sem gravar nada retroativamente', () => {
  const caseItem = legacyInstallmentCase();
  const installments = getCaseFeeInstallments(caseItem);

  expect(installments).toHaveLength(2);
  expect(installments[0]).toMatchObject({ number: 1, amount: 1500, due_date: '2026-01-10', paid: false });
  expect(installments[1]).toMatchObject({ number: 2, amount: 1500, due_date: '2026-02-10', paid: false });

  const financials = getCaseFeeFinancials(caseItem);
  expect(financials.contractual.total).toBe(3000);
  expect(financials.contractual.received).toBe(0);
  expect(financials.contractual.open).toBe(3000);
  expect(financials.contractual.next_due_date).toBe('2026-01-10');
  expect(financials.contractual.fully_paid).toBe(false);
});

test('recebimento da primeira parcela mantém saldo parcial e próximo vencimento na segunda', () => {
  const caseItem = legacyInstallmentCase({
    fee_management: {
      version: 1,
      installment_receipts: {
        '1': {
          paid: true,
          amount: 1500,
          paid_at: '2026-01-11T12:00:00.000Z',
          received_by: 'user-1',
          receipt_note: 'pix',
          receipt_idempotency_key: 'fee-receipt:test-1'
        }
      }
    }
  });
  const installments = getCaseFeeInstallments(caseItem);
  expect(installments[0].paid).toBe(true);
  expect(installments[0].payment_date).toBe('2026-01-11');
  expect(installments[1].paid).toBe(false);

  const financials = getCaseFeeFinancials(caseItem);
  expect(financials.contractual.received).toBe(1500);
  expect(financials.contractual.open).toBe(1500);
  expect(financials.contractual.next_due_date).toBe('2026-02-10');
  expect(financials.contractual.paid_installments_count).toBe(1);
  expect(financials.contractual.fully_paid).toBe(false);
});

test('honorários contratuais só ficam integralmente quitados quando todas as parcelas estão pagas', () => {
  const receipt = (n, day) => ({
    paid: true,
    amount: 1500,
    paid_at: `2026-0${day}-10T12:00:00.000Z`,
    received_by: 'user-1',
    receipt_idempotency_key: `fee-receipt:test-${n}`
  });
  const caseItem = legacyInstallmentCase({
    fee_management: {
      version: 1,
      installment_receipts: { '1': receipt(1, 1), '2': receipt(2, 2) }
    }
  });

  const financials = getCaseFeeFinancials(caseItem);
  expect(financials.contractual.received).toBe(3000);
  expect(financials.contractual.open).toBe(0);
  expect(financials.contractual.paid_installments_count).toBe(2);
  expect(financials.contractual.fully_paid).toBe(true);
});

test('registro legado sem campos novos preserva leitura antiga de entrada e quitação global', () => {
  const notes = serializeFeeIntoNotes('Legado', {
    fee_type: 'fixo',
    fee_fixed_value: 2000,
    fee_final_value: 2000,
    fee_paid: false,
    fee_has_entry: true,
    fee_entry_value: 500,
    fee_entry_paid: true
  });
  const financials = getCaseFeeFinancials({ notes, case_value: 5000 });
  expect(financials.contractual.total).toBe(2000);
  expect(financials.contractual.received).toBe(500);
  expect(financials.contractual.open).toBe(1500);

  const paidNotes = notes.replace('"fee_paid":false', '"fee_paid":true');
  const paidFinancials = getCaseFeeFinancials({ notes: paidNotes, case_value: 5000 });
  expect(paidFinancials.contractual.received).toBe(2000);
  expect(paidFinancials.contractual.open).toBe(0);
  expect(paidFinancials.contractual.fully_paid).toBe(true);
});

test('valor da condenação pode ser atualizado sem alterar percentual nem tipo contratual', () => {
  const original = serializeFeeIntoNotes('Contrato manual', {
    fee_type: 'fixo',
    fee_fixed_value: 5000,
    fee_final_value: 5000,
    fee_paid: false
  });
  const updated = serializeAwardedValueIntoNotes(original, 10000);
  const parsed = parseCaseFee({ notes: updated });
  expect(parsed.fee_type).toBe('fixo');
  expect(parsed.fee_fixed_value).toBe(5000);
  expect(parsed.fee_final_value).toBe(5000);
  expect(parsed.awarded_value).toBe(10000);
  expect(serializeAwardedValueIntoNotes('sem tag', 10000)).toBe('sem tag');
});


test('sucumbência usa a base própria extraída e calcula valor mesmo sem contrato legado', () => {
  const management = buildSuccumbencyFeeManagement(null, {
    percentage: 20,
    awarded_value: 10000,
    source: 'ai_extract',
    contractual_configured: false
  });
  expect(management.succumbency.value).toBe(2000);

  const financials = getCaseFeeFinancials({
    case_value: 50000,
    notes: '',
    fee_management: {
      version: 1,
      contractual_configured: false,
      succumbency: {
        percentage: 20,
        awarded_value: 10000,
        basis: 'condenacao',
        value: null
      }
    }
  });
  expect(financials.contractual.configured).toBe(false);
  expect(financials.succumbency.total).toBe(2000);
  expect(financials.succumbency.open).toBe(2000);
  expect(financials.combined.total).toBe(2000);
});

test('caso sem sucumbência extraída não fica marcado como sucumbência configurada', () => {
  const financials = getCaseFeeFinancials({
    case_value: 1000,
    notes: '',
    fee_management: { version: 1, contractual_configured: false }
  });
  expect(financials.succumbency.configured).toBe(false);
  expect(financials.succumbency.total).toBe(0);
});

test('parcelamento legado já quitado globalmente é derivado como quitado sem escrita retroativa', () => {
  const notes = serializeFeeIntoNotes('', {
    fee_type: 'fixo',
    fee_fixed_value: 1000,
    fee_final_value: 1000,
    fee_paid: true,
    fee_is_installment: true,
    fee_installments_count: 2,
    fee_due_date: '2026-01-10'
  });
  const installments = getCaseFeeInstallments({ notes });
  expect(installments).toHaveLength(2);
  expect(installments.every((installment) => installment.paid)).toBe(true);
  expect(getCaseFeeFinancials({ notes }).contractual.open).toBe(0);
});

test('entrada não paga permanece em aberto mesmo quando todas as parcelas foram recebidas', () => {
  const notes = serializeFeeIntoNotes('', {
    fee_type: 'fixo',
    fee_fixed_value: 3000,
    fee_final_value: 3000,
    fee_paid: false,
    fee_has_entry: true,
    fee_entry_value: 1000,
    fee_entry_paid: false,
    fee_entry_date: '2026-01-05',
    fee_is_installment: true,
    fee_installments_count: 2,
    fee_due_date: '2026-02-10'
  });
  const feeManagement = {
    version: 1,
    installment_receipts: {
      '1': { paid: true, amount: 1000, paid_at: '2026-02-10T12:00:00.000Z' },
      '2': { paid: true, amount: 1000, paid_at: '2026-03-10T12:00:00.000Z' }
    }
  };
  const financials = getCaseFeeFinancials({ notes, fee_management: feeManagement });
  expect(financials.contractual.received).toBe(2000);
  expect(financials.contractual.open).toBe(1000);
  expect(financials.contractual.fully_paid).toBe(false);
  expect(financials.contractual.next_due_date).toBe('2026-01-05');
});

test('próximo vencimento considera entrada em aberto antes da primeira parcela quando ela vence antes', () => {
  const notes = serializeFeeIntoNotes('', {
    fee_type: 'fixo',
    fee_fixed_value: 3000,
    fee_final_value: 3000,
    fee_paid: false,
    fee_has_entry: true,
    fee_entry_value: 1000,
    fee_entry_paid: false,
    fee_entry_date: '2026-01-05',
    fee_is_installment: true,
    fee_installments_count: 2,
    fee_due_date: '2026-02-10'
  });
  expect(getCaseFeeFinancials({ notes }).contractual.next_due_date).toBe('2026-01-05');
});

test('data de pagamento da parcela usa o dia operacional do Brasil, não o dia UTC cru', () => {
  const caseItem = legacyInstallmentCase({
    fee_management: {
      version: 1,
      installment_receipts: {
        '1': { paid: true, amount: 1500, paid_at: '2026-01-11T01:30:00.000Z' }
      }
    }
  });
  expect(getCaseFeeInstallments(caseItem)[0].payment_date).toBe('2026-01-10');
});

test('edição com notas limpas preserva metadados auditáveis passados pelo formulário', () => {
  const serialized = serializeFeeIntoNotes('Notas editadas pelo usuário', {
    fee_type: 'fixo',
    fee_fixed_value: 3000,
    fee_final_value: 3000,
    fee_paid: true,
    fee_paid_at: '2026-01-10T12:00:00.000Z',
    fee_received_by: 'user-1',
    fee_receipt_idempotency_key: 'fee-receipt:preserve',
    fee_receipt_note: 'recebido'
  });
  const parsed = parseCaseFee({ notes: serialized });
  expect(parsed.fee_paid_at).toBe('2026-01-10T12:00:00.000Z');
  expect(parsed.fee_received_by).toBe('user-1');
  expect(parsed.fee_receipt_idempotency_key).toBe('fee-receipt:preserve');
  expect(parsed.fee_receipt_note).toBe('recebido');
});

test('sucumbência fica separada dos honorários contratuais e ambos entram no total transparente', () => {
  const caseItem = legacyInstallmentCase({
    fee_management: {
      version: 1,
      contractual_configured: true,
      succumbency: {
        percentage: 20,
        basis: 'condenacao',
        value: 2000,
        paid: false,
        source: 'ai_extract'
      }
    }
  });
  const parsed = parseCaseFee(caseItem);
  expect(parsed.fee_type).toBe('fixo');
  expect(parsed.fee_final_value).toBe(3000);
  expect(parsed.succumbency_fee_percentage).toBe(20);
  expect(parsed.succumbency_fee_value).toBe(2000);

  const financials = getCaseFeeFinancials(caseItem);
  expect(financials.contractual.total).toBe(3000);
  expect(financials.succumbency.total).toBe(2000);
  expect(financials.combined.total).toBe(5000);
  expect(financials.combined.open).toBe(5000);
});

test('buildSuccumbencyFeeManagement não sobrescreve metadados de recebimento nem configuração contratual', () => {
  const existing = {
    version: 1,
    contractual_configured: true,
    installment_receipts: { '1': { paid: true, amount: 100 } },
    succumbency: {
      percentage: 10,
      value: 1000,
      paid: true,
      paid_at: '2026-01-01T12:00:00.000Z',
      received_by: 'user-1',
      receipt_idempotency_key: 'fee-receipt:succ-1'
    }
  };
  const merged = buildSuccumbencyFeeManagement(existing, {
    percentage: 20,
    basis: 'condenacao',
    value: 2000,
    source: 'ai_extract'
  });
  expect(merged.contractual_configured).toBe(true);
  expect(merged.installment_receipts['1']).toMatchObject({ paid: true, amount: 100 });
  expect(merged.succumbency.percentage).toBe(20);
  expect(merged.succumbency.value).toBe(2000);
  expect(merged.succumbency.paid).toBe(true);
  expect(merged.succumbency.receipt_idempotency_key).toBe('fee-receipt:succ-1');
});
