// Cenas do passeio nas telas de gestão, nos temas, nos idiomas e no celular.
import {ask, goto, scrollTo} from './lib.mjs';

const nav = (page, name) => page.locator('.rail .nav button', {hasText: name});
const section = (page, title) => page.locator('.section-title', {hasText: title});
const closeDrawer = page => page.locator('.drawer').getByRole('button', {name: 'Fechar'}).first().click();

async function visit(d, page, name) {
  await d.click(nav(page, name));
  await page.locator('.page h1', {hasText: name}).waitFor();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(400);
}

/** Uma foto qualquer, gerada na hora, para a imagem de fundo. */
async function wallpaper(page) {
  const sheet = await page.context().newPage();
  await sheet.setContent('<body style="margin:0;height:100vh;background:radial-gradient(circle at 20% 20%,#ff9a62,transparent 45%),radial-gradient(circle at 80% 30%,#5b7cfa,transparent 50%),linear-gradient(#241a52,#0d4f5c)">');
  const buffer = await sheet.screenshot();
  await sheet.close();
  return {name: 'fundo.png', mimeType: 'image/png', buffer};
}

export async function screenScenes(d, page) {
  d.scene('Agentes', 'monte especialistas na tela, com histórico e restauração');
  await visit(d, page, 'Agentes');
  await d.hold(900);
  await d.click(page.getByRole('button', {name: 'Editar plantonista'}), {hold: 1300});
  await closeDrawer(page);
  await d.click(page.getByRole('button', {name: 'Histórico de revisor_de_prs'}));
  await page.locator('.drawer .diff').waitFor();
  await d.hold(1300);
  await closeDrawer(page);

  d.scene('Memória', 'fatos e conversas que o Brain lembra; você anota e apaga');
  await visit(d, page, 'Memória');
  await d.click(page.getByRole('textbox', {name: 'Novo fato'}));
  await d.type('Lucas prefere respostas com links');
  await d.click(page.getByRole('button', {name: 'Anotar'}), {settle: 700, hold: 1200});

  d.scene('Conhecimento', 'busca na documentação dos seus repositórios, com a fonte');
  await visit(d, page, 'Conhecimento');
  await d.click(page.getByRole('textbox', {name: 'Buscar na documentação'}));
  await d.type('deploy', 2);
  await page.locator('mark').first().waitFor();
  await d.hold(1400);

  d.scene('Integrações MCP', 'conecte um servidor, teste e use sem redeploy');
  await visit(d, page, 'Integrações');
  await d.hold(700);
  await d.click(page.getByRole('button', {name: 'Adicionar servidor'}));
  await page.locator('.drawer input').first().fill('estoque');
  await page.getByLabel('O que ele sabe fazer').fill('Produtos, saldo e movimentações do estoque');
  await page.getByLabel('URL do endpoint MCP').fill('http://estoque.estoque.svc.cluster.local:8765/mcp');
  await page.locator('.drawer').getByRole('button', {name: 'Sem autenticação'}).click();
  await d.hold(700);
  await d.click(page.getByRole('button', {name: 'Testar conexão'}));
  await page.getByText(/Conectou em/).waitFor();
  await page.locator('.drawer-body').evaluate(el => el.scrollTo(0, el.scrollHeight));
  await d.hold(1300);
  await d.click(page.locator('.drawer').getByRole('button', {name: 'Conectar', exact: true}), {settle: 900, hold: 1000});

  d.scene('Marketplace e contas', 'instale MCPs revisados; cada pessoa usa a própria conta');
  await page.locator('.toast').waitFor({state: 'hidden'});
  await d.click(page.getByRole('tab', {name: 'Marketplace'}), {settle: 900});
  await scrollTo(page.getByRole('button', {name: 'Recomendados'}));
  await d.hold(1300);
  await d.click(page.getByRole('tab', {name: 'Minhas contas'}), {settle: 700});
  await scrollTo(page.getByRole('tab', {name: 'Minhas contas'}));
  await d.hold(1200);

  d.scene('Skills', 'receitas para tarefas que se repetem');
  await visit(d, page, 'Skills');
  await d.hold(600);
  await d.click(page.getByRole('button', {name: 'Ver', exact: true}).first(), {settle: 600, hold: 1200});
  await goto(page, '#skills');
  if (await page.locator('.drawer').count()) await closeDrawer(page);

  d.scene('Plugins', 'instale pacotes do GitHub depois de revisar tudo o que trazem');
  await visit(d, page, 'Plugins');
  await d.click(page.getByRole('button', {name: 'Exemplo'}), {settle: 900});
  const card = page.locator('.market-card', {hasText: 'Kit de SRE'});
  await d.click(card.getByRole('button', {name: 'Revisar'}), {settle: 900, hold: 1100});
  await d.click(page.locator('.drawer').getByRole('button', {name: 'Instalar'}), {settle: 1500});
  await page.evaluate(() => document.querySelector('.page h1').scrollIntoView());
  await d.hold(1300);

  d.scene('Hooks', 'regras que bloqueiam, pedem aprovação ou avisam');
  await visit(d, page, 'Hooks');
  await d.hold(1500);

  d.scene('Rotinas', 'briefings e vigias que rodam sozinhos');
  await visit(d, page, 'Rotinas');
  await d.hold(500);
  await d.click(page.getByRole('button', {name: 'Rodar agora'}).first(), {settle: 2200, hold: 1500});

  d.scene('Avaliações', 'perguntas de teste com placar, antes e depois de mudar algo');
  await visit(d, page, 'Avaliações');
  await d.hold(900);
  await d.click(page.getByRole('button', {name: 'Resultados'}).last(), {settle: 700, hold: 1400});
  if (await page.locator('.drawer').count()) await closeDrawer(page);

  d.scene('Aprovações e auditoria', 'o que espera por você e tudo o que o Brain já fez');
  await d.click(page.getByRole('button', {name: /Aprovações pendentes/}), {settle: 600, hold: 1400});
  await page.keyboard.press('Escape');
  await d.click(page.getByRole('button', {name: 'Atividade auditada'}), {settle: 600, hold: 1400});
  await page.locator('aside.activity').getByRole('button', {name: 'Fechar'}).click();

  d.scene('Custo, limites e proteções', 'gasto do dia, tetos por pessoa e guardrails');
  await visit(d, page, 'Configurações');
  for (const title of ['Custo', 'Limites de uso', 'Guardrails']) {
    await scrollTo(section(page, title));
    await page.waitForTimeout(200);
    await d.hold(1200);
  }

  d.scene('Temas e idiomas', 'cinco temas, imagem de fundo, português, inglês e espanhol');
  await page.locator('.wordmark').click();
  await d.click(page.getByRole('button', {name: 'Escolher tema'}));
  for (const name of ['Claro', 'Purple', 'Vibe code', 'Hueco Mundo']) {
    await d.click(page.locator('.theme-panel .theme-option', {hasText: name}), {hold: 750});
  }
  await d.click(page.locator('.theme-panel .theme-option', {hasText: 'Escuro'}));
  await page.locator('.theme-panel input[type=file]').setInputFiles(await wallpaper(page));
  await page.waitForTimeout(900);
  await d.hold(1000);
  await page.getByRole('button', {name: 'Remover imagem de fundo'}).click();
  await page.keyboard.press('Escape');
  await goto(page, '#configuracoes');
  await scrollTo(section(page, 'Idioma'), 'center');
  await d.click(page.getByRole('button', {name: 'English'}), {settle: 1500, hold: 1200});
  await scrollTo(page.getByRole('button', {name: 'Español'}), 'center');
  await d.click(page.getByRole('button', {name: 'Español'}), {settle: 1500, hold: 1000});
}

export async function phoneScene(d, phone) {
  d.scene('No celular', 'a mesma app cabe no bolso');
  await d.hold(1000, phone);
  await ask(phone, 'Como está o cluster agora?');
  await d.hold(2200, phone);
}
