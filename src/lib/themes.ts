import { create } from 'zustand';

/**
 * Темы оформления. Цвета названы как в ManagerPassword, но пишутся в переменные LolBuff из `@theme` (index.css):
 * bg → ground, panel → abyss, surface → panel, surface-2 → raised, line → line-soft, line-strong → line,
 * text → ink, text-dim → ink-2, text-faint → ink-3, accent → brass.
 * Остальные переменные проекта (hover, ink-4, подложки побед и поражений) выводятся из этих цветов.
 */
export interface Theme {
  id: string;
  name: string;
  accent: string;
  vars: {
    bg: string;
    panel: string;
    surface: string;
    'surface-2': string;
    'surface-hover': string;
    line: string;
    'line-strong': string;
    text: string;
    'text-dim': string;
    'text-faint': string;
  };
}

/** Тема проекта. Её настоящие цвета живут в index.css; здесь копия только для плитки в настройках. */
export const DEFAULT_THEME = 'lolbuff';

export const THEMES: Theme[] = [
  {
    id: DEFAULT_THEME,
    name: 'Основная',
    accent: '#d6aa52',
    vars: {
      bg: '#141b25',
      panel: '#0c121b',
      surface: '#1a232f',
      'surface-2': '#232e3b',
      'surface-hover': '#2a3645',
      line: '#222c38',
      'line-strong': '#2c3847',
      text: '#e4e8ee',
      'text-dim': '#a8b2c0',
      'text-faint': '#8491a1',
    },
  },
  {
    id: 'black',
    name: 'Чёрная',
    accent: '#F2F2F4',
    vars: {
      bg: '#09090A',
      panel: '#050506',
      surface: '#131315',
      'surface-2': '#1B1B1E',
      'surface-hover': '#171719',
      line: '#222226',
      'line-strong': '#2E2E33',
      text: '#EDEDEF',
      'text-dim': '#A0A0A8',
      'text-faint': '#8A8A93',
    },
  },
  {
    id: 'midnight',
    name: 'Полночь',
    accent: '#8FA3FF',
    vars: {
      bg: '#13151D',
      panel: '#0F1118',
      surface: '#1B1E29',
      'surface-2': '#232736',
      'surface-hover': '#1F2230',
      line: '#2B3040',
      'line-strong': '#394055',
      text: '#E6E8F0',
      'text-dim': '#9AA1B6',
      'text-faint': '#868DA3',
    },
  },
  {
    id: 'coal',
    name: 'Уголь',
    accent: '#E3B567',
    vars: {
      bg: '#1A1817',
      panel: '#151312',
      surface: '#23201E',
      'surface-2': '#2C2826',
      'surface-hover': '#282422',
      line: '#37322F',
      'line-strong': '#463F3B',
      text: '#EEE9E4',
      'text-dim': '#ABA39C',
      'text-faint': '#978F88',
    },
  },
  {
    id: 'pine',
    name: 'Хвоя',
    accent: '#7ED6B0',
    vars: {
      bg: '#121816',
      panel: '#0E1311',
      surface: '#1A221F',
      'surface-2': '#222D29',
      'surface-hover': '#1F2824',
      line: '#2C3833',
      'line-strong': '#3A4842',
      text: '#E4EEE9',
      'text-dim': '#98AAA2',
      'text-faint': '#84978F',
    },
  },
  {
    id: 'plum',
    name: 'Слива',
    accent: '#E59BC6',
    vars: {
      bg: '#18141B',
      panel: '#130F16',
      surface: '#211C25',
      'surface-2': '#2A2430',
      'surface-hover': '#26202B',
      line: '#352E3B',
      'line-strong': '#453C4C',
      text: '#EEE8F1',
      'text-dim': '#A79DAD',
      'text-faint': '#938999',
    },
  },
  {
    id: 'graphite',
    name: 'Графит',
    accent: '#4CC2FF',
    vars: {
      bg: '#1B1D21',
      panel: '#17191C',
      surface: '#23262B',
      'surface-2': '#2A2E34',
      'surface-hover': '#292C32',
      line: '#32363D',
      'line-strong': '#3D424A',
      text: '#E7E9EC',
      'text-dim': '#9BA1A9',
      'text-faint': '#878D96',
    },
  },
];

export const ACCENTS = ['#F2F2F4', '#8FA3FF', '#B48CF2', '#E59BC6', '#F2A65A', '#E3B567', '#7ED6B0', '#5FC9C9', '#4CC2FF'];

const DARK_ON_ACCENT = '#14161A';
const LIGHT_ON_ACCENT = '#FFFFFF';

