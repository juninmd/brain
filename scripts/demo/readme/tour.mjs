// Grava o passeio do README: cada cena usa a tela de verdade, com o modelo roteirizado da demo.
// Uso (demo recém-iniciada): node scripts/demo/readme/tour.mjs <pasta> [http://localhost:8080]
// Depois: uv run --with pillow python scripts/demo/readme/build_gif.py <pasta> .github/assets/tour.gif
import {chatScenes} from './scenes_chat.mjs';
import {phoneScene, screenScenes} from './scenes_screens.mjs';
import {Director} from './director.mjs';
import {launch} from './lib.mjs';

const [out, base = 'http://localhost:8080'] = process.argv.slice(2);
if (!out) throw new Error('uso: node tour.mjs <pasta> [url]');

const {browser, open, errors} = await launch(base, {viewport: {width: 1280, height: 760}});

async function captions(scenes) {
  const page = await browser.newPage({viewport: {width: 1280, height: 60}});
  await page.goto(base); // a fonte da app vem daqui
  for (const [i, {title, text}] of scenes.entries()) {
    await page.evaluate(
      ([title, text, step, done]) => {
        document.body.innerHTML = `<div style="position:fixed;inset:0;background:#0b0b0d;color:#ececf1;display:flex;align-items:center;gap:14px;padding:0 22px;font:400 19px 'Geist Variable',sans-serif">
          <b style="font-weight:600;color:#b3a2f0"></b><span></span><i style="margin-left:auto;font-style:normal;font-size:15px;color:#8b8b95">${step}</i>
          <u style="position:absolute;left:0;bottom:0;height:3px;width:${done * 100}%;background:#b3a2f0"></u></div>`;
        document.querySelector('b').textContent = title;
        document.querySelector('span').textContent = text;
      },
      [title, text, `${i + 1}/${scenes.length}`, (i + 1) / scenes.length],
    );
    await page.waitForTimeout(40);
    await page.screenshot({path: `${out}/caption-${i}.png`});
  }
  await page.close();
}

const page = await open();
const director = new Director(page, out);
await chatScenes(director, page);
await screenScenes(director, page);
await phoneScene(director, await open('juninmd', {viewport: {width: 390, height: 740}}));
director.save();
await captions(director.scenes);
await browser.close();
if (errors.length) throw new Error(errors.join('\n'));
