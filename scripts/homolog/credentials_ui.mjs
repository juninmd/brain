// Dirige a aba "Minhas contas" como três usuários. Chamado por user_credentials_e2e.py.
// Uso: node credentials_ui.mjs <base-url> <pasta-dos-prints>
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require('/opt/node-tools/node_modules/playwright');
}
const {chromium} = playwright;
const [base, img] = process.argv.slice(2);

const browser = await chromium.launch();
async function pageFor(login) {
  const ctx = await browser.newContext({
    viewport: {width: 1440, height: 900},
    deviceScaleFactor: 2,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    extraHTTPHeaders: {'X-Forwarded-Access-Token': `tok-${login}`},
  });
  const page = await ctx.newPage();
  await page.goto(`${base}/#integracoes/contas`);
  await page.getByRole('heading', {name: 'Integrações', exact: true}).waitFor();
  return page;
}

try {
  // juninmd: OAuth passando pela tela de login do provedor.
  const jun = await pageFor('juninmd');
  await jun.getByRole('button', {name: 'Conectar com OAuth'}).click();
  await jun.getByRole('heading', {name: 'Entrar no provedor'}).waitFor();
  await jun.getByLabel('Usuário').fill('antonio-no-provedor');
  await jun.getByRole('button', {name: 'Autorizar Brain'}).click();
  await jun.getByText('Conectado', {exact: true}).waitFor();
  await jun.getByRole('button', {name: 'Testar'}).click();
  await jun.getByText('Funcionou').waitFor();
  await jun.locator('.toast').waitFor({state: 'detached', timeout: 8000}).catch(() => {});
  await jun.screenshot({path: `${img}/credenciais-oauth.png`});
  console.log('[OK] juninmd conectou por OAuth e testou a conexão');

  // bob: token pessoal.
  const bob = await pageFor('bob');
  await bob.getByPlaceholder('cole o seu token').fill('pat-bob');
  await bob.getByRole('button', {name: 'Salvar'}).click();
  await bob.getByText('Conectado', {exact: true}).waitFor();
  await bob.getByRole('button', {name: 'Testar'}).click();
  await bob.getByText('Funcionou').waitFor();
  await bob.locator('.toast').waitFor({state: 'detached', timeout: 8000}).catch(() => {});
  await bob.screenshot({path: `${img}/credenciais-token.png`});
  console.log('[OK] bob salvou token pessoal e testou a conexão');

  // carol: continua sem credencial e não vê nada dos outros.
  const carol = await pageFor('carol');
  await carol.getByText('Desconectado').waitFor();
  const body = await carol.content();
  if (body.includes('antonio') || body.includes('pat-bob')) throw new Error('vazou credencial alheia');
  console.log('[OK] carol continua desconectada e não vê credenciais alheias');
} catch (e) {
  console.error('[FALHA]', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
