import { createClient } from '@supabase/supabase-js';
import { sendOfficeNotification } from '@/lib/officeNotify';
import { safeLog, safeError } from '@/lib/safeLogger';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const CRON_SECRET = process.env.CRON_SECRET;

const MATRIX_OFFICE_ID = '00000000-0000-0000-0000-000000000001';
const TIMEZONE = 'America/Bahia';

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

/**
 * Retorna componentes da data/hora atual no fuso horário informado
 * (default: fuso da Bahia — comportamento legado).
 */
function getBrazilDateTime(timeZone = TIMEZONE) {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  
  const parts = formatter.formatToParts(now);
  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });
  
  const year = parseInt(map.year, 10);
  const month = parseInt(map.month, 10);
  const day = parseInt(map.day, 10);
  const hour = parseInt(map.hour, 10);
  const minute = parseInt(map.minute, 10);
  
  const todayStr = `${map.year}-${map.month}-${map.day}`;
  
  // Calcula a data de amanhã no fuso do Brasil
  const tomorrowDate = new Date(year, month - 1, day + 1);
  const tomYear = tomorrowDate.getFullYear();
  const tomMonth = String(tomorrowDate.getMonth() + 1).padStart(2, '0');
  const tomDay = String(tomorrowDate.getDate()).padStart(2, '0');
  const tomorrowStr = `${tomYear}-${tomMonth}-${tomDay}`;
  
  return {
    todayStr,
    tomorrowStr,
    hour,
    minute,
    monthDay: `${map.month}-${map.day}`,
    formattedToday: `${map.day}/${map.month}/${map.year}`,
    formattedTomorrow: `${tomDay}/${tomMonth}/${tomYear}`
  };
}

/**
 * Tenta extrair horário (ex: 11:30 ou 08:40) das notas do caso
 */
function extractTimeFromNotes(notes) {
  if (!notes) return null;
  const match = notes.match(/(?:às|as|horário:?|horario:?)\s*(\d{1,2}[:h]\d{2})/i) ||
                notes.match(/\b(\d{1,2}:\d{2})\s*(?:h|hrs|horas)?\b/i);
  return match ? match[1].replace('h', ':') : null;
}

/**
 * Formata um compromisso para exibição na mensagem do WhatsApp
 */
function formatCaseItem(c, index) {
  const isAudiencia = /audi[eê]ncia|aij|concilia[cç][aã]o|instru[cç][aã]o/i.test(c.deadline_type || '') ||
                      /audi[eê]ncia|concilia[cç][aã]o/i.test(c.case_type || '');
  const tipoLabel = isAudiencia ? '🏛️ AUDIÊNCIA' : `📅 PRAZO (${c.deadline_type || 'Fatal'})`;
  const time = extractTimeFromNotes(c.notes);
  const horarioText = time ? ` às *${time}h*` : (isAudiencia ? ' (Horário pendente)' : ' (Prazo fatal)');
  
  const lines = [
    `${index + 1}. *${tipoLabel}*${horarioText}`,
    `   📁 *Caso:* ${c.title || 'Sem título'}`,
    `   🔢 *Processo:* ${c.process_number || 'Sem CNJ'}`
  ];
  
  const juizo = [c.court_division, c.judicial_district || c.municipality].filter(Boolean).join(' • ');
  if (juizo) lines.push(`   📍 *Juízo / Comarca:* ${juizo}`);
  if (c.procedural_step) lines.push(`   🎯 *Fase:* ${c.procedural_step}`);
  
  return lines.join('\n');
}

