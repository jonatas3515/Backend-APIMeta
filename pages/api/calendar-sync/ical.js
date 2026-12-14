import { createClient } from '@supabase/supabase-js';
import { getIcalEvents, generateIcal } from '@/lib/calendar';
import { addDaysDateOnly, todayDateOnly } from '@/lib/dateOnly';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabaseAdmin = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  const { token } = req.query;
  if (!token) {
    return res.status(401).json({ error: 'Token não fornecido' });
  }

  const { data: user, error: userError } = await supabaseAdmin
    .from('users')
    .select('id, email, name, role, is_master, is_active, office_id, ical_token_disabled')
    .eq('ical_token', token)
    .single();

  if (userError || !user || user.is_active !== true || user.ical_token_disabled === true || !user.office_id) {
    return res.status(401).json({ error: 'Token inválido ou revogado' });
  }

  const startDate = todayDateOnly();
  const endDate = addDaysDateOnly(startDate, 90);

  try {
    const { data: office } = await supabaseAdmin
      .from('offices')
      .select('name')
      .eq('id', user.office_id)
      .maybeSingle();
    const officeName = office?.name || null;

    const events = await getIcalEvents(startDate, endDate, user.office_id, user);
    const ics = generateIcal(events, officeName);

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="agenda-juridica.ics"');
    res.setHeader('Cache-Control', 'no-cache');
    res.status(200).send(ics);
  } catch (error) {
    console.error('[ICAL] Erro ao gerar feed:', error);
    res.status(500).json({ error: 'Erro ao gerar feed iCal' });
  }
}
