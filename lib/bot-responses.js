import { hourInBrasilTimeZone } from './dateOnly.js';

const THANKS_KEYWORDS = ['obrigado', 'obrigada', 'obg', 'obrig', 'agradecido', 'agradecida', 'valeu', 'agradeço', 'agradecemos'];
const GREETING_KEYWORDS = ['bom dia', 'boa tarde', 'boa noite', 'oi', 'olá', 'ola', 'opa', 'e aí', 'e ai', 'eae', 'tudo bem', 'tudo certo'];
const APOLOGY_KEYWORDS = ['desculp', 'perdao', 'perdão', 'foi mal', 'me enganei', 'foi sem querer'];

const THANKS_REPLIES = [
  'De nada! Ficamos à disposição.',
  'Por nada! Se surgir qualquer questão jurídica, estamos por aqui.',
  'Imagina! Qualquer coisa, é só chamar.',
  'Que bom que pudemos ajudar! Conte conosco.',
  'Por nada!',
  'De nada!',
  'Imagina! Foi um prazer ajudar.',
  'Que bom que pudemos ajudar!'
];

const APOLOGY_REPLIES = [
  'Imagina, sem problemas! Estamos à disposição sempre que precisar.',
  'Sem problemas! Qualquer coisa, é só chamar.',
  'Não se preocupe! Conte conosco para o que precisar.',
  'Imagina, sem problemas!',
  'Sem problemas! Fique tranquilo.'
];

