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
    fgLight: '#B91C1C'
  },
  yellow: {
    label: 'Amarelo',
    accent: '#E6B21A',
    soft: 'rgba(230, 178, 26, 0.12)',
    border: 'rgba(230, 178, 26, 0.35)',
    text: '#000000',
    fg: '#E6B21A',
    fgLight: '#92600A'
  },
  gold: {
    label: 'Dourado',
    accent: '#C9A227',
    soft: 'rgba(201, 162, 39, 0.14)',
    border: 'rgba(201, 162, 39, 0.38)',
    text: '#000000',
    fg: '#C9A227',
    fgLight: '#7A5510'
  },
  blue: {
    label: 'Azul',
    accent: '#2563EB',
    soft: 'rgba(37, 99, 235, 0.14)',
    border: 'rgba(37, 99, 235, 0.38)',
    text: '#FFFFFF',
    fg: '#2563EB',
    fgLight: '#1D4ED8'
  },
  green: {
    label: 'Verde',
    accent: '#16A34A',
    soft: 'rgba(22, 163, 74, 0.14)',
    border: 'rgba(22, 163, 74, 0.38)',
    text: '#FFFFFF',
    fg: '#16A34A',
    fgLight: '#15803D'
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
    '--office-accent-fg-light': theme.fgLight
  };
}
