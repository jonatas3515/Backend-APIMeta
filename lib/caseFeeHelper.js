/**
 * Utilitários de cálculo e persistência de honorários advocatícios por caso.
 * Suporta percentual customizado (20%, 30%, etc.), valor fixo,
 * status de pago/recebido, valor de entrada, parcelamento, vencimento e notificações.
 */

const INSTALLMENT_MAX_COUNT = 60;
const CENT_FACTOR = 100;

// Chaves auditáveis protegidas pelos triggers de recibo (migrations 093/095).
// Edições comuns de caso nunca podem criar, alterar ou remover esses metadados.
const SUCCUMBENCY_RECEIPT_KEYS = ['paid', 'paid_amount', 'paid_at', 'received_by', 'receipt_idempotency_key', 'receipt_note'];
const FEE_NOTE_RECEIPT_KEYS = ['fee_paid', 'fee_paid_at', 'fee_received_by', 'fee_receipt_idempotency_key', 'fee_receipt_note'];
const FEE_NOTES_TAG_PATTERN = /\[HONORARIOS:\s*({.*?})\]/s;

function parseRawFeeManagement(value) {
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = null;
    }
  }
  return isPlainObject(parsed) ? parsed : null;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function roundMoney(value) {
  const number = finiteNumber(value, 0);
  return Number(number.toFixed(2));
}

function normalizeBoolean(value, fallback = false) {
  return value == null ? fallback : Boolean(value);
}

export function normalizeFeeManagement(value) {
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = null;
    }
  }
  if (!isPlainObject(parsed)) return {};

  const management = { ...parsed, version: 1 };
  management.installment_receipts = isPlainObject(parsed.installment_receipts)
    ? Object.entries(parsed.installment_receipts).reduce((acc, [key, receipt]) => {
      if (!/^\d{1,2}$/.test(key) || !isPlainObject(receipt)) return acc;
      const number = String(Number(key));
      acc[number] = {
        paid: Boolean(receipt.paid),
        amount: finiteNumber(receipt.amount, null),
        paid_at: typeof receipt.paid_at === 'string' ? receipt.paid_at : null,
        received_by: typeof receipt.received_by === 'string' ? receipt.received_by : null,
        receipt_note: typeof receipt.receipt_note === 'string' ? receipt.receipt_note : null,
        receipt_idempotency_key: typeof receipt.receipt_idempotency_key === 'string' ? receipt.receipt_idempotency_key : null
      };
      return acc;
    }, {})
    : {};

  const succumbency = isPlainObject(parsed.succumbency) ? parsed.succumbency : {};
  management.succumbency = {
    percentage: finiteNumber(succumbency.percentage, null),
    awarded_value: finiteNumber(succumbency.awarded_value, null),
    basis: typeof succumbency.basis === 'string' ? succumbency.basis : 'condenacao',
    value: finiteNumber(succumbency.value, null),
    source: typeof succumbency.source === 'string' ? succumbency.source : null,
    updated_at: typeof succumbency.updated_at === 'string' ? succumbency.updated_at : null,
    paid: Boolean(succumbency.paid),
    paid_amount: finiteNumber(succumbency.paid_amount, null),
    paid_at: typeof succumbency.paid_at === 'string' ? succumbency.paid_at : null,
    received_by: typeof succumbency.received_by === 'string' ? succumbency.received_by : null,
    receipt_note: typeof succumbency.receipt_note === 'string' ? succumbency.receipt_note : null,
    receipt_idempotency_key: typeof succumbency.receipt_idempotency_key === 'string' ? succumbency.receipt_idempotency_key : null
  };

  if (parsed.contractual_configured != null) {
    management.contractual_configured = Boolean(parsed.contractual_configured);
  }
  return management;
}

