import { useState } from 'react';
import NavIcon from './NavIcons';
import { requestPermission } from '../lib/notifications';
import { apiJson } from '../lib/apiClient';

export default function NotificationPermissionPrompt({ profile, onClose, onUpdate }) {
  const [loading, setLoading] = useState(false);

  const save = async (enabled, askAfter) => {
    setLoading(true);
    try {
      
      const body = { ask_again_after: askAfter };
      if (enabled !== null) body.enabled = enabled;
      await apiJson('/api/notification-preferences', {
        method: 'PATCH',
        body: JSON.stringify(body)
      });
      onUpdate?.();
    } catch (e) {
      console.error('[PROMPT] Erro ao salvar preferências:', e);
    } finally {
      setLoading(false);
      onClose();
    }
  };

  const handleEnable = async () => {
    const permission = await requestPermission();
    if (permission === 'granted') {
      await save(true, null);
    } else {
      const sevenDays = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await save(false, sevenDays);
    }
  };

  const handleLater = async () => {
    const sevenDays = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await save(null, sevenDays);
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-nc-black/60 backdrop-blur-sm p-4">
      <div className="bg-[#1B1D1E] rounded-nc shadow-card border border-[#2A2D2F] p-6 w-full max-w-md">
        <div className="flex items-center gap-3 mb-4">
          <NavIcon name="bell" size={24} />
          <h2 className="text-lg font-bold text-white">Ativar notificações?</h2>
        </div>

        <p className="text-sm text-gray-400 mb-4">
          Receba alertas de novas mensagens e prazos mesmo com o navegador em segundo plano.
          Você pode desativar a qualquer momento nas configurações.
        </p>

        <div className="flex flex-col gap-2">
          <button
            onClick={handleEnable}
            disabled={loading}
            className="w-full nc-btn-primary py-2 disabled:opacity-50"
          >
            {loading ? 'Salvando...' : 'Ativar notificações'}
          </button>
          <button
            onClick={handleLater}
            disabled={loading}
            className="w-full nc-btn py-2 disabled:opacity-50"
          >
            Agora não
          </button>
        </div>
      </div>
    </div>
  );
}


