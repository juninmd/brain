import {describe, expect, it, vi} from 'vitest';

// Node não tem DOM; o sanitizador real roda no navegador e é coberto pela homologação.
const {sanitize} = vi.hoisted(() => ({sanitize: vi.fn((html: string) => html)}));
vi.mock('dompurify', () => ({default: {sanitize}}));

import {renderMd, renderMdParts} from './markdown';

describe('renderMdParts', () => {
  it('devolve vazio para texto vazio e um html para texto sem código', () => {
    expect(renderMdParts('')).toEqual([]);
    const parts = renderMdParts('texto sem código');
    expect(parts).toHaveLength(1);
    expect(parts[0]?.type).toBe('html');
  });

  it('separa bloco cercado com linguagem e texto cru', () => {
    const parts = renderMdParts('Use:\n```bash\nkubectl -n fila get pods\n```');
    expect(parts).toHaveLength(2);
    expect(parts[0]?.type).toBe('html');
    const code = parts[1];
    expect(code?.type).toBe('code');
    if (code?.type !== 'code') return;
    expect(code.text).toBe('kubectl -n fila get pods');
    expect(code.lang).toBe('bash');
    expect(code.html).toContain('<pre><code class="language-bash">');
  });

  it('mantém o texto exato com caracteres especiais e escapa no html', () => {
    const raw = 'echo "a&b" > x && cat x < y';
    const parts = renderMdParts(`\`\`\`sh\n${raw}\n\`\`\``);
    const code = parts.find(p => p.type === 'code');
    expect(code?.type).toBe('code');
    if (code?.type !== 'code') return;
    expect(code.text).toBe(raw);
    expect(code.text).not.toContain('&amp;');
    expect(code.html).toContain('&lt;');
    expect(code.html).toContain('&amp;');
  });

  it('aceita bloco sem linguagem e code_block indentado', () => {
    const semLang = renderMdParts('```\nlinha 1\nlinha 2\n```');
    expect(semLang).toHaveLength(1);
    const code = semLang[0];
    expect(code?.type).toBe('code');
    if (code?.type !== 'code') return;
    expect(code.lang).toBe('');
    expect(code.text).toBe('linha 1\nlinha 2');

    const indent = renderMdParts('    echo oi\n    echo tchau');
    expect(indent).toHaveLength(1);
    const indented = indent[0];
    expect(indented?.type).toBe('code');
    if (indented?.type !== 'code') return;
    expect(indented.lang).toBe('');
    expect(indented.text).toBe('echo oi\necho tchau');
  });

  it('preserva ordem de html, código e código inline', () => {
    const parts = renderMdParts(
      'Antes\n\n```bash\num\n```\n\nNo meio `pods` aqui\n\n```yaml\nk: v\n```\n\nDepois',
    );
    expect(parts.map(p => p.type)).toEqual(['html', 'code', 'html', 'code', 'html']);
    const html = parts.flatMap(p => (p.type === 'html' ? [p.html] : []));
    expect(html[0]).toContain('Antes');
    expect(html[1]).toContain('<code>pods</code>');
    expect(html[2]).toContain('Depois');
    const codes = parts.flatMap(p => (p.type === 'code' ? [p] : []));
    expect(codes.map(c => [c.lang, c.text])).toEqual([
      ['bash', 'um'],
      ['yaml', 'k: v'],
    ]);
  });

  it('sanitiza script e javascript: e envolve tabela nos dois renderizadores', () => {
    const text =
      '<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n[exemplo](https://example.com)\n\n| a | b |\n|---|---|\n| 1 | 2 |';
    sanitize.mockClear();
    const viaRender = renderMd(text);
    const viaParts = renderMdParts(text)
      .map(p => p.html)
      .join('');
    expect(viaParts).toBe(viaRender);
    for (const html of [viaRender, viaParts]) {
      expect(html).not.toContain('<script');
      expect(html).not.toMatch(/href\s*=\s*["'][^"']*javascript:/i);
      expect(html).not.toContain('<a href="javascript');
      expect(html).toContain('href="https://example.com"');
      expect(html).toContain('target="_blank"');
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain('<div class="table-wrap"><table>');
      expect(html).toContain('</table></div>');
    }
    expect(sanitize).toHaveBeenCalledWith(expect.stringContaining('<table>'), {ADD_ATTR: ['target']});
  });

  it('não lança nem cria bloco fantasma com cerca truncada no streaming', () => {
    const parts = renderMdParts('Use:\n```bash\nkubectl -n fila get pods');
    expect(parts.filter(p => p.type === 'code')).toEqual([]);
    expect(parts).toHaveLength(1);
    expect(parts[0]?.type).toBe('html');
    if (parts[0]?.type === 'html') expect(parts[0].html).toContain('kubectl -n fila get pods');
  });

  it('mantém a regressão de markdown e tabelas do renderMd', () => {
    const text = '**forte** e `inline` e [link](https://example.com)\n\n- um\n- dois\n\n| a | b |\n|---|---|\n| 1 | 2 |';
    const html = renderMd(text);
    expect(html).toContain('<strong>forte</strong>');
    expect(html).toContain('<code>inline</code>');
    expect(html).toContain('<li>um</li>');
    expect(html).toContain('<div class="table-wrap"><table>');
    expect(renderMdParts(text).map(p => p.html).join('')).toBe(html);
  });
});
