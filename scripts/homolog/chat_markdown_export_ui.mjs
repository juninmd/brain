// Dirige o botão "Baixar conversa em Markdown" no Chromium. Evidência da feature.
// Uso: node chat_markdown_export_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';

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
  console.error('uso: node chat_markdown_export_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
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

const exportButton = page => page.locator('button[aria-label="Baixar conversa em Markdown"]');

async function downloadMarkdown(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), exportButton(page).click()]);
  const name = download.suggestedFilename();
  const path = await download.path();
  return {name, content: readFileSync(path, 'utf8')};
}

try {
  const admin = await newPage('tok-juninmd');
  await openSeeded(admin);

  if (beforeOnly) {
    if ((await exportButton(admin).count()) !== 0) throw new Error('botão de baixar já existe na main');
    if ((await admin.locator('.chat-export').count()) !== 0) throw new Error('.chat-export já existe na main');
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo (conversa sem botão de baixar)');
  } else {
    const btn = exportButton(admin);
    await btn.waitFor();
    if (!(await btn.isVisible())) throw new Error('botão Baixar conversa em Markdown não está visível');
    if ((await admin.locator('.topbar .chat-export').count()) !== 1) {
      throw new Error('botão de baixar não está no topo da conversa');
    }
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png salvo (botão no topo da conversa)');

    const first = await downloadMarkdown(admin);
    if (!/^investigar-o-fila-worker\.md$/.test(first.name)) {
      throw new Error(`nome do arquivo inesperado: ${first.name}`);
    }
    if (!first.content.startsWith('# Investigar o fila-worker')) {
      throw new Error(`cabeçalho inesperado: ${first.content.slice(0, 80)}`);
    }
    for (const needle of ['Exportada em ', '**Você:**', '**Brain:**', '📎 fila-worker.log', 'fila-worker']) {
      if (!first.content.includes(needle)) throw new Error(`faltou no Markdown: ${needle}`);
    }
    for (const leaked of ['<a2ui-json>', '<tool_call>']) {
      if (first.content.includes(leaked)) throw new Error(`Markdown vazou ${leaked}`);
    }
    const toast = (await admin.locator('.toast[role="status"]').textContent())?.trim() ?? '';
    if (toast !== 'Conversa baixada: investigar-o-fila-worker.md') {
      throw new Error(`toast inesperado: ${toast}`);
    }
    await admin.screenshot({path: `${img}/after-baixado.png`});
    console.log('[OK] after-baixado.png salvo (download exato, conteúdo e toast)');

    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-option', {hasText: 'Claro'}).click();
    await admin.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await admin.keyboard.press('Escape');
    await admin.locator('.theme-panel').waitFor({state: 'detached'});
    await admin.screenshot({path: `${img}/after-claro.png`});
    console.log('[OK] after-claro.png salvo');

    const mobile = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await openSeeded(mobile);
    const mobileBtn = exportButton(mobile);
    await mobileBtn.waitFor();
    if (!(await mobileBtn.isVisible())) throw new Error('botão de baixar não visível no celular');
    const fits = await mobile.evaluate(() => {
      const b = document.querySelector('button[aria-label="Baixar conversa em Markdown"]')?.getBoundingClientRect();
      return Boolean(
        b &&
          b.width >= 44 &&
          b.height >= 44 &&
          b.left >= 0 &&
          b.right <= window.innerWidth &&
          document.documentElement.scrollWidth <= window.innerWidth,
      );
    });
    if (!fits) throw new Error('botão de baixar sem alvo 44x44 ou com rolagem horizontal no celular');
    await mobile.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png salvo (alvo 44x44, sem overflow)');

    const member = await newPage('tok-maria', 'Maria');
    if ((await member.locator('.recent-item').count()) !== 0) {
      throw new Error('membro viu conversas de outro login');
    }
    if ((await exportButton(member).count()) !== 0) {
      throw new Error('botão de baixar apareceu no estado vazio do membro');
    }
    const composer = member.locator('.composer textarea');
    await composer.fill('Nota pessoal da Maria 12345');
    await composer.press('Enter');
    await member.locator('.row.agent').first().waitFor({timeout: 30000});
    await exportButton(member).waitFor();
    const own = await downloadMarkdown(member);
    if (!own.content.includes('Nota pessoal da Maria 12345')) {
      throw new Error('Markdown do membro não contém a própria pergunta');
    }
    if (own.content.includes('Investigar o fila-worker') || own.content.includes('fila-worker')) {
      throw new Error('Markdown do membro vazou conversa de outro login');
    }
    await member.screenshot({path: `${img}/after-membro.png`});
    console.log(`[OK] after-membro.png salvo (só turnos da Maria, arquivo ${own.name})`);
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
