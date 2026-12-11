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
    text: '#FFFFFF'
  },
  yellow: {
    label: 'Amarelo',
    accent: '#E6B21A',
    soft: 'rgba(230, 178, 26, 0.12)',
    border: 'rgba(230, 178, 26, 0.35)',
    text: '#000000'
  },
  gold: {
    label: 'Dourado',
    accent: '#C9A227',
    soft: 'rgba(201, 162, 39, 0.14)',
    border: 'rgba(201, 162, 39, 0.38)',
    text: '#000000'
  },
  blue: {
    label: 'Azul',
    accent: '#2563EB',
    soft: 'rgba(37, 99, 235, 0.14)',
    border: 'rgba(37, 99, 235, 0.38)',
    text: '#FFFFFF'
  },
  green: {
    label: 'Verde',
    accent: '#16A34A',
    soft: 'rgba(22, 163, 74, 0.14)',
    border: 'rgba(22, 163, 74, 0.38)',
    text: '#FFFFFF'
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
    '--office-accent-text': theme.text
  };
}
