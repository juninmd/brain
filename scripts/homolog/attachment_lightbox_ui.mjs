// Dirige o visor de imagens anexadas no Chromium. Evidência da feature.
// Uso: node attachment_lightbox_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require('playwright');
} catch {
  try {
    playwright = require('/workspace/visual-qa-audit/sonido-repo/node_modules/playwright');
  } catch {
    try {
      playwright = require('/opt/node-tools/node_modules/playwright');
    } catch {
      playwright = require('/workspace/sonido-responsive/repo/node_modules/playwright');
    }
  }
}
const {chromium} = playwright;
const [base, img, flag] = process.argv.slice(2);
if (!base || !img) {
  console.error('uso: node attachment_lightbox_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
mkdirSync(img, {recursive: true});

const fixtureUrl = new URL('../../docs/img/ui-aprovacao.png', import.meta.url);
const fixturePath = existsSync(fixtureUrl) ? fileURLToPath(fixtureUrl) : `${process.cwd()}/docs/img/ui-aprovacao.png`;
const PNG = readFileSync(fixturePath);
const PROMPT = 'O que mostra este print do cluster?';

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

async function sendSingle(page) {
  await page.locator('.composer input[type=file]').setInputFiles(fixturePath);
  await page.locator('.composer-files .file-chip button').first().waitFor();
  const composer = page.locator('textarea[aria-label="Mensagem para o Brain"]');
  await composer.fill(PROMPT);
  await composer.press('Enter');
  await page.locator('.sent-files img').last().waitFor({timeout: 30000});
  await page.locator('.row.agent .md', {hasText: 'Li o que você anexou'}).last().waitFor({timeout: 30000});
}

async function sendTwo(page) {
  const beforeUsers = await page.locator('.row.user').count();
  const beforeAnswers = await page.locator('.row.agent .md', {hasText: 'Li o que você anexou'}).count();
  await page.locator('.composer input[type=file]').setInputFiles([
    {name: 'painel-cluster.png', mimeType: 'image/png', buffer: PNG},
    {name: 'painel-fila.png', mimeType: 'image/png', buffer: PNG},
  ]);
  await page.waitForFunction(() => document.querySelectorAll('.composer-files .file-chip button').length >= 2);
  const composer = page.locator('textarea[aria-label="Mensagem para o Brain"]');
  await composer.fill(PROMPT);
  await composer.press('Enter');
  await page.waitForFunction(n => document.querySelectorAll('.row.user').length >= n + 1, beforeUsers, {timeout: 30000});
  await page.waitForFunction(n => document.querySelectorAll('.row.agent .md').length >= n + 1, beforeAnswers, {timeout: 30000});
}

const dialogCount = page => page.locator('dialog[open]').count();
const statusText = async page => (await page.locator('.lightbox-head [role="status"]').textContent())?.trim() ?? '';
const headerName = async page => (await page.locator('.lightbox-head strong').textContent())?.trim() ?? '';

try {
  const admin = await newPage();
  await sendSingle(admin);

  if (beforeOnly) {
    const box = await admin.locator('.sent-files img').first().boundingBox();
    if (!box || box.width > 260 || box.height > 200) throw new Error(`miniatura fora do limite: ${JSON.stringify(box)}`);
    if ((await admin.locator('.image-thumb').count()) !== 0) throw new Error('já existe .image-thumb na main');
    const cursor = await admin.locator('.sent-files img').first().evaluate(el => getComputedStyle(el).cursor);
    if (cursor === 'zoom-in') throw new Error('cursor já é zoom-in na main');
    await admin.locator('.sent-files img').first().click();
    await admin.waitForTimeout(250);
    if ((await dialogCount(admin)) !== 0) throw new Error('clique na miniatura abriu um diálogo na main');
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo (miniatura sem como ampliar)');
  } else {
    const thumb = admin.locator('.image-thumb').first();
    await thumb.waitFor();
    if ((await admin.locator('.image-thumb').count()) !== 1) throw new Error('esperava exatamente uma miniatura clicável');
    const label = (await thumb.getAttribute('aria-label')) ?? '';
    if (!label.includes('Ampliar')) throw new Error(`aria-label sem Ampliar: ${label}`);
    const cursor = await thumb.evaluate(el => getComputedStyle(el).cursor);
    if (cursor !== 'zoom-in') throw new Error(`cursor da miniatura: ${cursor}`);
    await thumb.hover();
    await admin.waitForFunction(() => {
      const svg = document.querySelector('.image-thumb svg');
      return Boolean(svg && getComputedStyle(svg).opacity === '1');
    });
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png salvo (miniatura com ícone de ampliar)');

    await thumb.click();
    await admin.locator('dialog.lightbox[open]').waitFor();
    const openWidth = await admin.locator('.lightbox-img').evaluate(el => el.getBoundingClientRect().width);
    const naturalWidth = await admin.locator('.lightbox-img').evaluate(el => el.naturalWidth);
    if (openWidth < 600) throw new Error(`imagem ampliada pequena demais: ${openWidth}`);
    if (naturalWidth <= 1000) throw new Error(`naturalWidth inesperado: ${naturalWidth}`);
    if ((await headerName(admin)) !== 'ui-aprovacao.png') throw new Error(`nome no cabeçalho: ${await headerName(admin)}`);
    if ((await statusText(admin)) !== '1 de 1') throw new Error(`contagem: ${await statusText(admin)}`);
    await admin.screenshot({path: `${img}/after-ampliado.png`});
    console.log(`[OK] after-ampliado.png salvo (${Math.round(openWidth)}px, natural ${naturalWidth}px)`);

    await admin.keyboard.press('Escape');
    await admin.locator('dialog.lightbox').waitFor({state: 'detached'});
    await admin.waitForFunction(() => Boolean(document.activeElement?.matches('.image-thumb')));
    console.log('[OK] Esc fechou e devolveu o foco à miniatura');

    await sendTwo(admin);
    const lastRow = admin.locator('.row.user').last();
    await lastRow.locator('.image-thumb').first().click();
    await admin.locator('dialog.lightbox[open]').waitFor();
    if ((await statusText(admin)) !== '1 de 2') throw new Error(`primeira de duas: ${await statusText(admin)}`);
    await admin.locator('.lightbox-nav.next').click();
    await admin.waitForFunction(() => document.querySelector('.lightbox-head [role="status"]')?.textContent?.trim() === '2 de 2');
    if ((await headerName(admin)) !== 'painel-fila.png') throw new Error(`segunda imagem: ${await headerName(admin)}`);
    await admin.screenshot({path: `${img}/after-navegacao.png`});
    console.log('[OK] after-navegacao.png salvo (2 de 2, painel-fila.png)');
    await admin.keyboard.press('ArrowRight');
    await admin.waitForFunction(() => document.querySelector('.lightbox-head [role="status"]')?.textContent?.trim() === '1 de 2');
    console.log('[OK] seta volta da última para a primeira imagem');
    await admin.keyboard.press('Escape');
    await admin.locator('dialog.lightbox').waitFor({state: 'detached'});

    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-option', {hasText: 'Claro'}).click();
    await admin.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await admin.keyboard.press('Escape');
    await admin.locator('.theme-panel').waitFor({state: 'detached'});
    await admin.locator('.row.user').last().locator('.image-thumb').first().click();
    await admin.locator('dialog.lightbox[open]').waitFor();
    await admin.screenshot({path: `${img}/after-claro.png`});
    console.log('[OK] after-claro.png salvo (tema Claro)');
    await admin.keyboard.press('Escape');
    await admin.locator('dialog.lightbox').waitFor({state: 'detached'});

    const mobile = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await sendSingle(mobile);
    await mobile.locator('.image-thumb').first().click();
    await mobile.locator('dialog.lightbox[open]').waitFor();
    const fits = await mobile.evaluate(() => {
      const box = document.querySelector('.lightbox')?.getBoundingClientRect();
      const image = document.querySelector('.lightbox-img')?.getBoundingClientRect();
      const inside = r => Boolean(r && r.left >= 0 && r.right <= window.innerWidth + 0.5 && r.top >= 0 && r.bottom <= window.innerHeight + 0.5);
      return Boolean(inside(box) && inside(image) && document.documentElement.scrollWidth <= window.innerWidth);
    });
    if (!fits) throw new Error('visor ou imagem saiu da tela do celular');
    await mobile.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png salvo (visor dentro da tela, sem overflow)');

    const member = await newPage('tok-maria', 'Maria');
    await sendSingle(member);
    if ((await member.locator('.image-thumb').count()) !== 1) throw new Error('Maria deveria ver só a própria miniatura');
    const visible = await member.locator('body').innerText();
    if (visible.includes('Investigar o fila-worker') || visible.includes('juninmd')) {
      throw new Error('membro viu texto de outra conversa/login');
    }
    console.log('[OK] Maria vê só a própria imagem, sem texto de Lucas');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
