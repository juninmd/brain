// Modelo puro do visor de imagens anexadas. Sem React, DOM ou rede.
import type {SentFile} from './conversation';

export type ImageItem = {src: string; name: string};

export const ALLOWED_IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

/** Só imagens que o anexo aceita: nunca SVG, http(s), javascript: ou data: inválido. */
export function toImageItems(files: SentFile[]): ImageItem[] {
  return files.flatMap(f => (f.image && ALLOWED_IMAGE.test(f.image) ? [{src: f.image, name: f.name}] : []));
}

/** Passa de uma imagem para a outra nas pontas; -1 quando não há imagens. */
export function stepImage(index: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  const start = ((Math.trunc(index) % count) + count) % count;
  return (((start + Math.trunc(delta)) % count) + count) % count;
}

/** Encaixa a imagem na caixa sem distorcer nem passar dos limites. */
export function fitImage(natW: number, natH: number, maxW: number, maxH: number): {width: number; height: number} {
  if (!(natW > 0) || !(natH > 0) || !(maxW > 0) || !(maxH > 0)) return {width: 0, height: 0};
  const scale = Math.min(1, maxW / natW, maxH / natH);
  return {width: Math.round(natW * scale), height: Math.round(natH * scale)};
}
