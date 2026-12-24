import { withAuth } from '@/lib/auth';

// Verifica URLs contra o Google Safe Browsing (Lookup API v4).
// Usa GOOGLE_SAFE_BROWSING_API_KEY, com fallback para GOOGLE_AI_API_KEY
// (a Safe Browsing API precisa estar habilitada no projeto GCP da chave
// e a chave não pode estar restrita a outras APIs).
// Se nenhuma chave estiver configurada, responde configured=false e a UI
// permanece no badge heurístico por domínio.

const SAFE_BROWSING_KEY = process.env.GOOGLE_SAFE_BROWSING_API_KEY || process.env.GOOGLE_AI_API_KEY;
const SB_URL = `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${SAFE_BROWSING_KEY}`;

const THREAT_LABELS = {
  MALWARE: 'malware',
  SOCIAL_ENGINEERING: 'phishing/engenharia social',
  UNWANTED_SOFTWARE: 'software indesejado',
  POTENTIALLY_HARMFUL_APPLICATION: 'aplicativo potencialmente perigoso',
};

const URL_PATTERN = /^https?:\/\/.+|^www\..+/i;
const MAX_URLS = 10;
const FETCH_TIMEOUT_MS = 3000;

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  if (!SAFE_BROWSING_KEY) {
    return res.status(200).json({ configured: false, results: {} });
  }

  const { urls } = req.body || {};
  if (!Array.isArray(urls) || urls.length === 0) {
    return res.status(400).json({ error: 'urls (array) é obrigatório' });
  }

  const cleanUrls = urls
    .filter(u => typeof u === 'string' && URL_PATTERN.test(u) && u.length < 2048)
    .slice(0, MAX_URLS)
    .map(u => (/^https?:\/\//i.test(u) ? u : `https://${u}`));

  if (cleanUrls.length === 0) {
    return res.status(200).json({ configured: true, results: {} });
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    const response = await fetch(SB_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        client: { clientId: 'jusjnc-panel', clientVersion: '1.0.0' },
        threatInfo: {
          threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'],
          platformTypes: ['ANY_PLATFORM'],
          threatEntryTypes: ['URL'],
          threatEntries: cleanUrls.map(url => ({ url })),
        },
      }),
    });
    clearTimeout(timer);

    if (!response.ok) {
      // Falha na API externa não deve quebrar o painel.
      console.error(`[LINK-CHECK] Safe Browsing respondeu ${response.status}`);
      return res.status(200).json({ configured: true, results: {}, error: 'upstream_unavailable' });
    }

    const data = await response.json();
    const results = {};
    for (const match of data.matches || []) {
      const url = match?.threat?.url;
      if (!url) continue;
      results[url] = {
        safe: false,
        threat: THREAT_LABELS[match.threatType] || match.threatType || 'ameaça detectada',
      };
    }
    for (const url of cleanUrls) {
      if (!results[url]) results[url] = { safe: true };
    }

    return res.status(200).json({ configured: true, results });
  } catch (error) {
    console.error('[LINK-CHECK] Erro:', error.message);
    return res.status(200).json({ configured: true, results: {}, error: 'check_failed' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
