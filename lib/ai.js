import { getClientTitle } from './genderFromName.js';
import { safeLog, safeError } from './safeLogger.js';
import { correctCommonMistakes, getGreeting } from './bot-responses.js';
import {
  buildMatrixLegacyProfile,
  buildLegacyAiPrimaryFullPrompt,
  buildGenericAiPrimaryFullPrompt,
  buildAiFallbackFullPrompt
} from './assistantProfiles.js';

function getFirstName(clientName) {
  if (!clientName) return null;
  const first = String(clientName).trim().split(/\s+/)[0];
  if (!first) return null;
  return first;
}

const GEMINI_API_KEY = process.env.GOOGLE_AI_API_KEY;
const GEMINI_API_URL_PRIMARY = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${GEMINI_API_KEY}`;
const GEMINI_API_URL_FALLBACK = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${GEMINI_API_KEY}`;

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_SYSTEM_PROMPT = 'Você é um assistente jurídico interno de um escritório de advocacia brasileiro. Responda apenas o que foi solicitado, sem saudações.';

// Fallback gratuito (Groq — API OpenAI-compatível) quando ambos os modelos
// Gemini falham. Inativo sem GROQ_API_KEY configurada.
async function askGroq(systemPrompt, userPrompt, timeoutMs = 12000) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return null;
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(GROQ_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      }),
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (!response.ok) {
      safeLog('warn', 'groq_fallback_rejected', { provider: 'groq', model, status: response.status });
      return null;
    }
    const data = await response.json();
    const text = data.choices?.[0]?.message?.content;
    safeLog('info', 'groq_fallback_success', { provider: 'groq', model, responseLength: text?.length || 0 });
    return text || null;
  } catch (error) {
    clearTimeout(timeout);
    safeError('groq_fallback_failed', error, { provider: 'groq', model });
    return null;
  }
}



export async function askGemini(prompt, conversationHistory = '', conversation = null, assistantProfile = null) {
  const profile = assistantProfile || buildMatrixLegacyProfile();
  const firstTurn = !conversationHistory || conversationHistory.trim() === '';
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
      const laborCalc = (profile.featureLaborCalculator !== false && laborContextActive && (conversation._laborCalculation || conversation.intake_data?.laborCalculation)) || null;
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

    const greeting = getGreeting();
    const fullPrompt = profile.legacyMatrix
      ? buildLegacyAiPrimaryFullPrompt({ prompt, conversationHistory, contextBlock, firstTurn, greeting })
      : buildGenericAiPrimaryFullPrompt({ prompt, conversationHistory, contextBlock, firstTurn, greeting, profile });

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
          parts: [{ text: profile.systemPrompt }]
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
      return correctCommonMistakes(prompt, text, profile) || 'Desculpe, não consegui gerar uma resposta.';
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
    const fullPrompt = buildAiFallbackFullPrompt({
      prompt,
      conversationHistory,
      firstTurn,
      greeting: fallbackGreeting
    });

    const response = await fetch(GEMINI_API_URL_FALLBACK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: {
          parts: [{ text: profile.systemPrompt }]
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
    return correctCommonMistakes(prompt, text, profile) || 'Desculpe, não consegui gerar uma resposta.';
  } catch (error) {
    safeError('gemini_both_failed', error, {
      provider: 'gemini'
    });
    const groqPrompt = buildAiFallbackFullPrompt({
      prompt,
      conversationHistory,
      firstTurn,
      greeting: firstTurn ? getGreeting() : null
    });
    const groqText = await askGroq(profile.systemPrompt, groqPrompt);
    if (groqText) {
      return correctCommonMistakes(prompt, groqText, profile) || 'Desculpe, não consegui gerar uma resposta.';
    }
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

  const groq = await askGroq(GROQ_SYSTEM_PROMPT, prompt, 15000);
  if (groq) return groq;

  throw new Error('IA indisponível (Gemini e Groq falharam)');
}
