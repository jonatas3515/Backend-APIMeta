import { useState, useEffect } from 'react';
import { getGoogleCalendarIntegration } from '../lib/calendarIntegrationStatus';
import { safeError } from '../lib/safeLogger';

/**
 * Aviso único (por painel) de que a integração com o Google Calendar está
 * desconectada, com o motivo registrado. Some quando a conexão está ativa.
 */
export default function CalendarConnectionNotice() {
  const [reason, setReason] = useState(null);

  useEffect(() => {
    let mounted = true;
    getGoogleCalendarIntegration()
      .then((status) => { if (mounted) setReason(status.disconnectReason); })
      .catch((err) => safeError('calendar_notice_load_error', err, { component: 'CalendarConnectionNotice' }));
    return () => { mounted = false; };
  }, []);

  if (!reason) return null;

  return (
    <div
      className="mb-3 rounded-lg border px-3 py-2 text-xs nc-notice-amber break-words"
      data-testid="calendar-connection-notice"
    >
      Google Calendar desconectado ({reason}). Conecte novamente para que os prazos sincronizados voltem a ser atualizados.
    </div>
  );
}
