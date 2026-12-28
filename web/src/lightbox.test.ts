import {describe, expect, it} from 'vitest';
import {ALLOWED_IMAGE, fitImage, stepImage, toImageItems} from './lightbox';

const data = (mime: string, payload = 'QUJD') => `data:${mime};base64,${payload}`;

describe('toImageItems', () => {
  it('mantém PNG, JPEG, WebP e GIF na ordem, com o nome', () => {
    const files = [
      {name: 'a.png', image: data('image/png')},
      {name: 'b.jpg', image: data('image/jpeg', 'R0hJ')},
      {name: 'c.webp', image: data('image/webp', 'V0VCUA==')},
      {name: 'd.gif', image: data('image/gif', 'R0lG')},
    ];
    expect(toImageItems(files)).toEqual(files.map(f => ({src: f.image, name: f.name})));
  });

  it('descarta anexos de texto e sem imagem', () => {
    expect(toImageItems([{name: 'nota.txt'}, {name: 'ok.png', image: data('image/png')}])).toEqual([
      {src: data('image/png'), name: 'ok.png'},
    ]);
  });

  it('recusa http(s), javascript e SVG', () => {
    const files = [
      {name: 'http', image: 'https://exemplo.invalid/a.png'},
      {name: 'js', image: 'javascript:alert(1)'},
      {name: 'svg', image: data('image/svg+xml', 'PHN2Zz4=')},
      {name: 'ok', image: data('image/png')},
    ];
    expect(toImageItems(files)).toEqual([{src: data('image/png'), name: 'ok'}]);
  });

  it('recusa base64 vazio ou inválido', () => {
    const files = [
      {name: 'vazio', image: 'data:image/png;base64,'},
      {name: 'quebrado', image: 'data:image/png;base64,abc$def'},
      {name: 'sembase64', image: 'data:image/png,QUJD'},
      {name: 'ok', image: data('image/png')},
    ];
    expect(toImageItems(files)).toEqual([{src: data('image/png'), name: 'ok'}]);
  });

  it('a allow-list aceita só os quatro tipos', () => {
    expect(ALLOWED_IMAGE.test(data('image/png'))).toBe(true);
    expect(ALLOWED_IMAGE.test(data('image/jpeg'))).toBe(true);
    expect(ALLOWED_IMAGE.test(data('image/webp'))).toBe(true);
    expect(ALLOWED_IMAGE.test(data('image/gif'))).toBe(true);
    expect(ALLOWED_IMAGE.test(data('image/bmp'))).toBe(false);
  });
});

describe('stepImage', () => {
  it('avança e volta com volta nas pontas', () => {
    expect(stepImage(0, 1, 3)).toBe(1);
    expect(stepImage(2, 1, 3)).toBe(0);
    expect(stepImage(0, -1, 3)).toBe(2);
  });

  it('uma só imagem continua na mesma', () => {
    expect(stepImage(0, 1, 1)).toBe(0);
    expect(stepImage(0, -1, 1)).toBe(0);
  });

  it('sem imagens devolve -1', () => {
    expect(stepImage(0, 1, 0)).toBe(-1);
    expect(stepImage(2, -1, -3)).toBe(-1);
  });

  it('normaliza índice fora do intervalo', () => {
    expect(stepImage(5, 0, 3)).toBe(2);
    expect(stepImage(-1, 1, 3)).toBe(0);
    expect(stepImage(7, 2, 4)).toBe(1);
  });
});

describe('fitImage', () => {
  it('paisagem respeita a largura máxima', () => {
    expect(fitImage(2000, 1000, 800, 600)).toEqual({width: 800, height: 400});
  });

  it('retrato respeita a altura máxima', () => {
    expect(fitImage(1000, 2000, 800, 600)).toEqual({width: 300, height: 600});
  });

  it('quadrado encolhe pelo menor lado', () => {
    expect(fitImage(1000, 1000, 500, 800)).toEqual({width: 500, height: 500});
  });

  it('não amplia imagem menor que a caixa', () => {
    expect(fitImage(300, 200, 800, 600)).toEqual({width: 300, height: 200});
  });

  it('preserva a proporção dentro dos limites', () => {
    const {width, height} = fitImage(2880, 1800, 1200, 800);
    expect(width).toBeLessThanOrEqual(1200);
    expect(height).toBeLessThanOrEqual(800);
    expect(width / height).toBeCloseTo(2880 / 1800, 2);
  });

  it('entrada zero ou negativa devolve zero', () => {
    expect(fitImage(0, 100, 200, 200)).toEqual({width: 0, height: 0});
    expect(fitImage(100, -1, 200, 200)).toEqual({width: 0, height: 0});
    expect(fitImage(100, 100, 0, 200)).toEqual({width: 0, height: 0});
    expect(fitImage(100, 100, 200, -5)).toEqual({width: 0, height: 0});
  });
});
