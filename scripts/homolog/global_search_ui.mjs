// Dirige a busca global no conteúdo das conversas (Ctrl+Shift+F) no Chromium. Evidência da feature.
// Uso: node global_search_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
import {createRequire} from 'node:module';
import {existsSync, mkdirSync} from 'node:fs';

const require = createRequire(import.meta.url);
let playwright;
for (const candidate of [
  process.env.PLAYWRIGHT_PATH,
  'playwright',
  '/tmp/opencode/pw/node_modules/playwright',
  '/workspace/visual-qa-audit/sonido-repo/node_modules/playwright',
  '/opt/node-tools/node_modules/playwright',
]) {
  if (!candidate) continue;
  try {
    playwright = require(candidate);
    break;
  } catch {
    // tenta o próximo caminho
  }
}
if (!playwright) {
  console.error('playwright não encontrado (defina PLAYWRIGHT_PATH ou NODE_PATH)');
  process.exit(2);
}
const {chromium} = playwright;
const [base, img, flag] = process.argv.slice(2);
if (!base || !img) {
  console.error('uso: node global_search_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
mkdirSync(img, {recursive: true});

const browser = await chromium.launch({
  executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
  args: ['--no-sandbox'],
});

const errors = [];
async function newPage(token, person = 'Lucas', viewport = {width: 1440, height: 900}) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    locale: 'pt-BR',
    extraHTTPHeaders: {'X-Forwarded-Access-Token': token},
  });
  const page = await context.newPage();
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(`[${token}] console: ${msg.text()}`);
  });
  page.on('pageerror', err => errors.push(`[${token}] pageerror: ${err.message}`));
  await page.goto(base, {waitUntil: 'networkidle'});
  await page.locator('.topbar').waitFor();
  await page.locator('h1', {hasText: person}).waitFor();
  return page;
}

async function openGlobalSearch(page, query) {
  await page.keyboard.press('Control+Shift+F');
  await page.locator('.global-search-dialog[open]').waitFor();
  const focused = await page.evaluate(() => document.activeElement?.matches('.global-search-input'));
  if (!focused) throw new Error('Ctrl+Shift+F não colocou o foco no campo da busca global');
  await page.locator('.global-search-input').fill(query);
  await page.waitForFunction(
    () =>
      document.querySelectorAll('.global-search-result').length >= 2 &&
      document.querySelectorAll('.global-search-snippet mark').length >= 2,
  );
}

const titles = async page =>
  (await page.locator('.global-search-result-head strong').allTextContents()).map(t => t.trim());

try {
  if (beforeOnly) {
    const page = await newPage('tok-juninmd');
    if ((await page.locator('.global-search-dialog').count()) !== 0) {
      throw new Error('a busca global já existe na main');
    }
    await page.keyboard.press('Control+k');
    await page.locator('.palette-dialog[open]').waitFor();
    await page.locator('.palette-head input').fill('deploy');
    await page.locator('.palette-item', {hasText: 'Deploy do meu-blog'}).first().waitFor();
    const found = await page.locator('.palette-item').allTextContents();
    if (found.some(t => /Janela|Checklist/.test(t))) {
      throw new Error('a paleta da main deveria achar só pelo título');
    }
    await page.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo (Ctrl+K acha só o título, não o conteúdo)');
  } else {
    const desktop = await newPage('tok-juninmd');
    await openGlobalSearch(desktop, 'deploy');
    const found = await titles(desktop);
    if (!found.includes('Janela de manutenção') || !found.includes('Checklist de sexta')) {
      throw new Error(`resultados inesperados: ${found.join(' | ')}`);
    }
    if (new Set(found).size < 2) throw new Error('esperava resultados de conversas diferentes');
    const countText = ((await desktop.locator('.global-search-meta [role="status"]').textContent()) ?? '').trim();
    if (!/resultados/.test(countText)) throw new Error(`contagem inesperada: ${countText}`);
    await desktop.screenshot({path: `${img}/after.png`});
    console.log(`[OK] after.png salvo (${found.length} acertos em ${new Set(found).size} conversas: ${countText})`);

    // Um clique abre a conversa já na mensagem certa, com o destaque visível.
    const target = desktop.locator('.global-search-result', {hasText: 'Checklist de sexta'}).last();
    const snippet = await target.locator('.global-search-snippet').textContent();
    await target.click();
    await desktop.locator('.global-search-dialog').waitFor({state: 'detached'});
    await desktop.waitForFunction(() => {
      const active = document.querySelector('.row[data-search-active="1"]');
      if (!active) return false;
      const box = active.getBoundingClientRect();
      return box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight;
    });
    const activeText = (await desktop.locator('.row[data-search-active="1"]').textContent()) ?? '';
    if (!/deploy/i.test(activeText)) throw new Error(`linha destacada sem o termo: ${snapshot(activeText)}`);
    if (snippet && !/deploy/i.test(snippet)) throw new Error(`trecho sem o termo: ${snippet}`);
    await desktop.screenshot({path: `${img}/after-salto.png`});
    console.log('[OK] after-salto.png salvo (clique abriu a conversa e destacou a mensagem certa)');

    // Teclado: setas escolhem o resultado e Enter abre.
    const phone = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await openGlobalSearch(phone, 'deploy');
    const overflow = await phone.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (overflow > 1) throw new Error(`overflow horizontal de ${overflow}px no celular`);
    const box = await phone.locator('.global-search-dialog').boundingBox();
    if (!box || box.x < 0 || box.x + box.width > 391) throw new Error('diálogo maior que a tela do celular');
    await phone.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png salvo (390x844, sem overflow)');

    await phone.keyboard.press('Escape');
    await phone.locator('.global-search-dialog').waitFor({state: 'detached'});

    // Teclado no desktop: seta + Enter.
    await desktop.keyboard.press('Control+Shift+F');
    await desktop.locator('.global-search-dialog[open]').waitFor();
    await desktop.locator('.global-search-input').fill('deploy');
    await desktop.waitForFunction(() => document.querySelectorAll('.global-search-result').length >= 2);
    await desktop.keyboard.press('ArrowDown');
    await desktop.keyboard.press('Enter');
    await desktop.locator('.global-search-dialog').waitFor({state: 'detached'});
    await desktop.waitForFunction(() => document.querySelector('.row[data-search-active="1"]') !== null);
    console.log('[OK] teclado (seta + Enter) abriu outro resultado');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}

function snapshot(text) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 160);
}
