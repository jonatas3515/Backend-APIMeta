/**
 * Ícones SVG lineares finos (16px, strokeWidth 1.75, currentColor)
 * usados na sidebar e no dashboard. Paleta monocromática — a cor
 * é herdada do texto ao redor.
 */
import React from 'react';

const base = {
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: 'false'
};

const paths = {
  dashboard: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="1.5" />
      <rect x="13" y="3" width="8" height="5" rx="1.5" />
      <rect x="13" y="10" width="8" height="11" rx="1.5" />
      <rect x="3" y="13" width="8" height="8" rx="1.5" />
    </>
  ),
  chat: (
    <>
      <path d="M21 12a8 8 0 0 1-8 8H5l-2 1V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8Z" />
      <path d="M8.5 11h.01M12 11h.01M15.5 11h.01" />
    </>
  ),
  cases: (
    <>
      <path d="M12 3.5v17" />
      <path d="M8 20.5h8" />
      <path d="M4 6.5h16" />
      <path d="M6.5 6.5 4 13a3 3 0 0 0 5 0l-2.5-6.5Z" />
      <path d="m17.5 6.5-2.5 6.5a3 3 0 0 0 5 0l-2.5-6.5Z" />
    </>
  ),
  funnel: (
    <path d="M4 5h16l-6.5 7.5v5L10 20v-7.5L4 5Z" />
  ),
  priorities: (
    <>
      <path d="M12 3c.8 3-1.5 4.5-1.5 7a3.5 3.5 0 0 0 7 .5C18.5 8 19 6.5 19 6.5 21 9 21 12 21 12a9 9 0 1 1-18 0c0-3 2-6.5 5-8 0 0-.4 2.5.5 4.5" />
    </>
  ),
  tasks: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
      <path d="m8.5 12.2 2.4 2.4 4.6-5.2" />
    </>
  ),
  'monthly-calendar': (
    <>
      <rect x="4" y="5" width="16" height="16" rx="2.5" />
      <path d="M8 3v4M16 3v4M4 10h16" />
      <path d="M8.5 14h.01M12 14h.01M15.5 14h.01M8.5 17.5h.01M12 17.5h.01" />
    </>
  ),
  reports: (
    <>
      <path d="M4 20V4" />
      <path d="M4 20h16" />
      <path d="M8.5 16v-5M12.5 16V8M16.5 16v-3" />
    </>
  ),
  triage: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  'models-routines': (
    <>
      <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5v-15Z" />
      <path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3" />
      <path d="M9 7.5h6M9 11h4" />
    </>
  ),
  ai_assistant: (
    <>
      <path d="M12 4l1.7 4.3L18 10l-4.3 1.7L12 16l-1.7-4.3L6 10l4.3-1.7L12 4Z" />
      <path d="M18.5 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1Z" />
    </>
  ),
  knowledge: (
    <>
      <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H20v13H6.5A2.5 2.5 0 0 0 4 19.5v-13Z" />
      <path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
    </>
  ),
  'fee-services': (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v10M15 9.2c0-1.2-1.3-2-3-2s-3 .7-3 1.8c0 2.6 6 1.3 6 3.9 0 1.2-1.3 2.1-3 2.1s-3-.8-3-2" />
    </>
  ),
  users: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7" />
    </>
  ),
  logout: (
    <>
      <path d="M14 4H6.5A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20H14" />
      <path d="M10 12h10M17 8.5l3.5 3.5-3.5 3.5" />
    </>
  ),
  menu: (
    <path d="M4 6.5h16M4 12h16M4 17.5h16" />
  ),
  calendar: (
    <>
      <rect x="4" y="5" width="16" height="16" rx="2.5" />
      <path d="M8 3v4M16 3v4M4 10h16" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20V4" />
      <path d="M4 20h16" />
      <path d="m7 14 3.5-4 3 2.5L19 7" />
    </>
  ),
  bolt: (
    <path d="M13 2.5 5 13.5h5.5L10 21.5l8-11h-5.5l.5-8Z" />
  ),
  building: (
    <>
      <rect x="5" y="3" width="14" height="18" rx="1.5" />
      <path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2" />
      <path d="M5 21h14" />
    </>
  ),
  plus: (
    <path d="M12 5v14M5 12h14" />
  ),
  money: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.8" />
      <path d="M6.5 9h.01M17.5 15h.01" />
    </>
  ),
  shuffle: (
    <>
      <path d="M3 7h4l3.5 5L14 7h7" />
      <path d="m17.5 4 3.5 3-3.5 3" />
      <path d="M3 17h4l2-3M14 17h7" />
      <path d="m17.5 14 3.5 3-3.5 3" />
    </>
  ),
  gavel: (
    <>
      <path d="m9 5 8 8" />
      <path d="m6 12 6 6" />
      <path d="m11 3 10 10-2.5 2.5L8.5 5.5 11 3Z" />
      <path d="M3 21h9" />
    </>
  )
};

export function NavIcon({ name, size = 16, className = '' }) {
  const content = paths[name] || paths.dashboard;
  return (
    <svg {...base} width={size} height={size} className={className}>
      {content}
    </svg>
  );
}

export default NavIcon;
