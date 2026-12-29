// Cenas do passeio que acontecem na conversa.
import {readFileSync} from 'node:fs';
import {answered, composer, newChat, scrollTo} from './lib.mjs';

const root = new URL('../../../', import.meta.url).pathname;
const button = (page, name, exact = true) => page.getByRole('button', {name, exact});

async function send(d, page, text) {
  await page.locator('.toast').waitFor({state: 'hidden'}); // cobre o campo
  await d.click(composer(page));
  await d.type(text);
  await d.page.keyboard.press('Enter');
  await d.until(answered(page));
}

export async function chatScenes(d, page) {
  d.scene('Conversa', 'pergunte em português e receba um painel com dados do cluster');
  await d.hold(1200);
  await send(d, page, 'Como está o cluster agora?');
  await d.hold(2000);

  d.scene('Aprovação humana', 'escrever no cluster só depois do seu sim');
  await d.click(page.getByRole('button', {name: 'Reiniciar', exact: true}));
  await d.until(page.locator('.approval.pending').waitFor().then(() => page.waitForTimeout(500)));
  await d.hold(1800);
  await d.click(page.locator('.approval').getByRole('button', {name: 'Aprovar'}));
  await d.until(page.getByText('Disparei o rollout restart').waitFor().then(() => answered(page)));
  await d.hold(1500);

  d.scene('Rastro', 'cada passo da resposta, com tokens, tempo e custo');
  await d.click(button(page, 'Rastro desta conversa'));
  await page.locator('.trace-totals').waitFor();
  await d.hold(1900);
  await d.click(page.locator('aside.trace').getByRole('button', {name: 'Fechar'}));

  d.scene('Menções', '@ chama um agente e / usa uma skill');
  await newChat(page);
  await d.click(composer(page));
  await d.type('@', 1);
  await page.locator('.mention-list').waitFor();
  await d.hold(1300);
  await d.type('rev', 1);
  await d.key('Enter', 300);
  await d.type('quais PRs esperam por mim?');
  await page.keyboard.press('Enter');
  await d.until(answered(page));
  await d.hold(1600);
  await newChat(page);
  await d.click(composer(page));
  await d.type('/', 1);
  await d.hold(1000);
  await page.keyboard.type('resumo');
  await d.key('Enter', 300);
  await page.keyboard.press('Enter');
  await d.until(answered(page));
  await d.hold(1500);

  d.scene('Anexos', 'imagem, PDF e texto; clique na imagem para ampliar');
  await newChat(page);
  await d.point(button(page, 'Anexar arquivos'));
  await page.locator('.composer input[type=file]').setInputFiles([
    {name: 'painel.png', mimeType: 'image/png', buffer: readFileSync(`${root}.github/assets/screenshots/home.png`)},
    {name: 'fila-worker.log', mimeType: 'text/plain', buffer: Buffer.from('21:40 OOMKilled fila-worker')},
  ]);
  await page.locator('.composer .file-chip').nth(1).waitFor();
  await page.waitForTimeout(600);
  await d.hold(700);
  await send(d, page, 'O que aconteceu aqui?');
  await d.hold(1300);
  await d.click(page.locator('.image-thumb'), {hold: 1300});
  await d.key('Escape');

  d.scene('Citar, editar e refazer', 'aproveite qualquer mensagem da conversa');
  await d.click(button(page, 'Citar resposta').last(), {hold: 1200});
  await composer(page).fill('');
  await d.click(button(page, 'Editar e mandar de novo').last(), {hold: 1200});
  await d.key('Escape');
  await d.click(button(page, 'Refazer resposta'));
  await d.until(answered(page));
  await d.hold(500);

  d.scene('Voto', 'uma resposta ruim vira teste em Avaliações');
  await d.click(button(page, 'Resposta ruim').last());
  await d.type('não olhou o log do pod');
  await d.click(page.locator('.vote-form').getByRole('button', {name: 'Enviar'}), {hold: 800});

  d.scene('Código e logs', 'copie com um clique; bloco longo vem recolhido');
  await newChat(page);
  await send(d, page, 'Qual comando lista os pods?');
  await d.click(button(page, 'Copiar código', false).last(), {hold: 900});
  await send(d, page, 'Mostre os logs completos do fila-worker');
  await d.hold(900);
  await d.click(page.getByRole('button', {name: /Expandir \d+ linhas/}), {hold: 1200});

  d.scene('Achar na conversa', 'busca com Ctrl+F, índice das perguntas e cópia em Markdown');
  await page.locator('.recent-open', {hasText: 'Investigar o fila-worker'}).click();
  await page.locator('.row.agent').nth(3).waitFor();
  await page.waitForTimeout(500);
  await d.key('Control+f', 300);
  await d.type('fila-worker');
  await d.key('Enter', 1100);
  await d.key('Escape');
  await d.click(button(page, 'Abrir índice da conversa'), {hold: 1000});
  await d.click(page.locator('.outline-item').nth(2), {hold: 700});
  await d.key('Escape');
  await d.click(button(page, 'Baixar conversa em Markdown'), {hold: 1100});

  d.scene('Busca rápida', 'Ctrl+K leva a qualquer tela, ação ou conversa');
  await d.key('Control+k', 900);
  await d.type('memo', 2);
  await d.hold(800);
  await d.key('Escape');

  d.scene('Segredos', 'token entra por formulário cifrado; o modelo nunca vê');
  await newChat(page);
  await send(d, page, 'Quais merge requests tenho no gitlab?');
  await d.click(page.locator('.secret-card input'));
  await d.type('demonstracao', 6);
  await d.click(page.locator('.secret-card').getByRole('button', {name: 'Salvar'}));
  await button(page, 'Continuar a conversa', false).waitFor();
  await d.hold(700);
  await d.click(button(page, 'Continuar a conversa', false));
  await d.until(answered(page));
  await d.hold(1400);

  d.scene('Agente por conversa', 'peça um especialista, revise e aprove');
  await newChat(page);
  await send(d, page, 'Crie um agente que vigia o CI dos meus PRs');
  await scrollTo(page.locator('.approval'), 'center');
  await d.hold(1700);
  await d.click(page.locator('.approval').getByRole('button', {name: 'Aprovar'}));
  await d.until(page.getByText('criei o agente').waitFor().then(() => answered(page)));
  await d.hold(1300);
}
