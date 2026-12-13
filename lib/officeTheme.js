/**
 * Paleta de cor principal por escritório (theme_color).
 * A base da área logada continua preto/cinza/branco; estas cores alimentam
 * apenas os tokens --office-accent* usados em destaques, badges e botões.
 */

export const OFFICE_THEME_COLORS = ['red', 'yellow', 'gold', 'blue', 'green'];

export const OFFICE_THEMES = {
  red: {
    label: 'Vermelho',
    accent: '#DC2626',
    soft: 'rgba(220, 38, 38, 0.12)',
    border: 'rgba(220, 38, 38, 0.35)',
    text: '#FFFFFF',
    fg: '#DC2626',
    fgLight: '#B91C1C',
    btnSoft: 'rgba(220, 38, 38, 0.12)',
    btnSoftHover: 'rgba(220, 38, 38, 0.18)',
    btnSoftBorder: 'rgba(220, 38, 38, 0.38)',
    btnText: '#18181B',
    barLight: '#F87171'
  },
  yellow: {
    label: 'Amarelo',
    accent: '#FFE600',
    soft: 'rgba(255, 230, 0, 0.14)',
    border: 'rgba(255, 230, 0, 0.40)',
    text: '#111827',
    fg: '#FFE600',
    fgLight: '#8A6D00',
    btnSoft: 'rgba(255, 230, 0, 0.30)',
    btnSoftHover: 'rgba(255, 230, 0, 0.42)',
    btnSoftBorder: 'rgba(202, 138, 4, 0.45)',
    btnText: '#09090B',
    barLight: '#FDE047'
  },
  gold: {
    label: 'Dourado',
    accent: '#C9A227',
    soft: 'rgba(201, 162, 39, 0.14)',
    border: 'rgba(201, 162, 39, 0.38)',
    text: '#111827',
    fg: '#C9A227',
    fgLight: '#7A5510',
    btnSoft: 'rgba(201, 162, 39, 0.14)',
    btnSoftHover: 'rgba(201, 162, 39, 0.20)',
    btnSoftBorder: 'rgba(201, 162, 39, 0.38)',
    btnText: '#18181B',
    barLight: '#D9B93F'
  },
  blue: {
    label: 'Azul',
    accent: '#2563EB',
    soft: 'rgba(37, 99, 235, 0.14)',
    border: 'rgba(37, 99, 235, 0.38)',
    text: '#FFFFFF',
    fg: '#2563EB',
    fgLight: '#1D4ED8',
    btnSoft: 'rgba(37, 99, 235, 0.14)',
    btnSoftHover: 'rgba(37, 99, 235, 0.20)',
    btnSoftBorder: 'rgba(37, 99, 235, 0.38)',
    btnText: '#18181B',
    barLight: '#60A5FA'
  },
  green: {
    label: 'Verde',
    accent: '#16A34A',
    soft: 'rgba(22, 163, 74, 0.14)',
    border: 'rgba(22, 163, 74, 0.38)',
    text: '#FFFFFF',
    fg: '#16A34A',
    fgLight: '#15803D',
    btnSoft: 'rgba(22, 163, 74, 0.14)',
    btnSoftHover: 'rgba(22, 163, 74, 0.20)',
    btnSoftBorder: 'rgba(22, 163, 74, 0.38)',
    btnText: '#18181B',
    barLight: '#4ADE80'
  }
};

export function normalizeThemeColor(value) {
  const color = String(value || '').trim().toLowerCase();
  return OFFICE_THEME_COLORS.includes(color) ? color : 'yellow';
}

export function officeThemeVars(themeColor) {
  const theme = OFFICE_THEMES[normalizeThemeColor(themeColor)];
  return {
    '--office-accent': theme.accent,
    '--office-accent-soft': theme.soft,
    '--office-accent-border': theme.border,
    '--office-accent-text': theme.text,
    '--office-accent-fg': theme.fg,
    '--office-accent-fg-light': theme.fgLight,
    '--office-btn-soft-bg': theme.btnSoft || theme.soft,
    '--office-btn-soft-bg-hover': theme.btnSoftHover || theme.soft,
    '--office-btn-soft-border': theme.btnSoftBorder || theme.border,
    '--office-btn-soft-text': theme.btnText || '#18181B',
    '--office-accent-bar-light': theme.barLight || theme.accent
  };
}
