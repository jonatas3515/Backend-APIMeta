// Utilidades de detecção e classificação de URLs em mensagens.
// Usado pelo ChatWindow (linkificação + badge de confiança) e pelo webhook
// (contexto de link para a IA via oEmbed de provedores permitidos).

const URL_RE = /https?:\/\/[^\s<>"'`)\]]+|www\.[^\s<>"'`)\]]+/gi;

// Domínios amplamente conhecidos/seguros para badge verde.
const KNOWN_DOMAINS = [
  'youtube.com', 'youtu.be', 'music.youtube.com',
  'google.com', 'google.com.br', 'maps.google.com', 'drive.google.com', 'docs.google.com', 'forms.gle',
  'instagram.com', 'facebook.com', 'fb.com', 'fb.watch', 'whatsapp.com', 'wa.me',
  'tiktok.com', 'vm.tiktok.com', 'vimeo.com',
  'x.com', 'twitter.com', 'linkedin.com', 'br.linkedin.com',
  'globo.com', 'g1.globo.com', 'uol.com.br', 'terra.com.br', 'r7.com',
  'mercadolivre.com.br', 'mercadopago.com.br', 'shopee.com.br', 'amazon.com.br', 'magazineluiza.com.br',
  'netflix.com', 'spotify.com', 'open.spotify.com',
  'github.com', 'vercel.app', 'wikipedia.org',
];

// Sufixos institucionais brasileiros — confiáveis por natureza.
const TRUSTED_TLD_SUFFIXES = ['.gov.br', '.jus.br', '.leg.br', '.mp.br', '.def.br', '.edu.br', '.mil.br'];

// Bancos e instituições financeiras comuns (domínios oficiais).
const KNOWN_BANK_DOMAINS = [
  'bb.com.br', 'itau.com.br', 'bradesco.com.br', 'santander.com.br', 'caixa.gov.br',
  'nubank.com.br', 'inter.co', 'bancointer.com.br', 'c6bank.com.br', 'picpay.com',
  'sicredi.com.br', 'sicoob.com.br', 'banco.bv.com.br', 'safra.com.br', 'pagseguro.uol.com.br',
];

// Encurtadores genéricos — o destino real fica escondido; badge âmbar.
const URL_SHORTENERS = [
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'cutt.ly', 'rebrand.ly',
  'shorturl.at', 's.id', 'rb.gy', 'short.io', 'tiny.cc', 'ow.ly', 'buff.ly',
  'encurtador.com.br', 'vurl.com', 'cli.re', 'linktr.ee',
];

function normalizeHost(url) {
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function hostMatches(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

export function extractUrls(text) {
  if (!text || typeof text !== 'string') return [];
  const found = text.match(URL_RE) || [];
  // Limpa pontuação terminal que não faz parte da URL comum em texto corrido.
  return found.map(u => u.replace(/[.,;:!?\)\]}>"']+$/, '')).filter(Boolean);
}

// kind: 'known' | 'shortener' | 'trusted_tld' | 'unknown' | 'invalid'
export function classifyUrl(rawUrl) {
  const host = normalizeHost(rawUrl);
  if (!host) return { kind: 'invalid', host: null };

  if (URL_SHORTENERS.some(d => hostMatches(host, d))) {
    return { kind: 'shortener', host };
  }
  if (TRUSTED_TLD_SUFFIXES.some(s => host.endsWith(s))) {
    return { kind: 'trusted_tld', host };
  }
  if (KNOWN_DOMAINS.some(d => hostMatches(host, d)) || KNOWN_BANK_DOMAINS.some(d => hostMatches(host, d))) {
    return { kind: 'known', host };
  }
  return { kind: 'unknown', host };
}

// Provedores de vídeo com oEmbed público (sem chave). Allowlist fechada —
// o servidor NUNCA faz fetch de URL arbitrária enviada pelo cliente (SSRF).
const VIDEO_PROVIDERS = [
  {
    name: 'YouTube',
    hosts: ['youtube.com', 'youtu.be', 'm.youtube.com', 'music.youtube.com'],
    oembed: u => `https://www.youtube.com/oembed?url=${encodeURIComponent(u)}&format=json`,
  },
  {
    name: 'Vimeo',
    hosts: ['vimeo.com', 'player.vimeo.com'],
    oembed: u => `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(u)}`,
  },
  {
    name: 'TikTok',
    hosts: ['tiktok.com', 'vm.tiktok.com', 'www.tiktok.com'],
    oembed: u => `https://www.tiktok.com/oembed?url=${encodeURIComponent(u)}`,
  },
];

export function getVideoProvider(rawUrl) {
  const host = normalizeHost(rawUrl);
  if (!host) return null;
  for (const p of VIDEO_PROVIDERS) {
    if (p.hosts.some(d => hostMatches(host, d))) return p;
  }
  return null;
}

const OEMBED_TIMEOUT_MS = 2500;

// Busca título/autor via oEmbed do provedor. Retorna null em qualquer falha —
// o webhook nunca deve quebrar por causa de link.
export async function fetchVideoLinkInfo(rawUrl, { fetchImpl = fetch } = {}) {
  const provider = getVideoProvider(rawUrl);
  if (!provider) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), OEMBED_TIMEOUT_MS);
    const res = await fetchImpl(provider.oembed(rawUrl), { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data !== 'object') return null;
    return {
      provider: provider.name,
      title: typeof data.title === 'string' ? data.title.slice(0, 200) : null,
      author: typeof data.author_name === 'string' ? data.author_name.slice(0, 120) : null,
    };
  } catch {
    return null;
  }
}

const KIND_DESC = {
  known: 'domínio amplamente conhecido',
  trusted_tld: 'domínio institucional oficial',
  shortener: 'encurtador — o destino real está oculto',
  unknown: 'domínio não verificado',
  invalid: 'link malformado',
};

// Bloco de contexto sobre links recebidos por texto, injetado no prompt da IA.
// Para provedores de vídeo conhecidos busca título/autor via oEmbed; para os
// demais informa apenas o domínio classificado. Nunca lança exceção.
export async function buildLinkContextBlock(text, { fetchImpl = fetch } = {}) {
  try {
    const urls = extractUrls(text);
    if (urls.length === 0) return '';
    const url = urls[0];
    const provider = getVideoProvider(url);

    if (provider) {
      const info = await fetchVideoLinkInfo(url, { fetchImpl });
      const parts = [`O cliente enviou um link do ${provider.name} (URL: ${url}).`];
      if (info?.title) parts.push(`Título do vídeo: "${info.title}".`);
      if (info?.author) parts.push(`Canal/autor: "${info.author}".`);
      parts.push('Você não consegue abrir nem assistir ao conteúdo do link, mas já sabe a origem (e o título, quando informado acima). Reconheça o envio em uma frase natural e pergunte como o link se relaciona com o assunto do cliente ou o que ele gostaria de resolver. NÃO diga que "não consegue acessar links externos".');
      return `[CONTEXTO DE LINK RECEBIDO]\n${parts.join(' ')}`;
    }

    const { kind, host } = classifyUrl(url);
    const desc = KIND_DESC[kind] || KIND_DESC.unknown;
    const shortenerNote = kind === 'shortener'
      ? ' Se fizer sentido, oriente o cliente a descrever o conteúdo em vez de depender do encurtador.'
      : '';
    return `[CONTEXTO DE LINK RECEBIDO]\nO cliente enviou um link externo (${url} — ${host || 'host desconhecido'}, ${desc}). Você não consegue abrir links externos; reconheça o recebimento em uma frase breve e natural e peça que o cliente descreva o que há no link ou como ele se relaciona com o assunto.${shortenerNote}`;
  } catch {
    return '';
  }
}
