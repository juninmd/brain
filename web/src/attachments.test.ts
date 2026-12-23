import {describe, expect, it} from 'vitest';
import {addWithinLimits, isText, readAttachment, toBase64, type Attachment} from './attachments';

const make = (name: string, size: number): Attachment => ({id: name, name, mime: 'text/plain', size, data: ''});

describe('anexos', () => {
  it('reconhece texto pelo conteúdo, não pela extensão', async () => {
    // O navegador diz que .ts é vídeo; o conteúdo é código.
    const ts = await readAttachment(new File(['const olá = 1;'], 'app.ts', {type: 'video/mp2t'}));
    expect(ts.mime).toBe('text/plain');
    expect(isText(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]))).toBe(false);
    expect(isText(new Uint8Array([0xff, 0xfe, 0x41]))).toBe(false);
  });

  it('diz o motivo quando recusa', async () => {
    await expect(readAttachment(new File([new Uint8Array([0, 1, 2])], 'planilha.xlsx'))).rejects.toThrow('só dá para anexar');
    await expect(readAttachment(new File([], 'nada.txt'))).rejects.toThrow('vazio');
  });

  it('PDF sem tipo vale pela extensão', async () => {
    expect((await readAttachment(new File(['%PDF-1.4'], 'Nota.PDF'))).mime).toBe('application/pdf');
  });

  it('respeita os limites de quantidade e tamanho', () => {
    const six = addWithinLimits([], Array.from({length: 6}, (_, i) => make(`f${i}`, 1)));
    expect(six.files).toHaveLength(5);
    expect(six.error).toContain('no máximo 5');
    const heavy = addWithinLimits([make('a', 6_000_000)], [make('b', 2_000_000)]);
    expect(heavy.files.map(f => f.name)).toEqual(['a']);
    expect(heavy.error).toContain('b não coube');
  });

  it('codifica arquivo maior que um bloco', () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 256);
    expect(atob(toBase64(bytes))).toHaveLength(100_000);
  });
});
