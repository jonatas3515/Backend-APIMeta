import { LEGAL_AREAS, getLegalAreaLabel } from '../lib/legalAreas';
import useAreaFilter from '../hooks/useAreaFilter';

export default function AreaFilterSelector({ compact = false, showClear = true }) {
  const filter = useAreaFilter();
  const selectedArea = filter?.selectedArea ?? '';
  const isActive = filter?.isActive ?? false;

  const handleChange = (value) => {
    if (typeof filter?.setSelectedArea === 'function') {
      filter.setSelectedArea(value);
    }
  };

  const handleClear = () => {
    if (typeof filter?.clearArea === 'function') {
      filter.clearArea();
    }
  };

  return (
    <div className={`flex items-center gap-2 ${compact ? '' : 'w-full max-w-xs'}`}>
      <select
        value={selectedArea}
        onChange={(e) => handleChange(e.target.value)}
        className={`block border border-white/[0.10] rounded-lg bg-gray-900 text-gray-200 focus:ring-2 focus:ring-[var(--office-accent-soft)] focus:border-[var(--office-accent)] focus:outline-none ${
          compact ? 'px-2 py-1 text-xs max-w-[130px] sm:max-w-none sm:w-40 truncate' : 'px-3 py-2 text-sm w-full'
        }`}
        aria-label="Filtrar por área jurídica"
      >
        <option value="">Todas as áreas</option>
        {LEGAL_AREAS.map((area) => (
          <option key={area.value} value={area.value}>
            {area.label}
          </option>
        ))}
      </select>
      {isActive && (
        <>
          <span className="hidden sm:inline text-xs font-semibold text-[var(--office-accent-fg)] truncate max-w-[120px]">
            {getLegalAreaLabel(selectedArea)}
          </span>
          {showClear && (
            <button
              onClick={handleClear}
              type="button"
              className="text-xs text-gray-400 hover:text-red-400 underline"
              title="Limpar filtro"
            >
              Limpar
            </button>
          )}
        </>
      )}
    </div>
  );
}
