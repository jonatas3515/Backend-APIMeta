import { supabaseAdmin as supabase } from '../../../lib/auth';
import { getIcalEvents, generateIcal } from '../../../lib/calendar';
import crypto from 'crypto';
import { addDaysDateOnly, todayDateOnly } from '../../../lib/dateOnly';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  if (!supabase) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  try {
    const { token } = req.query;

    if (!token) {
      return res.status(400).json({ error: 'Token iCal obrigatório' });
    }

    // Busca usuário pelo token iCal
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id, name, email, role, is_master, is_active, office_id')
      .eq('ical_token', token)
      .eq('ical_token_disabled', false)
      .single();

    if (userError || !user || user.is_active !== true || !user.office_id) {
      return res.status(404).json({ error: 'Token inválido ou desabilitado' });
    }

    // Registra acesso no log de auditoria
    await logICalAccess(user.id, token, req);

    const startDate = todayDateOnly();
    const endDate = addDaysDateOnly(startDate, 90);
    const { data: office } = await supabase
      .from('offices')
      .select('name')
      .eq('id', user.office_id)
      .maybeSingle();
    const events = await getIcalEvents(startDate, endDate, user.office_id, user);
    const ical = generateIcal(events, office?.name || null);

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="agenda_${user.id}.ics"`);
    res.status(200).send(ical);
  } catch (error) {
    console.error('[ICAL] Erro:', error);
    return res.status(500).json({ error: 'Erro ao gerar iCalendar' });
  }
}

async function logICalAccess(userId, token, req) {
  try {
    const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket?.remoteAddress || null;
    const userAgent = req.headers['user-agent'] || null;

    await supabase
      .from('ical_access_logs')
      .insert({
        user_id: userId,
        token_used: hashToken(token),
        ip_address: ip,
        user_agent: userAgent
      });
  } catch (error) {
    console.warn('[ICAL-LOG] Erro ao registrar acesso:', error);
  }
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}
