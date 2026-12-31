import { createGoogleEvent, updateGoogleEvent, deleteGoogleEvent } from './googleCalendar';
import { safeError } from './safeLogger';

export function buildEventTitle(internalEvent, table) {
  if (table === 'cases') return `Prazo: ${internalEvent.title || 'Caso #' + internalEvent.id}`;
  if (table === 'chat_reminders') {
    const label = internalEvent.title || internalEvent.message || internalEvent.description || 'Lembrete #' + internalEvent.id;
    return `Lembrete: ${label}`;
  }
  if (table === 'case_events') return `${internalEvent.event_type || 'Evento'}: ${internalEvent.description || 'Evento #' + internalEvent.id}`;
  if (table === 'appointments') return `Atendimento: ${internalEvent.client_name || 'Cliente'}`;
  return 'Evento N&C';
}

export function buildEventDescription(internalEvent, table) {
  if (table === 'cases') {
    return `Caso #${internalEvent.id} - ${internalEvent.case_type || ''}\nÁrea: ${internalEvent.legal_area || ''}\nMunicípio: ${internalEvent.municipality || ''}\nPrioridade: ${internalEvent.priority || ''}`;
  }
  if (table === 'chat_reminders') {
    return internalEvent.message || internalEvent.description || '';
  }
  if (table === 'case_events') {
    return internalEvent.description || '';
  }
  if (table === 'appointments') {
    const parts = [];
    if (internalEvent.client_phone) parts.push(`Telefone: ${internalEvent.client_phone}`);
    if (internalEvent.notes) parts.push(internalEvent.notes);
    parts.push(`Origem: ${internalEvent.origin === 'assistant' ? 'Assistente WhatsApp' : 'Manual'}`);
    return parts.join('\n');
  }
  return '';
}

// Partes civis de um instante em America/Sao_Paulo (UTC-3 fixo, sem horario de verao)
export function instantToSpEventParts(instant) {
  const parts = new Date(instant)
    .toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' })
    .split(' ');
  return { event_date: parts[0], event_time: parts[1] };
}

function buildGoogleEvent(internalEvent, internalTable) {
  if (internalTable === 'appointments') {
    const start = instantToSpEventParts(internalEvent.starts_at);
    const end = instantToSpEventParts(internalEvent.ends_at);
    return {
      title: buildEventTitle(internalEvent, internalTable),
      description: buildEventDescription(internalEvent, internalTable),
      event_date: start.event_date,
      event_time: start.event_time,
      event_end_date: end.event_date,
      event_end_time: end.event_time,
      timezone: 'America/Sao_Paulo'
    };
  }
  return {
    title: buildEventTitle(internalEvent, internalTable),
    description: buildEventDescription(internalEvent, internalTable),
    event_date: internalEvent.event_date || internalEvent.deadline_date || internalEvent.scheduled_for,
    event_time: internalEvent.event_time
  };
}

async function saveSyncBinding(supabaseAdmin, { eventId, internalTable, provider, userId, externalEventId, meetEnabled, meetLink }) {
  const { error } = await supabaseAdmin
    .from('calendar_synced_events')
    .upsert({
      internal_event_id: eventId,
      internal_table: internalTable,
      provider,
      user_id: userId,
      external_event_id: externalEventId,
      external_calendar_id: 'primary',
      synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      last_sync_status: 'success',
      meet_enabled: !!meetEnabled,
      meet_link: meetLink || null
    }, { onConflict: 'internal_event_id,internal_table,provider' });

  if (error) {
    const err = new Error('Erro ao salvar vinculação do evento');
    err.cause = error;
    throw err;
  }
}

async function removeSyncBinding(supabaseAdmin, { eventId, internalTable, provider, userId }) {
  await supabaseAdmin
    .from('calendar_synced_events')
    .delete()
    .eq('internal_event_id', eventId)
    .eq('internal_table', internalTable)
    .eq('provider', provider)
    .eq('user_id', userId);
}

/**
 * Sincroniza um evento interno (cases/chat_reminders/case_events) com o Google
 * Calendar do usuário dono da vinculação. Atualiza o evento existente, cria um
 * novo ou recria se o evento remoto sumiu.
 * `meet` (opcional): true gera sala Google Meet no evento; undefined preserva a
 * escolha anterior da vinculação; false apenas desmarca (link existente no
 * Google permanece, pois a API não permite removê-lo).
 * Retorna { action: 'create'|'update'|'recreate', external_event_id, html_link, meet_link }.
 */
