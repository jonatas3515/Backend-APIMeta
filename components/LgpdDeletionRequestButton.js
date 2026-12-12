import { useState } from 'react';
import LgpdDeletionRequestModal from './LgpdDeletionRequestModal';
import NavIcon from './NavIcons';

export default function LgpdDeletionRequestButton({ clientId }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="nc-btn text-xs py-1.5 w-full"
        aria-label="Solicitar exclusão ou anonimização de dados (LGPD)"
      >
        <NavIcon name="trash" size={13} className="inline-block mr-1 -mt-0.5" /> Excluir/Anonimizar Dados (LGPD)
      </button>
      {open && (
        <LgpdDeletionRequestModal
          clientId={clientId}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
