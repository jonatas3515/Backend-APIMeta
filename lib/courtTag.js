import React from 'react';

/**
 * Padronização global das tags de tribunais e sistemas processuais.
 * - TJ e TRF (TJBA, TJES, TRF1-6...): fundo branco, borda suave, texto azul-marinho em negrito
 * - TRT e TST (TRT5...): fundo verde-claro, texto preto em negrito
 * - Projudi (e variações "Projudi TJBA" etc.): fundo vermelho-claro, texto vermelho em negrito
 * - Demais valores: neutro discreto
 */

const PROJUDI_RE = /projudi/i;

export function normalizeCourtLabel(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  // "PROJUDI TJBA" / "projudi-tjba" → sempre "Projudi" com apenas a inicial maiúscula
  return raw.replace(PROJUDI_RE, 'Projudi');
}

export function getCourtTagClass(value) {
  const v = String(value || '').toUpperCase();
  if (!v) return 'nc-court-tag nc-court-tag-neutral';
  if (PROJUDI_RE.test(v)) return 'nc-court-tag nc-court-tag-projudi';
  if (/^(TRT|TST)/.test(v)) return 'nc-court-tag nc-court-tag-trt';
  if (/^(TJ|TRF)/.test(v)) return 'nc-court-tag nc-court-tag-tj';
  return 'nc-court-tag nc-court-tag-neutral';
}

export default function CourtTag({ value, className = '' }) {
  const label = normalizeCourtLabel(value);
  if (!label) return null;
  return <span className={`${getCourtTagClass(label)} ${className}`.trim()}>{label}</span>;
}
