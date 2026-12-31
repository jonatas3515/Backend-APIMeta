import { createClient } from '@supabase/supabase-js';
import { sendOfficeNotification } from '@/lib/officeNotify';
import { safeLog, safeError } from '@/lib/safeLogger';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const CRON_SECRET = process.env.CRON_SECRET;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

// Janela de atendimento do WhatsApp Business: 24h apos a ultima mensagem do
// cliente. Passado disso, a Meta rejeita mensagens livres (erro 131047) e as
// notificacoes do escritorio deixam de chegar ao numero de alertas.
// Alertamos aos 23h40 para dar margem de resposta antes do fechamento.
export const KEEPALIVE_AFTER_MS = (23 * 60 + 40) * 60 * 1000; // 23h40
// Se a janela ja estourou ha muito tempo, nao tenta de novo a cada execucao:
// o estado window_keepalive_for marca que aquele inbound ja foi tentado.
const REMINDER_TEXT =
  '⏰ *Lembrete do assistente*\n\n' +
  'Faz quase 24h desde a sua última mensagem por aqui. Se a janela fechar, eu não consigo mais te mandar as notificações do escritório (agenda, prazos, aniversários).\n\n' +
  'Responde qualquer coisa nesta conversa pra manter tudo ativo. 🙂';

function digits(s) {
  return String(s || '').replace(/\D/g, '');
}

// Decide se deve enviar o lembrete para este inbound.
// Retorna 'send' | 'skip_recent' | 'skip_already_sent' | 'skip_no_inbound'
export function decideKeepalive({ lastInboundId, lastInboundAt, keepaliveFor, nowMs }) {
  if (!lastInboundId || !lastInboundAt) return 'skip_no_inbound';
  if (keepaliveFor === lastInboundId) return 'skip_already_sent';
  const elapsed = nowMs - new Date(lastInboundAt).getTime();
  return elapsed >= KEEPALIVE_AFTER_MS ? 'send' : 'skip_recent';
}

export default async function handler(req, res) {
  // Autorizacao: Bearer CRON_SECRET (Vercel cron/manual) OU o token gerado na
  // tabela _internal_secrets (chamador pg_cron do Supabase — Hobby nao permite
  // cron < 1x/dia na Vercel).
  const authHeader = req.headers.authorization || '';
  let authorized = !!CRON_SECRET && authHeader === `Bearer ${CRON_SECRET}`;
  if (!authorized && supabase && authHeader.startsWith('Bearer ')) {
    const { data: sec } = await supabase
      .from('_internal_secrets')
      .select('value')
      .eq('name', 'window_keepalive')
      .maybeSingle();
    authorized = !!sec?.value && authHeader === `Bearer ${sec.value}`;
  }
  if (!authorized) {
    return res.status(401).json({ error: 'Não autorizado' });
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  const results = { scanned: 0, sent: 0, skipped: 0, errors: 0, details: [] };
  const nowMs = Date.now();

  try {
    const { data: settings, error: settingsErr } = await supabase
      .from('office_assistant_settings')
      .select('office_id, whatsapp_alerts_phone')
      .not('whatsapp_alerts_phone', 'is', null);
    if (settingsErr) throw settingsErr;

    for (const row of settings || []) {
      const phone = digits(row.whatsapp_alerts_phone);
      if (!phone) continue;
      // Sufixo dos ultimos 8-9 digitos cobre formatos com/sem codigo de pais.
      const suffix = phone.slice(-9);
      const { data: convs } = await supabase
        .from('conversations')
        .select('id, intake_data, client_phone, client_phone_normalized')
        .eq('office_id', row.office_id)
        .or(`client_phone.ilike.%${suffix},client_phone_normalized.ilike.%${suffix}`)
        .limit(1);
      const conv = convs?.[0];
      if (!conv) {
        results.skipped++;
        results.details.push({ office: row.office_id, status: 'no_conversation' });
        continue;
      }

      results.scanned++;
      const { data: lastIn } = await supabase
        .from('messages')
        .select('id, created_at')
        .eq('conversation_id', conv.id)
        .eq('direction', 'inbound')
        .order('created_at', { ascending: false })
        .limit(1);
      const inbound = lastIn?.[0];

      const decision = decideKeepalive({
        lastInboundId: inbound?.id,
        lastInboundAt: inbound?.created_at,
        keepaliveFor: conv.intake_data?.window_keepalive_for,
        nowMs
      });

      if (decision !== 'send') {
        results.skipped++;
        results.details.push({ office: row.office_id, status: decision });
        continue;
      }

      let waMessageId = null;
      let sendOk = false;
      try {
        const notify = await sendOfficeNotification({ officeId: row.office_id, phone, text: REMINDER_TEXT });
        if (!notify.sent) {
          results.skipped++;
          results.details.push({ office: row.office_id, status: 'no_channel' });
          continue;
        }
        waMessageId = notify.result;
        sendOk = !!waMessageId;
      } catch (sendErr) {
        // Janela provavelmente ja fechada — a Meta rejeita. Nao e fatal.
        safeError('window_keepalive_send_failed', sendErr, { officeId: row.office_id });
        results.errors++;
      }

      // Registra a tentativa no historico da conversa (mesmo em falha, como tentativa)
      try {
        await supabase.from('messages').insert({
          conversation_id: conv.id,
          text: REMINDER_TEXT,
          sender_type: 'bot',
          direction: 'outbound',
          content_type: 'text',
          wa_message_id: waMessageId || undefined,
          status: sendOk ? 'sent' : 'failed'
        });
      } catch {}

      // Marca o inbound como ja alertado — so repete se houver interacao nova
      const nextIntake = { ...(conv.intake_data || {}), window_keepalive_for: inbound.id, window_keepalive_at: new Date(nowMs).toISOString() };
      try {
        await supabase
          .from('conversations')
          .update({ intake_data: nextIntake })
          .eq('id', conv.id);
      } catch {}

      if (sendOk) {
        results.sent++;
        results.details.push({ office: row.office_id, status: 'sent' });
        safeLog('window_keepalive_sent', { officeId: row.office_id });
      } else {
        results.details.push({ office: row.office_id, status: 'send_failed' });
      }
    }

    return res.status(200).json({ success: true, ...results });
  } catch (error) {
    safeError('window_keepalive_error', error, {});
    return res.status(500).json({ error: 'Erro interno' });
  }
}
