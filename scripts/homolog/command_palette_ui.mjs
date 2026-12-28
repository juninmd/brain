// Dirige a paleta de comandos (Ctrl+K) no Chromium. Evidência da feature.
// Uso: node command_palette_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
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
  console.error('uso: node command_palette_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
mkdirSync(img, {recursive: true});

const browser = await chromium.launch({
  executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
  args: ['--no-sandbox'],
});

const errors = [];
async function newPage(token, person = 'Lucas') {
  const context = await browser.newContext({
    viewport: {width: 1440, height: 900},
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

try {
  const admin = await newPage('tok-juninmd');
  await admin.screenshot({path: `${img}/before.png`});
  console.log('[OK] before.png salvo');

  if (!beforeOnly) {
    await admin.keyboard.press('Control+k');
    await admin.locator('dialog[open].palette-dialog').waitFor();
    await admin.locator('.palette-dialog [role="combobox"]').waitFor();
    const focused = await admin.evaluate(() => document.activeElement?.getAttribute('role'));
    if (focused !== 'combobox') throw new Error(`foco não está na busca da paleta: ${focused}`);
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png salvo');

    await admin.keyboard.type('fila');
    await admin.getByRole('option', {name: /fila-worker/i}).first().waitFor();
    await admin.screenshot({path: `${img}/after-filtro.png`});
    console.log('[OK] after-filtro.png salvo');

    await admin.keyboard.press('ArrowDown');
    await admin.keyboard.press('Enter');
    await admin.locator('dialog[open].palette-dialog').waitFor({state: 'detached'});
    await admin.locator('.recent-item.on', {hasText: 'Reiniciar o fila-worker'}).waitFor();
    console.log('[OK] Enter abriu a conversa "Reiniciar o fila-worker"');

    const member = await newPage('tok-maria', 'Maria');
    await member.keyboard.press('Control+k');
    await member.locator('dialog[open].palette-dialog').waitFor();
    await member.keyboard.type('ag');
    const options = await member.getByRole('option').allTextContents();
    if (options.some(text => /Agentes|Avaliações/.test(text))) {
      throw new Error(`membro viu tela de admin na paleta: ${options.join(' | ')}`);
    }
    await member.screenshot({path: `${img}/after-membro.png`});
    console.log('[OK] after-membro.png salvo (sem Agentes/Avaliações)');

    await member.keyboard.press('Escape');
    await member.locator('dialog[open].palette-dialog').waitFor({state: 'detached'});
    await member.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Abrir busca rápida');
    console.log('[OK] Esc fechou e devolveu o foco');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
