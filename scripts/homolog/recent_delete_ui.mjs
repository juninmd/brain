// Dirige a exclusão cancelável em Recentes no Chromium. Evidência da feature.
// Uso: node recent_delete_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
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
  console.error('uso: node recent_delete_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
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

const recentItem = (page, title) => page.locator('.recent-item', {hasText: title}).first();
const count = (page, selector) => page.locator(selector).count();

async function armRow(page, row) {
  await row.hover();
  await row.locator('.recent-del:not(.sure)').click();
  await row.locator('.recent-del.sure').waitFor();
}

async function arm(page, title, mobile = false) {
  if (mobile && !(await count(page, '.rail.mobile-open'))) {
    await page.locator('.mobile-menu').click();
    await page.locator('.rail.mobile-open').waitFor();
  }
  await armRow(page, recentItem(page, title));
}

async function activeIsDelete(page) {
  return page.evaluate(() => Boolean(document.activeElement?.classList.contains('recent-del')));
}

async function waitFocusDelete(page) {
  await page.waitForFunction(() => Boolean(document.activeElement?.classList.contains('recent-del')));
}

async function visible(page, locator) {
  return locator.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && parseFloat(style.opacity) > 0;
  });
}

try {
  const admin = await newPage('tok-juninmd');

  if (beforeOnly) {
    await arm(admin, 'CI do app-charts');
    if ((await count(admin, '.recent-confirm')) !== 0) throw new Error('na main não deveria existir .recent-confirm');
    if ((await count(admin, '.recent-cancel')) !== 0) throw new Error('na main não deveria existir .recent-cancel');
    await admin.keyboard.press('Escape');
    if ((await count(admin, '.recent-del.sure')) !== 1) throw new Error('na main o Esc deveria deixar a linha armada (bug)');
    await admin.locator('.recent-head').click();
    await admin.mouse.move(700, 450);
    await admin.waitForTimeout(150);
    const hidden = await admin.evaluate(() => {
      const el = document.querySelector('.recent-del.sure');
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width <= 0 || parseFloat(style.opacity) === 0;
    });
    if (!hidden) throw new Error('na main o botão vermelho deveria sumir ao sair da linha (bug)');
    if ((await count(admin, '.recent-del.sure')) !== 1) throw new Error('na main a linha deveria continuar armada');
    console.log('[OK] na main não há cancelar, Esc não desarma e o botão some ao sair da linha');

    await recentItem(admin, 'CI do app-charts').hover();
    await admin.waitForTimeout(150);
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo (só o check vermelho, sem cancelar)');
  } else {
    await arm(admin, 'CI do app-charts');
    const row = recentItem(admin, 'CI do app-charts');
    const confirm = row.locator('.recent-confirm');
    await confirm.waitFor();
    const text = (await confirm.locator('.recent-confirm-text').textContent())?.trim();
    if (text !== 'Apagar esta conversa?') throw new Error(`texto da confirmação: ${JSON.stringify(text)}`);
    const sure = row.locator('.recent-del.sure');
    const cancel = row.locator('.recent-cancel');
    const sureLabel = await sure.getAttribute('aria-label');
    const cancelLabel = await cancel.getAttribute('aria-label');
    if (sureLabel !== 'Apagar CI do app-charts') throw new Error(`aria-label do Apagar: ${sureLabel}`);
    if (cancelLabel !== 'Cancelar exclusão') throw new Error(`aria-label do Cancelar: ${cancelLabel}`);
    await admin.mouse.move(700, 450);
    await admin.waitForTimeout(150);
    if (!(await visible(admin, sure)) || !(await visible(admin, cancel))) {
      throw new Error('os botões Apagar/Cancelar deveriam continuar visíveis com o mouse fora da linha');
    }
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png salvo (confirmação com Apagar e Cancelar visível sem hover)');

    await admin.keyboard.press('Escape');
    await admin.waitForFunction(() => document.querySelectorAll('.recent-confirm').length === 0);
    if ((await count(admin, '.recent-del.sure')) !== 0) throw new Error('Esc deveria desarmar o botão vermelho');
    await waitFocusDelete(admin);
    if (!(await activeIsDelete(admin))) throw new Error('Esc deveria devolver o foco ao botão de lixo');
    if ((await count(admin, '.recent-item')) !== 8) throw new Error('Esc não deveria apagar nenhuma conversa');
    await admin.screenshot({path: `${img}/after-esc.png`});
    console.log('[OK] after-esc.png salvo (Esc cancela, devolve o foco e mantém as 8 conversas)');

    await arm(admin, 'CI do app-charts');
    const row2 = recentItem(admin, 'CI do app-charts');
    await row2.locator('.recent-cancel').click();
    await admin.waitForFunction(() => document.querySelectorAll('.recent-confirm').length === 0);
    await waitFocusDelete(admin);
    if (!(await activeIsDelete(admin))) throw new Error('Cancelar deveria devolver o foco ao botão de lixo');
    if (!(await row2.count())) throw new Error('Cancelar deveria manter a conversa');
    if ((await count(admin, '.recent-item')) !== 8) throw new Error('Cancelar não deveria apagar nenhuma conversa');
    await admin.screenshot({path: `${img}/after-cancel.png`});
    console.log('[OK] after-cancel.png salvo (Cancelar desarma, devolve o foco e mantém a conversa)');

    await arm(admin, 'CI do app-charts');
    await arm(admin, 'Memória do nó');
    if ((await count(admin, '.recent-confirm')) !== 1) throw new Error('só a última linha armada deveria mostrar confirmação');
    if ((await recentItem(admin, 'Memória do nó').locator('.recent-confirm').count()) !== 1) {
      throw new Error('a confirmação deveria estar em Memória do nó');
    }
    if ((await count(admin, '.recent-del.sure')) !== 1) throw new Error('deveria haver um único botão vermelho armado');
    if ((await recentItem(admin, 'CI do app-charts').locator('.recent-confirm').count()) !== 0) {
      throw new Error('armar outra linha deveria desarmar CI do app-charts');
    }
    await admin.screenshot({path: `${img}/after-troca.png`});
    console.log('[OK] after-troca.png salvo (armar outra conversa desarma a anterior)');

    await arm(admin, 'CI do app-charts');
    const totalBefore = await count(admin, '.recent-item');
    await recentItem(admin, 'CI do app-charts').locator('.recent-del.sure').click();
    await admin.waitForFunction(expected => document.querySelectorAll('.recent-item').length === expected, totalBefore - 1);
    if ((await recentItem(admin, 'CI do app-charts').count()) !== 0) throw new Error('a conversa apagada deveria sair da lista');
    if ((await count(admin, '.recent-confirm')) !== 0) throw new Error('a confirmação deveria sumir depois de apagar');
    await admin.screenshot({path: `${img}/after-apagar.png`});
    console.log('[OK] after-apagar.png salvo (segundo clique apaga só a conversa armada)');

    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-option', {hasText: 'Claro'}).click();
    await admin.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await admin.keyboard.press('Escape');
    await admin.locator('.theme-panel').waitFor({state: 'detached'});
    await arm(admin, 'Memória do nó');
    if (!(await visible(admin, recentItem(admin, 'Memória do nó').locator('.recent-confirm')))) {
      throw new Error('confirmação deveria estar visível no tema Claro');
    }
    await admin.screenshot({path: `${img}/after-claro.png`});
    console.log('[OK] after-claro.png salvo (confirmação no tema Claro)');

    const mobile = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await mobile.locator('.mobile-menu').click();
    await mobile.locator('.rail.mobile-open').waitFor();
    await arm(mobile, 'Memória do nó');
    const fits = await mobile.evaluate(() => {
      const confirm = document.querySelector('.recent-confirm');
      if (!confirm) return false;
      const buttons = [confirm, ...confirm.querySelectorAll('button')];
      if (buttons.length !== 3) return false;
      for (const el of buttons) {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.left < 0 || rect.right > window.innerWidth) return false;
      }
      return document.documentElement.scrollWidth <= window.innerWidth;
    });
    if (!fits) throw new Error('a confirmação ou os botões saíram da largura do celular (ou há rolagem horizontal)');
    await mobile.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png salvo (390×844 sem overflow)');

    const maria = await newPage('tok-maria', 'Maria');
    await maria.locator('.composer textarea').fill('Teste de exclusão da Maria');
    await maria.locator('.composer textarea').press('Enter');
    await maria.waitForFunction(() => document.querySelectorAll('.recent-item').length >= 1, null, {timeout: 30000});
    await maria.waitForFunction(() => !document.querySelector('.status-dot.busy'), null, {timeout: 30000});
    const mariaList = await maria.locator('.recent-list').innerText();
    for (const leaked of ['CI do app-charts', 'Memória do nó', 'Investigar o fila-worker', 'Deploy do meu-blog']) {
      if (mariaList.includes(leaked)) throw new Error(`a lista da Maria vazou conversa do Lucas: ${leaked}`);
    }
    const mariaRow = maria.locator('.recent-item').first();
    await armRow(maria, mariaRow);
    await maria.locator('.recent-cancel').click();
    await maria.waitForFunction(() => document.querySelectorAll('.recent-confirm').length === 0);
    if ((await maria.locator('.recent-item').count()) !== 1) throw new Error('Cancelar na Maria deveria manter a própria conversa');
    console.log('[OK] paridade de login: Maria arma e cancela só a própria conversa');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
