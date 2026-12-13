import { useState } from 'react';
import DocumentTemplatesManager from './DocumentTemplatesManager';
import LegalRoutinesManager from './LegalRoutinesManager';
import NavIcon from './NavIcons';

export default function ModelsAndRoutinesPanel({ userRole }) {
  const [activeView, setActiveView] = useState('templates');

  const canEdit = userRole === 'admin' || userRole === 'advogado';

  if (!canEdit) {
    return (
      <div className="p-6 bg-[#1B1D1E] rounded-lg shadow">
        <p className="text-sm text-red-600 font-medium flex items-center gap-1.5"><NavIcon name="ban" size={14} /> Acesso restrito</p>
        <p className="text-sm text-gray-400 mt-1">Esta função é restrita a administradores e advogados.</p>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 bg-[#1B1D1E] rounded-lg shadow w-full h-full overflow-y-auto">
      <h2 className="text-2xl font-bold mb-4 flex items-center gap-2"><NavIcon name="book" size={22} /> Modelos e Rotinas</h2>

      <div className="flex gap-2 mb-6">
        <button
          onClick={() => setActiveView('templates')}
          className={`px-4 py-2 rounded font-medium inline-flex items-center gap-1.5 transition ${
            activeView === 'templates'
              ? 'nc-btn-accent font-bold shadow-xs'
              : 'bg-[#1E2022] text-gray-300 border border-[#2A2D2F] hover:bg-[#2A2D2F]'
          }`}
        >
          <NavIcon name="file" size={14} /> Modelos de Documento
        </button>
        <button
          onClick={() => setActiveView('routines')}
          className={`px-4 py-2 rounded font-medium inline-flex items-center gap-1.5 transition ${
            activeView === 'routines'
              ? 'nc-btn-accent font-bold shadow-xs'
              : 'bg-[#1E2022] text-gray-300 border border-[#2A2D2F] hover:bg-[#2A2D2F]'
          }`}
        >
          <NavIcon name="refresh" size={14} /> Rotinas Jurídicas
        </button>
      </div>

      {activeView === 'templates' && <DocumentTemplatesManager />}
      {activeView === 'routines' && <LegalRoutinesManager />}
    </div>
  );
}
