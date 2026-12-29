// Dirige a paginação "Carregar mais" da tela de Memória no Chromium. Evidência da feature.
// Uso: node memory_paging_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
import {createRequire} from 'node:module';
import {existsSync, mkdirSync} from 'node:fs';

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
  console.error('uso: node memory_paging_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
mkdirSync(img, {recursive: true});

const TARGET_TOTAL = 120;
const TOKEN = 'tok-juninmd';
const api = async path => {
  const res = await fetch(`${base.replace(/\/$/, '')}${path}`, {headers: {'X-Forwarded-Access-Token': TOKEN}});
  if (!res.ok) throw new Error(`GET ${path} -> ${res.status}: ${await res.text()}`);
  return res.json();
};

async function stageMemories() {
  const first = await api('/api/memory?limit=1');
  const toAdd = Math.max(0, TARGET_TOTAL - first.total);
  for (let i = 0; i < toAdd; i++) {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/memory`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Brain-Request': '1', 'X-Forwarded-Access-Token': TOKEN},
      body: JSON.stringify({text: `Fato de paginação ${String(first.total + i).padStart(3, '0')} para a memória longa`}),
    });
    if (!res.ok) throw new Error(`POST /api/memory -> ${res.status}: ${await res.text()}`);
  }
  const check = await api('/api/memory?limit=1');
  if (check.total !== TARGET_TOTAL) throw new Error(`total inesperado depois de semear: ${check.total}`);
  console.log(`[OK] ${check.total} memórias semeadas`);
}

await stageMemories();

const browser = await chromium.launch({
  executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
  args: ['--no-sandbox'],
});

const errors = [];
async function newPage(token, viewport = {width: 1440, height: 900}) {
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
  await page.goto(`${base.replace(/\/$/, '')}/#memoria`, {waitUntil: 'networkidle'});
  await page.locator('.topbar').waitFor();
  await page.locator('h1', {hasText: 'Memória'}).waitFor();
  await page.locator('.memory-card').first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.memory-card').length === 100);
  return page;
}

const loadMoreButton = page => page.getByRole('button', {name: 'Carregar mais'});
const scrollToBottom = page =>
  page.evaluate(() => {
    const list = document.querySelector('.memory-list');
    const paging = document.querySelector('.memory-paging');
    (paging ?? list)?.scrollIntoView({block: 'end'});
  });

try {
  const admin = await newPage(TOKEN);

  if (beforeOnly) {
    if ((await loadMoreButton(admin).count()) !== 0) throw new Error('botão Carregar mais já existe na main');
    const info = (await admin.locator('.memory-list .center').innerText()).trim();
    if (info !== 'Mostrando as 100 mais recentes de 120.') {
      throw new Error(`texto de beco sem saída inesperado: ${info}`);
    }
    await scrollToBottom(admin);
    await admin.waitForTimeout(150);
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo (100 de 120, sem botão Carregar mais)');
  } else {
    const btn = loadMoreButton(admin);
    await btn.waitFor();
    await scrollToBottom(admin);
    await admin.waitForTimeout(150);
    const statsBefore = (await admin.locator('.memory-stats .stat').allInnerTexts()).join(' | ');
    const info = (await admin.locator('.memory-paging').innerText()).trim();
    if (!info.includes('Mostrando 100 de 120') || !info.includes('20 mais antigas')) {
      throw new Error(`texto de paginação inesperado: ${info}`);
    }
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png salvo (Mostrando 100 de 120 · 20 mais antigas + Carregar mais)');

    await btn.click();
    await admin.waitForFunction(() => document.querySelectorAll('.memory-card').length === 120);
    const cards = await admin.locator('.memory-card').allInnerTexts();
    if (cards.length !== 120) throw new Error(`esperava 120 cartões, achei ${cards.length}`);
    if (new Set(cards).size !== 120) throw new Error(`cartões duplicados: ${new Set(cards).size} distintos`);
    if ((await loadMoreButton(admin).count()) !== 0) throw new Error('botão Carregar mais continua depois do fim');
    const done = (await admin.locator('.memory-paging').innerText()).trim();
    if (done !== 'Mostrando 120 de 120') throw new Error(`rodapé final inesperado: ${done}`);
    const stats = (await admin.locator('.memory-stats .stat').allInnerTexts()).join(' | ');
    if (stats !== statsBefore) throw new Error(`contadores mudaram ao paginar: ${statsBefore} -> ${stats}`);
    await scrollToBottom(admin);
    await admin.waitForTimeout(150);
    await admin.screenshot({path: `${img}/after-fim.png`});
    console.log('[OK] after-fim.png salvo (120 cartões distintos, fim da lista e contadores preservados)');

    const mobile = await newPage(TOKEN, {width: 390, height: 844});
    const mobileBtn = loadMoreButton(mobile);
    await mobileBtn.waitFor();
    await scrollToBottom(mobile);
    await mobile.waitForTimeout(150);
    const fits = await mobile.evaluate(() => {
      const b = document.querySelector('.memory-paging button');
      if (!b) return false;
      const box = b.getBoundingClientRect();
      return box.left >= 0 && box.right <= window.innerWidth && document.documentElement.scrollWidth <= window.innerWidth;
    });
    if (!fits) throw new Error('botão de paginação estourou a largura no celular');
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