export function findTheme(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/** Относительная яркость по WCAG. */
export function hexLuminance(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [hexLuminance(a), hexLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Текст на акцентной кнопке: тот из двух цветов, что контрастнее. Порог по яркости давал белый на #B48CF2 (2.6:1). */
export function onAccent(hex: string): string {
  return contrast(hex, DARK_ON_ACCENT) >= contrast(hex, LIGHT_ON_ACCENT) ? DARK_ON_ACCENT : LIGHT_ON_ACCENT;
}

/** Значения переменных `--color-*` для темы. Пропорции смешивания повторяют то, как эти цвета соотносятся в стандартной теме. */
function themeColors(t: Theme): Record<string, string> {
  const v = t.vars;
  const mix = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, ${v.bg})`;
  return {
    ground: v.bg,
    abyss: v.panel,
    panel: v.surface,
    raised: v['surface-2'],
    // Наведение на вторичную кнопку должно быть светлее raised; surface-hover в этих темах темнее surface-2.
    hover: v.line,
    'line-soft': v.line,
    line: v['line-strong'],
    ink: v.text,
    'ink-2': v['text-dim'],
    'ink-3': v['text-faint'],
    'ink-4': mix(v['text-faint'], 64),
    'win-tint': mix('var(--color-win)', 12),
    'win-line': mix('var(--color-win)', 26),
    'loss-tint': mix('var(--color-loss)', 12),
    'loss-line': mix('var(--color-loss)', 26),
  };
}

const THEME_VARS = Object.keys(themeColors(THEMES[0]));

/**
 * Пишет цвета темы в переменные на :root. Для стандартной темы снимает их, и снова действуют значения из index.css.
 * accent: "theme" — акцент темы, иначе "#hex".
 */
export function applyTheme(themeId: string, accent: string) {
  const theme = findTheme(themeId);
  const root = document.documentElement.style;
  const isDefault = theme.id === DEFAULT_THEME;

  if (isDefault) for (const name of THEME_VARS) root.removeProperty(`--color-${name}`);
  else for (const [name, value] of Object.entries(themeColors(theme))) root.setProperty(`--color-${name}`, value);

  if (accent === 'theme' && isDefault) {
    root.removeProperty('--color-brass');
    root.removeProperty('--color-brass-ink');
  } else {
    const hex = accent === 'theme' ? theme.accent : accent;
    root.setProperty('--color-brass', hex);
    root.setProperty('--color-brass-ink', onAccent(hex));
  }
}

/**
 * Цвет своей верхней панели окна. mode: "theme" — панель цвета abyss текущей темы (значения по умолчанию из index.css),
 * иначе "#hex"; текст на панели — тот из двух цветов, что контрастнее.
 */
export function applyTitlebar(mode: string) {
  const root = document.documentElement.style;
  if (mode === 'theme') {
    root.removeProperty('--tb-bg');
    root.removeProperty('--tb-fg');
    return;
  }
  root.setProperty('--tb-bg', mode);
  root.setProperty('--tb-fg', onAccent(mode));
}

const PREFIX = 'lolbuff.';

export function loadSetting(key: string, fallback: string): string {
  try {
    return localStorage.getItem(PREFIX + key) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveSetting(key: string, value: string) {
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch {
    /* хранилище недоступно — настройка просто не запомнится */
  }
}

function savedTheme(): string {
  return findTheme(loadSetting('theme', DEFAULT_THEME)).id;
}

/** Акцент и цвет панели: "theme" или цвет из палитры. */
function savedColor(key: string): string {
  const c = loadSetting(key, 'theme');
  return ACCENTS.includes(c) ? c : 'theme';
}

interface AppearanceState {
  theme: string;
  accent: string;
  titlebar: string;
  setTheme: (id: string) => void;
  setAccent: (accent: string) => void;
  setTitlebar: (mode: string) => void;
}

/** Применить без CSS-переходов: иначе панель окна и кнопки с transition-colors догоняют остальное с опозданием. */
function instantly(apply: () => void) {
  const root = document.documentElement;
  root.classList.add('theme-switching');
  apply();
  getComputedStyle(root).color; // пересчитать стили, пока переходы выключены
  void root.offsetHeight;
  root.classList.remove('theme-switching');
}

/** Выбор темы, акцента и цвета верхней панели. Хранится в localStorage: lolbuff.theme, lolbuff.accent, lolbuff.titlebar. */
export const useAppearance = create<AppearanceState>()((set, get) => ({
  theme: savedTheme(),
  accent: savedColor('accent'),
  titlebar: savedColor('titlebar'),
  setTheme: (theme) => {
    set({ theme });
    saveSetting('theme', theme);
    instantly(() => applyTheme(theme, get().accent));
  },
  setAccent: (accent) => {
    set({ accent });
    saveSetting('accent', accent);
    instantly(() => applyTheme(get().theme, accent));
  },
  setTitlebar: (titlebar) => {
    set({ titlebar });
    saveSetting('titlebar', titlebar);
    instantly(() => applyTitlebar(titlebar));
  },
}));

/** Вызывается до первой отрисовки, чтобы не мелькала стандартная тема. */
export function applySavedTheme() {
  const { theme, accent, titlebar } = useAppearance.getState();
  applyTheme(theme, accent);
  applyTitlebar(titlebar);
}
