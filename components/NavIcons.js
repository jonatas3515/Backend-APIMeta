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
  shield: (
    <path d='M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3Z' />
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
  ),
  people: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 20a5.5 5.5 0 0 1 11 0" />
      <path d="M15.5 5.2a3.2 3.2 0 0 1 0 5.8" />
      <path d="M17.5 14.8a5.5 5.5 0 0 1 3 4.9" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="3.4" />
      <path d="M5 20a7 7 0 0 1 14 0" />
    </>
  ),
  pencil: (
    <>
      <path d="m14.5 5.5 4 4L8 20l-5 1 1-5L14.5 5.5Z" />
      <path d="m13 7 4 4" />
    </>
  ),
  note: (
    <>
      <path d="M6 3.5h8L19 8v12.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5Z" />
      <path d="M14 3.5V8h5" />
      <path d="M8.5 12.5h7M8.5 16h4.5" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 6.5h15" />
      <path d="M9 6.5V4.8A1.3 1.3 0 0 1 10.3 3.5h3.4A1.3 1.3 0 0 1 15 4.8v1.7" />
      <path d="M6.5 6.5 7.3 20h9.4l.8-13.5" />
      <path d="M10 10.5v6M14 10.5v6" />
    </>
  ),
  phone: (
    <path d="M5.5 3.5h3l1.8 4.4-2.2 1.7a12.5 12.5 0 0 0 6.3 6.3l1.7-2.2 4.4 1.8v3a1.8 1.8 0 0 1-2 1.8A16.8 16.8 0 0 1 3.7 5.5a1.8 1.8 0 0 1 1.8-2Z" />
  ),
  cake: (
    <>
      <path d="M12 3v3" />
      <path d="M10.5 4.2a1.5 1.5 0 0 0 3 0" />
      <path d="M5 21v-6a2.5 2.5 0 0 1 2.5-2.5h9A2.5 2.5 0 0 1 19 15v6" />
      <path d="M5 17.5c1.5-1.5 3-1.5 4.5 0s3 1.5 4.5 0 3-1.5 4.5 0" />
      <path d="M4 21h16" />
    </>
  ),
  paperclip: (
    <path d="m16 7.5-6.7 6.7a2.6 2.6 0 0 1-3.7-3.7l8.5-8.5a4.1 4.1 0 0 1 5.8 5.8l-8.5 8.5a5.6 5.6 0 0 1-8-8l7.6-7.6" />
  ),
  mic: (
    <>
      <rect x="9" y="3" width="6" height="10.5" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3.5M8.5 21.5h7" />
    </>
  ),
  stop: (
    <rect x="6" y="6" width="12" height="12" rx="2" />
  ),
  pause: (
    <path d="M9 5v14M15 5v14" />
  ),
  play: (
    <path d="M7 4.5 19 12 7 19.5V4.5Z" />
  ),
  back: (
    <path d="M19 12H5M11 6l-6 6 6 6" />
  ),
  x: (
    <path d="M6 6l12 12M18 6 6 18" />
  ),
  check: (
    <path d="m4.5 12.5 5 5 10-11" />
  ),
  'check-double': (
    <path d="m2.5 13 4.5 4.5L15 9M10.5 16.5l1.5 1.5L21.5 9" />
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  hourglass: (
    <path d="M6.5 3.5h11M6.5 20.5h11M7.5 3.5c0 5 4 5.5 4.5 8.5-.5 3-4.5 3.5-4.5 8.5h9c0-5-4-5.5-4.5-8.5.5-3 4.5-3.5 4.5-8.5h-9Z" />
  ),
  file: (
    <>
      <path d="M6 3.5h8L19 8v12.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5Z" />
      <path d="M14 3.5V8h5" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
      <path d="M12 14.5v2.5" />
    </>
  ),
  unlock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 7.9-1" />
      <path d="M12 14.5v2.5" />
    </>
  ),
  signature: (
    <>
      <path d="M3 17.5c2.5-7 4-10.5 5.5-10.5s1.5 4 1 6.5c-.4 1.8 1 3 2.2 2.4 1.6-.8 3-5 4.3-5s1.3 3.5 2.5 3.5c1.6 0 2-3.4 2.5-5.5" />
      <path d="M3.5 20.5h17" />
    </>
  ),
  ban: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m6.5 6.5 11 11" />
    </>
  ),
  copy: (
    <>
      <rect x="9" y="9" width="11.5" height="11.5" rx="1.8" />
      <path d="M5.5 15H4.8A1.3 1.3 0 0 1 3.5 13.7V4.8A1.3 1.3 0 0 1 4.8 3.5h8.9a1.3 1.3 0 0 1 1.3 1.3v.7" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.5v11M7.5 10 12 14.5 16.5 10" />
      <path d="M4.5 17.5v2A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5v-2" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  smile: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 10h.01M15.5 10h.01" />
      <path d="M8.5 14.5a4.7 4.7 0 0 0 7 0" />
    </>
  ),
  warning: (
    <>
      <path d="M12 4 2.8 19.5h18.4L12 4Z" />
      <path d="M12 10v4M12 16.8h.01" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 5v5h-5" />
      <path d="M4 19v-5h5" />
      <path d="M19.5 10a8 8 0 0 0-14-3M4.5 14a8 8 0 0 0 14 3" />
    </>
  ),
  reply: (
    <>
      <path d="M9 14 4.5 9.5 9 5" />
      <path d="M4.5 9.5H14a5.5 5.5 0 0 1 5.5 5.5v4" />
    </>
  ),
  'chevron-down': (
    <path d="m5.5 9 6.5 6.5L18.5 9" />
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 5 5" />
    </>
  ),
  home: (
    <>
      <path d="m3.5 11 8.5-7.5L20.5 11" />
      <path d="M5.5 9.5V20h13V9.5" />
      <path d="M9.5 20v-6h5v6" />
    </>
  ),
  cart: (
    <>
      <path d="M3.5 4.5h2.3L8 14.5h10.5l2-7.5H7" />
      <circle cx="9" cy="19" r="1.4" />
      <circle cx="17" cy="19" r="1.4" />
    </>
  ),
  landmark: (
    <>
      <path d="M3.5 9.5 12 4l8.5 5.5" />
      <path d="M4.5 9.5h15" />
      <path d="M6 9.5v8M10 9.5v8M14 9.5v8M18 9.5v8" />
      <path d="M3.5 20.5h17" />
    </>
  ),
  'arrow-in': (
    <path d="M19 12H5M10 7l-5 5 5 5" />
  ),
  'arrow-out': (
    <path d="M5 12h14M14 7l5 5-5 5" />
  ),
  archive: (
    <>
      <rect x="3.5" y="4" width="17" height="4.5" rx="1" />
      <path d="M5 8.5v10A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-10" />
      <path d="M10 12h4" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 1 1 13 0C18.5 15.4 12 21 12 21Z" />
      <circle cx="12" cy="10.5" r="2.5" />
    </>
  ),
  save: (
    <>
      <path d="M5 3.5h11.5L20 7v13.5H5Z" />
      <path d="M8.5 3.5V9h7V3.5" />
      <rect x="8.5" y="13" width="7" height="7" rx="1" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" />
    </>
  ),
  moon: (
    <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
  ),
  send: (
    <>
      <path d="M20.5 3.5 3.5 10.8l6.8 2.4 2.4 6.8 7.8-16.5Z" />
      <path d="M10.3 13.2 20.5 3.5" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7.5l9 6.2 9-6.2" />
    </>
  ),
  bot: (
    <>
      <rect x="5" y="8" width="14" height="10" rx="3" />
      <path d="M12 8V4.5M9 4.5h6" />
      <path d="M9 12.5h.01M15 12.5h.01M9.5 15.5h5" />
    </>
  ),
  crown: (
    <path d="M4 8l3.5 3L12 5.5 16.5 11 20 8l-1.5 10h-13L4 8Z" />
  ),
  rocket: (
    <>
      <path d="M12 3.5c3.5 1.5 5.5 4.5 5.5 8.5l-3 2h-5l-3-2c0-4 2-7 5.5-8.5Z" />
      <circle cx="12" cy="9.5" r="1.8" />
      <path d="M9.5 14 7 19.5l4-1M14.5 14l2.5 5.5-4-1" />
    </>
  ),
  graduation: (
    <>
      <path d="m3 9.5 9-4 9 4-9 4-9-4Z" />
      <path d="M7 11.5V16c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5v-4.5" />
      <path d="M21 9.5V15" />
    </>
  ),
  sparkles: (
    <>
      <path d="M12 4l1.7 4.3L18 10l-4.3 1.7L12 16l-1.7-4.3L6 10l4.3-1.7L12 4Z" />
      <path d="M18.5 15.5l.9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9.9-2Z" />
    </>
  ),
  link: (
    <>
      <path d="M9.5 14.5 14.5 9.5" />
      <path d="M11 6.5 13.2 4.3a3.6 3.6 0 0 1 5 5l-2.3 2.2" />
      <path d="M13 17.5l-2.2 2.2a3.6 3.6 0 0 1-5-5l2.2-2.2" />
    </>
  ),
  folder: (
    <path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4l2 2.5h8A1.5 1.5 0 0 1 20.5 9v9A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18v-11.5Z" />
  ),
  flag: (
    <>
      <path d="M5.5 21V4" />
      <path d="M5.5 5c4-2 8 2 13 0v9c-5 2-9-2-13 0" />
    </>
  ),
  smartphone: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
      <path d="M10.5 18.5h3" />
    </>
  ),
  book: (
    <>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H20v14.5H5.5A1.5 1.5 0 0 0 4 20V5.5Z" />
      <path d="M4 20a1.5 1.5 0 0 0 1.5 1.5H20v-3" />
    </>
  ),
  lightbulb: (
    <>
      <path d="M9 18h6M10 21h4" />
      <path d="M12 3a6 6 0 0 1 3.5 10.8c-.7.6-1 1.2-1 2.2h-5c0-1-.3-1.6-1-2.2A6 6 0 0 1 12 3Z" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  scale: (
    <>
      <path d="M12 4v16M8 20h8" />
      <path d="M4 7h16M12 7l-5 6h10l-5-6Z" />
      <path d="M7 13a2.5 2.5 0 0 1-5 0M22 13a2.5 2.5 0 0 1-5 0" />
    </>
  ),
  package: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
      <path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" />
    </>
  ),
  files: (
    <>
      <path d="M8 3.5h8L20 7v13.5H8Z" />
      <path d="M16 3.5V7h4" />
      <path d="M4 7.5v14h12" />
    </>
  ),
  bell: (
    <>
      <path d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 0 0-4-5.7V5a2 2 0 1 0-4 0v.3A6 6 0 0 0 6 11v3.2c0 .5-.2 1-.6 1.4L4 17h5" />
      <path d="M9.5 20a2.5 2.5 0 0 0 5 0" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V4M7.5 8.5 12 4l4.5 4.5" />
      <path d="M4.5 20h15" />
    </>
  ),
  'chevron-down': (
    <path d="m6 9.5 6 6 6-6" />
  ),
  'chevron-up': (
    <path d="m6 14.5 6-6 6 6" />
  )
};

export function NavIcon({ name, size = 16, className = '', strokeWidth }) {
  const content = paths[name] || paths.dashboard;
  return (
    <svg {...base} width={size} height={size} className={className} strokeWidth={strokeWidth ?? base.strokeWidth}>
      {content}
    </svg>
  );
}

export default NavIcon;