export default async function handler(req, res) {
  const authHeader = req.headers.authorization;
  if (!CRON_SECRET || authHeader !== `Bearer ${CRON_SECRET}`) {
    return res.status(401).json({ error: 'Não autorizado' });
  }

  // Permite GET e POST
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  if (!supabase) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  const { trigger, force, target_phone } = req.query || {};
  const bypassLock = force === 'true';

  try {
    // Destinatários por escritório: office_assistant_settings.whatsapp_alerts_phone.
    // ?target_phone= override manual — escopo restrito à matriz, só p/ testes.
    let recipients = [];
    if (target_phone) {
      recipients = [{ office_id: MATRIX_OFFICE_ID, phone: String(target_phone).replace(/\D/g, '') }];
    } else {
      const { data: settingsRows, error: settingsErr } = await supabase
        .from('office_assistant_settings')
        .select('office_id, whatsapp_alerts_phone')
        .not('whatsapp_alerts_phone', 'is', null);
      if (settingsErr) throw settingsErr;
      recipients = (settingsRows || [])
        .map(r => ({ office_id: r.office_id, phone: String(r.whatsapp_alerts_phone || '').replace(/\D/g, '') }))
        .filter(r => r.phone);
    }

    if (recipients.length === 0) {
      return res.status(200).json({ success: true, recipients: 0, message: 'Nenhum escritório com whatsapp_alerts_phone configurado' });
    }

    // Nomes e fusos dos escritórios — datas locais por escritório
    const { data: offices } = await supabase
      .from('offices')
      .select('id, name, notify_timezone')
      .in('id', recipients.map(r => r.office_id));
    const officeNames = Object.fromEntries((offices || []).map(o => [o.id, o.name]));
    const officeTimezones = Object.fromEntries((offices || []).map(o => [o.id, o.notify_timezone || TIMEZONE]));

    const brazil = getBrazilDateTime();
    const results = {
      execution_time: new Date().toISOString(),
      brazil_time: `${brazil.todayStr} ${String(brazil.hour).padStart(2, '0')}:${String(brazil.minute).padStart(2, '0')}`,
      actions: []
    };

    // Determina quais rotinas executar:
    // 1. Se especificado ?trigger=eve|day|bday|all, força aquela rotina
    // 2. Senão, executa baseado no horário atual no Brasil:
    //    - 12h (meio-dia) -> Véspera (eve)
    //    - 9h da manhã   -> Dia (day)
    //    - 9h da manhã   -> Aniversários (bday)
    const shouldRunEve = trigger === 'eve' || trigger === 'all' || (!trigger && brazil.hour === 12);
    const shouldRunDay = trigger === 'day' || trigger === 'all' || (!trigger && brazil.hour === 9);
    const shouldRunBday = trigger === 'bday' || trigger === 'all' || (!trigger && brazil.hour === 9);

    for (const recipient of recipients) {
      const officeName = officeNames[recipient.office_id] || 'Jurídico';
      const officeTag = recipient.office_id === MATRIX_OFFICE_ID ? 'matriz' : recipient.office_id;
      const assistantSignature = `_Assistente ${officeName}_`;
      const assistantForense = `_Assistente Forense ${officeName}_`;
      const eveSignature = `_Mensagem automática gerada pelo Assistente ${officeName} para preparação prévia._`;
      const logBase = { office: officeTag, phone: recipient.phone };
      // Datas calculadas no fuso configurado do escritório
      const local = getBrazilDateTime(officeTimezones[recipient.office_id]);

      // =========================================================================
      // 1. LEMBRETE DE VÉSPERA (D-1) — 12:00
      // =========================================================================
      if (shouldRunEve) {
        const lockKey = `cron_eve:${local.tomorrowStr}`;
        let canSend = true;

        if (!bypassLock) {
          const { data: alreadySent } = await supabase
            .from('chat_reminders')
            .select('id')
            .eq('client_phone', recipient.phone)
            .eq('title', lockKey)
            .eq('status', 'sent')
            .limit(1);

          if (alreadySent && alreadySent.length > 0) {
            canSend = false;
            results.actions.push({ routine: 'eve', status: 'skipped_already_sent', date: local.tomorrowStr, ...logBase });
          }
        }

        if (canSend) {
          const { data: casesTomorrow, error: casesErr } = await supabase
            .from('cases')
            .select('*')
            .eq('office_id', recipient.office_id)
            .eq('deadline_date', local.tomorrowStr)
            .neq('status', 'encerrado')
            .order('created_at', { ascending: true });

          if (casesErr) throw casesErr;

          if (casesTomorrow && casesTomorrow.length > 0) {
            const itemsList = casesTomorrow.map((c, i) => formatCaseItem(c, i)).join('\n\n');
            const messageText = `⚖️ *LEMBRETE DE VÉSPERA — Compromissos de Amanhã (${local.formattedTomorrow})*

Olá! Você possui *${casesTomorrow.length}* compromisso(s) previsto(s) para amanhã:

${itemsList}

${eveSignature}`;

            const notify = await sendOfficeNotification({ officeId: recipient.office_id, phone: recipient.phone, text: messageText });

            if (!notify.sent) {
              results.actions.push({ routine: 'eve', status: 'skipped_no_channel', date: local.tomorrowStr, ...logBase });
            } else {
            // Registra na chat_reminders para idempotência
            await supabase.from('chat_reminders').insert([{
              client_phone: recipient.phone,
              type: 'cron_eve',
              title: lockKey,
              message: messageText,
              scheduled_for: new Date().toISOString(),
              sent_at: new Date().toISOString(),
              status: 'sent',
              created_by: 'daily_cron'
            }]);

            results.actions.push({ routine: 'eve', status: 'sent', count: casesTomorrow.length, date: local.tomorrowStr, ...logBase });
            }
          } else {
            results.actions.push({ routine: 'eve', status: 'no_events', date: local.tomorrowStr, ...logBase });
          }
        }
      }

      // =========================================================================
      // 2. LEMBRETE DO DIA (D) — 07:00
      // =========================================================================
      if (shouldRunDay) {
        const lockKey = `cron_day:${local.todayStr}`;
        let canSend = true;

        if (!bypassLock) {
          const { data: alreadySent } = await supabase
            .from('chat_reminders')
            .select('id')
            .eq('client_phone', recipient.phone)
            .eq('title', lockKey)
            .eq('status', 'sent')
            .limit(1);

          if (alreadySent && alreadySent.length > 0) {
            canSend = false;
            results.actions.push({ routine: 'day', status: 'skipped_already_sent', date: local.todayStr, ...logBase });
          }
        }

        if (canSend) {
          const { data: casesToday, error: casesErr } = await supabase
            .from('cases')
            .select('*')
            .eq('office_id', recipient.office_id)
            .eq('deadline_date', local.todayStr)
            .neq('status', 'encerrado')
            .order('created_at', { ascending: true });

          if (casesErr) throw casesErr;

          if (casesToday && casesToday.length > 0) {
            const itemsList = casesToday.map((c, i) => formatCaseItem(c, i)).join('\n\n');
            const messageText = `⚖️ *BOM DIA! — Agenda de Hoje (${local.formattedToday})*

Seus compromissos forenses previstos para hoje:

${itemsList}

Desejamos um excelente e produtivo dia de trabalho!
${assistantForense}`;

            const notifyDay = await sendOfficeNotification({ officeId: recipient.office_id, phone: recipient.phone, text: messageText });

            if (!notifyDay.sent) {
              results.actions.push({ routine: 'day', status: 'skipped_no_channel', date: local.todayStr, ...logBase });
            } else {
            // Registra na chat_reminders para idempotência
            await supabase.from('chat_reminders').insert([{
              client_phone: recipient.phone,
              type: 'cron_day',
              title: lockKey,
              message: messageText,
              scheduled_for: new Date().toISOString(),
              sent_at: new Date().toISOString(),
              status: 'sent',
              created_by: 'daily_cron'
            }]);

            results.actions.push({ routine: 'day', status: 'sent', count: casesToday.length, date: local.todayStr, ...logBase });
            }
          } else {
            results.actions.push({ routine: 'day', status: 'no_events', date: local.todayStr, ...logBase });
          }
        }
      }

      // =========================================================================
      // 3. LEMBRETE DE ANIVERSÁRIO DO DIA — 09:00
      // =========================================================================
      if (shouldRunBday) {
        const lockKey = `cron_bday:${local.todayStr}`;
        let canSend = true;

        if (!bypassLock) {
          const { data: alreadySent } = await supabase
            .from('chat_reminders')
            .select('id')
            .eq('client_phone', recipient.phone)
            .eq('title', lockKey)
            .eq('status', 'sent')
            .limit(1);

          if (alreadySent && alreadySent.length > 0) {
            canSend = false;
            results.actions.push({ routine: 'bday', status: 'skipped_already_sent', date: local.todayStr, ...logBase });
          }
        }

        if (canSend) {
          // Busca conversas do escritório com data de nascimento preenchida
          const { data: convs, error: convErr } = await supabase
            .from('conversations')
            .select('id, client_name, client_phone, birth_or_foundation_date')
            .eq('office_id', recipient.office_id)
            .not('birth_or_foundation_date', 'is', null);

          if (convErr) throw convErr;

          const currentYear = parseInt(local.todayStr.slice(0, 4), 10);
          const bdayClients = [];

          (convs || []).forEach(c => {
            if (!c.birth_or_foundation_date) return;
            const rawDate = String(c.birth_or_foundation_date).slice(0, 10);
            const parts = rawDate.split('-');
            if (parts.length >= 3) {
              const clientMonthDay = `${parts[1]}-${parts[2]}`;
              if (clientMonthDay === local.monthDay) {
                const birthYear = parseInt(parts[0], 10);
                const age = birthYear && birthYear > 1900 ? currentYear - birthYear : null;
                bdayClients.push({
                  name: c.client_name || 'Cliente',
                  phone: c.client_phone || 'Não informado',
                  age,
                  rawDate
                });
              }
            }
          });

          if (bdayClients.length > 0) {
            const listText = bdayClients.map((b, i) => {
              const ageText = b.age ? ` (${b.age} anos)` : '';
              return `${i + 1}. 👤 *${b.name}*${ageText}\n   📱 WhatsApp: ${b.phone}`;
            }).join('\n\n');

            const messageText = `🎂 *LEMBRETE DE ANIVERSÁRIO — Hoje (${local.formattedToday})*

Olá! Hoje temos *${bdayClients.length}* cliente(s) completando aniversário:

${listText}

👉 Acesse a aba *Chat* ou *Clientes* no painel para enviar a mensagem de felicitações!
🔗 https://app.nevesecosta.com.br

${assistantSignature}`;

            const notifyBday = await sendOfficeNotification({ officeId: recipient.office_id, phone: recipient.phone, text: messageText });

            if (!notifyBday.sent) {
              results.actions.push({ routine: 'bday', status: 'skipped_no_channel', date: local.todayStr, ...logBase });
            } else {
            // Registra na chat_reminders para idempotência
            await supabase.from('chat_reminders').insert([{
              client_phone: recipient.phone,
              type: 'cron_bday',
              title: lockKey,
              message: messageText,
              scheduled_for: new Date().toISOString(),
              sent_at: new Date().toISOString(),
              status: 'sent',
              created_by: 'daily_cron'
            }]);

            results.actions.push({ routine: 'bday', status: 'sent', count: bdayClients.length, clients: bdayClients.map(c => c.name), ...logBase });
            }
          } else {
            results.actions.push({ routine: 'bday', status: 'no_birthdays_today', date: local.todayStr, ...logBase });
          }
        }
      }
    }

    return res.status(200).json({
      success: true,
      recipients: recipients.length,
      results
    });
  } catch (error) {
    safeError('daily_cron_error', error, { route: '/api/cron/daily-notifications' });
    return res.status(500).json({ error: error.message || 'Erro ao processar notificações diárias' });
  }
}
