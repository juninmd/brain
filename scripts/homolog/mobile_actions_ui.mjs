// Dirige o menu "Mais ações" do topo no celular. Evidência da feature.
// Uso: node mobile_actions_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';

const require = createRequire(import.meta.url);
let playwright;
for (const candidate of [
  process.env.PLAYWRIGHT_PATH,
  'playwright',
  '/workspace/visual-qa-audit/sonido-repo/node_modules/playwright',
  '/opt/node-tools/node_modules/playwright',
  '/workspace/sonido-responsive/repo/node_modules/playwright',
  '/workspace/sprint-5h/canto-widget-w11/node_modules/playwright',
]) {
  if (!candidate) continue;
  try {
    playwright = require(candidate);
    break;
  } catch {
    // tenta o próximo caminho
  }
}
if (!playwright) {
  console.error('playwright não encontrado (defina PLAYWRIGHT_PATH ou NODE_PATH)');
  process.exit(2);
}
const {chromium} = playwright;
const [base, img, flag] = process.argv.slice(2);
if (!base || !img) {
  console.error('uso: node mobile_actions_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
mkdirSync(img, {recursive: true});

const LABELS = [
  'Índice da conversa',
  'Copiar conversa',
  'Baixar conversa em Markdown',
  'Rastro desta conversa',
  'Atividade auditada',
];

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
    permissions: ['clipboard-read', 'clipboard-write'],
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

/** Abre a conversa semeada; na main limpa cai numa conversa existente. */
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
  await page.locator('.rail.mobile-open').waitFor({state: 'detached'});
  await page.locator('.thread .row').first().waitFor();
  await page.waitForFunction(min => document.querySelectorAll('.thread .row').length >= min, seeded ? 8 : 2);
  return seeded;
}

const trigger = page => page.locator('.mobile-actions-trigger');
const menu = page => page.locator('.mobile-actions-menu');
const items = page => page.locator('.mobile-actions-item');

async function openMenu(page) {
  await trigger(page).click();
  await menu(page).waitFor();
  await page.waitForFunction(() => document.activeElement?.classList.contains('mobile-actions-item'));
  await page.waitForTimeout(300);
}

async function closeMenuWithEscape(page) {
  await page.keyboard.press('Escape');
  await menu(page).waitFor({state: 'detached'});
  await page.waitForFunction(() => document.activeElement?.classList.contains('mobile-actions-trigger'));
}

async function checkMenu(page) {
  const rows = await items(page).allTextContents();
  const got = rows.map(label => label.trim());
  if (JSON.stringify(got) !== JSON.stringify(LABELS)) throw new Error(`itens inesperados no menu: ${JSON.stringify(got)}`);
  const layout = await page.evaluate(() => {
    const menuEl = document.querySelector('.mobile-actions-menu');
    const all = [...document.querySelectorAll('.mobile-actions-item')];
    const box = menuEl?.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth <= window.innerWidth,
      menuRight: box?.right ?? 0,
      menuLeft: box?.left ?? 0,
      rows: all.map(row => {
        const b = row.getBoundingClientRect();
        return {left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height};
      }),
    };
  });
  if (!layout.overflow) throw new Error('overflow horizontal com o menu aberto');
  if (!(layout.menuLeft >= 0 && layout.menuRight <= 390 && Math.abs(layout.menuRight - 382) <= 1)) {
    throw new Error(`menu fora do alinhamento esperado: ${JSON.stringify({left: layout.menuLeft, right: layout.menuRight})}`);
  }
  for (const row of layout.rows) {
    if (!(row.left >= 0 && row.right <= 390 && row.top >= 0 && row.bottom <= 844 && row.width >= 44 && row.height >= 44)) {
      throw new Error(`item fora da área/alvo: ${JSON.stringify(row)}`);
    }
  }
  const aria = await trigger(page).evaluate(el => ({
    label: el.getAttribute('aria-label'),
    popup: el.getAttribute('aria-haspopup'),
    expanded: el.getAttribute('aria-expanded'),
  }));
  if (aria.label !== 'Mais ações' || aria.popup !== 'menu' || aria.expanded !== 'true') {
    throw new Error(`atributos do botão inesperados: ${JSON.stringify(aria)}`);
  }
}

