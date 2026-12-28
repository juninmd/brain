// Dirige a busca na conversa (Ctrl+F) no Chromium. Evidência da feature.
// Uso: node chat_find_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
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
  console.error('uso: node chat_find_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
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

/** Abre a conversa semeada; na main limpa (sem a conversa nova) cai numa conversa existente. */
async function openSeeded(page) {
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

const statusText = async page => (await page.locator('.find-bar [role="status"]').textContent())?.trim() ?? '';
const parseStatus = text => {
  const m = text.match(/(\d+) de (\d+)/);
  if (!m) throw new Error(`contagem inválida: ${text}`);
  return {n: Number(m[1]), total: Number(m[2])};
};

try {
  const admin = await newPage('tok-juninmd');
  await openSeeded(admin);
  await admin.screenshot({path: `${img}/before.png`});
  console.log('[OK] before.png salvo');

  if (!beforeOnly) {
    await admin.keyboard.press('Control+f');
    await admin.locator('.find-bar[role="search"]').waitFor();
    const focused = await admin.evaluate(() => document.activeElement?.matches('.find-bar input'));
    if (!focused) throw new Error('Ctrl+F não colocou o foco no campo da busca');
    console.log('[OK] Ctrl+F abriu a barra e focou o campo');

    await admin.keyboard.type('fila-worker');
    await admin.waitForFunction(() => {
      const text = document.querySelector('.find-bar [role="status"]')?.textContent ?? '';
      const m = text.match(/(\d+) de (\d+)/);
      return Boolean(m && Number(m[2]) >= 4 && document.querySelectorAll('.find-bar mark').length > 0);
    });
    const adminCount = parseStatus(await statusText(admin));
    await admin.screenshot({path: `${img}/after.png`});
    console.log(`[OK] after.png salvo (${adminCount.n} de ${adminCount.total})`);

    await admin.keyboard.press('ArrowUp');
    await admin.waitForFunction(total => {
      const text = document.querySelector('.find-bar [role="status"]')?.textContent ?? '';
      return text.includes(`${total} de ${total}`);
    }, adminCount.total);
    await admin.keyboard.press('Enter');
    await admin.waitForFunction(() => {
      const text = document.querySelector('.find-bar [role="status"]')?.textContent ?? '';
      return text.includes('1 de ');
    });
    await admin.keyboard.press('Enter');
    await admin.waitForFunction(() => (document.querySelector('.find-bar [role="status"]')?.textContent ?? '').includes('2 de '));
    await admin.keyboard.press('ArrowDown');
    await admin.waitForFunction(() => (document.querySelector('.find-bar [role="status"]')?.textContent ?? '').includes('3 de '));
    await admin.waitForFunction(() => {
      const rows = document.querySelectorAll('.row[data-find-active="1"]');
      if (rows.length !== 1) return false;
      const box = rows[0].getBoundingClientRect();
      return box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight;
    });
    await admin.screenshot({path: `${img}/after-pulo.png`});
    console.log('[OK] after-pulo.png salvo (wrap e salto para ocorrência visível)');

    const input = admin.locator('.find-bar input');
    await input.fill('OOMKilled-inexistente');
    await admin.locator('.find-bar [role="status"]', {hasText: 'Nenhum resultado'}).waitFor();
    await admin.waitForFunction(() => !document.querySelector('.row[data-find-active="1"]'));
    await admin.screenshot({path: `${img}/after-vazio.png`});
    console.log('[OK] after-vazio.png salvo (sem resultado e sem marcação)');

    await admin.keyboard.press('Escape');
    await admin.locator('.find-bar').waitFor({state: 'detached'});
    await admin.waitForFunction(() => {
      const active = document.activeElement;
      return Boolean(active && active !== document.body && !(active instanceof HTMLInputElement && active.closest('.find-bar')));
    });
    console.log('[OK] Esc fechou e devolveu o foco');

    const member = await newPage('tok-maria', 'Maria');
    const composer = member.locator('.composer textarea');
    await composer.fill('Como está o cluster e o fila-worker agora?');
    await composer.press('Enter');
    await member.locator('.row.agent .md', {hasText: 'fila-worker'}).first().waitFor({timeout: 30000});
    await member.locator('.row.user', {hasText: 'fila-worker'}).waitFor();

    await member.keyboard.press('Control+f');
    await member.locator('.find-bar input').waitFor();
    await member.keyboard.type('fila-worker');
    await member.waitForFunction(() => /\d+ de \d+/.test(document.querySelector('.find-bar [role="status"]')?.textContent ?? ''));
    const memberCount = parseStatus(await statusText(member));
    if (memberCount.total !== 2) {
      throw new Error(`Maria deveria ver só 2 ocorrências dos próprios turnos, viu ${memberCount.total}`);
    }
    const visible = await member.locator('body').innerText();
    if (visible.includes('Investigar o fila-worker') || visible.includes('juninmd')) {
      throw new Error('membro viu texto de outra conversa/login');
    }
    await member.screenshot({path: `${img}/after-membro.png`});
    console.log(`[OK] after-membro.png salvo (${memberCount.n} de ${memberCount.total}, só turnos próprios)`);
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
