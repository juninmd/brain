import {describe, expect, it} from 'vitest';
import {countQuotes, insertQuote, MAX_LINES, MAX_QUOTE_CHARS, MAX_QUOTES, quoteSource, quoteText} from './chatQuote';
import {userTurn, type Turn} from './conversation';

const agent = (...items: Extract<Turn, {role: 'agent'}>['items']): Turn => ({id: 'a', role: 'agent', items, done: true});
const text = (value: string, key = 't') => ({type: 'text' as const, key, author: 'brain', text: value, streaming: false});
const hasLoneSurrogate = (value: string) => {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
};

describe('citar mensagem', () => {
  it('texto vazio ou só espaços não vira citação', () => {
    expect(quoteText('')).toBe('');
    expect(quoteText('   \n\t  \n')).toBe('');
  });

  it('escolhe a fonte: usuário, agente e nada para pílula de ação', () => {
    expect(quoteSource(userTurn('pergunta antiga'))).toBe('pergunta antiga');
    expect(quoteSource(userTurn('[ação na interface] {"name":"restart","context":{}}'))).toBe('');
    expect(
      quoteSource(
        agent(text('primeiro bloco'), text('segundo bloco', 't2'), {
          type: 'tool',
          id: 'c1',
          name: 'x',
          agent: 'brain',
          args: {},
          status: 'done',
          startedAt: 0,
        }),
      ),
    ).toBe('primeiro bloco\n\nsegundo bloco');
  });

  it('prefixa cada linha com "> " e colapsa linhas em branco fora de código', () => {
    const quoted = quoteText('linha 1\n\n\n\nlinha 2\n  linha 3');
    expect(quoted.split('\n').every(line => line.startsWith('> '))).toBe(true);
    expect(quoted).toBe('> linha 1\n> \n> linha 2\n>   linha 3');
  });

  it('preserva blocos de código, inclusive as linhas em branco internas', () => {
    const raw = 'antes\n```bash\necho a\n\necho b\n```\ndepois';
    expect(quoteText(raw)).toBe('> antes\n> ```bash\n> echo a\n> \n> echo b\n> ```\n> depois');
  });

  it('aplica hideLeakedCall e descarta a chamada vazada', () => {
    const raw = 'resposta útil\n<send_a2ui_json_to_client>{"a":1}';
    const quoted = quoteText(raw);
    expect(quoted).toContain('resposta útil');
    expect(quoted).not.toContain('send_a2ui');
  });

  it('mais de 12 linhas corta com reticências', () => {
    const raw = Array.from({length: MAX_LINES + 5}, (_, i) => `linha ${i + 1}`).join('\n');
    const quoted = quoteText(raw);
    expect(quoted.split('\n')).toHaveLength(MAX_LINES);
    expect(quoted.endsWith('\u2026')).toBe(true);
  });

  it('corta em 600 caracteres sem quebrar palavra, acento, emoji nem CJK', () => {
    const words = Array.from({length: 200}, (_, i) => `palavra${i}`).join(' ');
    const cut = quoteText(words);
    const body = cut.replace(/^> /, '');
    expect(body.length).toBeLessThanOrEqual(MAX_QUOTE_CHARS);
    expect(body.endsWith('\u2026')).toBe(true);
    expect(body).toContain('palavra0');
    expect(body).toMatch(/palavra\d+\u2026$/);
    expect(body).not.toContain('   ');

    const dense = 'á👨‍👩‍👧‍👦中文é'.repeat(200);
    for (const raw of [dense, 'a'.repeat(1000), `x${'😀'.repeat(500)}`]) {
      const quoted = quoteText(raw);
      const plain = quoted.replace(/^> /, '');
      expect(plain.length).toBeLessThanOrEqual(MAX_QUOTE_CHARS);
      expect(hasLoneSurrogate(plain)).toBe(false);
      expect(plain.endsWith('\u2026')).toBe(true);
    }
  });

  it('a saída é sempre texto plano, nunca HTML interpretado ou escapado', () => {
    const quoted = quoteText('<script>alert(1)</script> & <b>x</b>');
    expect(quoted).toBe('> <script>alert(1)</script> & <b>x</b>');
  });
});

describe('inserir citação no rascunho', () => {
  const quote = '> trecho citado';

  it('rascunho vazio começa com a citação e devolve foco/estado previsível', () => {
    const next = insertQuote('', quote);
    expect(next).toBe(`${quote}\n\n`);
    expect(next!.startsWith('> ')).toBe(true);
  });

  it('preserva o rascunho existente e insere no caret', () => {
    expect(insertQuote('texto existente', quote)).toBe(`texto existente\n\n${quote}\n\n`);
    const middle = insertQuote('antes depois', quote, 5);
    expect(middle).toBe(`antes\n\n${quote}\n\n depois`);
    expect(middle).toContain('antes');
    expect(middle).toContain('depois');
  });

  it('recusa citação vazia e respeita o teto de 5 citações', () => {
    expect(insertQuote('texto', '')).toBeNull();
    expect(insertQuote('texto', '   ')).toBeNull();
    let draft = 'meu rascunho';
    for (let i = 0; i < MAX_QUOTES; i++) {
      draft = insertQuote(draft, `> citação ${i + 1}`)!;
      expect(draft).not.toBeNull();
    }
    expect(countQuotes(draft)).toBe(MAX_QUOTES);
    expect(insertQuote(draft, '> sexta')).toBeNull();
    expect(draft).toContain('meu rascunho');
  });

  it('conta blocos de citação, não cada linha do bloco', () => {
    expect(countQuotes('')).toBe(0);
    expect(countQuotes('texto comum')).toBe(0);
    expect(countQuotes('> linha 1\n> linha 2')).toBe(1);
    expect(countQuotes('> uma\n\ntexto\n\n> duas\n> ainda duas')).toBe(2);
  });
});
