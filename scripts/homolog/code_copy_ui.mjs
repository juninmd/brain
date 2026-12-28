// Dirige o botão "Copiar código" dos blocos de código no Chromium. Evidência da feature.
// Uso: node code_copy_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
import {createRequire} from 'node:module';
import {existsSync, mkdirSync} from 'node:fs';

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require('playwright');
} catch {
  try {
    playwright = require('/workspace/visual-qa-audit/sonido-repo/node_modules/playwright');
  } catch {
    playwright = require('/opt/node-tools/node_modules/playwright');
  }
}
const {chromium} = playwright;
const [base, img, flag] = process.argv.slice(2);
if (!base || !img) {
  console.error('uso: node code_copy_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
mkdirSync(img, {recursive: true});

const PROMPT = 'Me dê o comando para listar os pods do fila';
const EXPECTED = 'kubectl -n fila get pods\nkubectl -n fila rollout restart deploy/fila-worker';

const browser = await chromium.launch({
  executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
  args: ['--no-sandbox'],
});

const errors = [];
async function newPage(viewport) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    locale: 'pt-BR',
    extraHTTPHeaders: {'X-Forwarded-Access-Token': 'tok-juninmd'},
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
  await page.goto(base, {waitUntil: 'networkidle'});
  await page.locator('.topbar').waitFor();
  await page.locator('h1', {hasText: 'Lucas'}).waitFor();
  return page;
}

async function askCode(page) {
  const composer = page.locator('textarea[aria-label="Mensagem para o Brain"]');
  await composer.fill(PROMPT);
  await composer.press('Enter');
  await page
    .locator('.md pre code', {hasText: 'kubectl -n fila get pods'})
    .first()
    .waitFor({timeout: 30000});
}

try {
  const admin = await newPage({width: 1440, height: 900});
  await askCode(admin);

  if (beforeOnly) {
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png');
  } else {
    await admin.locator('.code-head').waitFor();
    const lang = (await admin.locator('.code-head .code-lang').first().textContent())?.trim();
    if (lang !== 'bash') throw new Error(`linguagem do bloco: ${lang}`);
    const btn = admin.locator('button[aria-label="Copiar código"]').first();
    await btn.waitFor();
    if (!(await btn.isVisible())) throw new Error('botão Copiar código não está visível');
    if (!/Copiar código/.test((await btn.textContent()) ?? '')) {
      throw new Error('botão sem rótulo Copiar código');
    }
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png');

    await btn.click();
    await admin.locator('button[aria-label="Copiar código"]', {hasText: 'Copiado'}).first().waitFor();
    const copied = await admin.evaluate(() => navigator.clipboard.readText());
    if (copied !== EXPECTED) throw new Error(`clipboard diferente: ${JSON.stringify(copied)}`);
    await admin.screenshot({path: `${img}/after-copiado.png`});
    console.log('[OK] after-copiado.png (clipboard exato)');

    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-option', {hasText: 'Claro'}).click();
    await admin.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await admin.keyboard.press('Escape');
    await admin.locator('.theme-panel').waitFor({state: 'detached'});
    await admin.screenshot({path: `${img}/after-claro.png`});
    console.log('[OK] after-claro.png');

    const mobile = await newPage({width: 390, height: 844});
    await askCode(mobile);
    await mobile.locator('.code-head').waitFor();
    const mobileBtn = mobile.locator('button[aria-label="Copiar código"]').first();
    await mobileBtn.waitFor();
    const fits = await mobile.evaluate(() => {
      const box = document.querySelector('.code-wrap')?.getBoundingClientRect();
      const btn = document.querySelector('button[aria-label="Copiar código"]')?.getBoundingClientRect();
      return Boolean(
        box &&
          btn &&
          box.left >= 0 &&
          box.right <= window.innerWidth &&
          btn.left >= 0 &&
          btn.right <= window.innerWidth &&
          document.documentElement.scrollWidth <= window.innerWidth,
      );
    });
    if (!fits) throw new Error('bloco ou botão saiu da largura do celular');
    await mobile.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
