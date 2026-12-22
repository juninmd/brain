// Tema da interface: escuro por padrão; a escolha fica neste navegador.
export type Theme = 'dark' | 'light';

const THEME_KEY = 'megabrain.theme';
const BAR_COLOR: Record<Theme, string> = {dark: '#0e0e10', light: '#f1f1f3'};

export function savedTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark'; // armazenamento bloqueado pelo navegador
  }
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  // O A2UI escolhe as próprias cores por esta classe.
  root.classList.toggle('a2ui-dark', theme === 'dark');
  root.classList.toggle('a2ui-light', theme === 'light');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR_COLOR[theme]);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* vale só até recarregar */
  }
}
