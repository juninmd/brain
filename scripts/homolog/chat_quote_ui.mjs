// Dirige a citação de mensagens no campo de resposta no Chromium. Evidência da feature.
// Uso: node chat_quote_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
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
  console.error('uso: node chat_quote_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
mkdirSync(img, {recursive: true});

const browser = await chromium.launch({
  executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
  args: ['--no-sandbox'],
});

const errors = [];
let guarding = false;
let quoteRequests = [];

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
  page.on('request', req => {
    if (!guarding || req.method() === 'GET') return;
    const path = new URL(req.url()).pathname;
    if (path === '/run_sse' || path.startsWith('/api/')) quoteRequests.push(`${req.method()} ${path}`);
  });
  await page.goto(base, {waitUntil: 'networkidle'});
  await page.locator('.topbar').waitFor();
  await page.locator('h1', {hasText: person}).waitFor();
  return page;
}

const composer = page => page.locator('.composer textarea');
const composerValue = page => composer(page).inputValue();

async function openConversation(page, title, mobile = false) {
  if (mobile) await page.locator('.mobile-menu').click();
  const target = page.locator('.recent-item .recent-open', {hasText: title});
  if ((await target.count()) > 0) {
    await target.first().click();
  } else {
    await page.locator('.recent-item .recent-open').first().click();
  }
  await page.locator('.thread .row').first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.thread .row').length >= 2);
  if (mobile) await page.locator('.rail.mobile-open').waitFor({state: 'detached'});
  await composer(page).waitFor();
}

async function clickQuote(page, button) {
  quoteRequests = [];
  guarding = true;
  await button.click();
  await page.waitForTimeout(150);
  guarding = false;
  if (quoteRequests.length > 0) {
    throw new Error(`clique em Citar disparou request: ${quoteRequests.join(', ')}`);
  }
}

async function focusPair(page) {
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.thread .row')];
    const agent = rows.filter(r => r.classList.contains('agent')).at(-1);
    const user = agent?.previousElementSibling;
    const thread = document.querySelector('.thread');
    if (!agent || !user || !thread) return;
    const top = user.getBoundingClientRect().top - thread.getBoundingClientRect().top + thread.scrollTop;
    thread.scrollTop = Math.max(0, top - 140);
  });
  await page.waitForTimeout(100);
  return {user: page.locator('.row.user').last(), agent: page.locator('.row.agent').last()};
}

async function waitQuoted(page) {
  await page.waitForFunction(() => {
    const el = document.querySelector('.composer textarea');
    return Boolean(el && el.value.startsWith('> '));
  });
}

