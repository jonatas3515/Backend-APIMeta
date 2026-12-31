import { createClient } from '@supabase/supabase-js';
import { withAuth } from '@/lib/auth';
import { sendOfficeNotification } from '@/lib/officeNotify';
import { safeError } from '@/lib/safeLogger';
import { verifyCaseAccess } from '@/lib/caseAuth';
import { formatDateOnlyBR } from '@/lib/dateOnly';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabase = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

// Destino dos alertas: whatsapp_alerts_phone do escritório do caso
// (office_assistant_settings) — nunca um número fixo da matriz.

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  if (!supabase) {
    return res.status(500).json({ error: 'Banco de dados não configurado' });
  }

  const { caseId, target = 'advogado' } = req.body || {};

  if (!caseId) {
    return res.status(400).json({ error: 'ID do caso é obrigatório.' });
  }

  try {
    const { data: caseItem, error: caseErr } = await supabase
      .from('cases')
      .select('*')
      .eq('id', caseId)
      .single();

    if (caseErr || !caseItem) {
      return res.status(404).json({ error: 'Caso não localizado.' });
    }

    const { allowed } = await verifyCaseAccess({ supabase, caseId, user: req.user });
    if (!allowed) {
      return res.status(403).json({ error: 'Acesso não autorizado a este caso.' });
    }

    const prazoFormatado = caseItem.deadline_date
      ? formatDateOnlyBR(caseItem.deadline_date)
      : 'Sem data fixada';

    const { data: officeSettings } = await supabase
      .from('office_assistant_settings')
      .select('whatsapp_alerts_phone')
      .eq('office_id', caseItem.office_id)
      .maybeSingle();

    const destinationPhone = String(officeSettings?.whatsapp_alerts_phone || '').replace(/\D/g, '');
    if (!destinationPhone) {
      return res.status(400).json({
        error: 'Configure o "WhatsApp de alertas" em Configurações → Assistente para receber alertas deste escritório.'
      });
    }

    let messageText = '';

    if (target === 'advogado') {
      messageText = `⚖️ *ALERTA PROCESSUAL — JusJNC Advocacia*

📁 *Caso:* ${caseItem.title}
🔢 *Processo:* ${caseItem.process_number || 'Sem CNJ informado'}
📍 *Comarca / Vara:* ${caseItem.judicial_district || 'Não informada'} • ${caseItem.court_division || 'Juízo não informado'}
🎯 *Fase:* ${caseItem.procedural_step || caseItem.status || 'Em andamento'}
⏰ *Prazo / Audiência:* ${prazoFormatado} (${caseItem.deadline_type || 'Prazo Judicial'})

_Notificação gerada pelo sistema JusJNC para acompanhamento forense._`;
    }

    // Dispara via WhatsApp Cloud API do número do escritório (fail-closed:
    // sem canal Meta do escritório, não usa o número da matriz)
    const notify = await sendOfficeNotification({ officeId: caseItem.office_id, phone: destinationPhone, text: messageText });
    if (!notify.sent) {
      return res.status(422).json({
        error: 'WhatsApp (Meta) não configurado para este escritório. Conecte o canal em Configurações → Assistente IA.',
        code: 'WHATSAPP_NOT_CONFIGURED'
      });
    }

    return res.status(200).json({
      success: true,
      sent_to: destinationPhone,
      message: `Alerta enviado com sucesso para o WhatsApp de alertas do escritório!`
    });
  } catch (err) {
    safeError('whatsapp_alert_error', err, { caseId, target });
    return res.status(500).json({
      error: err.message || 'Erro ao enviar alerta por WhatsApp. Verifique se o número do escritório está ativo.'
    });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