try {
  if (beforeOnly) {
    const admin = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await openSeeded(admin);
    if ((await trigger(admin).count()) !== 0) throw new Error('botão Mais ações já existe na main');
    if ((await menu(admin).count()) !== 0) throw new Error('menu Mais ações já existe na main');
    const clipped = await admin.evaluate(() => {
      const buttons = [...document.querySelectorAll('.topbar .top-btn')];
      const last = buttons[buttons.length - 1];
      return last ? last.getBoundingClientRect().right > window.innerWidth : false;
    });
    if (!clipped) throw new Error('última ação do topo não está cortada na main');
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo (topbar cortada e sem Mais ações)');
  } else {
    const admin = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await openSeeded(admin);

    await trigger(admin).waitFor();
    const topbarFits = await admin.evaluate(() => {
      const visible = [...document.querySelectorAll('.topbar .top-btn')].filter(b => b.getClientRects().length > 0);
      return {
        labels: visible.map(b => b.getAttribute('aria-label') ?? ''),
        inside: visible.every(b => {
          const r = b.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= window.innerWidth;
        }),
        overflow: document.documentElement.scrollWidth <= window.innerWidth,
        inlineActionsVisible: [...document.querySelectorAll('.topbar-actions')].some(el => el.getClientRects().length > 0),
      };
    });
    if (!topbarFits.inside || !topbarFits.overflow) throw new Error(`topbar não cabe no celular: ${JSON.stringify(topbarFits)}`);
    if (topbarFits.inlineActionsVisible) throw new Error('ações inline ainda visíveis no celular');
    if (!topbarFits.labels.includes('Mais ações')) throw new Error('falta o botão Mais ações no topo');
    await admin.screenshot({path: `${img}/after.png`});
    console.log(`[OK] after.png salvo (topbar cabe: ${topbarFits.labels.join(', ')})`);

    await openMenu(admin);
    await checkMenu(admin);
    await admin.screenshot({path: `${img}/after-menu.png`});
    console.log('[OK] after-menu.png salvo (5 ações visíveis, 44px, sem overflow)');

    await admin.locator('.thread').click({position: {x: 20, y: 260}});
    await menu(admin).waitFor({state: 'detached'});
    await openMenu(admin);
    await admin.keyboard.press('ArrowDown');
    await admin.waitForFunction(() => document.activeElement === document.querySelectorAll('.mobile-actions-item')[1]);
    await admin.keyboard.press('ArrowUp');
    await admin.waitForFunction(() => document.activeElement === document.querySelectorAll('.mobile-actions-item')[0]);
    await admin.keyboard.press('ArrowUp');
    await admin.waitForFunction(i => document.activeElement === document.querySelectorAll('.mobile-actions-item')[i], LABELS.length - 1);
    await admin.keyboard.press('Home');
    await admin.waitForFunction(() => document.activeElement === document.querySelectorAll('.mobile-actions-item')[0]);
    await admin.keyboard.press('End');
    await admin.waitForFunction(i => document.activeElement === document.querySelectorAll('.mobile-actions-item')[i], LABELS.length - 1);
    await closeMenuWithEscape(admin);
    await admin.screenshot({path: `${img}/after-teclado.png`});
    console.log('[OK] after-teclado.png salvo (setas/Home/End em círculo, Esc devolve foco ao botão)');

    await openMenu(admin);
    await admin.setViewportSize({width: 1440, height: 900});
    await menu(admin).waitFor({state: 'detached'});
    await admin.setViewportSize({width: 390, height: 844});
    if (await menu(admin).isVisible()) throw new Error('menu reabriu ao voltar para o celular');
    console.log('[OK] menu fecha ao cruzar para o desktop e não reabre ao voltar');

    await openMenu(admin);
    await items(admin).filter({hasText: 'Índice da conversa'}).click();
    await menu(admin).waitFor({state: 'detached'});
    await admin.locator('.chat-outline').waitFor();
    await admin.waitForFunction(() => document.querySelectorAll('.outline-item').length === 5);
    await openMenu(admin);
    await admin.keyboard.press('Escape');
    await menu(admin).waitFor({state: 'detached'});
    if (!(await admin.locator('.chat-outline').isVisible())) throw new Error('Esc do menu fechou o índice junto');
    await admin.keyboard.press('Escape');
    await admin.locator('.chat-outline').waitFor({state: 'detached'});
    await admin.waitForFunction(() => document.activeElement === document.querySelector('.mobile-actions-trigger'));
    console.log('[OK] Índice da conversa abre pelo menu, Esc fecha só o menu e depois o índice devolvendo foco');

    await openMenu(admin);
    await items(admin).filter({hasText: 'Rastro desta conversa'}).click();
    await menu(admin).waitFor({state: 'detached'});
    await admin.locator('.activity.trace').waitFor();
    await admin.locator('.activity.trace .trace-totals').waitFor({timeout: 15000});
    await admin.waitForTimeout(300);
    await admin.screenshot({path: `${img}/after-rastro.png`});
    console.log('[OK] after-rastro.png salvo (Rastro aberto pelo menu)');
    await admin.keyboard.press('Escape');
    await admin.locator('.activity.trace').waitFor({state: 'detached'});

    await openMenu(admin);
    await items(admin).filter({hasText: 'Copiar conversa'}).click();
    await menu(admin).waitFor({state: 'detached'});
    const toast = (await admin.locator('.toast[role="status"]').textContent())?.trim() ?? '';
    if (toast !== 'Copiado') throw new Error(`toast de copiar inesperado: ${toast}`);
    const copied = await admin.evaluate(() => navigator.clipboard.readText());
    if (!copied.includes('O que esse log do fila-worker diz?')) throw new Error(`clipboard sem a conversa copiada: ${copied.slice(0, 80)}`);
    console.log('[OK] Copiar conversa copia a conversa pelo menu');

    await openMenu(admin);
    const [download] = await Promise.all([
      admin.waitForEvent('download'),
      items(admin).filter({hasText: 'Baixar conversa em Markdown'}).click(),
    ]);
    await menu(admin).waitFor({state: 'detached'});
    if (download.suggestedFilename() !== 'investigar-o-fila-worker.md') {
      throw new Error(`nome do arquivo inesperado: ${download.suggestedFilename()}`);
    }
    const md = readFileSync(await download.path(), 'utf8');
    if (!md.startsWith('# Investigar o fila-worker')) throw new Error('Markdown sem cabeçalho da conversa');
    console.log('[OK] Baixar conversa em Markdown baixa o arquivo pelo menu');
    await admin.locator('.toast').waitFor({state: 'detached', timeout: 8000});

    await openMenu(admin);
    await items(admin).filter({hasText: 'Atividade auditada'}).click();
    await menu(admin).waitFor({state: 'detached'});
    await admin.locator('.activity:not(.trace)').waitFor();
    await admin.locator('.activity:not(.trace) button[aria-label="Fechar"]').click();
    await admin.locator('.activity:not(.trace)').waitFor({state: 'detached'});
    console.log('[OK] Atividade auditada abre pelo menu');

    await admin.locator('.toast').waitFor({state: 'detached', timeout: 8000});
    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-panel').waitFor();
    await admin.locator('.theme-panel input[value="light"]').check();
    await admin.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await admin.keyboard.press('Escape');
    await admin.locator('.theme-panel').waitFor({state: 'detached'});
    await openMenu(admin);
    const tokenOnly = await admin.evaluate(() => {
      const probe = document.createElement('div');
      document.body.appendChild(probe);
      probe.style.backgroundColor = 'var(--surface-2)';
      const surface2 = getComputedStyle(probe).backgroundColor;
      probe.style.backgroundColor = 'var(--accent-soft)';
      const accentSoft = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const box = document.querySelector('.mobile-actions-menu');
      const button = document.querySelector('.mobile-actions-trigger');
      return Boolean(box && button && getComputedStyle(box).backgroundColor === surface2 && getComputedStyle(button).backgroundColor === accentSoft);
    });
    if (!tokenOnly) throw new Error('cores do menu não seguem os tokens no tema Claro');
    await admin.screenshot({path: `${img}/after-claro.png`});
    console.log('[OK] after-claro.png salvo (menu aberto no tema Claro, só tokens)');

    const member = await newPage('tok-maria', 'Maria', {width: 390, height: 844});
    if ((await member.locator('.topbar button[aria-label^="Aprovações pendentes"]').count()) !== 0) throw new Error('membro viu o sino de admin');
    const composer = member.locator('.composer textarea');
    await composer.fill('Como está o cluster agora?');
    await composer.press('Enter');
    await member.locator('.row.user').first().waitFor({timeout: 30000});
    await member.locator('.row.agent').first().waitFor({timeout: 30000});
    await member.waitForFunction(() => !document.querySelector('.send.stop'));
    await openMenu(member);
    await checkMenu(member);
    const visible = await member.locator('body').innerText();
    if (visible.includes('Investigar o fila-worker') || visible.includes('juninmd')) {
      throw new Error('membro viu texto de outra conversa/login');
    }
    await member.screenshot({path: `${img}/after-membro.png`});
    console.log('[OK] after-membro.png salvo (membro com próprias ações, sem texto de outro login)');

    const desktop = await newPage('tok-juninmd', 'Lucas');
    await openSeeded(desktop);
    if (await trigger(desktop).isVisible()) throw new Error('botão Mais ações visível no desktop');
    const inline = await desktop.locator('.topbar-actions .top-btn').count();
    if (inline !== 5) throw new Error(`ações inline no desktop: ${inline}`);
    for (const label of ['Abrir índice da conversa', 'Copiar conversa', 'Baixar conversa em Markdown', 'Rastro desta conversa', 'Atividade auditada']) {
      if (!(await desktop.locator(`.topbar-actions button[aria-label="${label}"]`).isVisible())) {
        throw new Error(`ação desktop ausente: ${label}`);
      }
    }
    await desktop.screenshot({path: `${img}/after-desktop.png`});
    console.log('[OK] after-desktop.png salvo (topbar desktop inalterada, 5 ações inline)');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