export async function syncInternalEventToGoogle({ supabaseAdmin, userId, eventId, internalTable, provider = 'google', meet }) {
  const { data: internalEvent, error: findError } = await supabaseAdmin
    .from(internalTable)
    .select('*')
    .eq('id', eventId)
    .single();

  if (findError || !internalEvent) {
    const err = new Error('Evento interno não encontrado');
    err.code = 'INTERNAL_EVENT_NOT_FOUND';
    throw err;
  }

  const event = buildGoogleEvent(internalEvent, internalTable);

  const { data: existingSync } = await supabaseAdmin
    .from('calendar_synced_events')
    .select('external_event_id, meet_enabled, meet_link')
    .eq('internal_event_id', eventId)
    .eq('internal_table', internalTable)
    .eq('provider', provider)
    .eq('user_id', userId)
    .single();

  const meetEnabled = meet === undefined ? !!existingSync?.meet_enabled : !!meet;
  event.meet = meetEnabled;

  const persistBinding = async (result) => {
    const meetLink = result.meetLink || existingSync?.meet_link || null;
    await saveSyncBinding(supabaseAdmin, {
      eventId, internalTable, provider, userId, externalEventId: result.id,
      meetEnabled, meetLink
    });
    return meetLink;
  };

  try {
    let result;
    let action;

    if (existingSync?.external_event_id) {
      result = await updateGoogleEvent({ supabaseAdmin, userId, eventId: existingSync.external_event_id, event });
      action = 'update';
    } else {
      result = await createGoogleEvent({ supabaseAdmin, userId, event });
      action = 'create';
    }

    const meetLink = await persistBinding(result);
    return { action, external_event_id: result.id, html_link: result.htmlLink, meet_link: meetLink };
  } catch (error) {
    if (error.code === 'GOOGLE_EVENT_NOT_FOUND') {
      // Evento removido do Google: apaga vinculação local e recria
      await removeSyncBinding(supabaseAdmin, { eventId, internalTable, provider, userId });

      const result = await createGoogleEvent({ supabaseAdmin, userId, event });
      await saveSyncBinding(supabaseAdmin, {
        eventId, internalTable, provider, userId, externalEventId: result.id,
        meetEnabled, meetLink: result.meetLink || null
      });

      return { action: 'recreate', external_event_id: result.id, html_link: result.htmlLink, meet_link: result.meetLink || null };
    }
    throw error;
  }
}

/**
 * Remove do Google Calendar o evento vinculado a um item interno e apaga a
 * vinculação local. Idempotente: se não houver vinculação, não faz nada.
 */
export async function deleteSyncedGoogleEvent({ supabaseAdmin, userId, eventId, internalTable, provider = 'google' }) {
  const { data: syncRecord } = await supabaseAdmin
    .from('calendar_synced_events')
    .select('external_event_id')
    .eq('internal_event_id', eventId)
    .eq('internal_table', internalTable)
    .eq('provider', provider)
    .eq('user_id', userId)
    .single();

  if (!syncRecord?.external_event_id) return false;

  await deleteGoogleEvent({ supabaseAdmin, userId, eventId: syncRecord.external_event_id });
  await removeSyncBinding(supabaseAdmin, { eventId, internalTable, provider, userId });
  return true;
}

/**
 * Re-sincroniza automaticamente todas as vinculações Google de um item interno
 * (uma por usuário que sincronizou manualmente). Chamado quando os dados do item
 * mudam dentro do sistema — evita o estado "Google Calendar desatualizado".
 *
 * Se o item não tem mais data (prazo limpo/concluído), remove o evento do Google.
 * Nunca lança erro: falhas são registradas e devolvidas em `warnings`.
 */
export async function autoResyncSyncedEvents({ supabaseAdmin, eventId, internalTable, provider = 'google', internalEvent: knownEvent }) {
  const result = { synced: 0, deleted: 0, warnings: [] };

  let bindings;
  try {
    const { data, error } = await supabaseAdmin
      .from('calendar_synced_events')
      .select('user_id, external_event_id')
      .eq('internal_event_id', eventId)
      .eq('internal_table', internalTable)
      .eq('provider', provider);

    if (error) throw error;
    bindings = Array.isArray(data) ? data : [];
  } catch (error) {
    safeError('calendar_autosync_lookup_error', error, { internalTable });
    return result;
  }

  if (bindings.length === 0) return result;

  // Se a leitura falhar, assume que o item ainda tem data (nunca deleta evento
  // por erro de leitura — só quando confirmado que a data sumiu/registro foi
  // removido).
  let internalEvent = knownEvent || null;
  let lookupFailed = false;
  if (!knownEvent) {
    try {
      // appointments nao tem event_date/deadline_date/scheduled_for — usa starts_at
      const selectCols = internalTable === 'appointments'
        ? 'id, starts_at, status'
        : 'id, event_date, deadline_date, scheduled_for';
      const { data } = await supabaseAdmin
        .from(internalTable)
        .select(selectCols)
        .eq('id', eventId)
        .single();
      internalEvent = data;
    } catch {
      lookupFailed = true;
    }
  }

  // Agendamento cancelado remove o evento do Google; demais status mantem data
  const stillHasDate = lookupFailed || !!(internalEvent && (
    internalTable === 'appointments'
      ? (internalEvent.starts_at && internalEvent.status !== 'cancelled')
      : (internalEvent.event_date || internalEvent.deadline_date || internalEvent.scheduled_for)
  ));

  for (const binding of bindings) {
    try {
      if (stillHasDate) {
        await syncInternalEventToGoogle({ supabaseAdmin, userId: binding.user_id, eventId, internalTable, provider });
        result.synced += 1;
      } else {
        const removed = await deleteSyncedGoogleEvent({ supabaseAdmin, userId: binding.user_id, eventId, internalTable, provider });
        if (removed) result.deleted += 1;
      }
    } catch (error) {
      safeError('calendar_autosync_error', error, { internalTable });
      if (error?.code === 'GOOGLE_AUTH_REQUIRED' || error?.reconnect) {
        result.warnings.push('Alteração não sincronizada: conexão com o Google Calendar expirou. Reconecte em Config > Calendários.');
      } else {
        result.warnings.push('Alteração salva, mas não foi possível sincronizar com o Google Calendar. Use o botão Atualizar no caso.');
      }
    }
  }

  result.warnings = [...new Set(result.warnings)];
  return result;
}
