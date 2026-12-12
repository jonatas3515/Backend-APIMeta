import { useState } from 'react';
import LgpdExportModal from './LgpdExportModal';
import NavIcon from './NavIcons';

export default function LgpdExportButton({ clientId, clientName }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Exportar dados do cliente conforme a LGPD"
        className="nc-btn text-xs py-2 w-full"
      >
        <NavIcon name="file" size={13} className="inline-block mr-1 -mt-0.5" /> Exportar Dados (LGPD)
      </button>
      {open && (
        <LgpdExportModal
          clientId={clientId}
          clientName={clientName}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
