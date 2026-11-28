import { getClientTitle } from './genderFromName.js';
import { safeLog, safeError } from './safeLogger.js';
import { correctCommonMistakes } from './bot-responses.js';
import { SYSTEM_PROMPT } from './systemPrompt.js';

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function getFirstName(clientName) {
  if (!clientName) return null;
  const first = String(clientName).trim().split(/\s+/)[0];
  if (!first) return null;
  return first;
}

const GEMINI_API_KEY = process.env.GOOGLE_AI_API_KEY;
const GEMINI_API_URL_PRIMARY = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${GEMINI_API_KEY}`;
const GEMINI_API_URL_FALLBACK = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${GEMINI_API_KEY}`;



export async function askGemini(prompt, conversationHistory = '', conversation = null) {
  try {
    safeLog('info', 'gemini_request_start', {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      hasApiKey: !!GEMINI_API_KEY
    });

    let contextParts = [];

    if (conversation) {
      // Dados legados do formulário antigo (case_summary, intake_data.answers)
      // NÃO entram no contexto: foram gravados por perguntas fixas antigas e
      // podem misturar assuntos. Não são apagados do banco.
      if (conversation.case_summary) {
        safeLog('info', 'legacy_summary_excluded', {});
      }
      if (conversation.intake_data?.answers && Object.keys(conversation.intake_data.answers).length > 0) {
        safeLog('info', 'intake_answers_excluded', { fieldsCount: Object.keys(conversation.intake_data.answers).length });
      }
      // A estimativa só entra no contexto quando a mensagem atual é trabalhista
      // ou pergunta de valores — nunca como contexto permanente a cada turno.
      const laborRelevantNow = /(trabalh|empreg|salari|demit|demiss|dispens|fgts|carteira|patr[aã]o|empregador|rescis|verbas?|f[eé]rias|indeniza|acerto|13[ºo°]|aviso[-\s]?pr[eé]vio|quanto|valor)/i.test(prompt || '');
      const laborContextActive = conversation.intake_data?.laborContextActive !== false;
      const laborCalc = (laborContextActive && (conversation._laborCalculation || conversation.intake_data?.laborCalculation)) || null;
      if (laborCalc && laborCalc.totalEstimated != null && Array.isArray(laborCalc.items) && laborRelevantNow) {
        const itemsSummary = laborCalc.items
          .filter(i => i.status === 'calculated' && i.amount > 0)
          .map(i => `${i.name}: R$ ${i.amount.toFixed(2)}`)
          .join('; ');
        contextParts.push(`ESTIMATIVA TRABALHISTA JÁ CALCULADA: ${itemsSummary}. Total: R$ ${laborCalc.totalEstimated.toFixed(2)}. Use esses valores exatos somente se a mensagem atual pedir valores, sem recalcular e sem repetir a estimativa inteira. Valores monetários citados no histórico da conversa NÃO são cálculo válido e devem ser ignorados.`);
        safeLog('info', 'labor_estimate_context_injected', { itemsCount: laborCalc.items.length });
      } else if (laborCalc && !laborRelevantNow) {
        safeLog('info', 'labor_estimate_context_skipped', { reason: 'message_not_labor_related' });
      }
    }

    const contextBlock = contextParts.length > 0
      ? `CONTEXTO ATUAL DO ATENDIMENTO:\n${contextParts.join('\n')}\n\n`
      : '';

    const historyBlock = conversationHistory
      ? `HISTÓRICO DAS ÚLTIMAS 4H (MAIS RECENTES POR ÚLTIMO):\n${conversationHistory}\n\n`
      : '';

    const firstTurn = !conversationHistory || conversationHistory.trim() === '';
    const noRepeatRule = firstTurn
      ? 'Se a primeira mensagem for uma saudação, responda com o CUMPRIMENTO informado acima e depois à pergunta. Se a mensagem já apresentar um caso ou pergunta, responda com o CUMPRIMENTO e depois diretamente, sem "Olá".'
      : 'O histórico já existe. NÃO se apresente, NÃO diga "Olá", "Oi" ou cumprimente novamente. Responda DIRETAMENTE ao assunto.';

    const greeting = getGreeting();
    const saudacaoBlock = firstTurn ? `CUMPRIMENTO: ${greeting}\n\n` : '';

    const fullPrompt = `${saudacaoBlock}${contextBlock}${historyBlock}NOVA MENSAGEM DO CLIENTE: ${prompt}\n\nDIRETRIZES PARA ESTA RESPOSTA:\n- ${noRepeatRule}\n- VERACIDADE E CONTRATOS: NUNCA diga 'localizei seu registro no sistema', 'analisei seu contrato' ou invente números de parcelas de financiamento ou dívidas de terceiros. NÃO administramos financiamentos, boletos bancários ou contratos de parcelas de veículos de terceiros. NUNCA use a frase 'A Neves & Costa é um escritório de advocacia' (é redundante, vá direto ao esclarecimento). Se o cliente perguntar por parcelas ou contrato de financiamento, esclareça isso diretamente.\n- LOCALIZAÇÃO, SITE E CONVÊNIO: O escritório fica em Itamaraju/BA, no extremo sul da Bahia, e atende clientes de outras localidades de forma digital em todo o Brasil (site: www.nevesecosta.com.br). Não possuímos CNPJ, não emitimos boletos, não cobramos valores e não temos convênio com bancos ou financeiras. Você pode informar Itamaraju/BA e o site quando perguntarem por cidade/localização. NUNCA invente outra sede, filial, endereço, telefone de outra cidade ou CNPJ.
- PESSOAS E SÓCIOS: Não confirme nem invente nomes de advogados, sócios, funcionários ou colaboradores do escritório. Quando pedirem para falar com alguém, pergunte o assunto e encaminhe à equipe humana sem nomear nenhuma pessoa.\n- Se a mensagem mencionar CNPJ, boleto, "Neves Costa" (sem &), "outro escritório" ou cobrança/boleto atribuídos a nós e o esclarecimento ainda NÃO tiver sido dito no histórico, então o esclarecimento é a prioridade máxima, sem passar nosso telefone. Palavras como "financiamento", "consórcio", "banco" ou "dívida" sozinhas são tipos de caso e NÃO devem gerar esclarecimento. Depois de esclarecer, NÃO ofereça outros serviços e NÃO liste áreas de atuação.
- Se o esclarecimento sobre boleto/cobrança/Neves Costa JÁ tiver sido dito no histórico e o cliente continuar mencionando o boleto/nome no documento, NÃO repita o esclarecimento inicial. Reconheça a preocupação, peça para conferir a grafia exata e o CNPJ que consta no documento de terceiros (nunca do escritório, que não possui CNPJ), e oriente a não fazer o pagamento antes de confirmar a origem. Não ofereça telefone.\n- Não peça nome, e-mail ou telefone que já estiverem no histórico ou no contexto.\n- Responda como Jhon, parágrafos curtos e arejados (quebra dupla entre blocos de pensamento/saudação e perguntas), sem listas, sem telefone a menos que o cliente peça explicitamente.`;

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      safeLog('warn', 'gemini_timeout', {
        provider: 'gemini',
        timeoutMs: 12000
      });
      controller.abort();
    }, 12000);

    safeLog('info', 'gemini_fetch_start', {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite'
    });
    const response = await fetch(GEMINI_API_URL_PRIMARY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: SYSTEM_PROMPT }]
        },
        contents: [
          {
            parts: [{ text: fullPrompt }]
          }
        ]
      }),
      signal: controller.signal
    });

    clearTimeout(timeout);
    safeLog('info', 'gemini_fetch_status', {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      status: response.status
    });

    if (response.ok) {
      const data = await response.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      safeLog('info', 'gemini_response_success', {
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        responseLength: text?.length || 0
      });
      return correctCommonMistakes(prompt, text) || 'Desculpe, não consegui gerar uma resposta.';
    }

    safeLog('warn', 'gemini_fallback', {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      status: response.status,
      fallbackModel: 'gemini-3.1-flash-lite'
    });
  } catch (error) {
    safeError('gemini_primary_failed', error, {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite'
    });
  }

  try {
    safeLog('info', 'gemini_fallback_start', {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite'
    });
    const fallbackGreeting = firstTurn ? getGreeting() : null;
    const fallbackPrefix = firstTurn
      ? `CUMPRIMENTO: ${fallbackGreeting}\n\n`
      : '';
    const fullPrompt = conversationHistory
      ? `${fallbackPrefix}HISTÓRICO DA CONVERSA:\n${conversationHistory}\n\nNOVA MENSAGEM DO CLIENTE: ${prompt}`
      : `${fallbackPrefix}${prompt}`;

    const response = await fetch(GEMINI_API_URL_FALLBACK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: SYSTEM_PROMPT }]
        },
        contents: [
          {
            parts: [{ text: fullPrompt }]
          }
        ]
      })
    });

    if (!response.ok) {
      const errorBody = await response.text();
      safeError('gemini_fallback_api_error', new Error(`Gemini 3.1 API error: ${response.status} ${response.statusText}`), {
        provider: 'gemini',
        model: 'gemini-3.1-flash-lite',
        status: response.status,
        statusText: response.statusText
      });
      // console.error('[GEMINI] Corpo omitido');
      throw new Error(`Erro na API Gemini: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    safeLog('info', 'gemini_fallback_success', {
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      responseLength: text?.length || 0
    });
    return correctCommonMistakes(prompt, text) || 'Desculpe, não consegui gerar uma resposta.';
  } catch (error) {
    safeError('gemini_both_failed', error, {
      provider: 'gemini'
    });
    throw error;
  }
}

/**
 * Variante de askGemini para análises internas (não é chat com cliente).
 * Reusa os mesmos modelos/endpoints, mas sem o envelope de persona "Jhon"
 * e sem o pós-processamento correctCommonMistakes, para preservar
 * saídas estruturadas (JSON). Retorna o texto bruto da resposta.
 */
export async function askGeminiJson(prompt) {
  const call = async (url, model) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: {
            parts: [{ text: 'Você é um assistente jurídico interno de um escritório de advocacia brasileiro. Responda apenas o que foi solicitado, sem saudações.' }]
          },
          contents: [{ parts: [{ text: prompt }] }]
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (!response.ok) return null;
      const data = await response.json();
      return data.candidates?.[0]?.content?.parts?.[0]?.text || null;
    } catch (error) {
      clearTimeout(timeout);
      safeError('gemini_json_call_failed', error, { provider: 'gemini', model });
      return null;
    }
  };

  const primary = await call(GEMINI_API_URL_PRIMARY, 'gemini-3.5-flash-lite');
  if (primary) return primary;

  const fallback = await call(GEMINI_API_URL_FALLBACK, 'gemini-3.1-flash-lite');
  if (fallback) return fallback;

  throw new Error('Gemini indisponível (primário e fallback falharam)');
}
