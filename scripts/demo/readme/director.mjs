// Grava uma sequência de quadros com cursor e legenda, para o build_gif.py montar.
// Cada quadro é um print da tela real: o tempo da app não vira tempo de GIF.
import {mkdirSync, rmSync, writeFileSync} from 'node:fs';

export class Director {
  constructor(page, out) {
    this.page = page;
    this.out = out;
    this.cursor = {x: 640, y: 420};
    this.frames = [];
    this.scenes = [];
    this.count = 0;
    rmSync(out, {recursive: true, force: true});
    mkdirSync(out, {recursive: true});
  }

  scene(title, text) {
    this.scenes.push({title, text});
    console.log(`${this.scenes.length}. ${title}`);
  }

  #add(file, ms, extra = {}) {
    this.frames.push({file, ms, scene: this.scenes.length - 1, ...this.cursor, ...extra});
  }

  async hold(ms, page = this.page) {
    const file = `${String(this.count++).padStart(4, '0')}.png`;
    await page.screenshot({path: `${this.out}/${file}`, caret: 'initial'});
    this.#add(file, ms, page === this.page ? {} : {phone: true});
  }

  async point(locator) {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    const to = {x: box.x + Math.min(box.width / 2, 140), y: box.y + box.height / 2};
    const from = this.cursor;
    const last = this.frames.at(-1)?.file;
    for (const t of [0.35, 0.7, 0.92]) {
      this.cursor = {x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t};
      if (last) this.#add(last, 50);
    }
    this.cursor = to;
    await this.page.mouse.move(to.x, to.y);
    await this.page.waitForTimeout(120);
    await this.hold(200);
  }

  async click(locator, {settle = 350, hold = 0} = {}) {
    await this.point(locator);
    this.#add(this.frames.at(-1).file, 120, {click: true});
    await this.page.mouse.click(this.cursor.x, this.cursor.y);
    await this.page.waitForTimeout(settle);
    if (hold) await this.hold(hold);
  }

  async type(text, step = 4) {
    for (let i = 0; i < text.length; i += step) {
      await this.page.keyboard.type(text.slice(i, i + step));
      await this.hold(60);
    }
    await this.hold(250);
  }

  async key(key, hold = 0, settle = 300) {
    await this.page.keyboard.press(key);
    await this.page.waitForTimeout(settle);
    if (hold) await this.hold(hold);
  }

  /** Mostra a resposta chegando enquanto `done` não resolve. */
  async until(done) {
    let over = false;
    const wait = done.finally(() => (over = true));
    wait.catch(() => {});
    while (!over) {
      await this.hold(180);
      await this.page.waitForTimeout(220);
    }
    await wait;
  }

  save() {
    writeFileSync(`${this.out}/timeline.json`, JSON.stringify({height: this.page.viewportSize().height, scenes: this.scenes, frames: this.frames}));
  }
}