export function mergeFeeManagementConfig(existingValue, incomingValue) {
  if (!isPlainObject(incomingValue)) return { error: 'Dados estruturados de honorários inválidos' };
  if (JSON.stringify(incomingValue).length > 10000) return { error: 'Dados estruturados de honorários excedem o limite' };

  const existing = normalizeFeeManagement(existingValue);
  const incoming = normalizeFeeManagement(incomingValue);
  const merged = {
    ...existing,
    version: 1,
    installment_receipts: existing.installment_receipts || {},
    succumbency: { ...(existing.succumbency || {}) }
  };

  if (Object.prototype.hasOwnProperty.call(incomingValue, 'contractual_configured')) {
    merged.contractual_configured = Boolean(incoming.contractual_configured);
  }

  if (isPlainObject(incomingValue.succumbency)) {
    const incomingSuccumbency = incoming.succumbency || {};
    for (const field of ['percentage', 'awarded_value', 'basis', 'value', 'source', 'updated_at']) {
      if (incomingSuccumbency[field] !== undefined) merged.succumbency[field] = incomingSuccumbency[field];
    }
  }

  // Preserva os metadados de recebimento exatamente como estavam gravados:
  // o trigger trg_cases_guard_fee_management_receipts compara OLD vs NEW por chave
  // (ausente => 'null'), entao nao se pode sintetizar chaves que nao existiam.
  const rawExisting = parseRawFeeManagement(existingValue);
  if (rawExisting && Object.prototype.hasOwnProperty.call(rawExisting, 'installment_receipts')) {
    merged.installment_receipts = rawExisting.installment_receipts;
  } else {
    delete merged.installment_receipts;
  }
  const rawSuccumbency = rawExisting && isPlainObject(rawExisting.succumbency) ? rawExisting.succumbency : null;
  for (const field of SUCCUMBENCY_RECEIPT_KEYS) {
    if (rawSuccumbency && Object.prototype.hasOwnProperty.call(rawSuccumbency, field)) {
      merged.succumbency[field] = rawSuccumbency[field];
    } else {
      delete merged.succumbency[field];
    }
  }
  if (!rawSuccumbency && !isPlainObject(incomingValue.succumbency)) {
    delete merged.succumbency;
  }

  return { value: merged };
}


