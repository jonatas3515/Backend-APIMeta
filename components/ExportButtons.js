import { useState } from 'react';
import NavIcon from './NavIcons';
import { useToast } from '../lib/useToast';

export default function ExportButtons({ onPdf, onExcel, disabled = false, className = '' }) {
  const { addToast } = useToast();
  const [loading, setLoading] = useState(null);

  const handle = async (type, fn) => {
    setLoading(type);
    try {
      await fn();
    } catch (err) {
      console.error(`[EXPORT] Erro ao gerar ${type}:`, err);
      addToast(`Não foi possível exportar: ${err.message || 'erro desconhecido'}`, 'error');
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`}>
      {onPdf && (
        <button
          onClick={() => handle('pdf', onPdf)}
          disabled={disabled || loading}
          className="px-2.5 py-1.5 nc-btn-quiet nc-export-pdf rounded-md text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading === 'pdf' ? 'Gerando PDF...' : <span className="inline-flex items-center gap-1.5"><NavIcon name="file" size={14} /> Exportar PDF</span>}
        </button>
      )}
      {onExcel && (
        <button
          onClick={() => handle('excel', onExcel)}
          disabled={disabled || loading}
          className="px-2.5 py-1.5 nc-btn-quiet nc-export-excel rounded-md text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading === 'excel' ? 'Gerando Excel...' : <span className="inline-flex items-center gap-1.5"><NavIcon name="chart" size={14} /> Exportar Excel</span>}
        </button>
      )}
    </div>
  );
}
