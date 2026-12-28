// Dirige a busca na tela Conhecimento e confere o destaque dos termos. Evidência da feature.
// Uso: node knowledge_highlight_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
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
  console.error('uso: node knowledge_highlight_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
mkdirSync(img, {recursive: true});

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
  });
  const page = await context.newPage();
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
  await page.goto(`${base}/#conhecimento`, {waitUntil: 'networkidle'});
  await page.locator('.memory-search input').waitFor();
  return page;
}

async function searchDeploy(page) {
  await page.locator('.memory-search input').fill('deploy');
  await page.waitForFunction(() => document.querySelectorAll('.passage .passage-text').length >= 3);
  await page.waitForFunction(() => !document.querySelector('.memory-search .spin'));
}

try {
  const desktop = await newPage({width: 1440, height: 900});
  await searchDeploy(desktop);
  await desktop.screenshot({path: `${img}/before.png`});
  console.log('[OK] before.png salvo');

  if (!beforeOnly) {
    const marks = await desktop.locator('.passage-text mark.khit').count();
    if (marks < 3) throw new Error(`esperava ao menos 3 marcas .khit, achei ${marks}`);
    console.log(`[OK] after.png salvo (${marks} marcas .khit)`);
    await desktop.screenshot({path: `${img}/after.png`});

    const phone = await newPage({width: 390, height: 844});
    await searchDeploy(phone);
    const phoneMarks = await phone.locator('.passage-text mark.khit').count();
    if (phoneMarks < 3) throw new Error(`esperava ao menos 3 marcas .khit no celular, achei ${phoneMarks}`);
    const overflow = await phone.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (overflow > 1) throw new Error(`overflow horizontal de ${overflow}px no celular`);
    await phone.screenshot({path: `${img}/after-celular.png`});
    console.log(`[OK] after-celular.png salvo (${phoneMarks} marcas, sem overflow)`);
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
