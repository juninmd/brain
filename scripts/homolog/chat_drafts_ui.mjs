// Dirige os rascunhos por conversa no Chromium. Evidência da feature.
// Uso: node chat_drafts_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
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
  console.error('uso: node chat_drafts_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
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

const recentItem = (page, title) => page.locator('.recent-item', {hasText: title});
const draftBadge = (page, title) => recentItem(page, title).locator('.recent-draft');
const composer = page => page.locator('.composer textarea');
const composerValue = page => composer(page).inputValue();

async function openConversation(page, title, mobile = false) {
  if (mobile) await page.locator('.mobile-menu').click();
  const target = recentItem(page, title).locator('.recent-open');
  await target.first().click();
  await page.locator('.thread .row').first().waitFor();
  if (mobile) await page.locator('.rail.mobile-open').waitFor({state: 'detached'});
  await composer(page).waitFor();
}

async function assertBadgeCount(page, title, expected) {
  const count = await draftBadge(page, title).count();
  if (count !== expected) throw new Error(`rascunho em "${title}": esperava ${expected} selo(s), achou ${count}`);
}

async function totalBadges(page) {
  return page.locator('.recent-draft').count();
}

try {
  const admin = await newPage('tok-juninmd');

  await openConversation(admin, 'Como está o cluster agora?');
  await composer(admin).fill('Checar o fila-worker antes do deploy');

  if (beforeOnly) {
    await openConversation(admin, 'PRs que precisam de mim');
    const leaked = await composerValue(admin);
    if (leaked !== 'Checar o fila-worker antes do deploy') {
      throw new Error(`na main o texto deveria vazar para outra conversa, mas o campo tem: ${JSON.stringify(leaked)}`);
    }
    const badges = await totalBadges(admin);
    if (badges !== 0) throw new Error(`na main não deveria existir selo de rascunho, achou ${badges}`);
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo (na main o texto vaza para a conversa errada e não há selo)');
  } else {
    await assertBadgeCount(admin, 'Como está o cluster agora?', 1);
    const only = await totalBadges(admin);
    if (only !== 1) throw new Error(`só a conversa digitada deveria ter selo, achou ${only}`);
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png salvo (selo de rascunho só na conversa certa)');

    await openConversation(admin, 'PRs que precisam de mim');
    if ((await composerValue(admin)) !== '') throw new Error('ao trocar de conversa o campo deveria estar vazio');
    await assertBadgeCount(admin, 'Como está o cluster agora?', 1);
    await assertBadgeCount(admin, 'PRs que precisam de mim', 0);
    await composer(admin).fill('Listar PRs com CI vermelho');
    await assertBadgeCount(admin, 'Como está o cluster agora?', 1);
    await assertBadgeCount(admin, 'PRs que precisam de mim', 1);
    if ((await totalBadges(admin)) !== 2) throw new Error('as duas conversas deveriam mostrar selo de rascunho');
    await admin.screenshot({path: `${img}/after-troca.png`});
    console.log('[OK] after-troca.png salvo (texto isolado por conversa e dois selos)');

    await openConversation(admin, 'Como está o cluster agora?');
    const restored = await composerValue(admin);
    if (restored !== 'Checar o fila-worker antes do deploy') {
      throw new Error(`rascunho não voltou ao campo: ${JSON.stringify(restored)}`);
    }
    if ((await totalBadges(admin)) !== 2) throw new Error('os dois selos deveriam continuar após voltar');
    await admin.screenshot({path: `${img}/after-volta.png`});
    console.log('[OK] after-volta.png salvo (rascunho restaurado ao voltar)');

    const agentsBefore = await admin.locator('.row.agent').count();
    await composer(admin).press('Enter');
    await admin.waitForFunction(
      count => document.querySelectorAll('.row.agent').length > count && !document.querySelector('.status-dot.busy'),
      agentsBefore,
      {timeout: 30000},
    );
    await admin.waitForFunction(() => {
      const el = document.querySelector('.composer textarea');
      return Boolean(el && el.value === '');
    });
    await assertBadgeCount(admin, 'Como está o cluster agora?', 0);
    await assertBadgeCount(admin, 'PRs que precisam de mim', 1);
    if ((await totalBadges(admin)) !== 1) throw new Error('só a outra conversa deveria manter o selo após o envio');
    await admin.screenshot({path: `${img}/after-envio.png`});
    console.log('[OK] after-envio.png salvo (envio limpa o rascunho só da conversa enviada)');

    const mobile = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await openConversation(mobile, 'Como está o cluster agora?', true);
    await composer(mobile).fill('Checar o fila-worker antes do deploy');
    await mobile.locator('.mobile-menu').click();
    await draftBadge(mobile, 'Como está o cluster agora?').waitFor({state: 'visible'});
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    if (!overflow) throw new Error('a tela de celular ganhou rolagem horizontal');
    await mobile.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png salvo (selo visível no menu sem rolagem horizontal)');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
