import { useState } from 'react';
import NavIcon from './NavIcons';

export default function ExportButtons({ onPdf, onExcel, disabled = false, className = '' }) {
  const [loading, setLoading] = useState(null);

  const handle = async (type, fn) => {
    setLoading(type);
    try {
      await fn();
    } catch (err) {
      console.error(`[EXPORT] Erro ao gerar ${type}:`, err);
      alert(`Não foi possível exportar. Tente novamente.\nErro: ${err.message || 'desconhecido'}`);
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
          className="px-2.5 py-1.5 bg-red-600 text-white rounded-md text-xs font-medium hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading === 'pdf' ? 'Gerando PDF...' : <span className="inline-flex items-center gap-1.5"><NavIcon name="file" size={14} /> Exportar PDF</span>}
        </button>
      )}
      {onExcel && (
        <button
          onClick={() => handle('excel', onExcel)}
          disabled={disabled || loading}
          className="px-2.5 py-1.5 bg-[#1E2022] text-gray-200 rounded-md text-xs font-medium border border-white/[0.10] hover:bg-[#2A2D2F] disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading === 'excel' ? 'Gerando Excel...' : <span className="inline-flex items-center gap-1.5"><NavIcon name="chart" size={14} /> Exportar Excel</span>}
        </button>
      )}
    </div>
  );
}
