import { useState, useEffect } from 'react';
import { apiJson } from '../lib/apiClient';
import { getGoogleCalendarIntegration, invalidateCalendarIntegrationCache } from '../lib/calendarIntegrationStatus';
import { safeError } from '../lib/safeLogger';
import ConfirmModal from './ConfirmModal';
import NavIcon from './NavIcons';

export default function CaseCalendarSync({
  eventId,
  table = 'cases',
  deadlineDate,
  title,
  internalUpdatedAt
}) {
  const [connected, setConnected] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [status, setStatus] = useState(null);
  const [message, setMessage] = useState(null);
  const [disconnectReason, setDisconnectReason] = useState(null);
  const [meetOptIn, setMeetOptIn] = useState(false);

  const provider = 'google';

  const isOutdated =
    !!internalUpdatedAt &&
    !!status?.synced_at &&
    new Date(internalUpdatedAt) > new Date(status.synced_at);

  const load = async (mounted = () => true) => {
    try {
      const [integrationStatus, statusData] = await Promise.all([
        getGoogleCalendarIntegration(),
        apiJson(`/api/calendar-integrations/sync-status?event_id=${eventId}&internal_table=${table}`, { method: 'GET' })
      ]);

      if (!mounted()) return;

      setConnected(!!integrationStatus.google);
      setDisconnectReason(integrationStatus.disconnectReason);
      setStatus(statusData || null);
      setLoadError(false);
    } catch (err) {
      safeError('calendar_sync_load_error', err, { component: 'CaseCalendarSync' });
      if (mounted()) setLoadError(true);
    }
  };

  useEffect(() => {
    let mounted = true;
    load(() => mounted);
    return () => { mounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, table]);

  const handleConnect = async () => {
    if (loading) return;
    setLoading(true);
    setMessage(null);
    try {
      const data = await apiJson('/api/calendar-integrations/connect', {
        method: 'POST',
        body: JSON.stringify({ provider: 'google' })
      });
      if (data.authUrl) {
        window.location.href = data.authUrl;
      } else {
        setMessage({ type: 'error', text: 'Não foi possível iniciar a conexão com o Google Calendar' });
      }
    } catch (err) {
      safeError('calendar_connect_error', err, { component: 'CaseCalendarSync' });
      setMessage({ type: 'error', text: 'Não foi possível conectar. Tente novamente.' });
    } finally {
      setLoading(false);
    }
  };

  const handleSync = async (withMeet) => {
    if (!eventId || loading) return;
    setLoading(true);
    setMessage(null);
    try {
      const payload = {
        event_id: eventId,
        internal_table: table,
        provider,
        action: 'sync'
      };
      const meetRequested = withMeet === true || (withMeet === undefined && !status?.synced && meetOptIn);
      if (withMeet !== undefined || meetRequested) payload.meet = withMeet === undefined ? meetOptIn : !!withMeet;

      const data = await apiJson('/api/calendar-integrations/sync-event', {
        method: 'POST',
        body: JSON.stringify(payload)
      });

      setStatus({
        synced: true,
        synced_at: new Date().toISOString(),
        last_sync_status: 'success',
        meet_link: data?.meet_link || status?.meet_link || null
      });
      setMessage({ type: 'success', text: 'Sincronizado com o Google Calendar' });
    } catch (err) {
      safeError('calendar_sync_event_error', err, { component: 'CaseCalendarSync' });
      const statusCode = err.status ?? err.response?.status;
      const payload = err.payload ?? err.response?.data;
      const serverMessage = payload?.error;

      if (statusCode === 401 || payload?.reconnect) {
        invalidateCalendarIntegrationCache();
        setConnected(false);
        setStatus(null);
        setMessage({ type: 'error', text: serverMessage || 'Conexão com o Google Calendar expirou. Conecte novamente.' });
      } else {
        setMessage({ type: 'error', text: serverMessage || 'Não foi possível sincronizar com o Google Calendar. Tente novamente.' });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = () => {
    if (!eventId || loading) return;
    setConfirmDelete(true);
  };

  const doDelete = async () => {
    setLoading(true);
    setMessage(null);
    try {
      await apiJson('/api/calendar-integrations/sync-event', {
        method: 'POST',
        body: JSON.stringify({
          event_id: eventId,
          internal_table: table,
          provider,
          action: 'delete'
        })
      });

      setStatus(null);
      setMeetOptIn(false);
      setMessage({ type: 'success', text: 'Removido do Google Calendar' });
    } catch (err) {
      safeError('calendar_delete_event_error', err, { component: 'CaseCalendarSync' });
      const statusCode = err.status ?? err.response?.status;
      const payload = err.payload ?? err.response?.data;
      const serverMessage = payload?.error;

      if (statusCode === 401 || payload?.reconnect) {
        invalidateCalendarIntegrationCache();
        setConnected(false);
        setStatus(null);
        setMessage({ type: 'error', text: serverMessage || 'Conexão com o Google Calendar expirou. Conecte novamente.' });
      } else {
        setMessage({ type: 'error', text: serverMessage || 'Não foi possível remover do Google Calendar. Tente novamente.' });
      }
    } finally {
      setLoading(false);
    }
  };

  const formatSyncDate = (value) => {
    try {
      const date = new Date(value);
      return isNaN(date.getTime()) ? value : date.toLocaleString('pt-BR');
    } catch {
      return value;
    }
  };

  const renderStatus = () => {
    if (loadError) return null;
    if (!status || !status.synced) {
      return (
        <div className="text-xs text-gray-400" data-testid="sync-status">
          Ainda não sincronizado com o Google Calendar.
        </div>
      );
    }

    if (isOutdated) {
      return (
        <div className="text-xs" data-testid="sync-status">
          <div className="font-semibold text-orange-700" data-testid="outdated-warning">
            Google Calendar desatualizado
          </div>
          <div className="text-gray-300 mt-0.5">
            Este item foi alterado no sistema depois da última sincronização com o Google Calendar.
          </div>
          <div className="text-gray-500 mt-0.5">
            Última sincronização: {formatSyncDate(status.synced_at)}
          </div>
        </div>
      );
    }

    return (
      <div className="text-xs text-gray-400 break-words" data-testid="sync-status">
        <div className="break-words">
          Última sincronização com o Google Calendar: {formatSyncDate(status.synced_at)}
        </div>
        <div className="text-gray-500 mt-0.5 break-words">
          Alterações no sistema são enviadas automaticamente ao Google Calendar.
        </div>
      </div>
    );
  };

  return (
    <div className="w-full min-w-0 flex flex-col gap-1 text-left md:text-right" onClick={(e) => e.stopPropagation()}>
      {renderStatus()}

      {loadError ? (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setLoadError(false); load(); }}
          className="text-left md:text-right text-xs text-gray-400 hover:text-gray-300 font-medium break-words"
          title="Não foi possível verificar a conexão com o Google Calendar. Clique para tentar novamente."
          data-testid="retry-button"
        >
          Não foi possível verificar a conexão — tentar novamente
        </button>
      ) : !connected ? (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); handleConnect(e); }}
          disabled={loading}
          className="text-left md:text-right text-xs text-blue-500 hover:text-blue-400 font-medium disabled:opacity-50 break-words"
          title={disconnectReason ? `Conexão anterior encerrada (${disconnectReason}). Clique para reconectar.` : 'Conectar Google Calendar para sincronizar'}
          data-testid="connect-button"
        >
          Conectar Google Calendar
        </button>
      ) : status?.synced ? (
        <div className="flex flex-wrap items-center justify-start md:justify-end gap-2 text-xs" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); handleSync(); }}
            disabled={loading}
            className="text-blue-500 hover:text-blue-400 font-medium disabled:opacity-50"
            title="Atualizar no Google Calendar"
            data-testid="sync-button"
          >
            {loading ? 'Sincronizando...' : isOutdated ? 'Atualizar no Google Calendar' : 'Atualizar'}
          </button>
          <span className="text-gray-600">|</span>
          {status?.meet_link ? (
            <a
              href={status.meet_link}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 text-emerald-500 hover:text-emerald-400 font-medium"
              title={`Abrir sala do Google Meet: ${status.meet_link}`}
              data-testid="meet-link"
            >
              <NavIcon name="link" size={11} /> Meet
            </a>
          ) : (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); handleSync(true); }}
              disabled={loading}
              className="text-emerald-500 hover:text-emerald-400 font-medium disabled:opacity-50"
              title="Gerar sala do Google Meet neste evento"
              data-testid="meet-button"
            >
              + Meet
            </button>
          )}
          <span className="text-gray-600">|</span>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); handleDelete(e); }}
            disabled={loading}
            className="text-red-500 hover:text-red-400 font-medium disabled:opacity-50"
            data-testid="delete-button"
          >
            Remover
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-1 text-left md:text-right">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); handleSync(); }}
            disabled={loading || !deadlineDate}
            className="text-left md:text-right text-xs text-blue-500 hover:text-blue-400 font-medium disabled:opacity-50 break-words"
            title={!deadlineDate ? 'Prazo sem data definida' : 'Sincronizar prazo com Google Calendar'}
            data-testid="sync-button"
          >
            {loading ? 'Sincronizando...' : 'Sincronizar com Google Calendar'}
          </button>
          {connected && deadlineDate && (
            <label className="flex items-center md:justify-end gap-1.5 text-xs text-gray-400 hover:text-gray-300 cursor-pointer" data-testid="meet-optin">
              <input
                type="checkbox"
                checked={meetOptIn}
                onChange={(e) => setMeetOptIn(e.target.checked)}
                onClick={(e) => e.stopPropagation()}
                className="rounded border-[#2A2D2F]"
              />
              Incluir link do Google Meet
            </label>
          )}
        </div>
      )}

      {message && (
        <div
          className={`text-xs px-2 py-1 rounded ${
            message.type === 'error'
              ? 'bg-red-100 text-red-700'
              : 'bg-green-100 text-green-700'
          }`}
          data-testid="sync-message"
        >
          {message.text}
        </div>
      )}

      <ConfirmModal
        isOpen={confirmDelete}
        title="Remover do Google Calendar"
        confirmText="Remover"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => { setConfirmDelete(false); doDelete(); }}
      >
        <p>Deseja remover este prazo/evento do Google Calendar? O evento interno <strong>não</strong> será apagado.</p>
      </ConfirmModal>
    </div>
  );
}

