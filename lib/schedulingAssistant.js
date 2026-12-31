/**
 * Maquina de estados do agendamento assistido por WhatsApp.
 *
 * Regra central (igual ao restante do pipeline): o LLM nunca inventa horarios.
 * Os slots oferecidos sao SEMPRE saída do availabilityEngine (grade semanal -
 * feriados - bloqueios - ocupados - antecedencia minima). O estado da conversa
 * fica em conversations.intake_data.scheduling (JSONB, mesmo padrao dos
 * demais contextos do intake).
 *
 * Fluxo:
 *   (sem estado) + intencao de agendar  -> oferta de ate 4 slots (step 'offer')
 *   (step 'offer') + escolha valida     -> INSERT atomico em appointments
 *                                        (exclusion constraint = ultima linha
 *                                        contra double-booking) -> 'done'
 *   (step 'offer') + abandono explicito -> limpa estado, reply de despedida
 *   (step 'offer') + entrada confusa    -> reoferece 1x; na 2a libera o fluxo
 */

import {
  computeAvailableSlots,
  isAssistantBookingReady,
  civilPartsOf,
  todayCivil,
  addDaysCivil
} from './availabilityEngine';
import { safeError } from './safeLogger';

export const SCHEDULING_KEY = 'scheduling';
const MAX_OFFER = 4;
const WEEKDAY_FULL = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const WEEKDAY_TOKENS = ['domingo', 'segunda', 'terça', 'terca', 'quarta', 'quinta', 'sexta', 'sábado', 'sabado'];
const ORDINALS = ['primeir', 'segund', 'terceir', 'quart'];

const BOOKING_INTENT = new RegExp(
  '\\b(' +
  'agend(ar|amento|a|ei|e)|' +
  'marc(ar|a|ar\\s+um|ar\\s+uma)\\s+(um\\s+|uma\\s+)?(hor[áa]rio|atendimento|consulta|reuni[ãa]o|conversa|visita)|' +
  'hor[áa]rio\\s+(dispon[íi]vel|livre|de\\s+atendimento)|' +
  'quero\\s+(marcar|agendar|ser\\s+atendid[oa])|' +
  '(pode|d[áa]|consegue)\\s+(me\\s+)?(atender|me\\s+receber)|' +
  'atendimento\\s+(presencial|com\\s+(o\\s+)?(advogado|doutor|dra\\.?|dr\\.?))|' +
  'tem\\s+(hor[áa]rio|vaga|atendimento)|' +
  '(disponibilidade|vaga)\\s+(de|para)\\s+(hor[áa]rio|atendimento|consulta)' +
  ')\\b',
  'i'
);

const ESCAPE_INTENT = /\b(deixa\s+(pra\s+l[áa]|quieto)|cancela(r)?|desisto|outro\s+assunto|n[ãa]o\s+quero\s+mais|depois\s+(eu\s+)?(vejo|falo|decido)|esquece|mudei\s+de\s+ideia)(?![a-zA-ZÀ-ÿ0-9_])/i;
const CONFIRM_GENERIC = /^(sim|ok|pode\s+ser|confirmo|confirmar|isso|bora|fechado|combinado|perfeito|beleza|t[áa]\s+bom)[.!\s]*$/i;

/** Intenção de agendar numa mensagem livre. */
export function hasBookingIntent(text) {
  return !!text && BOOKING_INTENT.test(text);
}

/** Hora formatada do slot em Sao_Paulo ("10h", "14h30"). */
export function slotTimeLabel(startsAt) {
  const p = civilPartsOf(startsAt);
  return p.minute ? `${p.hour}h${String(p.minute).padStart(2, '0')}` : `${p.hour}h`;
}

/** "sexta-feira, 08/01 às 10h" */
export function slotFullLabel(startsAt) {
  const p = civilPartsOf(startsAt);
  const wd = WEEKDAY_FULL[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()];
  return `${wd}, ${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')} às ${slotTimeLabel(startsAt)}`;
}

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Interpreta a escolha do cliente entre os slots oferecidos.
 * Retorna o indice (0-based) ou null se nao identificou.
 */
