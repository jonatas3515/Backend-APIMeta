export default function UserRoleBadge({ role, isMaster = false, compact = false, className = '' }) {
  const normRole = (role || 'advogado').toLowerCase();

  let label = 'Advogado';
  let badgeClasses = 'bg-neutral-800 text-neutral-300 border border-neutral-700';

  if (isMaster) {
    label = 'Super Admin';
    badgeClasses = 'bg-neutral-900 text-white border border-neutral-600';
  } else if (normRole === 'admin') {
    label = 'Administrador';
    badgeClasses = 'bg-neutral-900 text-[var(--office-accent,#E6B21A)] border border-[var(--office-accent-border,rgba(230,178,26,0.35))]';
  } else if (normRole === 'estagiario') {
    label = 'Estagiário';
    badgeClasses = 'bg-neutral-800/70 text-neutral-300 border border-neutral-700';
  }

  if (compact && !isMaster && normRole === 'admin') label = 'Admin';

  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold tracking-wide uppercase ${badgeClasses} ${className}`}
      title={`Perfil de acesso: ${label}`}
      data-testid="user-role-badge"
    >
      <span>{label}</span>
    </span>
  );
}
