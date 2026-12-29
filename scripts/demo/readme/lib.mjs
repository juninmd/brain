// Navegador e ajudas comuns aos roteiros das imagens do README.
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)('playwright');

export async function launch(base, {viewport, scale = 1}) {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (login = 'juninmd', options = {}) => {
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: scale,
      locale: 'pt-BR',
      permissions: ['clipboard-read', 'clipboard-write'],
      timezoneId: 'America/Sao_Paulo',
      reducedMotion: 'reduce',
      extraHTTPHeaders: {'X-Forwarded-Access-Token': `tok-${login}`},
      ...options,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    page.on('console', m => m.type() === 'error' && errors.push(`console: ${m.text()}`));
    await page.goto(base);
    await page.locator('.welcome h1').waitFor();
    await page.locator('.recent-item').first().waitFor({state: 'attached'}); // no celular o menu fica fechado
    return page;
  };
  return {browser, open, errors};
}

export async function goto(page, hash) {
  await page.evaluate(h => (location.hash = h), hash);
  await page.locator('.page h1').waitFor();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(400);
}

/** Espera a resposta terminar: o botão Parar some e a última resposta ganha as ações. */
export async function answered(page) {
  await page.locator('.send.stop').waitFor({state: 'hidden'});
  await page.locator('.row.agent').last().locator('.turn-tools, .secret-card, .approval').first().waitFor();
  await page.waitForTimeout(400);
}

export const composer = page => page.locator('.composer textarea');

export async function ask(page, text) {
  await composer(page).fill(text);
  await page.keyboard.press('Enter');
  await page.locator('.send.stop').waitFor().catch(() => {});
  await answered(page);
}

export async function newChat(page) {
  await page.locator('.rail .nav-item').first().click();
  await page.locator('.welcome h1').waitFor();
  await page.mouse.move(800, 5); // sem o destaque de mouse no menu
}

export const scrollTo = (locator, block = 'start') =>
  locator.evaluate((el, b) => el.scrollIntoView({block: b, behavior: 'instant'}), block);