export function getGreeting() {
  const hour = hourInBrasilTimeZone() ?? new Date().getHours();
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

export function detectThanks(text) {
  if (!text) return false;
  const lower = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return THANKS_KEYWORDS.some(k => lower.includes(k));
}

export function detectGreeting(text) {
  if (!text) return false;
  const lower = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return GREETING_KEYWORDS.some(g => lower.includes(g));
}

// Oferta de ajuda / despedida de cortesia ("estamos por aqui", "à disposição",
// "é só chamar", "conte conosco"...). Repetir a MESMA ideia de fechamento em
// mensagens consecutivas soa robotizado — detectamos a assinatura semântica.
const stripAccents = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const OFFER_RE = /(a disposicao|estamos por aqui|se surgir|se precisar|conosco|so chamar|qualquer coisa|para o que precisar)/i;

export function hasCourtesyOffer(text) {
  return OFFER_RE.test(stripAccents(text));
}

// Escolhe uma resposta que não repita a mesma frase nem a mesma ideia de
// fechamento da resposta anterior. Se a última mensagem já tinha oferta de
// ajuda, prefere respostas sem oferta (despedida mais curta e natural).
function pickVariedReply(pool, lastBotText = '') {
  const last = String(lastBotText || '');
  let candidates = pool.filter((r) => !last.includes(r));
  if (hasCourtesyOffer(last)) {
    const noOffer = candidates.filter((r) => !hasCourtesyOffer(r));
    if (noOffer.length) candidates = noOffer;
  }
  if (!candidates.length) candidates = pool;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

export function getThanksReply(lastBotText = '') {
  return pickVariedReply(THANKS_REPLIES, lastBotText);
}

export function detectApology(text) {
  if (!text) return false;
  const lower = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return APOLOGY_KEYWORDS.some(k => lower.includes(k));
}

export function getApologyReply(lastBotText = '') {
  return pickVariedReply(APOLOGY_REPLIES, lastBotText);
}

// Sentença final puramente de cortesia — removível sem perder conteúdo.
const CLOSING_SENTENCE_RE = /(?:^|\s+)(?:se surgir[^.!?\n]*|se precisar[^.!?\n]*|estamos por aqui[^.!?\n]*|estou [aà] disposi[çc][aã]o[^.!?\n]*|ficamos [aà] disposi[çc][aã]o[^.!?\n]*|conte conosco[^.!?\n]*|contar conosco[^.!?\n]*|qualquer coisa[^.!?\n]*|[ée] s[óo] chamar[^.!?\n]*)[.!?\s]*$/i;

// Se a resposta anterior já terminou com oferta de ajuda, remove a nova
// repetição da mesma despedida ("Se surgir qualquer questão... estamos por
// aqui" logo após "...estou à disposição" soa robotizado).
export function stripRepeatedClosing(botOutput, lastBotText = '') {
  if (!botOutput || !hasCourtesyOffer(lastBotText)) return botOutput;
  let cleaned = String(botOutput).trim();
  while (CLOSING_SENTENCE_RE.test(cleaned)) {
    cleaned = cleaned.replace(CLOSING_SENTENCE_RE, '').trim();
  }
  return cleaned || botOutput;
}

export function correctCommonMistakes(userInput, botOutput, assistantProfile = null, lastBotText = '') {
  if (!userInput || !botOutput) return botOutput;
  const correctedOfficeLabel = assistantProfile && !assistantProfile.legacyMatrix
    ? assistantProfile.officeDisplayName
    : 'Neves & Costa (Dr. Jonatas)';

  // Intercepta qualquer placeholder entre colchetes gerado por alucinação (ex: [Inserir demonstrativo...])
  if (/\[(?:inserir|demonstrativo|anexar|colocar|arquivo|tabela)[^\]]*\]/i.test(botOutput)) {
    return 'Não emitimos demonstrativos de parcelas nem administramos financiamentos de terceiros. Se você possui uma ação judicial conosco, por favor informe o número do processo ou entre em contato com nossa equipe.';
  }

  // Intercepta alucinação de contagem de parcelas de contrato/financiamento
  if (/\b(?:parcelas?\s+pagas?|parcelas?\s+em\s+atraso|parcelas?\s+atrasadas?)\b/i.test(botOutput) && /\b\d+\s+parcelas?\b/i.test(botOutput)) {
    if (!/trabalh|rescis|fgts|aviso|f[eé]rias/i.test(userInput)) {
      return 'Não administramos financiamentos, cobranças de bancos ou parcelas de veículos. Se você contratou nosso escritório para uma ação judicial, por favor me informe; caso contrário, provavelmente trata-se de um contrato com outra instituição financeira.';
    }
  }

  // Intercepta falsa confirmação de localização no sistema quando a mensagem do usuário é apenas um nome próprio
  if (/\bj[aá]\s+localizei\s+(?:o\s+)?seu\s+registro\s+em\s+nosso\s+sistema\b/i.test(botOutput)) {
    return `Recebi o seu nome. Por gentileza, para que eu possa direcionar ao setor correto: você já possui um processo judicial em andamento com a ${correctedOfficeLabel}, ou gostaria de contratar nossos serviços para uma nova causa jurídica?`;
  }

  if (detectThanks(userInput) && /entendi/i.test(botOutput) && botOutput.length < 80) {
    return getThanksReply(lastBotText);
  }

  // Remove muletas repetitivas de abertura como "Compreendo a situação...", "Entendi a sua preocupação..."
  let cleanOutput = botOutput
    .replace(/^(?:Compreendo\s+(?:a\s+sua\s+d[úu]vida|a\s+sua\s+preocupa[çc][ãa]o|a\s+situa[çc][ãa]o|a\s+confus[ãa]o|o\s+seu\s+caso)[^\.\!\?\n]*[\.\!\?]\s*)+/i, '')
    .replace(/^(?:Entendi\s+(?:a\s+sua\s+preocupa[çc][ãa]o|a\s+sua\s+d[úu]vida|a\s+situa[çc][ãa]o)[^\.\!\?\n]*[\.\!\?]\s*)+/i, '')
    .trim();

  // Garante que a primeira letra continue maiúscula se removeu a abertura
  if (cleanOutput && cleanOutput.length > 0) {
    cleanOutput = cleanOutput.charAt(0).toUpperCase() + cleanOutput.slice(1);
    return cleanOutput;
  }

  return botOutput;
}
