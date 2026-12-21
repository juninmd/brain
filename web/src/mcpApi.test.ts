import {describe, expect, it} from 'vitest';
import {draftFromEntry, toServerName, type CatalogEntry} from './mcpApi';

const entry: CatalogEntry = {
  id: 'registry:io.github.upstash/context7',
  name: 'context7',
  title: 'Context7',
  description: 'Docs atualizadas',
  category: 'registro',
  source: 'registry',
  url: 'https://mcp.context7.com/mcp',
  auth: 'secret',
  secret_header: 'X-API-Key',
  secret_hint: '',
  homepage: '',
  repository: '',
  deploy: null,
  installable: true,
  reason: '',
  installed: false,
  tags: [],
  per_user: [],
  offered: false,
};

describe('marketplace', () => {
  it('instalar preenche o formulário sempre em somente leitura e sem segredo', () => {
    expect(draftFromEntry(entry)).toEqual({
      name: 'context7',
      description: 'Docs atualizadas',
      url: 'https://mcp.context7.com/mcp',
      mode: 'read_only',
      auth: 'secret',
      secret_header: 'X-API-Key',
      secret: '',
      enabled: true,
      user_credentials: 'none',
      user_fallback: true,
      user_scheme: 'Bearer',
    });
  });
});

describe('toServerName', () => {
  it('tira acentos em vez de virar _', () => {
    expect(toServerName('Notícias Ótimas')).toBe('noticias_otimas');
    expect(toServerName('evo-agent')).toBe('evo_agent');
    expect(toServerName('x'.repeat(40))).toHaveLength(31);
  });
});