try {
  const admin = await newPage('tok-juninmd');
  await openConversation(admin, 'Investigar o fila-worker');

  if (beforeOnly) {
    const quoteButtons = await admin.locator('.quote-btn').count();
    if (quoteButtons !== 0) throw new Error(`na main não deveria existir botão de citar, achou ${quoteButtons}`);
    await focusPair(admin);
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png salvo (conversa sem botão Citar)');
  } else {
    if ((await admin.locator('.quote-btn').count()) === 0) throw new Error('botões de citar não apareceram');
    const labels = await admin.locator('.quote-btn').evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
    if (!labels.includes('Citar resposta') || !labels.includes('Citar mensagem')) {
      throw new Error(`aria-labels de citar inesperados: ${[...new Set(labels)].join(', ')}`);
    }

    const {user: lastUser, agent: lastAgent} = await focusPair(admin);
    await lastUser.hover();
    await admin
      .waitForFunction(() => {
        const users = document.querySelectorAll('.row.user');
        const tools = users[users.length - 1]?.querySelector('.turn-tools');
        return Boolean(tools && getComputedStyle(tools).opacity === '1');
      })
      .catch(() => undefined);
    const userBox = await lastUser.boundingBox();
    const agentBox = await lastAgent.boundingBox();
    if (!userBox || !agentBox || userBox.bottom > 900 || agentBox.top < 0) {
      throw new Error('par usuário/resposta fora do viewport em after.png');
    }
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png salvo (Citar resposta e Citar mensagem visíveis)');

    const answerButton = lastAgent.locator('.quote-btn');
    await clickQuote(admin, answerButton);
    await waitQuoted(admin);
    const quoted = await composerValue(admin);
    if (!quoted.includes('fila-worker')) throw new Error(`citação sem o trecho esperado: ${JSON.stringify(quoted.slice(0, 120))}`);
    if (!quoted.trimEnd().split('\n').every(line => line.startsWith('> '))) throw new Error('citação não prefixou todas as linhas com "> "');
    const focused = await admin.evaluate(() => document.activeElement === document.querySelector('.composer textarea'));
    if (!focused) throw new Error('foco não voltou para o campo de resposta');
    const toast = (await admin.locator('.toast[role="status"]').textContent())?.trim();
    if (toast !== 'Trecho citado no campo') throw new Error(`toast de citação inesperado: ${JSON.stringify(toast)}`);
    await admin.screenshot({path: `${img}/after-citado.png`});
    console.log('[OK] after-citado.png salvo (citação no campo, foco e confirmação)');

    // Trocar de conversa não leva a citação para a outra (contrato de Drafts).
    await openConversation(admin, 'Como está o cluster agora?');
    if ((await composerValue(admin)) !== '') throw new Error('a citação vazou para outra conversa');
    await openConversation(admin, 'Investigar o fila-worker');
    if ((await composerValue(admin)) !== quoted) throw new Error('a citação não voltou à conversa de origem');
    console.log('[OK] citação isolada na conversa de origem');

    // Até 5 citações; a 6ª não altera o campo e avisa.
    for (let i = 2; i <= 5; i++) {
      const before = await composerValue(admin);
      await clickQuote(admin, lastAgent.locator('.quote-btn'));
      await admin.waitForFunction(prev => (document.querySelector('.composer textarea')?.value ?? '') !== prev, before);
    }
    const atLimit = await composerValue(admin);
    await clickQuote(admin, lastAgent.locator('.quote-btn'));
    if ((await composerValue(admin)) !== atLimit) throw new Error('a 6ª citação alterou o campo');
    const limitToast = (await admin.locator('.toast[role="status"]').textContent())?.trim();
    if (limitToast !== 'Muitas citações no campo') throw new Error(`toast de limite inesperado: ${JSON.stringify(limitToast)}`);
    console.log('[OK] teto de 5 citações respeitado com aviso');

    // Citar mensagem do usuário também entra no campo.
    await composer(admin).fill('');
    await clickQuote(admin, lastUser.locator('.quote-btn'));
    await waitQuoted(admin);
    const userQuoted = await composerValue(admin);
    if (!userQuoted.includes('fila-worker')) throw new Error('citação da mensagem do usuário sem o texto esperado');
    console.log('[OK] Citar mensagem do usuário também funciona');

    // Tema Claro com uma citação limpa.
    await composer(admin).fill('');
    await clickQuote(admin, lastAgent.locator('.quote-btn'));
    await waitQuoted(admin);
    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-option', {hasText: 'Claro'}).click();
    await admin.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await admin.keyboard.press('Escape');
    await admin.locator('.theme-panel').waitFor({state: 'detached'});
    await admin.screenshot({path: `${img}/after-claro.png`});
    console.log('[OK] after-claro.png salvo (tema Claro)');

    // Rascunho pré-existente preservado ao citar, inclusive após trocar e voltar.
    const draft = await newPage('tok-juninmd');
    await openConversation(draft, 'Investigar o fila-worker');
    const typed = 'Anotar: validar o deploy às 21:40 antes de responder';
    await composer(draft).fill(typed);
    const draftAgent = draft.locator('.row.agent').last();
    await clickQuote(draft, draftAgent.locator('.quote-btn'));
    await draft.waitForFunction(t => (document.querySelector('.composer textarea')?.value ?? '').includes(t), typed);
    const withDraft = await composerValue(draft);
    if (!withDraft.includes(typed) || !withDraft.includes('> ') || !withDraft.includes('fila-worker')) {
      throw new Error('rascunho pré-existente não foi preservado ao citar');
    }
    await openConversation(draft, 'Como está o cluster agora?');
    if ((await composerValue(draft)) !== '') throw new Error('rascunho com citação vazou para outra conversa');
    await openConversation(draft, 'Investigar o fila-worker');
    if ((await composerValue(draft)) !== withDraft) throw new Error('rascunho com citação não voltou intacto');
    await draft.screenshot({path: `${img}/after-rascunho.png`});
    console.log('[OK] after-rascunho.png salvo (rascunho existente preservado e isolado)');

    // Celular: citação no campo sem overflow horizontal.
    const mobile = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await openConversation(mobile, 'Investigar o fila-worker', true);
    const mobileAgent = mobile.locator('.row.agent').last();
    await mobileAgent.scrollIntoViewIfNeeded();
    await clickQuote(mobile, mobileAgent.locator('.quote-btn'));
    await waitQuoted(mobile);
    const fits = await mobile.evaluate(() => {
      const el = document.querySelector('.composer textarea');
      const box = el?.getBoundingClientRect();
      return Boolean(
        box && box.left >= 0 && box.right <= window.innerWidth + 0.5 && document.documentElement.scrollWidth <= window.innerWidth,
      );
    });
    if (!fits) throw new Error('campo de resposta ou tela do celular com overflow horizontal');
    await mobile.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png salvo (390×844 sem overflow)');

    // Membro cita só turno da própria conversa; nada de juninmd.
    const member = await newPage('tok-maria', 'Maria');
    const memberComposer = composer(member);
    await memberComposer.fill('Como está o cluster e o fila-worker agora?');
    await memberComposer.press('Enter');
    await member.locator('.row.agent .md', {hasText: 'fila-worker'}).first().waitFor({timeout: 30000});
    const memberAgent = member.locator('.row.agent').last();
    await clickQuote(member, memberAgent.locator('.quote-btn'));
    await waitQuoted(member);
    const memberQuoted = await composerValue(member);
    if (!memberQuoted.includes('fila-worker')) throw new Error('citação de Maria sem o trecho da própria resposta');
    const visible = await member.locator('body').innerText();
    if (visible.includes('Investigar o fila-worker') || visible.includes('juninmd')) {
      throw new Error('membro viu texto de outra conversa/login');
    }
    await member.screenshot({path: `${img}/after-membro.png`});
    console.log('[OK] after-membro.png salvo (só turnos da própria conversa)');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
