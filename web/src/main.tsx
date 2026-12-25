import {StrictMode, Suspense} from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/jetbrains-mono';
import '@material-symbols/font-400/outlined.css';
import './styles.css';
import './themes.css';
import './background.css';
import './legacyStorage';
import {Boundary, page} from './Crash';
import {loadLang, locale, pickLang, saveLang} from './i18n';
import {applyTheme, savedTheme} from './theme';

applyTheme(savedTheme());

async function start() {
  const lang = pickLang(document.cookie, navigator.languages);
  saveLang(lang); // o servidor responde no mesmo idioma já na primeira chamada
  // Sem o dicionário (rede, deploy no meio), a tela abre em português em vez de ficar vazia.
  await loadLang(lang).catch(() => loadLang('pt'));
  document.documentElement.lang = locale();
  const App = page(() => import('./App').then(m => m.default));
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Boundary>
        <Suspense>
          <App />
        </Suspense>
      </Boundary>
    </StrictMode>,
  );
}

void start();
