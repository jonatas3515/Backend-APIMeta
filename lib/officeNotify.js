/**
 * Envio de notificações WhatsApp SEMPRE pelo canal do próprio escritório.
 *
 * Fail-closed: resolve as credenciais via resolveWhatsAppChannelCredentials —
 * as envs legadas (número da matriz) só são usadas quando officeId é a matriz.
 * Escritório sem canal Meta configurado -> retorna { sent:false } e NÃO envia,
 * nunca caindo no número de outro escritório.
 */

import { sendWhatsAppMessage } from './whatsapp';
import { resolveWhatsAppChannelCredentials } from './officeWhatsAppChannels';
import { safeLog } from './safeLogger';

export async function sendOfficeNotification({ officeId, phone, text, options = {} }) {
  const channel = await resolveWhatsAppChannelCredentials({ officeId });
  if (!channel.ok) {
    safeLog('warn', 'office_notify_skipped_no_channel', { officeId, code: channel.code });
    return { sent: false, reason: channel.code || 'WHATSAPP_NOT_CONFIGURED' };
  }
  const result = await sendWhatsAppMessage(phone, text, {
    ...(channel.credentials || {}),
    ...options
  });
  return { sent: true, result };
}