export function parseSlotChoice(text, slots) {
  if (!text || !slots?.length) return null;
  const t = normalize(text).trim();

  const weekdayOf = (startsAt) => {
    const p = civilPartsOf(startsAt);
    return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  };

  // Numero direto: "1", "opcao 3", "numero 2", "a 2", "item 4"
  const direct = t.match(/^(?:(?:opcao|numero|num|item|a|o)\s*)?([1-4])\s*$/)
    || t.match(/\b(?:opcao|numero|num|item)\s*([1-4])\b/);
  if (direct) {
    const idx = Number(direct[1]) - 1;
    if (idx < slots.length) return idx;
  }

  // "amanhã"
  if (/\bamanha\b/.test(t)) {
    const tomorrow = addDaysCivil(todayCivil(), 1);
    const idx = slots.findIndex((s) => civilPartsOf(s.startsAt).dateOnly === tomorrow);
    if (idx >= 0) return idx;
  }

  // "dia 12"
  const dayMatch = t.match(/\bdia\s+(\d{1,2})\b/);
  const dayNum = dayMatch ? Number(dayMatch[1]) : null;

  // Hora mencionada: "as 10h", "10h", "14 horas", "9:00"
  const hourMatch = t.match(/(\d{1,2})\s*(?:h(?:oras?)?|:00)/);
  const hour = hourMatch ? Number(hourMatch[1]) : null;

  // Dia da semana. "segunda" e ambigua com o ordinal "segunda opcao":
  // so conta como dia se NAO vier seguida de "opcao".
  const wdMap = [0, 1, 2, 2, 3, 4, 5, 6, 6];
  let weekday = null;
  for (let k = 0; k < WEEKDAY_TOKENS.length; k++) {
    const w = WEEKDAY_TOKENS[k];
    if (!new RegExp(`\\b${w}\\b`).test(t)) continue;
    if (w === 'segunda' && new RegExp('\\bsegunda\\s+opcao\\b').test(t)) continue;
    weekday = wdMap[k];
    break;
  }

  // Combina pistas quando ha mais de uma
  if (hour !== null && weekday !== null) {
    const idx = slots.findIndex((s) => civilPartsOf(s.startsAt).hour === hour && weekdayOf(s.startsAt) === weekday);
    if (idx >= 0) return idx;
  }
  if (hour !== null) {
    const idx = slots.findIndex((s) => civilPartsOf(s.startsAt).hour === hour);
    if (idx >= 0) return idx;
  }
  if (dayNum !== null) {
    const idx = slots.findIndex((s) => civilPartsOf(s.startsAt).day === dayNum);
    if (idx >= 0) return idx;
  }
  if (weekday !== null) {
    const idx = slots.findIndex((s) => weekdayOf(s.startsAt) === weekday);
    if (idx >= 0) return idx;
  }

  // Ordinais: "primeira opção", "o segundo", "a terceira"
  for (let i = 0; i < ORDINALS.length && i < slots.length; i++) {
    if (t.includes(ORDINALS[i])) return i;
  }

  // Confirmacao generica: so vale com 1 opcao
  if (CONFIRM_GENERIC.test(t) && slots.length === 1) return 0;

  return null;
}

/** Texto da oferta com opcoes numeradas. */
export function buildOfferMessage(slots, clientName) {
  const greet = clientName && clientName !== 'Cliente' ? `${clientName}, ` : '';
  const lines = slots.slice(0, MAX_OFFER).map((s, i) => `${i + 1}️⃣ ${slotFullLabel(s.startsAt)}`);
  return `${greet}que ótimo! 🗓️ Tenho estes horários disponíveis para atendimento:\n\n${lines.join('\n')}\n\nMe responde com o número da opção que prefere (1, 2${slots.length > 2 ? ', 3' : ''}${slots.length > 3 ? ' ou 4' : ''}) ou com o dia/horário. Se preferir outro momento, é só me dizer.`;
}

const NO_SLOTS_MESSAGE = 'No momento não encontrei horários livres na agenda do escritório nos próximos dias. Posso te passar para a equipe verificar um encaixe, ou tento novamente mais tarde — o que prefere?';
const ABANDON_MESSAGE = 'Sem problemas! Se quiser agendar um atendimento depois, é só me pedir por aqui. 😊';
const REOFFER_SUFFIX = '\n\nMe responde com o número da opção (ex.: 1) ou o dia/horário que prefere. Se mudou de ideia, é só falar "deixa pra lá".';

/**
 * Executa um turno do fluxo de agendamento.
 * @returns {Promise<{handled:boolean, reply?:string, state?:object|null, booked?:object, notifyOffice?:object}>}
 *   state=null limpa o estado; state=objeto persiste; handled=false libera o pipeline normal.
 */
