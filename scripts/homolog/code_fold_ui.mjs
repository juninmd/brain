// Dirige o recolhimento de blocos de código longos no Chromium. Evidência da feature.
// Uso: node code_fold_ui.mjs <base-url> <pasta-dos-prints> [--before-only]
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
      try {
        playwright = require('/workspace/sonido-responsive/repo/node_modules/playwright');
      } catch {
        playwright = require('/workspace/sprint-5h/canto-widget-w11/node_modules/playwright');
      }
    }
  }
}
const {chromium} = playwright;
const [base, img, flag] = process.argv.slice(2);
if (!base || !img) {
  console.error('uso: node code_fold_ui.mjs <base-url> <pasta-dos-prints> [--before-only]');
  process.exit(2);
}
const beforeOnly = flag === '--before-only';
mkdirSync(img, {recursive: true});

const PROMPT = 'Mostre os logs completos do fila-worker';
const LOG_LINES = [
  '2026-12-27T21:40:02.114Z [fila-worker] INFO  iniciando consumidor da fila (pid=1, versao=2.14.3)',
  '2026-12-27T21:40:02.876Z [fila-worker] INFO  conectado ao broker amqp://rabbitmq.fila.svc.cluster.local:5672',
  '2026-12-27T21:40:02.901Z [fila-worker] INFO  concorrencia configurada: 8 workers',
  '2026-12-27T21:41:12.530Z [fila-worker] INFO  processando pedido 8412 (bytes=2097152)',
  '2026-12-27T21:41:14.887Z [fila-worker] WARN  uso de memoria em 192Mi/256Mi (75%)',
  '2026-12-27T21:41:16.204Z [fila-worker] INFO  pedido 8412 concluido em 3.67s',
  '2026-12-27T21:42:38.719Z [fila-worker] INFO  processando pedido 8413 (bytes=4194304)',
  '2026-12-27T21:42:41.006Z [fila-worker] WARN  uso de memoria em 238Mi/256Mi (93%)',
  '2026-12-27T21:42:41.441Z [fila-worker] ERROR falha ao serializar payload do pedido 8413: memoria insuficiente',
  '2026-12-27T21:42:41.442Z [fila-worker] ERROR container encerrado pelo kernel: OOMKilled',
  '2026-12-27T21:42:42.118Z [fila-worker] INFO  sinal recebido: SIGKILL (exit code 137)',
  '2026-12-27T21:42:44.390Z [kubelet] Normal  Killing  Container fila-worker falhou com exit code 137',
  '2026-12-27T21:42:46.702Z [fila-worker] INFO  iniciando consumidor da fila (pid=1, versao=2.14.3)',
  '2026-12-27T21:42:47.144Z [fila-worker] INFO  conectado ao broker amqp://rabbitmq.fila.svc.cluster.local:5672',
  '2026-12-27T21:43:55.821Z [fila-worker] INFO  processando pedido 8414 (bytes=3145728)',
  '2026-12-27T21:44:01.509Z [fila-worker] WARN  uso de memoria em 244Mi/256Mi (95%)',
  '2026-12-27T21:44:01.990Z [fila-worker] ERROR container encerrado pelo kernel: OOMKilled (exit code 137)',
  '2026-12-27T21:44:04.213Z [kubelet] Warning BackOff  Reiniciando container fila-worker (restarts=7)',
  '2026-12-27T21:44:06.550Z [fila-worker] INFO  iniciando consumidor da fila (pid=1, versao=2.14.3)',
  '2026-12-27T21:44:09.042Z [fila-worker] INFO  conectado ao broker amqp://rabbitmq.fila.svc.cluster.local:5672',
  '2026-12-27T21:45:18.337Z [fila-worker] INFO  processando pedido 8415 (bytes=6291456)',
  '2026-12-27T21:45:20.115Z [fila-worker] WARN  uso de memoria em 201Mi/256Mi (79%)',
  '2026-12-27T21:45:22.871Z [fila-worker] WARN  uso de memoria em 250Mi/256Mi (98%)',
  '2026-12-27T21:45:23.009Z [fila-worker] ERROR container encerrado pelo kernel: OOMKilled (exit code 137)',
  '2026-12-27T21:45:24.556Z [kubelet] Warning Unhealthy  Liveness probe falhou: connection refused',
  '2026-12-27T21:45:26.010Z [fila-worker] INFO  iniciando consumidor da fila (pid=1, versao=2.14.3)',
  '2026-12-27T21:45:28.449Z [fila-worker] INFO  conectado ao broker amqp://rabbitmq.fila.svc.cluster.local:5672',
  '2026-12-27T21:46:37.772Z [fila-worker] INFO  processando pedido 8416 (bytes=8388608)',
  '2026-12-27T21:46:40.018Z [fila-worker] WARN  uso de memoria em 255Mi/256Mi (100%)',
  '2026-12-27T21:46:40.224Z [fila-worker] ERROR container encerrado pelo kernel: OOMKilled (exit code 137)',
  '2026-12-27T21:46:42.631Z [kubelet] Warning BackOff  Reiniciando container fila-worker (restarts=7)',
  '2026-12-27T21:46:45.103Z [fila-worker] INFO  iniciando consumidor da fila (pid=1, versao=2.14.3)',
  '2026-12-27T21:46:45.508Z [fila-worker] INFO  conectado ao broker amqp://rabbitmq.fila.svc.cluster.local:5672',
  '2026-12-27T21:46:46.112Z [fila-worker] INFO  readiness probe respondendo em :8080/healthz',
  '2026-12-27T21:47:02.480Z [fila-worker] INFO  pedido 8416 retornou para a fila (visibility timeout)',
  '2026-12-27T21:47:03.006Z [kubelet] Warning OOMKilled  Container fila-worker excedeu limits.memory=256Mi (restarts=7)',
];
const EXPECTED_LOG = LOG_LINES.join('\n');

