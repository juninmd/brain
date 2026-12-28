// Dirige a rolagem que acompanha a resposta e o botão "Voltar ao fim" no Chromium. Evidência da feature.
// Uso: node chat_scroll_follow_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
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
  console.error('uso: node chat_scroll_follow_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
mkdirSync(img, {recursive: true});
const PROMPT = 'Me dê o comando para listar os pods do fila';

const browser = await chromium.launch({
  executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
  args: ['--no-sandbox'],
});

const errors = [];
async function newPage(token = 'tok-juninmd', person = 'Lucas', viewport = {width: 1440, height: 900}) {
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

async function openSeeded(page) {
  if (await page.locator('.mobile-menu').isVisible()) {
    await page.locator('.mobile-menu').click();
    await page.locator('.rail.mobile-open').waitFor();
  }
  await page.locator('.recent-item').first().waitFor();
  await page.locator('.recent-item .recent-open', {hasText: 'Investigar o fila-worker'}).first().click();
  await page.locator('.thread .row').first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.thread .row').length >= 8);
}

async function scrollThreadToTop(page) {
  await page.locator('.thread').evaluate(el => el.scrollTo({top: 0, behavior: 'auto'}));
  await page.waitForTimeout(150);
}

async function threadMetrics(page) {
  return page.locator('.thread').evaluate(el => ({
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }));
}

async function sendPrompt(page) {
  const beforeCode = await page.locator('.code-wrap').count();
  const composer = page.locator('.composer textarea');
  await composer.fill(PROMPT);
  await composer.press('Enter');
  await page.waitForFunction(
    count =>
      document.querySelectorAll('.code-wrap').length > count &&
      [...document.querySelectorAll('.code-wrap')].some(el => el.textContent?.includes('kubectl -n fila get pods')),
    beforeCode,
    {timeout: 30000},
  );
  const code = page.locator('.code-wrap', {hasText: 'kubectl -n fila get pods'}).last();
  await code.locator('.code-lang').waitFor();
  const lang = (await code.locator('.code-lang').textContent())?.trim();
  if (lang !== 'bash') throw new Error(`linguagem do bloco: ${lang}`);
  return code;
}

try {
  const admin = await newPage();
  await openSeeded(admin);

  if (beforeOnly) {
    await scrollThreadToTop(admin);
    await sendPrompt(admin);
    await admin.waitForFunction(() => {
      const el = document.querySelector('.thread');
      return Boolean(el && el.scrollHeight - el.scrollTop - el.clientHeight <= 96);
    });
    const yanked = await threadMetrics(admin);
    if (yanked.scrollHeight - yanked.scrollTop - yanked.clientHeight > 96) {
      throw new Error('a resposta não puxou a conversa para o fim');
    }
    console.log('[OK] resposta puxou a conversa para o fim (comportamento anterior)');

    await scrollThreadToTop(admin);
    if ((await admin.locator('.follow-btn').count()) !== 0) {
      throw new Error('botão Voltar ao fim não deveria existir antes da correção');
    }
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo');
  } else {
    await scrollThreadToTop(admin);
    const follow = admin.locator('.follow-btn');
    await follow.waitFor();
    if (!/Voltar ao fim/.test((await follow.textContent()) ?? '')) {
      throw new Error('botão Voltar ao fim sem o rótulo esperado');
    }

    await sendPrompt(admin);
    await admin.locator('.follow-btn', {hasText: '1 nova resposta'}).waitFor();
    const after = await threadMetrics(admin);
    if (after.scrollTop > 40) {
      throw new Error(`a resposta puxou a conversa para baixo (scrollTop=${after.scrollTop})`);
    }
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png salvo (não puxou e mostra 1 nova resposta)');

    await admin.locator('.follow-btn').click();
    await admin.waitForFunction(() => {
      const el = document.querySelector('.thread');
      return Boolean(
        el &&
          el.scrollHeight - el.scrollTop - el.clientHeight <= 96 &&
          !document.querySelector('.follow-btn'),
      );
    });
    const codeVisible = await admin.evaluate(() => {
      const code = [...document.querySelectorAll('.code-wrap')].at(-1);
      const thread = document.querySelector('.thread');
      if (!code || !thread) return false;
      const box = code.getBoundingClientRect();
      const view = thread.getBoundingClientRect();
      return box.height > 0 && box.bottom > view.top && box.top < view.bottom;
    });
    if (!codeVisible) throw new Error('bloco de código não apareceu depois de voltar ao fim');
    await admin.screenshot({path: `${img}/after-volta.png`});
    console.log('[OK] after-volta.png salvo (voltou ao fim e escondeu o botão)');

    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-option', {hasText: 'Claro'}).click();
    await admin.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await admin.keyboard.press('Escape');
    await admin.locator('.theme-panel').waitFor({state: 'detached'});
    await scrollThreadToTop(admin);
    await admin.locator('.follow-btn').waitFor();
    if (!(await admin.locator('.follow-btn').isVisible())) throw new Error('botão ausente no tema claro');
    await admin.screenshot({path: `${img}/after-claro.png`});
    console.log('[OK] after-claro.png salvo (tema Claro)');

    const mobile = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await openSeeded(mobile);
    await scrollThreadToTop(mobile);
    await mobile.locator('.follow-btn').waitFor();
    const fits = await mobile.evaluate(() => {
      const btn = document.querySelector('.follow-btn');
      if (!btn) return false;
      const box = btn.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.height > 0 &&
        box.left >= 0 &&
        box.right <= window.innerWidth &&
        box.top >= 0 &&
        box.bottom <= window.innerHeight &&
        document.documentElement.scrollWidth <= window.innerWidth
      );
    });
    if (!fits) throw new Error('botão ou página saiu da largura do celular');
    await mobile.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png salvo (390x844 sem overflow)');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
