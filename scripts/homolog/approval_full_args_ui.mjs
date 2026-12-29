// Dirige o sino de aprovações e confere os argumentos completos (> 2 KB). Evidência da feature.
// Uso: node approval_full_args_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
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
  console.error('uso: node approval_full_args_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
const MARKER = 'FIM-DO-MANIFESTO-DO-REVISOR';
mkdirSync(img, {recursive: true});

const browser = await chromium.launch({
  executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
  args: ['--no-sandbox'],
});

const errors = [];
async function newPage(viewport) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 2,
    locale: 'pt-BR',
    extraHTTPHeaders: {'X-Forwarded-Access-Token': 'tok-juninmd'},
  });
  const page = await context.newPage();
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
  await page.goto(base, {waitUntil: 'networkidle'});
  await page.locator('.topbar').waitFor();
  await page.locator('h1', {hasText: 'Lucas'}).waitFor();
  return page;
}

async function openBigApproval(page) {
  await page.locator('button[aria-label^="Aprovações pendentes"]').click();
  await page.locator('.approvals-panel').waitFor();
  const item = page
    .locator('.approvals-panel li')
    .filter({has: page.locator('.approval-tool', {hasText: 'update_agent'})})
    .first();
  await item.waitFor();
  return item;
}

async function checkBefore(page, name) {
  const item = await openBigApproval(page);
  const text = (await item.locator('pre').textContent()) ?? '';
  if (text.includes(MARKER)) throw new Error(`${name}: a base já mostrava o fim dos argumentos`);
  if (text.length > 2100) throw new Error(`${name}: esperava o corte em 2 KB, veio ${text.length}`);
  if ((await item.locator('.args-warn').count()) > 0) {
    throw new Error(`${name}: a base não deveria avisar o corte`);
  }
  const approve = item.getByRole('button', {name: 'Aprovar'});
  if (!(await approve.isEnabled())) throw new Error(`${name}: Aprovar deveria estar ativo na base`);
  await page.screenshot({path: `${img}/${name}.png`});
  console.log(`[OK] ${name}.png salvo (args cortados em ${text.length} caracteres, Aprovar ativo)`);
}

async function checkAfter(page, name, mobile = false) {
  const item = await openBigApproval(page);
  const pre = item.locator('pre');
  const text = (await pre.textContent()) ?? '';
  const parsed = JSON.parse(text);
  if (parsed.name !== 'revisor_de_prs' || !String(parsed.instruction).endsWith(`${MARKER}.`)) {
    throw new Error(`${name}: argumentos completos não chegaram (${text.length} caracteres)`);
  }
  const approve = item.getByRole('button', {name: 'Aprovar'});
  const deny = item.getByRole('button', {name: 'Negar'});
  const open = item.getByRole('button', {name: 'Abrir conversa'});
  if (!(await approve.isEnabled())) throw new Error(`${name}: Aprovar deveria estar ativo`);
  if (!(await deny.isEnabled())) throw new Error(`${name}: Negar deveria estar ativo`);
  if (!(await open.isEnabled())) throw new Error(`${name}: Abrir conversa deveria estar ativo`);
  await pre.evaluate(el => {
    el.scrollTop = el.scrollHeight;
  });
  if (mobile) {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (overflow > 1) throw new Error(`${name}: overflow horizontal de ${overflow}px no celular`);
  }
  await page.screenshot({path: `${img}/${name}.png`});
  console.log(`[OK] ${name}.png salvo (${text.length} caracteres, JSON completo, FIM visível)`);
}

async function checkTruncatedWarning() {
  const context = await browser.newContext({
    viewport: {width: 1440, height: 900},
    locale: 'pt-BR',
    extraHTTPHeaders: {'X-Forwarded-Access-Token': 'tok-juninmd'},
  });
  const page = await context.newPage();
  await page.route('**/api/approvals', route =>
    route.fulfill({
      json: {
        approvals: [
          {
            call_id: 'cut',
            tool: 'kubectl_apply',
            agent: 'brain',
            args: '{"manifest": "apiVersion: v1',
            args_truncated: true,
            hint: '',
            ts: null,
            session_id: 's',
            session_title: 'Pedido gigante',
            routine: null,
          },
        ],
      },
    }),
  );
  await page.goto(base, {waitUntil: 'networkidle'});
  await page.locator('button[aria-label^="Aprovações pendentes"]').click();
  const item = page.locator('.approvals-panel li').first();
  await item.locator('.args-warn').waitFor();
  const warn = await item.locator('.args-warn').innerText();
  if (!warn.includes('Argumentos incompletos')) throw new Error(`aviso inesperado: ${warn}`);
  for (const label of ['Aprovar', 'Negar']) {
    if (await item.getByRole('button', {name: label}).isEnabled()) {
      throw new Error(`${label} deveria estar desabilitado com args_truncated`);
    }
  }
  if (!(await item.getByRole('button', {name: 'Abrir conversa'}).isEnabled())) {
    throw new Error('Abrir conversa deveria estar ativo com args_truncated');
  }
  await context.close();
  console.log('[OK] aviso de truncamento bloqueia Aprovar/Negar e destaca Abrir conversa');
}

try {
  if (beforeOnly) {
    const desktop = await newPage({width: 1440, height: 900});
    await checkBefore(desktop, 'before');
    const phone = await newPage({width: 390, height: 844});
    await checkBefore(phone, 'before-celular');
  } else {
    const desktop = await newPage({width: 1440, height: 900});
    await checkAfter(desktop, 'after');
    const phone = await newPage({width: 390, height: 844});
    await checkAfter(phone, 'after-celular', true);
    await checkTruncatedWarning();
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