const browser = await chromium.launch({
  executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
  args: ['--no-sandbox'],
});

const errors = [];
async function newPage(token, person, viewport) {
  const context = await browser.newContext({
    viewport: viewport ?? {width: 1440, height: 900},
    deviceScaleFactor: 2,
    locale: 'pt-BR',
    extraHTTPHeaders: {'X-Forwarded-Access-Token': token},
    permissions: ['clipboard-read', 'clipboard-write'],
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

async function askLogs(page) {
  const composer = page.locator('textarea[aria-label="Mensagem para o Brain"]');
  await composer.fill(PROMPT);
  await composer.press('Enter');
  await page
    .locator('.md pre code', {hasText: 'OOMKilled'})
    .first()
    .waitFor({timeout: 30000});
  await page.evaluate(() => document.querySelector('.md')?.scrollIntoView({block: 'start'}));
  await page.waitForTimeout(100);
}

try {
  const admin = await newPage('tok-juninmd', 'Lucas');
  await askLogs(admin);

  if (beforeOnly) {
    if ((await admin.locator('button.code-fold').count()) !== 0) throw new Error('botão de recolher já existe na main');
    if ((await admin.locator('.code-body.collapsed').count()) !== 0) throw new Error('bloco já nasce recolhido na main');
    await admin.screenshot({path: `${img}/before.png`});
    console.log('[OK] before.png');
  } else {
    const fold = admin.locator('button.code-fold').first();
    await fold.waitFor();
    if (!(await fold.isVisible())) throw new Error('botão de recolher não está visível');
    const labelText = (await fold.textContent())?.trim() ?? '';
    if (!/^Expandir 36 linhas$/.test(labelText)) throw new Error(`rótulo inesperado: ${labelText}`);
    if ((await fold.getAttribute('aria-expanded')) !== 'false') throw new Error('aria-expanded deveria ser false');
    const collapsed = admin.locator('.code-body.collapsed').first();
    await collapsed.waitFor();
    const metrics = await collapsed.evaluate(el => {
      const cs = getComputedStyle(el);
      return {maxHeight: cs.maxHeight, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight};
    });
    if (metrics.maxHeight !== '260px') throw new Error(`max-height: ${metrics.maxHeight}`);
    if (!(metrics.scrollHeight > metrics.clientHeight)) throw new Error('bloco recolhido não excede a altura');
    if (!(await admin.locator('.code-head button[aria-label="Copiar código"]').first().isVisible())) {
      throw new Error('Copiar código não está visível no cabeçalho');
    }
    await admin.screenshot({path: `${img}/after.png`});
    console.log('[OK] after.png');

    await fold.click();
    if ((await fold.getAttribute('aria-expanded')) !== 'true') throw new Error('aria-expanded deveria ser true');
    const expandedLabel = (await fold.textContent())?.trim() ?? '';
    if (!/^Recolher 36 linhas$/.test(expandedLabel)) throw new Error(`rótulo expandido inesperado: ${expandedLabel}`);
    if ((await admin.locator('.code-body.collapsed').count()) !== 0) throw new Error('bloco continuou recolhido');
    await admin.evaluate(() => {
      const code = document.querySelector('.md pre code');
      if (!code) return;
      const text = code.textContent ?? '';
      const last = text.trim().split('\n').pop() ?? '';
      const idx = text.indexOf(last);
      const node = code.firstChild;
      if (idx >= 0 && node && node.nodeType === Node.TEXT_NODE) {
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + last.length);
        range.getBoundingClientRect();
        range.startContainer.parentElement?.scrollIntoView({block: 'end'});
      } else {
        code.scrollIntoView({block: 'end'});
      }
    });
    await admin.waitForTimeout(150);
    const lastLineVisible = await admin.evaluate(() => {
      const code = document.querySelector('.md pre code');
      if (!code) return false;
      const text = code.textContent ?? '';
      const last = text.trim().split('\n').pop() ?? '';
      if (!last.includes('limits.memory=256Mi')) return false;
      const script = document.createElement('span');
      script.textContent = last;
      script.style.whiteSpace = 'pre';
      code.appendChild(script);
      const box = script.getBoundingClientRect();
      script.remove();
      return box.height > 0 && box.top >= 0 && box.bottom <= window.innerHeight + 1;
    });
    if (!lastLineVisible) throw new Error('última linha do log não ficou visível ao expandir');
    await admin.screenshot({path: `${img}/after-expandido.png`});
    console.log('[OK] after-expandido.png');

    await fold.click();
    if ((await fold.getAttribute('aria-expanded')) !== 'false') throw new Error('segundo clique não recolheu');
    if ((await admin.locator('.code-body.collapsed').count()) !== 1) throw new Error('bloco não recolheu de novo');

    await admin.locator('button[aria-label="Copiar código"]').first().click();
    await admin.locator('button[aria-label="Copiar código"]', {hasText: 'Copiado'}).first().waitFor();
    const copied = await admin.evaluate(() => navigator.clipboard.readText());
    if (copied !== EXPECTED_LOG) throw new Error(`clipboard diferente: ${JSON.stringify(copied.slice(0, 120))}`);
    await admin.screenshot({path: `${img}/after-copiado.png`});
    console.log('[OK] after-copiado.png (clipboard exato com 36 linhas)');

    await admin.locator('button[aria-label="Escolher tema"]').click();
    await admin.locator('.theme-option', {hasText: 'Claro'}).click();
    await admin.waitForFunction(() => document.documentElement.dataset.theme === 'light');
    await admin.keyboard.press('Escape');
    await admin.locator('.theme-panel').waitFor({state: 'detached'});
    const tokensOnly = await admin.evaluate(() => {
      const probe = document.createElement('div');
      document.body.appendChild(probe);
      const read = token => {
        probe.style.backgroundColor = `var(${token})`;
        return getComputedStyle(probe).backgroundColor;
      };
      const surface = read('--surface');
      const surface2 = read('--surface-2');
      const text2 = read('--text-2');
      probe.remove();
      const head = document.querySelector('.code-head');
      const fold = document.querySelector('.code-fold');
      const after = [...document.styleSheets]
        .flatMap(sheet => {
          try {
            return [...sheet.cssRules];
          } catch {
            return [];
          }
        })
        .find(rule => rule.selectorText?.includes('.code-body.collapsed') && rule.selectorText.includes('after'));
      const css = after ? after.style.cssText : '';
      return Boolean(
        head &&
          fold &&
          getComputedStyle(head).backgroundColor === surface2 &&
          getComputedStyle(fold).color === text2 &&
          surface &&
          css.includes('var(--surface)'),
      );
    });
    if (!tokensOnly) throw new Error('cores do bloco recolhido não seguem somente tokens no tema Claro');
    await admin.screenshot({path: `${img}/after-claro.png`});
    console.log('[OK] after-claro.png');

    const mobile = await newPage('tok-juninmd', 'Lucas', {width: 390, height: 844});
    await askLogs(mobile);
    const mobileFold = mobile.locator('button.code-fold').first();
    await mobileFold.waitFor();
    if (!(await mobileFold.isVisible())) throw new Error('botão de recolher não está visível no celular');
    const fits = await mobile.evaluate(() => {
      const wrap = document.querySelector('.code-wrap')?.getBoundingClientRect();
      const head = document.querySelector('.code-head')?.getBoundingClientRect();
      return Boolean(
        wrap &&
          head &&
          wrap.left >= 0 &&
          wrap.right <= window.innerWidth &&
          head.left >= wrap.left - 1 &&
          head.right <= wrap.right + 1 &&
          document.documentElement.scrollWidth <= window.innerWidth,
      );
    });
    if (!fits) throw new Error('cabeçalho ou bloco estourou a largura do celular');
    await mobile.screenshot({path: `${img}/after-celular.png`});
    console.log('[OK] after-celular.png');

    const member = await newPage('tok-maria', 'Maria');
    await askLogs(member);
    const memberFold = member.locator('button.code-fold').first();
    await memberFold.waitFor();
    if (!(await memberFold.isVisible())) throw new Error('recolher não funciona para membro');
    if ((await memberFold.getAttribute('aria-expanded')) !== 'false') throw new Error('bloco do membro não nasceu recolhido');
    const visible = await member.locator('body').innerText();
    if (visible.includes('Investigar o fila-worker') || visible.includes('juninmd')) {
      throw new Error('membro viu texto de outra conversa/login');
    }
    await member.screenshot({path: `${img}/after-membro.png`});
    console.log('[OK] after-membro.png');
  }

  if (errors.length > 0) throw new Error(errors.join('\n'));
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
