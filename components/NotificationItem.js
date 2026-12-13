/**
 * NotificationItem - Card individual de notificação
 * Exibe título seguro, data relativa e ação
 */

import { useState } from 'react';
import NavIcon from './NavIcons';
import { formatRelativeDate, validateInternalNotificationRoute, getNotificationActionLabel } from '../lib/notificationHelpers';

const ICONS = {
  message: 'chat',
  deadline: 'calendar',
  deadline_overdue: 'warning',
  deadline_today: 'clock',
  reminder: 'clock',
  reminder_overdue: 'warning',
  event_today: 'calendar',
  case_critical: 'scale',
  process_movement: 'file',
  signature: 'signature'
};

const PRIORITY_CLASSES = {
  critical: 'nc-notif-item nc-notif-critical',
  high: 'nc-notif-item nc-notif-high',
  normal: 'nc-notif-item nc-notif-normal',
  low: 'nc-notif-item nc-notif-low'
};

export default function NotificationItem({ notification, onAction }) {
  const [loading, setLoading] = useState(false);

  const handleAction = async () => {
    if (loading || !onAction) return;
    setLoading(true);
    try {
      await onAction(notification);
    } finally {
      setLoading(false);
    }
  };

  const icon = ICONS[notification.type] || 'bell';
  const priorityClass = PRIORITY_CLASSES[notification.priority] || PRIORITY_CLASSES.normal;
  const relativeDate = formatRelativeDate(notification.createdAt, notification.isOverdue ? 'past' : 'future');
  const hasValidLink = validateInternalNotificationRoute(notification?.link);
  const actionLabel = getNotificationActionLabel(notification.type);

  return (
    <div
      className={`p-3 rounded-lg ${priorityClass} hover:shadow-md transition-shadow ${hasValidLink ? 'cursor-pointer' : ''}`}
      onClick={hasValidLink ? handleAction : undefined}
      onKeyDown={hasValidLink ? (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleAction();
        }
      } : undefined}
      role={hasValidLink ? 'button' : undefined}
      tabIndex={hasValidLink ? 0 : undefined}
    >
      <div className="flex items-start gap-3">
        {/* Ícone */}
        <div className="flex-shrink-0 mt-0.5" aria-hidden="true">
          <NavIcon name={icon} size={20} />
        </div>

        {/* Conteúdo */}
        <div className="flex-1 min-w-0">
          {/* Título */}
          <h4 className="text-sm font-semibold text-white nc-notif-item-title truncate">
            {notification.title}
          </h4>

          {/* Data relativa */}
          <p className="text-xs text-gray-400 mt-0.5">
            {notification.isOverdue && 'Venceu '}
            {notification.isToday && !notification.isOverdue && 'Hoje • '}
            {relativeDate}
          </p>

          {/* Ações */}
          <div className="flex items-center gap-2 mt-2">
            <button
              onClick={(e) => { e.stopPropagation(); handleAction(); }}
              disabled={!hasValidLink || loading}
              className="text-xs font-medium text-nc-yellow hover:text-nc-yellow-dark disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
              data-testid="notification-action"
            >
              {loading ? 'Carregando...' : actionLabel}
            </button>
          </div>
        </div>

        {/* Badge de prioridade (opcional) */}
        {notification.priority === 'critical' && (
          <div className="flex-shrink-0">
            <span className="nc-badge nc-badge-red inline-block px-2 py-0.5 text-xs font-bold rounded-full">
              Urgente
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
