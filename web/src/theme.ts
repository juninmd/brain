// Tema da interface: escuro por padrão; a escolha fica neste navegador.
export const THEMES = ['dark', 'light', 'purple', 'vibe', 'hueco'] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_KEY = 'brain.theme';
/** Cor da barra do navegador no celular: igual ao `--bg` de cada tema. */
export const BAR_COLOR: Record<Theme, string> = {
  dark: '#0e0e10',
  light: '#f1f1f3',
  purple: '#130b20',
  vibe: '#07090c',
  hueco: '#07080b',
};

export function savedTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return THEMES.find(t => t === saved) ?? 'dark';
  } catch {
    return 'dark'; // armazenamento bloqueado pelo navegador
  }
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  // O A2UI só conhece claro e escuro e escolhe as próprias cores por esta classe.
  root.classList.toggle('a2ui-dark', theme !== 'light');
  root.classList.toggle('a2ui-light', theme === 'light');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLOR[theme]);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* vale só até recarregar */
  }
}
