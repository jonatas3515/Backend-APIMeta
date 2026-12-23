import React from 'react';
import NavIcon from './NavIcons';
import { extractUrls, classifyUrl } from '../lib/link-utils';

const URL_SPLIT_RE = /(https?:\/\/[^\s<>"'`)\]]+|www\.[^\s<>"'`)\]]+)/gi;

function hrefFor(raw) {
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

function badgeFor(url, checkResult) {
  if (checkResult && checkResult.safe === false) {
    return { icon: 'warning', className: 'text-red-400', label: `risco: ${checkResult.threat || 'ameaça detectada'}` };
  }
  const { kind } = classifyUrl(url);
  switch (kind) {
    case 'known':
    case 'trusted_tld':
      return { icon: 'shield', className: 'text-emerald-400', label: 'domínio conhecido' };
    case 'shortener':
      return { icon: 'warning', className: 'text-amber-400', label: 'encurtador — destino oculto' };
    default:
      return { icon: 'lock', className: 'text-gray-400', label: 'domínio não verificado' };
  }
}

// Renderiza texto com URLs clicáveis (nova aba, noopener) + badge de
// confiança por domínio. `checkResults` é o mapa url->{safe,threat}
// retornado por /api/link-check (Google Safe Browsing).
export default function LinkifiedText({ text, checkResults = {}, className = '' }) {
  if (!text) return null;
  const parts = text.split(URL_SPLIT_RE);
  if (parts.length === 1) return <p className={className}>{text}</p>;

  return (
    <p className={className}>
      {parts.map((part, i) => {
        if (i % 2 === 0) return <React.Fragment key={i}>{part}</React.Fragment>;
        const cleaned = part.replace(/[.,;:!?\)\]}>"']+$/, '');
        const trailing = part.slice(cleaned.length);
        if (!cleaned) return <React.Fragment key={i}>{part}</React.Fragment>;
        const { host } = classifyUrl(cleaned);
        const badge = badgeFor(cleaned, checkResults[cleaned]);
        return (
          <React.Fragment key={i}>
            <a
              href={hrefFor(cleaned)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--office-accent-fg)] underline decoration-[var(--office-accent-fg)]/40 underline-offset-2 break-all hover:brightness-125"
              title={`${cleaned}\n${badge.label}`}
            >
              {cleaned}
            </a>
            <span
              className={`inline-flex items-center gap-0.5 ml-1 align-middle text-[10px] ${badge.className}`}
              title={badge.label}
            >
              <NavIcon name={badge.icon} size={11} />
              {host || ''}
            </span>
            {trailing}
          </React.Fragment>
        );
      })}
    </p>
  );
}

// Coleta URLs únicas de um array de mensagens (para checagem em lote).
export function collectUrlsFromMessages(messages) {
  const set = new Set();
  for (const m of messages || []) {
    for (const u of extractUrls(m?.text || '')) set.add(u);
  }
  return [...set];
}