export async function handleSchedulingTurn({ conversation, textBody, supabase, officeId, clientName, normalizedPhone, suppressScheduling }) {
  const state = conversation?.intake_data?.[SCHEDULING_KEY] || null;

  // Contexto de confusão Neves Costa / boleto / cobrança de terceiros:
  // nunca oferecer agendamento — o assunto é a cobrança, não contratar o escritório.
  // Se havia uma oferta em andamento, limpa o estado e devolve pro pipeline.
  if (suppressScheduling) {
    return state ? { handled: false, state: null } : { handled: false };
  }

  // ---- Estado ativo: aguardando escolha ----
  if (state?.step === 'offer' && Array.isArray(state.slots) && state.slots.length) {
    if (ESCAPE_INTENT.test(textBody)) {
      return { handled: true, reply: ABANDON_MESSAGE, state: null };
    }

    const idx = parseSlotChoice(textBody, state.slots);
    if (idx === null || idx === undefined) {
      const unclearCount = (state.unclearCount || 0) + 1;
      if (unclearCount >= 2) {
        // Duas entradas confusas seguidas: solta o fluxo pro pipeline normal
        return { handled: false, state: null };
      }
      return {
        handled: true,
        reply: 'Hmm, não identifiquei a opção. São essas as disponíveis:\n\n' +
          state.slots.slice(0, MAX_OFFER).map((s, i) => `${i + 1}️⃣ ${slotFullLabel(s.startsAt)}`).join('\n') +
          REOFFER_SUFFIX,
        state: { ...state, unclearCount }
      };
    }

    const chosen = state.slots[idx];
    const { data: saved, error } = await supabase
      .from('appointments')
      .insert({
        office_id: officeId,
        conversation_id: conversation.id,
        client_name: clientName || 'Cliente',
        client_phone: normalizedPhone || null,
        starts_at: chosen.startsAt,
        ends_at: chosen.endsAt,
        status: 'confirmed',
        origin: 'assistant'
      })
      .select()
      .single();

    if (error && (error.code === '23P01' || error.code === '23505')) {
      // Corrida: o slot acabou de ser ocupado — recalcula e reoferece
      const { days } = await computeAvailableSlots({ supabase, officeId });
      const fresh = days.flatMap((d) => d.slots).slice(0, MAX_OFFER);
      if (!fresh.length) {
        return { handled: true, reply: NO_SLOTS_MESSAGE, state: null };
      }
      return {
        handled: true,
        reply: `Opa, esse horário acabou de ser reservado! 😅 Mas tenho estas outras opções:\n\n${fresh.map((s, i) => `${i + 1}️⃣ ${slotFullLabel(s.startsAt)}`).join('\n')}${REOFFER_SUFFIX}`,
        state: { step: 'offer', slots: fresh, offeredAt: new Date().toISOString() }
      };
    }
    if (error) throw error;

    return {
      handled: true,
      booked: saved,
      state: { step: 'done', appointmentId: saved.id, bookedAt: new Date().toISOString() },
      reply: `Prontinho, ${clientName && clientName !== 'Cliente' ? clientName : 'você'}! ✅ Agendei seu atendimento para *${slotFullLabel(saved.starts_at)}*.\n\nSe surgir algum imprevisto, é só me avisar por aqui que a gente remarca.`,
      notifyOffice: {
        clientName: clientName || 'Cliente',
        phone: normalizedPhone || null,
        startsAt: saved.starts_at,
        appointmentId: saved.id
      }
    };
  }

  // ---- Sem estado: detectar intencao de agendar ----
  if (!hasBookingIntent(textBody)) return { handled: false };

  // Conversa marcada recentemente como confusão Neves Costa (aviso institucional
  // enviado nos ultimos 30 dias): o assunto e cobranca de terceiros, nao agenda.
  const identityAt = conversation?.intake_data?.identity_notice_sent_at;
  if (identityAt && Date.now() - new Date(identityAt).getTime() < 30 * 24 * 3600 * 1000) {
    return { handled: false };
  }

  const { data: config } = await supabase
    .from('office_availability')
    .select('*')
    .eq('office_id', officeId)
    .maybeSingle();

  if (!isAssistantBookingReady(config)) {
    // Escritorio nao configurou agendamento assistido: nao intercepta, fluxo normal
    return { handled: false };
  }

  const { days } = await computeAvailableSlots({ supabase, officeId });
  const slots = days.flatMap((d) => d.slots).slice(0, MAX_OFFER);

  if (!slots.length) {
    return { handled: true, reply: NO_SLOTS_MESSAGE, state: null };
  }

  return {
    handled: true,
    reply: buildOfferMessage(slots, clientName),
    state: { step: 'offer', slots, offeredAt: new Date().toISOString() }
  };
}

/** Notifica o escritorio (whatsapp_alerts_phone) sobre o agendamento. Nunca lanca. */
export async function notifyOfficeBooking({ supabase, officeId, booking, sendWhatsAppMessage, log = () => {} }) {
  try {
    const { data: settings } = await supabase
      .from('office_assistant_settings')
      .select('whatsapp_alerts_phone')
      .eq('office_id', officeId)
      .maybeSingle();
    const phone = String(settings?.whatsapp_alerts_phone || '').replace(/\D/g, '');
    if (!phone) return false;
    const text = `📅 *Novo agendamento pelo assistente*\n\nCliente: ${booking.clientName}\nTelefone: ${booking.phone || '-'}\nHorário: ${slotFullLabel(booking.startsAt)}\n\nVeja em Calendário → Horários & Agendamentos.`;
    await sendWhatsAppMessage(phone, text);
    log('scheduling_office_notified');
    return true;
  } catch (e) {
    safeError('scheduling_office_notify_failed', e, { officeId });
    return false;
  }
}
