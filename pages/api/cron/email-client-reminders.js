import { createClient } from '@supabase/supabase-js';
import { sendUserGmail, hasGmailScope } from '@/lib/gmail';
import { safeError } from '@/lib/safeLogger';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const TIMEZONE = 'America/Bahia';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const supabaseAdmin = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

function getTomorrowStr() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });
  const today = new Date(`${map.year}-${map.month}-${map.day}T12:00:00Z`);
  const tomorrow = new Date(today.getTime() + 86400000);
  return tomorrow.toISOString().slice(0, 10);
}

function formatDate(dateStr) {
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

function buildEmail(caseItem, clientName, officeName, dateStr) {
  const subject = `Lembrete: compromisso agendado para amanhã (${formatDate(dateStr)})`;
  const lines = [
    `Olá, ${clientName || 'cliente'}!`,
    '',
    `Este é um lembrete automático do escritório ${officeName}.`,
    `Você possui um compromisso agendado para amanhã, ${formatDate(dateStr)}:`,
    '',
    `• ${caseItem.title || 'Compromisso processual'}`,
    caseItem.deadline_type ? `  Tipo: ${caseItem.deadline_type}` : null,
    caseItem.court_division || caseItem.judicial_district
      ? `  Local: ${[caseItem.court_division, caseItem.judicial_district].filter(Boolean).join(' • ')}`
      : null,
    '',
    'Qualquer dúvida, entre em contato com o escritório.',
    '',
    `${officeName}`
  ].filter((line) => line !== null);
  return { subject, text: lines.join('\n') };
}

async function alreadySent(dedupKey) {
  const { data } = await supabaseAdmin
    .from('office_sent_emails')
    .select('id')
    .eq('dedup_key', dedupKey)
    .limit(1);
  return !!(data && data.length);
}

async function logEmail(row) {
  await supabaseAdmin.from('office_sent_emails').insert(row);
}

/**
 * GET/POST /api/cron/email-client-reminders
 * Lembretes D-1 por e-mail aos clientes — por escritório (opt-in), remetente
 * = usuário responsável pelo caso com escopo gmail.send concedido.
 */
export default async function handler(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = req.headers.authorization;
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Não autorizado' });
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  const tomorrowStr = getTomorrowStr();
  const results = { date: tomorrowStr, sent: 0, skipped: 0, failed: 0, details: [] };

  try {
    // Escritórios com o recurso habilitado
    const { data: settings, error: settingsErr } = await supabaseAdmin
      .from('office_assistant_settings')
      .select('office_id, office_display_name')
      .eq('feature_email_deadline_reminder', true);

    if (settingsErr) throw settingsErr;
    if (!settings || settings.length === 0) {
      return res.status(200).json({ ...results, message: 'Nenhum escritório habilitado' });
    }

    const officeIds = settings.map(s => s.office_id);
    const officeName = Object.fromEntries(settings.map(s => [s.office_id, s.office_display_name || 'Escritório']));

    // Casos com prazo amanhã nos escritórios habilitados
    const { data: cases, error: casesErr } = await supabaseAdmin
      .from('cases')
      .select('id, title, deadline_date, deadline_type, court_division, judicial_district, office_id, conversation_id, assigned_user_id')
      .in('office_id', officeIds)
      .eq('deadline_date', tomorrowStr)
      .neq('status', 'encerrado');

    if (casesErr) throw casesErr;
    if (!cases || cases.length === 0) {
      return res.status(200).json({ ...results, message: 'Sem compromissos para amanhã' });
    }

    // Clientes (conversas) dos casos
    const conversationIds = [...new Set(cases.map(c => c.conversation_id).filter(Boolean))];
    const { data: clients } = await supabaseAdmin
      .from('conversations')
      .select('id, client_name, email')
      .in('id', conversationIds);
    const clientById = Object.fromEntries((clients || []).map(c => [c.id, c]));

    for (const caseItem of cases) {
      const dedupKey = `deadline:${caseItem.id}:${tomorrowStr}`;
      const client = clientById[caseItem.conversation_id];
      const detail = { case_id: caseItem.id, office_id: caseItem.office_id };

      const skip = async (reason) => {
        results.skipped++;
        await logEmail({
          office_id: caseItem.office_id,
          user_id: caseItem.assigned_user_id || null,
          conversation_id: caseItem.conversation_id || null,
          case_id: caseItem.id,
          to_email: client?.email || '',
          subject: `deadline:${caseItem.id}`,
          trigger_type: 'deadline_reminder',
          dedup_key: null, // skipped/failed não bloqueiam futuras tentativas
          status: 'skipped',
          error_message: reason
        });
        results.details.push({ ...detail, status: 'skipped', reason });
      };

      if (await alreadySent(dedupKey)) {
        results.skipped++;
        results.details.push({ ...detail, status: 'dedup' });
        continue;
      }
      if (!client?.email || !EMAIL_REGEX.test(client.email)) {
        await skip('client_sem_email');
        continue;
      }
      if (!caseItem.assigned_user_id) {
        await skip('caso_sem_responsavel');
        continue;
      }

      // Remetente precisa ter gmail.send concedido
      const { data: integration } = await supabaseAdmin
        .from('user_calendar_integrations')
        .select('granted_scopes, is_active')
        .eq('user_id', caseItem.assigned_user_id)
        .eq('provider', 'google')
        .maybeSingle();

      if (!integration?.is_active || !hasGmailScope(integration)) {
        await skip('remetente_sem_gmail');
        continue;
      }

      const { subject, text } = buildEmail(caseItem, client.client_name, officeName[caseItem.office_id], tomorrowStr);

      try {
        const { messageId } = await sendUserGmail(supabaseAdmin, caseItem.assigned_user_id, {
          to: client.email,
          subject,
          text
        });
        await logEmail({
          office_id: caseItem.office_id,
          user_id: caseItem.assigned_user_id,
          conversation_id: caseItem.conversation_id,
          case_id: caseItem.id,
          to_email: client.email,
          subject,
          trigger_type: 'deadline_reminder',
          dedup_key: dedupKey,
          status: 'sent',
          gmail_message_id: messageId
        });
        results.sent++;
        results.details.push({ ...detail, status: 'sent' });
      } catch (sendError) {
        await logEmail({
          office_id: caseItem.office_id,
          user_id: caseItem.assigned_user_id,
          conversation_id: caseItem.conversation_id,
          case_id: caseItem.id,
          to_email: client.email,
          subject,
          trigger_type: 'deadline_reminder',
          dedup_key: null, // falha pode retentar no próximo ciclo
          status: 'failed',
          error_message: String(sendError.message || 'send_failed').slice(0, 500)
        });
        results.failed++;
        results.details.push({ ...detail, status: 'failed' });
      }
    }

    return res.status(200).json(results);
  } catch (error) {
    safeError('email_client_reminders_error', error, { route: '/api/cron/email-client-reminders' });
    return res.status(500).json({ error: 'Erro ao processar lembretes' });
  }
}
