import { withAuth } from '@/lib/auth';
import { canAccessFeature } from '@/lib/plans';
import { isWhatsAppChannelConfigured } from '@/lib/officeWhatsAppChannels';
import { safeError } from '@/lib/safeLogger';

// Status leve do canal WhatsApp do escritório da sessão — somente booleans,
// nunca retorna segredos, phone_number_id ou dados do canal.
async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  const officeId = req.user?.office_id;
  if (!officeId) {
    return res.status(403).json({ error: 'Acesso negado' });
  }

  try {
    const office = req.user?.office || {};
    const whatsappPlan = canAccessFeature(office.plan, 'whatsapp_channel', {
      ...office,
      is_master: req.user?.is_master
    });
    const channelConfigured = whatsappPlan
      ? await isWhatsAppChannelConfigured({ officeId })
      : false;

    return res.status(200).json({
      whatsapp_plan: whatsappPlan,
      channel_configured: channelConfigured,
      can_send: whatsappPlan && channelConfigured
    });
  } catch (error) {
    safeError('office_whatsapp_status_error', error, { route: '/api/office/whatsapp-status' });
    return res.status(500).json({ error: 'Erro ao verificar status do WhatsApp' });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
