// Dirige os rótulos legíveis das ações A2UI no Chromium. Evidência da feature.
// Uso: node action_label_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require('playwright');
} catch {
  try {
    playwright = require('/workspace/wave-1229/sonido/node_modules/playwright');
  } catch {
    try {
      playwright = require('/workspace/wave-1229/open-harness-remote/node_modules/playwright');
    } catch {
      try {
        playwright = require('/workspace/sprint-5h/canto-widget-w11/node_modules/playwright');
      } catch {
        playwright = require('/opt/node-tools/node_modules/playwright');
      }
    }
  }
}
const {chromium} = playwright;
const [base, img, flag] = process.argv.slice(2);
if (!base || !img) {
  console.error('uso: node action_label_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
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
    acceptDownloads: true,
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

async function openActionConversation(page) {
  if (await page.locator('.mobile-menu').isVisible()) {
    await page.locator('.mobile-menu').click();
    await page.locator('.rail.mobile-open').waitFor();
  }
  await page.locator('.recent-item').first().waitFor();
  const target = page.locator('.recent-item .recent-open', {hasText: 'Reiniciar o fila-worker'});
  await target.first().click();
  await page.locator('.action-pill').first().waitFor();
  await page.evaluate(() => document.querySelector('.action-pill')?.scrollIntoView({block: 'center'}));
  await page.waitForTimeout(150);
}

const outlineButton = page => page.locator('button[aria-label="Abrir índice da conversa"]');
const exportButton = page => page.locator('button[aria-label="Baixar conversa em Markdown"]');

async function downloadMarkdown(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), exportButton(page).click()]);
  return readFileSync(await download.path(), 'utf8');
}

try {
  const admin = await newPage('tok-juninmd');
  await openActionConversation(admin);

  if (beforeOnly) {
    const pill = await admin.locator('.action-pill').first().innerText();
    if (!pill.includes('restart_deployment') || !pill.includes('{"namespace"')) {
      throw new Error(`pílula da main não mostra o JSON cru esperado: ${pill}`);
    }
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo (pílula com nome cru e JSON truncado)');

    await outlineButton(admin).click();
    await admin.locator('.chat-outline').waitFor();
    const outline = (await admin.locator('.outline-item').allInnerTexts()).join('\n');
    if (!outline.includes('restart_deployment')) throw new Error(`índice da main não mostra o nome cru: ${outline}`);
    await admin.screenshot({path: `${img}/before-outline.png`});
    console.log('[OK] before-outline.png salvo (índice com restart_deployment)');
  } else {
    const pill = admin.locator('.action-pill').first();
    await pill.waitFor();
    const text = (await pill.innerText()).trim();
    if (!text.includes('Reiniciar deployment') || !text.includes('fila/fila-worker')) {
      throw new Error(`rótulo amigável ausente na pílula: ${text}`);
    }
    const raw = (await pill.getAttribute('title')) ?? '';
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`title da pílula não é JSON: ${raw}`);
    }
    if (parsed.name !== 'restart_deployment' || parsed.context?.namespace !== 'fila' || parsed.context?.name !== 'fila-worker') {
      throw new Error(`title da pílula não preserva o JSON completo: ${raw}`);
    }
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png salvo (pílula Reiniciar deployment · fila/fila-worker + title JSON cru)');

    await outlineButton(admin).click();
    await admin.locator('.chat-outline').waitFor();
    const outline = (await admin.locator('.outline-item').allInnerTexts()).join('\n');
    if (!outline.includes('Reiniciar deployment') || !outline.includes('fila/fila-worker')) {
      throw new Error(`índice não mostra o rótulo amigável: ${outline}`);
    }
    if (outline.includes('restart_deployment')) throw new Error(`índice ainda mostra o nome cru: ${outline}`);
    await admin.screenshot({path: `${img}/after-outline.png`});
    console.log('[OK] after-outline.png salvo (índice amigável)');
    await admin.keyboard.press('Escape');
    await admin.locator('.chat-outline').waitFor({state: 'detached'});

    const markdown = await downloadMarkdown(admin);
    for (const needle of ['**[Ação]** Reiniciar deployment · fila/fila-worker', '```json', '"name":"restart_deployment"', '"namespace":"fila"', '"name":"fila-worker"']) {
      if (!markdown.includes(needle)) throw new Error(`Markdown sem ${needle}: ${markdown.slice(0, 400)}`);
    }
    console.log('[OK] Markdown exportado preserva linha legível e JSON cru');

    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-option', {hasText: 'Claro'}).click();
    await admin.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await admin.keyboard.press('Escape');
    await admin.locator('.theme-panel').waitFor({state: 'detached'});
    const pillColors = await admin.locator('.action-pill').first().evaluate(el => {
      const probe = document.createElement('div');
      document.body.appendChild(probe);
      probe.style.backgroundColor = 'var(--accent-soft)';
      const soft = getComputedStyle(probe).backgroundColor;
      probe.style.color = 'var(--accent)';
      const accent = getComputedStyle(probe).color;
      probe.remove();
      const cs = getComputedStyle(el);
      return cs.backgroundColor === soft && cs.color === accent;
    });
    if (!pillColors) throw new Error('pílula não segue os tokens no tema Claro');
    await admin.screenshot({path: `${img}/after-claro.png`});
    console.log('[OK] after-claro.png salvo (tema Claro com tokens)');

    const mobile = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await openActionConversation(mobile);
    const fits = await mobile.evaluate(() => {
      const pill = document.querySelector('.action-pill');
      if (!pill) return false;
      const box = pill.getBoundingClientRect();
      return box.left >= 0 && box.right <= window.innerWidth && document.documentElement.scrollWidth <= window.innerWidth;
    });
    if (!fits) throw new Error('pílula estourou a largura no celular');
    await mobile.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png salvo (390x844 sem overflow)');

    const member = await newPage('tok-maria', 'Maria');
    if ((await member.locator('.recent-item').count()) !== 0) {
      throw new Error('membro viu conversas de outro login');
    }
    const visible = await member.locator('body').innerText();
    if (visible.includes('Reiniciar o fila-worker') || visible.includes('fila-worker')) {
      throw new Error('membro viu texto de outra conversa/login');
    }
    await member.screenshot({path: `${img}/after-membro.png`});
    console.log('[OK] after-membro.png salvo (membro sem conversa de outro login)');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
