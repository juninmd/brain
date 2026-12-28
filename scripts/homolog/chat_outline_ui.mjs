// Dirige o índice da conversa no Chromium. Evidência da feature.
// Uso: node chat_outline_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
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
  console.error('uso: node chat_outline_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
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

/** Abre a conversa semeada; na main limpa (sem a conversa nova) cai numa conversa existente. */
async function openSeeded(page) {
  if (await page.locator('.mobile-menu').isVisible()) {
    await page.locator('.mobile-menu').click();
    await page.locator('.rail.mobile-open').waitFor();
  }
  await page.locator('.recent-item').first().waitFor();
  const target = page.locator('.recent-item .recent-open', {hasText: 'Investigar o fila-worker'});
  const seeded = (await target.count()) > 0;
  if (seeded) {
    await target.first().click();
  } else {
    const fallback = page.locator('.recent-item .recent-open', {hasText: 'Como está o cluster agora?'});
    if ((await fallback.count()) > 0) await fallback.first().click();
    else await page.locator('.recent-item .recent-open').first().click();
  }
  await page.locator('.thread .row').first().waitFor();
  await page.waitForFunction(min => document.querySelectorAll('.thread .row').length >= min, seeded ? 8 : 2);
  return seeded;
}

const outlineButton = page => page.locator('button[aria-label="Abrir índice da conversa"]');
const outlineStatus = async page => (await page.locator('.chat-outline [role="status"]').textContent())?.trim() ?? '';

try {
  const admin = await newPage('tok-juninmd');
  await openSeeded(admin);

  if (beforeOnly) {
    if ((await outlineButton(admin).count()) !== 0) throw new Error('botão do índice já existe na main');
    if ((await admin.locator('.chat-outline').count()) !== 0) throw new Error('.chat-outline já existe na main');
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo (conversa longa sem índice)');
  } else {
    await outlineButton(admin).waitFor();
    await outlineButton(admin).click();
    await admin.locator('.chat-outline').waitFor();
    await admin.waitForFunction(() => document.querySelectorAll('.outline-item').length === 5);
    if ((await outlineStatus(admin)) !== '5 perguntas') throw new Error(`contagem inesperada: ${await outlineStatus(admin)}`);
    const current = await admin.locator('.outline-item').first().getAttribute('aria-current');
    if (current !== 'location') throw new Error('item 1 deveria estar ativo ao abrir');
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png salvo (5 perguntas, item 1 ativo)');

    await admin.locator('.outline-item').nth(4).click();
    await admin.waitForFunction(() => {
      const rows = document.querySelectorAll('.thread .row');
      const active = document.querySelector('.row[data-outline-active="1"]');
      if (!active || rows.length < 9 || rows[8] !== active) return false;
      const box = active.getBoundingClientRect();
      return box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight;
    });
    await admin.locator('.follow-btn').waitFor({timeout: 15000});
    await admin.screenshot({path: `${img}/after-salto.png`});
    console.log('[OK] after-salto.png salvo (item 5 -> 9º .row visível, follow pausado)');

    await admin.locator('.outline-item').nth(4).focus();
    await admin.keyboard.press('ArrowDown');
    await admin.waitForFunction(() => document.activeElement === document.querySelectorAll('.outline-item')[0]);
    for (let i = 0; i < 4; i++) await admin.keyboard.press('ArrowDown');
    await admin.waitForFunction(() => document.activeElement === document.querySelectorAll('.outline-item')[4]);
    await admin.keyboard.press('ArrowUp');
    await admin.keyboard.press('ArrowUp');
    await admin.waitForFunction(() => document.activeElement === document.querySelectorAll('.outline-item')[2]);
    await admin.keyboard.press('Enter');
    await admin.waitForFunction(() => document.querySelectorAll('.outline-item')[2]?.getAttribute('aria-current') === 'location');
    await admin.waitForFunction(() => {
      const rows = document.querySelectorAll('.thread .row');
      const active = document.querySelector('.row[data-outline-active="1"]');
      if (!active || rows.length < 5 || rows[4] !== active) return false;
      const box = active.getBoundingClientRect();
      return box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight;
    });
    await admin.screenshot({path: `${img}/after-teclado.png`});
    console.log('[OK] after-teclado.png salvo (setas com wrap, Enter no item 3)');

    await admin.keyboard.press('Escape');
    await admin.locator('.chat-outline').waitFor({state: 'detached'});
    await admin.waitForFunction(() => document.activeElement === document.querySelector('button[aria-label="Abrir índice da conversa"]'));
    console.log('[OK] Esc fechou e devolveu o foco ao botão do topo');

    await admin.keyboard.press('Control+k');
    await admin.locator('.palette-dialog[open]').waitFor();
    await admin.locator('.palette-head input').fill('indice');
    await admin.locator('.palette-item', {hasText: 'Índice da conversa'}).first().waitFor();
    await admin.keyboard.press('Enter');
    await admin.locator('.chat-outline').waitFor();
    await admin.waitForFunction(() => document.activeElement === document.querySelectorAll('.outline-item')[0]);
    await admin.screenshot({path: `${img}/after-paleta.png`});
    console.log('[OK] after-paleta.png salvo (Ctrl+K -> índice, foco no item 1)');

    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-panel').waitFor();
    await admin.locator('.theme-panel input[value="light"]').check();
    await admin.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    if (!(await admin.locator('.chat-outline').isVisible())) throw new Error('painel fechou ao trocar o tema');
    const tokenOnly = await admin.evaluate(() => {
      const panel = document.querySelector('.chat-outline');
      if (!panel) return false;
      const probe = document.createElement('div');
      document.body.appendChild(probe);
      probe.style.backgroundColor = 'var(--surface)';
      const surface = getComputedStyle(probe).backgroundColor;
      probe.style.backgroundColor = 'var(--accent-soft)';
      const accentSoft = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const active = document.querySelector('.outline-item[aria-current="location"]');
      return getComputedStyle(panel).backgroundColor === surface && Boolean(active) && getComputedStyle(active).backgroundColor === accentSoft;
    });
    if (!tokenOnly) throw new Error('cores do painel não seguem os tokens no tema Claro');
    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-panel').waitFor({state: 'detached'});
    await admin.screenshot({path: `${img}/after-claro.png`});
    console.log('[OK] after-claro.png salvo (tema Claro com o painel aberto, só tokens)');

    const cell = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await openSeeded(cell);
    await outlineButton(cell).click();
    await cell.locator('.chat-outline').waitFor();
    await cell.waitForFunction(() => {
      const items = [...document.querySelectorAll('.outline-item')];
      return items.length === 5 && items.every(item => item.getBoundingClientRect().height >= 44);
    });
    const noOverflow = await cell.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    if (!noOverflow) throw new Error('overflow horizontal no celular');
    await cell.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png salvo (390x844 sem overflow, alvos >= 44px)');

    const member = await newPage('tok-maria', 'Maria');
    const composer = member.locator('.composer textarea');
    for (let i = 1; i <= 2; i++) {
      await composer.fill(i === 1 ? 'Como está o cluster agora?' : 'E o fila-worker?');
      await composer.press('Enter');
      await member.waitForFunction(n => document.querySelectorAll('.row.user').length >= n, i, {timeout: 30000});
      await member.waitForFunction(n => document.querySelectorAll('.row.agent').length >= n, i, {timeout: 30000});
      await member.waitForFunction(() => !document.querySelector('.send.stop'));
    }
    await outlineButton(member).click();
    await member.locator('.chat-outline').waitFor();
    await member.waitForFunction(() => document.querySelectorAll('.outline-item').length === 2);
    if ((await outlineStatus(member)) !== '2 perguntas') throw new Error(`contagem da Maria: ${await outlineStatus(member)}`);
    const visible = await member.locator('body').innerText();
    if (visible.includes('Investigar o fila-worker') || visible.includes('juninmd')) {
      throw new Error('membro viu texto de outra conversa/login');
    }
    await member.screenshot({path: `${img}/after-membro.png`});
    console.log('[OK] after-membro.png salvo (2 perguntas próprias, sem texto de outro login)');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
