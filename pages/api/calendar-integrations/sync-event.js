import { withAuth } from '@/lib/auth';
import { createClient } from '@supabase/supabase-js';
import {
  buildEventTitle,
  buildEventDescription,
  syncInternalEventToGoogle,
  deleteSyncedGoogleEvent
} from '@/lib/calendarSyncCore';

export { buildEventTitle, buildEventDescription };

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabaseAdmin = SUPABASE_URL && SUPABASE_SERVICE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  : null;

function isConfigured() {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } = process.env;
  const { MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET, MICROSOFT_REDIRECT_URI } = process.env;
  return !!(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && GOOGLE_REDIRECT_URI) ||
    !!(MICROSOFT_CLIENT_ID && MICROSOFT_CLIENT_SECRET && MICROSOFT_REDIRECT_URI);
}

const GOOGLE_AUTH_MESSAGE = 'Conexão com o Google Calendar expirou ou não encontrada. Conecte novamente.';

function isGoogleAuthError(error) {
  if (!error) return false;
  if (error.code === 'GOOGLE_AUTH_REQUIRED' || error.reconnect) return true;
  const msg = String(error.message || '').toLowerCase();
  return /invalid_grant|invalid_token|unauthorized|token.*n[aã]o (dispon[íi]vel|encontrado)|integra[çc][ãa]o (n[ãa]o encontrada|desativada)/.test(msg);
}

async function handler(req, res) {
  if (!supabaseAdmin) {
    return res.status(500).json({ error: 'Supabase não configurado' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  if (!isConfigured()) {
    return res.status(503).json({
      error: 'OAuth não configurado. Contate o administrador.',
      details: 'Nenhum provider de calendário externo foi configurado.'
    });
  }

  const { event_id, internal_table, action = 'sync', provider, meet } = req.body || {};

  if (!event_id || !internal_table) {
    return res.status(400).json({ error: 'event_id e internal_table são obrigatórios' });
  }

  if (!provider || !['google', 'outlook'].includes(provider)) {
    return res.status(400).json({ error: 'Provider inválido' });
  }

  if (provider !== 'google') {
    return res.status(501).json({ error: 'Provider Outlook ainda não implementado na Fase 2' });
  }

  const userId = req.user.id;

  try {
    if (action === 'delete') {
      await deleteSyncedGoogleEvent({ supabaseAdmin, userId, eventId: event_id, internalTable: internal_table, provider });
      return res.status(200).json({ success: true, action: 'delete' });
    }

    try {
      const result = await syncInternalEventToGoogle({
        supabaseAdmin,
        userId,
        eventId: event_id,
        internalTable: internal_table,
        provider,
        meet: meet === undefined ? undefined : !!meet
      });
      return res.status(200).json({ success: true, ...result });
    } catch (error) {
      if (error.code === 'INTERNAL_EVENT_NOT_FOUND') {
        return res.status(404).json({ error: 'Evento interno não encontrado' });
      }
      if (error.message === 'Erro ao salvar vinculação do evento') {
        console.error('[CALENDAR-SYNC] Erro ao salvar vinculação:', error.cause || error);
        return res.status(500).json({ error: 'Erro ao salvar vinculação do evento' });
      }
      throw error;
    }
  } catch (error) {
    if (isGoogleAuthError(error)) {
      return res.status(401).json({ error: GOOGLE_AUTH_MESSAGE, reconnect: true });
    }

    console.error('[CALENDAR-SYNC-EVENT] Erro:', error.message);
    return res.status(500).json({ error: error.message });
  }
}

export default withAuth(handler, { minRole: 'estagiario' });
