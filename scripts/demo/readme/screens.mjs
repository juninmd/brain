// Refaz as imagens do README e de docs/, 1440x900 @2x, contra uma demo recém-iniciada.
// Uso: node scripts/demo/readme/screens.mjs [http://localhost:8080]
// credenciais-*.png vêm de scripts/homolog/user_credentials_e2e.py; o GIF, de tour.mjs.
import {answered, ask, composer, goto, launch, newChat, scrollTo} from './lib.mjs';

const base = process.argv[2] ?? 'http://localhost:8080';
const root = new URL('../../../', import.meta.url).pathname;
const {browser, open, errors} = await launch(base, {viewport: {width: 1440, height: 900}, scale: 2});
const shot = async (name, target) => {
  await target.waitForTimeout(300);
  await target.screenshot({path: `${root}${name.includes('/') ? name : `docs/img/${name}`}.png`});
  console.log('ok', name);
};
const section = (page, title) => page.locator('.section-title', {hasText: title});

const bottom = locator => locator.evaluate(el => el.scrollTo(0, el.scrollHeight));

async function chat(page) {
  await shot('ui-inicio', page);
  await composer(page).fill('@');
  await page.locator('.mention-list').waitFor();
  await shot('ui-mencoes', page);
  await composer(page).fill('');
  await ask(page, 'Como está o cluster agora?');
  await page.setViewportSize({width: 1440, height: 1000}); // cabe o painel inteiro
  await scrollTo(page.locator('.row').last());
  await shot('.github/assets/screenshots/home', page);
  await page.setViewportSize({width: 1440, height: 900});
  await page.getByRole('button', {name: 'Rastro desta conversa'}).click();
  await page.locator('.trace-totals').waitFor();
  await shot('ui-rastro', page);
  await page.locator('aside.trace').getByRole('button', {name: 'Fechar'}).click();

  await newChat(page);
  await ask(page, 'Quais PRs abertos estão esperando por mim?');
  await shot('ui-prs', page);
  await page.getByRole('button', {name: 'Editar e mandar de novo'}).click();
  await page.getByRole('textbox', {name: 'Editar mensagem'}).fill('Quais PRs do meu-blog estão esperando por mim?');
  await shot('ui-refazer', page);
  await page.keyboard.press('Escape');

  await newChat(page);
  await ask(page, 'Mude o agente revisor: PR que mexe em banco pede segunda revisão');
  await shot('ui-aprovacao', page);
  await newChat(page);
  await ask(page, 'Crie um agente que vigia o CI dos meus PRs');
  await page.getByRole('button', {name: 'Aprovar', exact: true}).click();
  await page.locator('.approval.approved').waitFor();
  await answered(page);
  await shot('ui-agente-principal-criar', page);

  await newChat(page);
  await ask(page, 'Quais merge requests tenho no gitlab?');
  await page.locator('.secret-card input').fill('demonstracao-sem-valor');
  await shot('ui-segredo', page);
}

async function teach(page) {
  await goto(page, '#memoria');
  await shot('ui-memoria', page);
  await goto(page, '#conhecimento');
  await page.getByRole('textbox', {name: 'Buscar na documentação'}).fill('deploy');
  await page.locator('mark').first().waitFor();
  await shot('ui-conhecimento', page);
  await goto(page, '#skills');
  await shot('ui-skills', page);
  await goto(page, '#hooks');
  await shot('ui-hooks', page);
  await goto(page, '#rotinas');
  await shot('ui-rotinas', page);

  await goto(page, '#agentes');
  await shot('ui-agentes', page);
  await page.getByRole('button', {name: 'Editar plantonista'}).click();
  await page.locator('.drawer').waitFor();
  await shot('ui-agentes-editor', page);
  await page.locator('.drawer').getByRole('button', {name: 'Fechar'}).first().click();
  await page.getByRole('button', {name: 'Histórico de revisor_de_prs'}).click();
  await page.locator('.drawer .diff').first().waitFor();
  await shot('ui-historico', page);
  await page.locator('.drawer').getByRole('button', {name: 'Fechar'}).first().click();

  await goto(page, '#plugins');
  await page.getByRole('button', {name: 'Exemplo'}).click();
  await page.locator('.market-card', {hasText: 'Kit de SRE'}).getByRole('button', {name: 'Revisar'}).click();
  await page.getByText('Permitir que este plugin rode código').click();
  await bottom(page.locator('.drawer-body'));
  await shot('ui-plugins', page);
}

async function operate(page) {
  await goto(page, '#avaliacoes');
  await shot('ui-avaliacoes', page);
  await scrollTo(section(page, 'Respostas para melhorar'), 'center');
  await page.getByText('Ver a resposta').first().click();
  await shot('ui-votos', page);

  await goto(page, '#integracoes');
  await shot('ui-integracoes', page);
  await page.getByRole('button', {name: 'Adicionar servidor'}).click();
  await page.locator('.drawer input').first().fill('estoque');
  await page.getByLabel('O que ele sabe fazer').fill('Produtos, saldo e movimentações do estoque');
  await page.getByLabel('URL do endpoint MCP').fill('http://estoque.estoque.svc.cluster.local:8765/mcp');
  await page.locator('.drawer').getByRole('button', {name: 'Sem autenticação'}).click();
  await page.getByRole('button', {name: 'Testar conexão'}).click();
  await page.getByText(/Conectou em/).waitFor();
  await bottom(page.locator('.drawer-body'));
  await shot('ui-config-teste', page);
  await page.locator('.drawer').getByRole('button', {name: 'Fechar'}).first().click();
  await goto(page, '#integracoes/marketplace');
  await shot('ui-marketplace', page);

  await goto(page, '#configuracoes');
  await scrollTo(section(page, 'Hoje'));
  await shot('ui-configuracoes', page);
  await scrollTo(section(page, 'Limites de uso'));
  await shot('ui-limites', page);
  await scrollTo(section(page, 'Guardrails'));
  await shot('ui-guardrails', page);
}

/** Quatro telas de início numa imagem só. */
async function themeGrid() {
  const themes = [];
  for (const theme of ['light', 'purple', 'vibe', 'hueco']) {
    const themed = await open('juninmd', {deviceScaleFactor: 1});
    await themed.evaluate(t => localStorage.setItem('brain.theme', t), theme);
    await themed.reload();
    await themed.locator('.recent-item').first().waitFor();
    await themed.waitForTimeout(500);
    themes.push((await themed.screenshot()).toString('base64'));
    await themed.context().close();
  }
  const grid = await browser.newPage({viewport: {width: 1920, height: 1200}});
  await grid.setContent(
    `<body style="margin:0;display:grid;grid-template-columns:1fr 1fr">${themes
      .map(t => `<img style="width:960px;height:600px;display:block" src="data:image/png;base64,${t}">`)
      .join('')}`,
  );
  await shot('ui-temas', grid);
}

// A conversa cria um agente que aparece na tela Agentes; o resto não depende de ordem.
await chat(await open());
await Promise.all([teach(await open()), operate(await open()), themeGrid()]);

await browser.close();
if (errors.length) throw new Error(errors.join('\n'));
