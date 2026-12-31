import { sendWhatsAppMessage } from './whatsapp.js';
import { resolveWhatsAppChannelCredentials, MATRIX_OFFICE_ID } from './officeWhatsAppChannels.js';
import { supabaseServer } from './supabaseServer.js';

const ADMIN_WHATSAPP_NUMBER = process.env.ADMIN_WHATSAPP_NUMBER || '';

async function getOfficeAlertsPhone(officeId) {
  try {
    const { data } = await supabaseServer
      .from('office_assistant_settings')
      .select('whatsapp_alerts_phone')
      .eq('office_id', officeId)
      .maybeSingle();
    return String(data?.whatsapp_alerts_phone || '').replace(/\D/g, '') || null;
  } catch {
    return null;
  }
}

export const EXPRESS_HUMAN_KEYWORDS = [
  'falar com advogado',
  'falar com alguém',
  'falar com humano',
  'atendimento humano',
  'quero um advogado',
  'preciso de um advogado',
  'quero falar com',
  'preciso falar com',
  'quero atendimento',
  'preciso de atendimento',
  'atende ai',
  'atende aí',
  'chama alguém',
  'me transfere',
  'me passa',
  'passa pra pessoa',
  'passa para a pessoa',
  'passa pro advogado',
  'passa para o advogado',
  'pessoa de verdade',
  'advogado de verdade',
  'atendente',
  'meu atendente',
  'humano',
  'humana'
];

// Handoff automático só por pedido explícito de atendimento humano.
// Assunto complexo, área jurídica ou menção da IA a "encaminhar/equipe"
// NÃO disparam handoff — isso compete com a conversa normal do Gemini.
export function detectNeedsHuman(clientMessage) {
  const clientLower = String(clientMessage || '').toLowerCase();
  return EXPRESS_HUMAN_KEYWORDS.some(keyword => clientLower.includes(keyword));
}

export async function notifyAdminHandoff({ clientName, from, textBody, log, adminNumber, officeId }) {
  try {
    const targetOfficeId = officeId || MATRIX_OFFICE_ID;

    // Fail-closed: a notificacao sai SEMPRE pelo canal do proprio escritorio.
    const channel = await resolveWhatsAppChannelCredentials({ officeId: targetOfficeId });
    if (!channel.ok) {
      if (log && log.warn) log.warn('admin_notif_no_channel', { officeHash: String(targetOfficeId).slice(0, 8) });
      return false;
    }

    const admin = adminNumber || (await getOfficeAlertsPhone(targetOfficeId)) || ADMIN_WHATSAPP_NUMBER;
    if (!admin) {
      if (log && log.warn) log.warn('admin_notif_unconfigured');
      return false;
    }
    const notificationMessage = `🔔 *Atendimento Humano Solicitado*\n\nCliente: ${clientName}\nTelefone: ${from}\nÚltima mensagem: "${textBody}"\n\nAcesse: https://app.nevesecosta.com.br/`;
    await sendWhatsAppMessage(admin, notificationMessage, channel.credentials || {});
    if (log) log('admin_notified');
    return true;
  } catch (notifError) {
    if (log && log.error) log.error('admin_notify_failed', { error: notifError.message });
    return false;
  }
}
