import { useEffect, useState } from 'react';
import NavIcon from './NavIcons';
import { apiJson } from '../lib/apiClient';
import { isSupported, getPermission, requestPermission, maybeNotify } from '../lib/notifications';

const TYPES = [
  { key: 'notify_messages', label: 'Mensagens do WhatsApp' },
  { key: 'notify_deadlines', label: 'Prazos vencendo' },
  { key: 'notify_assignments', label: 'Casos atribuídos' },
  { key: 'notify_reminders', label: 'Lembretes e tarefas' },
  { key: 'notify_checklist', label: 'Checklist completo' }
];

export default function NotificationSettings() {
  const [prefs, setPrefs] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [browserPermission, setBrowserPermission] = useState('default');
  const [testSent, setTestSent] = useState(false);

  useEffect(() => {
    fetchPrefs();
    setBrowserPermission(getPermission());
  }, []);

  const fetchPrefs = async () => {
    try {
      const data = await apiJson('/api/notification-preferences');
      setPrefs(data && typeof data === 'object' ? data : {});
    } catch (e) {
      console.error('[SETTINGS] Erro ao carregar:', e);
      setError('Erro ao carregar preferências.');
    } finally {
      setLoading(false);
    }
  };

  const update = async (updates) => {
    setSaving(true);
    try {
      const data = await apiJson('/api/notification-preferences', {
        method: 'PATCH',
        body: JSON.stringify(updates)
      });
      setPrefs(data && typeof data === 'object' ? data : {});
      setError('');
    } catch (e) {
      console.error('[SETTINGS] Erro ao salvar:', e);
      setError('Erro ao salvar preferências.');
    } finally {
      setSaving(false);
    }
  };

  const toggle = (key) => {
    update({ [key]: !prefs[key] });
  };

  const toggleGlobal = () => {
    update({ enabled: !prefs.enabled });
  };

  const handleSilentChange = (field, value) => {
    update({ [field]: value || null });
  };

  const handleRequestPermission = async () => {
    const permission = await requestPermission();
    setBrowserPermission(permission);
  };

  const handleTestNotification = async () => {
    await maybeNotify({
      title: 'Teste de Notificação',
      body: 'As notificações estão funcionando perfeitamente!',
      tag: `test-${Date.now()}`,
      enabled: true,
      preferences: prefs
    });
    setTestSent(true);
    setTimeout(() => setTestSent(false), 3000);
  };

  const PERMISSION_BADGES = {
    granted: { label: 'Notificações permitidas no navegador', icon: 'check', class: 'nc-badge nc-badge-emerald' },
    denied: { label: 'Notificações bloqueadas no navegador', icon: 'x', class: 'nc-badge nc-badge-red' },
    default: { label: 'Permissão pendente', icon: 'warning', class: 'nc-badge nc-badge-amber' },
    unsupported: { label: 'Não suportado neste navegador', icon: 'info', class: 'nc-badge nc-badge-neutral' }
  };

  const permissionKey = isSupported() ? (browserPermission || 'default') : 'unsupported';
  const badge = PERMISSION_BADGES[permissionKey] || PERMISSION_BADGES.default;

  if (loading) return <p className="text-sm text-gray-400">Carregando...</p>;

  return (
    <div className="space-y-6">
      {error && (
        <div className="bg-red-950/60 border border-red-800/80 text-red-300 px-4 py-3 rounded-lg">
          {error}
        </div>
      )}

      <div className="border border-gray-800 rounded-xl p-4 space-y-3 bg-[#181A1B]">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-white">Notificações do navegador</h3>
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full mt-1 ${badge.class}`}
              data-testid="browser-permission-badge"
            >
              <NavIcon name={badge.icon} size={12} /> {badge.label}
            </span>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            {browserPermission === 'default' && isSupported() && (
              <button
                onClick={handleRequestPermission}
                className="nc-btn px-3 py-2 text-sm"
              >
                Autorizar no Navegador
              </button>
            )}
            {browserPermission === 'granted' && (
              <button
                onClick={handleTestNotification}
                className="nc-btn px-3 py-2 text-sm"
                data-testid="btn-test-notification"
              >
                {testSent ? 'Notificação enviada!' : <span className="inline-flex items-center gap-1.5"><NavIcon name="bell" size={13} /> Enviar Notificação de Teste</span>}
              </button>
            )}
          </div>
        </div>
        {browserPermission === 'denied' && (
          <p className="text-xs nc-badge nc-badge-amber rounded-lg px-3 py-2">
            As notificações foram bloqueadas. Para reativar, clique no ícone do cadeado na barra de
            endereço do navegador, localize "Notificações" e altere para "Permitir". Depois recarregue a página.
          </p>
        )}
      </div>

      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold text-white">Notificações ativas</h3>
          <p className="text-sm text-gray-400">Habilita/desabilita todos os alertas</p>
        </div>
        <button
          onClick={toggleGlobal}
          disabled={saving}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition ${
            prefs.enabled ? 'bg-[var(--office-accent)]' : 'bg-gray-700'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-[#1B1D1E] transition ${
              prefs.enabled ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3">
        {TYPES.map(({ key, label }) => (
          <label key={key} className="flex items-center justify-between p-3 border border-gray-800 rounded-lg bg-[#181A1B]">
            <span className="text-sm text-gray-100">{label}</span>
            <input
              type="checkbox"
              checked={!!prefs[key]}
              onChange={() => toggle(key)}
              disabled={saving || !prefs.enabled}
              className="h-4 w-4 accent-[var(--office-accent)] border-[#2A2D2F] rounded"
            />
          </label>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-semibold text-gray-400 mb-1">Horário de silêncio (início)</label>
          <input
            type="time"
            value={prefs.silent_start || ''}
            onChange={(e) => handleSilentChange('silent_start', e.target.value)}
            disabled={saving || !prefs.enabled}
            className="nc-input"
          />
        </div>
        <div>
          <label className="block text-sm font-semibold text-gray-400 mb-1">Horário de silêncio (fim)</label>
          <input
            type="time"
            value={prefs.silent_end || ''}
            onChange={(e) => handleSilentChange('silent_end', e.target.value)}
            disabled={saving || !prefs.enabled}
            className="nc-input"
          />
        </div>
      </div>
    </div>
  );
}


