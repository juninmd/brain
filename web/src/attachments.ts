import {tr} from './i18n';

// Arquivos anexados à mensagem, lidos no navegador. O servidor confere tudo de novo
// (attachments.py); aqui é para avisar antes de enviar e diminuir fotos grandes.

export type Attachment = {id: string; name: string; mime: string; size: number; data: string; preview?: string};

export const MAX_FILES = 5;
export const MAX_TOTAL_BYTES = 7_000_000;
const MAX_IMAGE_SIDE = 1568;
const KEEP_IMAGE_BYTES = 1_000_000;
const NOT_1252 = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d]);
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export const toInlineData = (a: Attachment) => ({mimeType: a.mime, data: a.data, displayName: a.name});

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  // Em blocos: passar milhões de argumentos de uma vez estoura a pilha.
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Pelo conteúdo, não pela extensão: .ts, .yaml e .log chegam com tipo vazio ou errado. */
export function isText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    return true;
  } catch {
    // Windows-1252, o CSV que o Excel salva no Brasil. Byte de controle ou marca de UTF-16 é binário.
    const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
    return !utf16 && !bytes.some(b => NOT_1252.has(b) || b === 0x7f || (b < 0x20 && (b < 9 || b > 13)));
  }
}

export async function shrink(file: File, maxSide = MAX_IMAGE_SIDE): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= KEEP_IMAGE_BYTES && IMAGE_TYPES.has(file.type)) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(tr('canvas indisponível'));
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((ok, fail) => canvas.toBlob(b => (b ? ok(b) : fail(new Error(tr('imagem inválida')))), 'image/jpeg', 0.85));
  } finally {
    bitmap.close();
  }
}

/** Lê um arquivo; erro com o motivo em português quando o tipo não serve. */
export async function readAttachment(file: File): Promise<Attachment> {
  const name = file.name || tr('imagem colada');
  const make = (mime: string, bytes: Uint8Array): Attachment => ({id: crypto.randomUUID(), name, mime, size: bytes.length, data: toBase64(bytes)});
  if (file.size === 0) throw new Error(tr('{name} está vazio.', {name}));
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') {
    const image = await shrink(file).catch(() => {
      throw new Error(tr('Não consegui abrir a imagem {name}.', {name}));
    });
    const a = make(image.type, new Uint8Array(await image.arrayBuffer()));
    return {...a, preview: `data:${a.mime};base64,${a.data}`};
  }
  if (file.size > MAX_TOTAL_BYTES) throw new Error(tr('{name} passa de 7 MB.', {name}));
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (file.type === 'application/pdf' || /\.pdf$/i.test(name)) return make('application/pdf', bytes);
  if (isText(bytes)) return make('text/plain', bytes);
  throw new Error(tr('{name}: só dá para anexar imagem, PDF ou arquivo de texto.', {name}));
}

/** Junta os novos aos já escolhidos, até os limites; `error` diz o que ficou de fora. */
export function addWithinLimits(current: Attachment[], added: Attachment[]): {files: Attachment[]; error?: string} {
  const files = [...current];
  let total = files.reduce((n, f) => n + f.size, 0);
  for (const f of added) {
    if (files.length >= MAX_FILES) return {files, error: tr('São no máximo {MAX_FILES} arquivos por mensagem.', {MAX_FILES})};
    if (total + f.size > MAX_TOTAL_BYTES) return {files, error: tr('{name} não coube: os anexos somam mais de 7 MB.', {name: f.name})};
    files.push(f);
    total += f.size;
  }
  return {files};
}