export function addMonthsDateOnly(dateOnly, months) {
  const match = String(dateOnly || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const offset = Number(months) || 0;
  const targetMonthIndex = monthIndex + offset;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const targetDay = Math.min(day, maxDay);
  return `${targetYear}-${String(normalizedMonth + 1).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

function paymentDateFromPaidAt(paidAt) {
  if (!paidAt) return null;
  const date = new Date(paidAt);
  if (Number.isNaN(date.getTime())) {
    const match = String(paidAt).match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : null;
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function installmentCount(value) {
  const count = Math.trunc(finiteNumber(value, 1));
  return Math.min(INSTALLMENT_MAX_COUNT, Math.max(1, count));
}

function splitAmountEvenly(total, count) {
  const totalCents = Math.max(0, Math.round((finiteNumber(total, 0) || 0) * CENT_FACTOR));
  const baseCents = Math.floor(totalCents / count);
  const amounts = [];
  let allocated = 0;
  for (let index = 1; index <= count; index += 1) {
    if (index < count) {
      amounts.push(baseCents / CENT_FACTOR);
      allocated += baseCents;
    } else {
      amounts.push((totalCents - allocated) / CENT_FACTOR);
    }
  }
  return amounts;
}

export function parseCaseFee(caseItem) {
  if (!caseItem) {
    return {
      fee_type: 'percentual',
      fee_percentage: 30,
      fee_basis: 'condenacao',
      awarded_value: null,
      fee_fixed_value: null,
      fee_final_value: null,
      fee_paid: false,
      fee_has_entry: false,
      fee_entry_value: null,
      fee_entry_paid: false,
      fee_entry_date: null,
      fee_is_installment: false,
      fee_installments_count: 1,
      fee_due_date: null,
      fee_notify_due: true,
      fee_management: {},
      fee_contractual_configured: true,
      succumbency_fee_percentage: null,
      succumbency_fee_basis: 'condenacao',
      succumbency_fee_value: null,
      succumbency_fee_paid: false,
      succumbency_fee_paid_at: null
    };
  }

  // 1. Extrai de notes se estiver serializado como [HONORARIOS: {...}]
  let parsed = null;
  if (caseItem.notes && typeof caseItem.notes === 'string' && caseItem.notes.includes('[HONORARIOS:')) {
    try {
      const match = caseItem.notes.match(/\[HONORARIOS:\s*({.*?})\]/s);
      if (match && match[1]) {
        parsed = JSON.parse(match[1]);
      }
    } catch {}
  }

  const fee_type = parsed?.fee_type || caseItem.fee_type || 'percentual';
  const fee_percentage = parsed?.fee_percentage != null ? Number(parsed.fee_percentage) : (caseItem.fee_percentage != null ? Number(caseItem.fee_percentage) : 30);
  const fee_basis = parsed?.fee_basis || caseItem.fee_basis || 'condenacao';
  const awarded_value = parsed?.awarded_value != null ? Number(parsed.awarded_value) : (caseItem.awarded_value != null ? Number(caseItem.awarded_value) : null);
  const fee_fixed_value = parsed?.fee_fixed_value != null ? Number(parsed.fee_fixed_value) : (caseItem.fee_fixed_value != null ? Number(caseItem.fee_fixed_value) : null);

  // Status de pagamento, entrada, parcelamento e vencimento
  const fee_paid = parsed?.fee_paid != null ? Boolean(parsed.fee_paid) : Boolean(caseItem.fee_paid);
  const fee_has_entry = parsed?.fee_has_entry != null ? Boolean(parsed.fee_has_entry) : false;
  const fee_entry_value = parsed?.fee_entry_value != null ? Number(parsed.fee_entry_value) : null;
  const fee_entry_paid = parsed?.fee_entry_paid != null ? Boolean(parsed.fee_entry_paid) : false;
  const fee_entry_date = parsed?.fee_entry_date || null;
  const fee_is_installment = parsed?.fee_is_installment != null ? Boolean(parsed.fee_is_installment) : false;
  const fee_installments_count = parsed?.fee_installments_count != null ? Number(parsed.fee_installments_count) : 1;
  const fee_due_date = parsed?.fee_due_date || null;
  const fee_notify_due = parsed?.fee_notify_due !== false;
  const fee_management = normalizeFeeManagement(caseItem.fee_management);
  const succumbency = fee_management.succumbency || {};

  // Se tiver condenação e for sobre condenação, calcula sempre sobre a condenação real!
  let fee_final_value = null;
  if (fee_type === 'fixo') {
    fee_final_value = Number(fee_fixed_value) || 0;
  } else if (fee_type === 'misto') {
    // Fixo + percentual sobre a base (partilha/condenação ou causa)
    const mistoBase = ((fee_basis === 'condenacao' || fee_basis === 'acordo') && awarded_value != null && Number(awarded_value) > 0)
      ? Number(awarded_value)
      : (Number(caseItem.case_value) || 0);
    fee_final_value = Number(((Number(fee_fixed_value) || 0) + mistoBase * (fee_percentage / 100)).toFixed(2));
  } else if ((fee_basis === 'condenacao' || fee_basis === 'acordo') && awarded_value != null && Number(awarded_value) > 0) {
    fee_final_value = Number((Number(awarded_value) * (fee_percentage / 100)).toFixed(2));
  } else if (parsed?.fee_final_value != null) {
    fee_final_value = Number(Number(parsed.fee_final_value).toFixed(2));
  } else if (caseItem.fee_final_value != null) {
    fee_final_value = Number(Number(caseItem.fee_final_value).toFixed(2));
  } else {
    fee_final_value = calculateFeeAmount({
      fee_type,
      fee_percentage,
      fee_basis,
      awarded_value,
      fee_fixed_value,
      case_value: caseItem.case_value
    });
  }

  return {
    ...(parsed || {}),
    fee_type,
    fee_percentage,
    fee_basis,
    awarded_value,
    fee_fixed_value,
    fee_final_value,
    fee_paid,
    fee_has_entry,
    fee_entry_value,
    fee_entry_paid,
    fee_entry_date,
    fee_is_installment,
    fee_installments_count,
    fee_due_date,
    fee_notify_due,
    fee_management,
    fee_contractual_configured: fee_management.contractual_configured !== false,
    succumbency_fee_percentage: succumbency.percentage ?? null,
    succumbency_awarded_value: succumbency.awarded_value ?? null,
    succumbency_fee_basis: succumbency.basis || 'condenacao',
    succumbency_fee_value: succumbency.value ?? null,
    succumbency_fee_paid: Boolean(succumbency.paid),
    succumbency_fee_paid_amount: succumbency.paid_amount ?? null,
    succumbency_fee_paid_at: succumbency.paid_at || null,
    succumbency_fee_received_by: succumbency.received_by || null,
    succumbency_fee_receipt_note: succumbency.receipt_note || null,
    succumbency_fee_receipt_idempotency_key: succumbency.receipt_idempotency_key || null,
    succumbency_fee_source: succumbency.source || null,
    succumbency_fee_updated_at: succumbency.updated_at || null
  };
}

export function getCaseFeeInstallments(caseItem) {
  const fee = parseCaseFee(caseItem);
  if (!fee.fee_is_installment) return [];

  const count = installmentCount(fee.fee_installments_count);
  const total = finiteNumber(fee.fee_final_value, 0) || 0;
  const entryValue = fee.fee_has_entry ? (finiteNumber(fee.fee_entry_value, 0) || 0) : 0;
  const installmentBase = Math.max(0, total - entryValue);
  const amounts = splitAmountEvenly(installmentBase, count);
  const receipts = normalizeFeeManagement(fee.fee_management).installment_receipts || {};

  return amounts.map((amount, index) => {
    const number = index + 1;
    const receipt = receipts[String(number)] || null;
    const legacyFullyPaid = Boolean(fee.fee_paid);
    const paid = legacyFullyPaid || Boolean(receipt?.paid);
    const paidAmount = receipt?.amount != null ? roundMoney(receipt.amount) : amount;
    const paidAt = receipt?.paid_at || (legacyFullyPaid ? fee.fee_paid_at || null : null);
    return {
      number,
      label: `${number}/${count}`,
      amount,
      due_date: addMonthsDateOnly(fee.fee_due_date, index),
      paid,
      paid_amount: paid ? paidAmount : null,
      paid_at: paidAt,
      payment_date: paymentDateFromPaidAt(paidAt),
      received_by: receipt?.received_by || (legacyFullyPaid ? fee.fee_received_by || null : null),
      receipt_note: receipt?.receipt_note || null,
      receipt_idempotency_key: receipt?.receipt_idempotency_key || null
    };
  });
}

export function getCaseFeeFinancials(caseItem) {
  const fee = parseCaseFee(caseItem);
  const management = normalizeFeeManagement(fee.fee_management);
  const contractualConfigured = management.contractual_configured !== false;
  const contractualTotal = contractualConfigured ? roundMoney(fee.fee_final_value || 0) : 0;
  const installments = getCaseFeeInstallments(caseItem);
  const entryReceived = fee.fee_has_entry && fee.fee_entry_paid
    ? Math.min(contractualTotal, roundMoney(fee.fee_entry_value || 0))
    : 0;

  let contractualReceived = 0;
  if (contractualConfigured && contractualTotal > 0) {
    if (fee.fee_paid) {
      contractualReceived = contractualTotal;
    } else if (installments.length > 0) {
      contractualReceived = roundMoney(installments.reduce((sum, installment) => (
        sum + (installment.paid ? (installment.paid_amount ?? installment.amount) : 0)
      ), entryReceived));
    } else {
      contractualReceived = entryReceived;
    }
  }
  contractualReceived = Math.min(contractualTotal, roundMoney(contractualReceived));
  const contractualOpen = Math.max(0, roundMoney(contractualTotal - contractualReceived));
  const firstOpenInstallment = installments.find((installment) => !installment.paid);
  const paidInstallmentsCount = installments.filter((installment) => installment.paid).length;
  const entryOpen = fee.fee_has_entry && !fee.fee_entry_paid
    ? Math.min(contractualTotal, roundMoney(fee.fee_entry_value || 0))
    : 0;
  const installmentDueDate = firstOpenInstallment?.due_date || null;
  const entryDueDate = entryOpen > 0 ? fee.fee_entry_date || null : null;
  const nextDueDate = installmentDueDate && entryDueDate
    ? (entryDueDate < installmentDueDate ? entryDueDate : installmentDueDate)
    : installmentDueDate
      || entryDueDate
      || fee.fee_due_date
      || null;

  const succumbency = management.succumbency || {};
  const awarded = finiteNumber(succumbency.awarded_value, null) ?? finiteNumber(fee.awarded_value, null);
  const succumbencyTotal = succumbency.value != null
    ? roundMoney(succumbency.value)
    : (succumbency.percentage != null && awarded != null
      ? roundMoney(awarded * (succumbency.percentage / 100))
      : 0);
  const succumbencyReceived = succumbency.paid
    ? Math.min(succumbencyTotal, roundMoney(succumbency.paid_amount ?? succumbencyTotal))
    : 0;
  const succumbencyOpen = Math.max(0, roundMoney(succumbencyTotal - succumbencyReceived));

  return {
    contractual: {
      configured: contractualConfigured,
      total: contractualTotal,
      received: contractualReceived,
      open: contractualOpen,
      fully_paid: contractualTotal > 0 ? contractualOpen <= 0.005 : Boolean(fee.fee_paid),
      next_due_date: contractualConfigured && !fee.fee_paid && contractualOpen > 0 ? nextDueDate : null,
      installments_count: installments.length,
      paid_installments_count: paidInstallmentsCount,
      entry_received: entryReceived
    },
    succumbency: {
      configured: succumbencyTotal > 0 || succumbency.percentage != null,
      total: succumbencyTotal,
      received: succumbencyReceived,
      open: succumbencyOpen,
      fully_paid: succumbencyTotal > 0 ? succumbencyOpen <= 0.005 : Boolean(succumbency.paid),
      paid: Boolean(succumbency.paid)
    },
    combined: {
      total: roundMoney(contractualTotal + succumbencyTotal),
      received: roundMoney(contractualReceived + succumbencyReceived),
      open: roundMoney(contractualOpen + succumbencyOpen)
    }
  };
}

export function buildSuccumbencyFeeManagement(existingManagement, input = {}) {
  const management = normalizeFeeManagement(existingManagement);
  const existingSuccumbency = management.succumbency || {};
  const percentage = finiteNumber(input.percentage, existingSuccumbency.percentage);
  const awardedValue = finiteNumber(input.awarded_value, existingSuccumbency.awarded_value);
  let value = finiteNumber(input.value, existingSuccumbency.value);
  if (value == null && percentage != null && awardedValue != null) {
    value = roundMoney(awardedValue * (percentage / 100));
  }

  return {
    ...management,
    version: 1,
    contractual_configured: management.contractual_configured != null
      ? management.contractual_configured
      : normalizeBoolean(input.contractual_configured, true),
    installment_receipts: management.installment_receipts || {},
    succumbency: {
      paid: Boolean(existingSuccumbency.paid),
      paid_amount: existingSuccumbency.paid_amount ?? null,
      paid_at: existingSuccumbency.paid_at || null,
      received_by: existingSuccumbency.received_by || null,
      receipt_note: existingSuccumbency.receipt_note || null,
      receipt_idempotency_key: existingSuccumbency.receipt_idempotency_key || null,
      percentage,
      awarded_value: awardedValue,
      basis: input.basis || existingSuccumbency.basis || 'condenacao',
      value,
      source: input.source || existingSuccumbency.source || 'manual',
      updated_at: input.updated_at || new Date().toISOString()
    }
  };
}

export function serializeAwardedValueIntoNotes(existingNotes, awardedValue) {
  if (!existingNotes || typeof existingNotes !== 'string' || !existingNotes.includes('[HONORARIOS:')) {
    return existingNotes || '';
  }
  const current = parseCaseFee({ notes: existingNotes });
  return serializeFeeIntoNotes(existingNotes, {
    ...current,
    awarded_value: awardedValue != null && awardedValue !== '' ? Number(awardedValue) : null
  });
}

export function calculateFeeAmount({ fee_type, fee_percentage, fee_basis, awarded_value, fee_fixed_value, case_value }) {
  if (fee_type === 'fixo') {
    return Number(fee_fixed_value) || 0;
  }

  const pct = (Number(fee_percentage) || 30) / 100;
  let pctPart = 0;

  // Se a base é a condenação/acordo e já temos o valor fixado
  if (fee_basis === 'condenacao' || fee_basis === 'acordo') {
    if (awarded_value != null && Number(awarded_value) > 0) {
      pctPart = Number((Number(awarded_value) * pct).toFixed(2));
    }
  }

  // Se a base é a causa
  if (pctPart === 0 && fee_basis === 'causa') {
    if (case_value != null && Number(case_value) > 0) {
      pctPart = Number((Number(case_value) * pct).toFixed(2));
    }
  }

  // Caso contrário ou antes da sentença, estima provisoriamente sobre o valor da causa
  if (pctPart === 0) {
    const causa = Number(case_value) || 0;
    pctPart = causa > 0 ? Number((causa * pct).toFixed(2)) : 0;
  }

  // Misto: valor fixo + percentual sobre a base (partilha/condenação/causa)
  if (fee_type === 'misto') {
    return Number(((Number(fee_fixed_value) || 0) + pctPart).toFixed(2));
  }
  return pctPart;
}

export function stripFeeFromNotes(notes) {
  if (!notes || typeof notes !== 'string') return '';
  return notes.replace(/\[HONORARIOS:\s*\{.*?\}\]\s*/gs, '').trim();
}

export function serializeFeeIntoNotes(existingNotes, feeData) {
  let preservedFee = {};
  if (existingNotes && typeof existingNotes === 'string' && existingNotes.includes('[HONORARIOS:')) {
    try {
      const match = existingNotes.match(/\[HONORARIOS:\s*({.*?})\]/s);
      if (match?.[1]) preservedFee = JSON.parse(match[1]);
    } catch {}
  }
  let notes = stripFeeFromNotes(existingNotes);

  const pct = Number(feeData.fee_percentage) || 30;
  const valCond = feeData.awarded_value != null && feeData.awarded_value !== '' ? Number(feeData.awarded_value) : null;
  const basis = feeData.fee_basis || 'condenacao';
  const type = feeData.fee_type || 'percentual';
  const fixed = feeData.fee_fixed_value != null && feeData.fee_fixed_value !== '' ? Number(feeData.fee_fixed_value) : null;

  let finalVal = feeData.fee_final_value != null && feeData.fee_final_value !== '' ? Number(feeData.fee_final_value) : null;
  if (type === 'fixo') {
    finalVal = fixed;
  } else if (type === 'misto') {
    const mistoBase = ((basis === 'condenacao' || basis === 'acordo') && valCond != null && valCond > 0)
      ? valCond
      : (Number(feeData.case_value) || 0);
    finalVal = Number(((Number(fixed) || 0) + mistoBase * (pct / 100)).toFixed(2));
  } else if ((basis === 'condenacao' || basis === 'acordo') && valCond != null && valCond > 0) {
    finalVal = Number((valCond * (pct / 100)).toFixed(2));
  }

  const payload = {
    ...preservedFee,
    fee_type: type,
    fee_percentage: pct,
    fee_basis: basis,
    awarded_value: valCond,
    fee_fixed_value: fixed,
    fee_final_value: finalVal != null ? Number(finalVal.toFixed(2)) : null,
    fee_paid: Boolean(feeData.fee_paid),
    fee_has_entry: Boolean(feeData.fee_has_entry),
    fee_entry_value: feeData.fee_entry_value != null && feeData.fee_entry_value !== '' ? Number(feeData.fee_entry_value) : null,
    fee_entry_paid: Boolean(feeData.fee_entry_paid),
    fee_entry_date: feeData.fee_entry_date || null,
    fee_is_installment: Boolean(feeData.fee_is_installment),
    fee_installments_count: feeData.fee_installments_count ? Number(feeData.fee_installments_count) : 1,
    fee_due_date: feeData.fee_due_date || null,
    fee_notify_due: feeData.fee_notify_due !== false
  };

  for (const receiptKey of ['fee_paid_at', 'fee_received_by', 'fee_receipt_idempotency_key', 'fee_receipt_note']) {
    if (feeData[receiptKey] !== undefined) payload[receiptKey] = feeData[receiptKey];
  }

  const tag = `[HONORARIOS: ${JSON.stringify(payload)}]`;
  return notes ? `${notes}\n\n${tag}` : tag;
}

/**
 * Preserva byte-a-byte os metadados auditaveis de recebimento da tag [HONORARIOS]
 * ao editar notes. O trigger trg_cases_guard_fee_receipt_metadata (migration 093)
 * bloqueia qualquer alteracao/remocao dessas chaves fora da RPC auditada, entao a
 * API sobrescreve as chaves do payload com os valores atualmente gravados.
 */
export function preserveCaseFeeReceiptMetadata(existingNotes, incomingNotes) {
  if (!existingNotes || typeof existingNotes !== 'string' || !existingNotes.includes('[HONORARIOS:')) {
    return incomingNotes;
  }
  const oldMatch = existingNotes.match(FEE_NOTES_TAG_PATTERN);
  if (!oldMatch) return incomingNotes;
  let oldFee;
  try {
    oldFee = JSON.parse(oldMatch[1]);
  } catch {
    return incomingNotes;
  }
  if (!isPlainObject(oldFee)) return incomingNotes;

  const paidLocked = oldFee.fee_paid === true || oldFee.fee_paid === 'true';
  const hasReceiptData = paidLocked || FEE_NOTE_RECEIPT_KEYS.slice(1)
    .some((key) => Object.prototype.hasOwnProperty.call(oldFee, key));
  if (!hasReceiptData) return incomingNotes;

  const newMatch = typeof incomingNotes === 'string' ? incomingNotes.match(FEE_NOTES_TAG_PATTERN) : null;
  if (newMatch) {
    let newFee;
    try {
      newFee = JSON.parse(newMatch[1]);
    } catch {
      return incomingNotes;
    }
    if (!isPlainObject(newFee)) return incomingNotes;
    for (const key of FEE_NOTE_RECEIPT_KEYS) {
      if (Object.prototype.hasOwnProperty.call(oldFee, key)) {
        newFee[key] = oldFee[key];
      } else {
        delete newFee[key];
      }
    }
    const tag = `[HONORARIOS: ${JSON.stringify(newFee)}]`;
    return `${incomingNotes.slice(0, newMatch.index)}${tag}${incomingNotes.slice(newMatch.index + newMatch[0].length)}`;
  }

  const receiptOnly = {};
  for (const key of FEE_NOTE_RECEIPT_KEYS) {
    if (Object.prototype.hasOwnProperty.call(oldFee, key)) receiptOnly[key] = oldFee[key];
  }
  const tag = `[HONORARIOS: ${JSON.stringify(receiptOnly)}]`;
  const body = typeof incomingNotes === 'string' ? incomingNotes.trimEnd() : '';
  return body ? `${body}\n\n${tag}` : tag;
}
