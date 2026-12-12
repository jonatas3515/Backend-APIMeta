import { getLegalAreaLabel } from '../lib/legalAreas';
import NavIcon from './NavIcons';
import useAreaFilter from '../hooks/useAreaFilter';

export default function ActiveFilterBanner() {
  const { selectedArea, clearArea } = useAreaFilter();

  if (!selectedArea) return null;

  return (
    <div className="w-full bg-[var(--office-accent-soft)] border-b border-[var(--office-accent-border)] px-4 py-2 flex items-center justify-between text-[var(--office-accent-fg)]">
      <p className="text-xs sm:text-sm text-[var(--office-accent-fg)]">
        <NavIcon name="cases" size={13} className="inline-block mr-1 -mt-0.5" /> <strong>Filtrado por:</strong> {getLegalAreaLabel(selectedArea)}
      </p>
      <button
        onClick={clearArea}
        className="text-xs text-yellow-400 hover:text-[var(--office-accent-fg)] underline font-medium"
      >
        Limpar filtro
      </button>
    </div>
  );
}
