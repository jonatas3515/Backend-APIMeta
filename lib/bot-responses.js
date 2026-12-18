import { hourInBrasilTimeZone } from './dateOnly.js';

const THANKS_KEYWORDS = ['obrigado', 'obrigada', 'obg', 'obrig', 'agradecido', 'agradecida', 'valeu', 'agradeço', 'agradecemos'];
const GREETING_KEYWORDS = ['bom dia', 'boa tarde', 'boa noite', 'oi', 'olá', 'ola', 'opa', 'e aí', 'e ai', 'eae', 'tudo bem', 'tudo certo'];
const APOLOGY_KEYWORDS = ['desculp', 'perdao', 'perdão', 'foi mal', 'me enganei', 'foi sem querer'];

const THANKS_REPLIES = [
  'De nada! Ficamos à disposição.',
  'Por nada! Se surgir qualquer questão jurídica, estamos por aqui.',
  'Imagina! Qualquer coisa, é só chamar.',
  'Que bom que pudemos ajudar! Conte conosco.'
];

const APOLOGY_REPLIES = [
  'Imagina, sem problemas! Estamos à disposição sempre que precisar.',
  'Sem problemas! Qualquer coisa, é só chamar.',
  'Não se preocupe! Conte conosco para o que precisar.'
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

export function getThanksReply() {
  const idx = Math.floor(Math.random() * THANKS_REPLIES.length);
  return THANKS_REPLIES[idx];
}

export function detectApology(text) {
  if (!text) return false;
  const lower = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return APOLOGY_KEYWORDS.some(k => lower.includes(k));
}

export function getApologyReply() {
  const idx = Math.floor(Math.random() * APOLOGY_REPLIES.length);
  return APOLOGY_REPLIES[idx];
}

export function correctCommonMistakes(userInput, botOutput, assistantProfile = null) {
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
    return getThanksReply();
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
