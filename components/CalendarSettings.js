import { useEffect, useState } from 'react';
import NavIcon from './NavIcons';
import { apiJson } from '../lib/apiClient';
import { useToast } from '../lib/useToast';
import ConfirmModal from './ConfirmModal';

export default function CalendarSettings() {
  const { addToast } = useToast();
  const [confirmAction, setConfirmAction] = useState(null); // { kind: 'disconnect'|'ical', provider }
  const [integrations, setIntegrations] = useState([]);
  const [icalUrl, setIcalUrl] = useState(null);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState(null);

  useEffect(() => {
    fetchStatus();

    // Recarrega status quando a janela voltar ao foco (callback concluído)
    const handleFocus = () => {
      fetchStatus();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus);
      return () => window.removeEventListener('focus', handleFocus);
    }
  }, []);

  const fetchStatus = async () => {
    try {
      const data = await apiJson('/api/calendar-integrations', { method: 'GET' });
      if (data && typeof data === 'object') {
        setIntegrations(Array.isArray(data.integrations) ? data.integrations : []);
        setIcalUrl((data && data.icalUrl) || '');
      } else {
        setIntegrations([]);
        setIcalUrl('');
      }
    } catch (error) {
      console.error('Erro ao buscar integrações:', error);
      setIntegrations([]);
      setIcalUrl('');
    } finally {
      setLoading(false);
    }
  };

  const handleConnect = async (provider) => {
    setConnecting(provider);
    try {
      const data = await apiJson('/api/calendar-integrations/connect', {
        method: 'POST',
        body: JSON.stringify({ provider })
      });

      if (data.authUrl) {
        const popup = window.open(data.authUrl, '_blank', 'noopener,noreferrer');

        // Não marca como conectado; o usuário deve concluir o callback
        if (!popup) {
          addToast('Pop-up bloqueado. Por favor, permita pop-ups para conectar.', 'error');
        }
      }
    } catch (error) {
      console.error('Erro ao conectar:', error);
      addToast('Erro ao iniciar conexão. Verifique se as credenciais estão configuradas.', 'error');
    } finally {
      setConnecting(false);
    }
  };

  const handleSyncEvent = async (eventId, internalTable) => {
    if (!eventId) return;

    setSyncing(true);
    setSyncMessage(null);

    try {
      const data = await apiJson('/api/calendar-integrations/sync-event', {
        method: 'POST',
        body: JSON.stringify({
          event_id: eventId,
          internal_table: internalTable,
          provider: 'google'
        })
      });

      setSyncMessage({ type: 'success', message: `Sincronizado! ${data.html_link ? 'Link copiável em breve.' : ''}` });
    } catch (error) {
      console.error('Erro ao sincronizar evento:', error);
      setSyncMessage({ type: 'error', message: 'Erro ao sincronizar evento' });
    } finally {
      setSyncing(false);
      setTimeout(() => setSyncMessage(null), 5000);
    }
  };

  const handleSyncBatch = async () => {
    setSyncing(true);
    setSyncMessage(null);
    try {
      const data = await apiJson('/api/calendar-integrations/sync-batch', {
        method: 'POST',
        body: JSON.stringify({ provider: 'google', days: 60 })
      });
      const synced = data?.syncedCount ?? 0;
      const failed = data?.failedCount ?? 0;
      setSyncMessage({
        type: 'success',
        message: `Sincronização concluída: ${synced} item(ns) no Google Calendar${failed ? `, ${failed} com erro` : ''}.`
      });
    } catch (error) {
      console.error('Erro na sincronização em lote:', error);
      setSyncMessage({
        type: 'error',
        message: error?.payload?.reconnect
          ? 'Conexão com o Google expirou. Desconecte e conecte novamente.'
          : 'Erro na sincronização em lote'
      });
    } finally {
      setSyncing(false);
      setTimeout(() => setSyncMessage(null), 6000);
    }
  };

  const handleDisconnect = (provider) => setConfirmAction({ kind: 'disconnect', provider });

  const doDisconnect = async (provider) => {
    try {
      await apiJson(`/api/calendar-integrations?provider=${provider}`, { method: 'DELETE' });
      fetchStatus();
    } catch (error) {
      console.error('Erro ao desconectar:', error);
      addToast('Erro ao desconectar', 'error');
    }
  };

  const handleCopyIcal = () => {
    if (icalUrl) {
      navigator.clipboard.writeText(icalUrl).then(() => addToast('Link iCal copiado!', 'success'));
    }
  };

  const handleRegenerateIcal = () => setConfirmAction({ kind: 'ical' });

  const doRegenerateIcal = async () => {
    try {
      const data = await apiJson('/api/calendar-integrations/ical-token', {
        method: 'POST'
      });
      setIcalUrl((data && data.icalUrl) || '');
    } catch (error) {
      console.error('Erro ao gerar iCal:', error);
      addToast('Erro ao gerar novo link iCal', 'error');
    }
  };

  const integrationFor = (provider) => integrations.find((i) => i.provider === provider);
  const isConnected = (provider) => !!integrationFor(provider)?.is_active;
  const disconnectedWithError = (provider) => {
    const i = integrationFor(provider);
    return i && !i.is_active && i.last_sync_error ? i : null;
  };

  const formatDateTime = (value) => {
    try {
      const d = new Date(value);
      return isNaN(d.getTime()) ? value : d.toLocaleString('pt-BR');
    } catch {
      return value;
    }
  };

  if (loading) {
    return <p className="text-sm text-gray-500">Carregando configurações...</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-white mb-2 flex items-center gap-1.5"><NavIcon name="calendar" size={16} /> Calendários externos</h3>
        <p className="text-sm text-gray-400 mb-4">
          Sincronize prazos e eventos com seu calendário pessoal.
        </p>

        <div className="space-y-3">
          <div className="p-4 border border-gray-800 rounded-xl bg-[#1B1D1E] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h4 className="font-medium text-white">Google Calendar</h4>
              <p className="text-xs text-gray-500">
                {isConnected('google') ? `Conectado - ${integrationFor('google').email}` : 'Configuração pendente'}
              </p>
            </div>
            {isConnected('google') ? (
              <div className="flex flex-col sm:flex-row gap-2">
                <span className="text-sm nc-badge nc-badge-emerald px-2 py-1 rounded inline-flex items-center gap-1.5">
                  <NavIcon name="check" size={12} /> Conectado{integrationFor('google').email ? ` - ${integrationFor('google').email}` : ''}
                </span>
                <button
                  onClick={() => handleDisconnect('google')}
                  className="px-3 py-1.5 text-sm bg-red-950/50 text-red-300 rounded border border-red-800/60 hover:bg-red-900/40"
                >
                  Desconectar
                </button>
              </div>
            ) : (
              <button
                onClick={() => handleConnect('google')}
                disabled={connecting === 'google'}
                className="px-3 py-1.5 text-sm nc-btn-accent rounded disabled:opacity-50"
              >
                {connecting === 'google' ? 'Conectando...' : 'Conectar Google Calendar'}
              </button>
            )}
          </div>

          {disconnectedWithError('google') && (
            <div className="mx-4 -mt-1 mb-4 p-3 rounded-lg bg-amber-950/20 border border-amber-800/50 text-xs space-y-1.5">
              <p className="font-medium text-amber-300 flex items-center gap-1.5">
                <NavIcon name="warning" size={13} /> A conexão anterior foi encerrada pelo Google
              </p>
              <p className="text-gray-300">Motivo registrado: {disconnectedWithError('google').last_sync_error}</p>
              {/invalid_grant|expired|revoked/i.test(disconnectedWithError('google').last_sync_error || '') && (
                <p className="text-gray-400">
                  Dica: quando o app OAuth do Google está em modo "Testing" (Teste), os tokens expiram em 7 dias.
                  Se o app já foi publicado em "Produção" no Google Cloud Console, basta clicar em Conectar uma vez —
                  o novo token não expira. Se já está em produção e o problema voltar, verifique se o acesso não foi
                  revogado em myaccount.google.com/permissions.
                </p>
              )}
              {disconnectedWithError('google').connected_at && (
                <p className="text-gray-500">Última conexão: {formatDateTime(disconnectedWithError('google').connected_at)}</p>
              )}
            </div>
          )}

          <div className="p-4 border border-gray-800 rounded-xl bg-[#1B1D1E] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h4 className="font-medium text-white">Outlook Calendar</h4>
              <p className="text-xs text-gray-500">
                {isConnected('outlook') ? `Conectado - ${isConnected('outlook').email}` : 'Configuração pendente'}
              </p>
            </div>
            {isConnected('outlook') ? (
              <button
                onClick={() => handleDisconnect('outlook')}
                className="px-3 py-1.5 text-sm bg-red-950/50 text-red-300 rounded border border-red-800/60 hover:bg-red-900/40"
              >
                Desconectar
              </button>
            ) : (
              <button
                onClick={() => handleConnect('outlook')}
                disabled={connecting === 'outlook'}
                className="px-3 py-1.5 text-sm nc-btn-accent rounded disabled:opacity-50"
              >
                {connecting === 'outlook' ? 'Conectando...' : 'Conectar Outlook Calendar'}
              </button>
            )}
          </div>
        </div>
      </div>

      {syncMessage && (
        <div className={`p-3 rounded-lg text-sm ${
          syncMessage.type === 'success'
            ? 'nc-badge nc-badge-emerald'
            : 'nc-badge nc-badge-red'
        }`}>
          {syncMessage.message}
        </div>
      )}

      {isConnected('google') && (
        <div className="p-4 border border-gray-800 rounded-xl bg-[#1B1D1E] space-y-2">
          <h4 className="font-medium text-white flex items-center gap-1.5"><NavIcon name="refresh" size={14} /> Sincronização manual</h4>
          <p className="text-xs text-gray-500">
            Envia todos os prazos, eventos e lembretes dos próximos 60 dias para o Google Calendar.
          </p>
          <button
            onClick={handleSyncBatch}
            disabled={syncing}
            className="px-3 py-1.5 text-sm nc-btn-accent rounded disabled:opacity-50 inline-flex items-center gap-1.5"
            data-testid="btn-sync-batch"
          >
            {syncing ? 'Sincronizando...' : <><NavIcon name="calendar" size={13} /> Sincronizar Todos os Prazos</>}
          </button>
        </div>
      )}

      <div className="border-t border-gray-800 pt-6">
        <h3 className="text-lg font-semibold text-white mb-2 flex items-center gap-1.5"><NavIcon name="link" size={16} /> Assinatura iCal</h3>
        <p className="text-sm text-gray-400 mb-4">
          Assine a agenda em qualquer aplicativo de calendário (Google, Outlook, Apple) sem OAuth.
        </p>

        {icalUrl ? (
          <div className="p-4 border border-gray-800 rounded-xl bg-[#1B1D1E] space-y-3">
            <div className="text-sm text-gray-300 break-all bg-[#181A1B] p-2 rounded border border-gray-800">
              {icalUrl}
            </div>
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={handleCopyIcal}
                className="px-3 py-1.5 text-sm nc-btn-accent rounded inline-flex items-center gap-1.5"
              >
                <NavIcon name="copy" size={13} /> Copiar link iCal
              </button>
              <button
                onClick={handleRegenerateIcal}
                className="px-3 py-1.5 text-sm bg-[#1E2022] hover:bg-[#2A2D2F] text-gray-200 rounded border border-[#2A2D2F] transition"
              >
                Gerar novo link
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={handleRegenerateIcal}
            className="px-3 py-1.5 text-sm nc-btn-accent rounded inline-flex items-center gap-1.5"
          >
            <NavIcon name="link" size={13} /> Gerar link iCal
          </button>
        )}
      </div>

      <ConfirmModal
        isOpen={!!confirmAction}
        title={confirmAction?.kind === 'disconnect'
          ? `Desconectar ${confirmAction?.provider === 'google' ? 'Google Calendar' : 'Outlook Calendar'}`
          : 'Gerar novo link iCal'}
        confirmText={confirmAction?.kind === 'disconnect' ? 'Desconectar' : 'Gerar novo link'}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => {
          const action = confirmAction;
          setConfirmAction(null);
          if (action.kind === 'disconnect') doDisconnect(action.provider);
          else doRegenerateIcal();
        }}
      >
        {confirmAction?.kind === 'disconnect' ? (
          <p>A sincronização automática com o {confirmAction?.provider === 'google' ? 'Google Calendar' : 'Outlook Calendar'} será interrompida.</p>
        ) : (
          <p>O link iCal atual será <strong>invalidado</strong>. Calendários que o utilizam precisarão ser atualizados com o novo link.</p>
        )}
      </ConfirmModal>
    </div>
  );
}


