// API de agent plugins (só admin). Instalar é sempre: revisar (preview) e depois confirmar.
import {call} from './mcpApi';
import {tr} from './i18n';

export type PluginSkill = {name: string; description: string; markdown: string; resources: string[]};
export type PluginServer = {name: string; original: string; url: string; description: string; auth: 'none' | 'github_identity'; user_credentials: 'none' | 'token' | 'both'};
/** Subagente do pacote: vira um especialista só de leitura, com os servidores MCP listados. */
export type PluginAgent = {name: string; description: string; instruction: string; servers: string[]};
export type Ignored = {kind: string; name: string; reason: string};

export type PluginInfo = {
  name: string;
  title: string;
  version: string;
  description: string;
  author: string;
  license: string;
  homepage: string;
  format: string;
  repo: string;
  path: string;
  sha: string;
  skills: PluginSkill[];
  servers: PluginServer[];
  agents: PluginAgent[];
  ignored: Ignored[];
};
export type InstalledPlugin = PluginInfo & {
  source: {repo: string; path: string; ref: string; marketplace: string; entry: string};
  enabled: boolean; updated_by: string; updated_at: string};
export type SuggestedMarketplace = {repo: string; title: string; description: string};
export type MarketEntry = {
  name: string;
  title: string;
  description: string;
  category: string;
  version: string;
  author: string;
  homepage: string;
  repo: string;
  installable: boolean;
  reason: string;
};
export type PluginOrigin = {source: string} | {marketplace: string; entry: string};
export type Preview = {
  plugin: PluginInfo;
  digest: string;
  installed_sha: string | null;
  up_to_date: boolean;
  /** Servidores cadastrados à mão que passam a ser do plugin. */
  adopts: string[];
  changes: string[];
};

const at = (name: string) => `/api/plugins/${encodeURIComponent(name)}`;

export const listPlugins = () => call<{plugins: InstalledPlugin[]; marketplaces: SuggestedMarketplace[]}>('GET', '/api/plugins');
export const browse = (repo: string) =>
  call<{repo: string; entries: MarketEntry[]}>('GET', `/api/plugins/marketplace?repo=${encodeURIComponent(repo)}`);
export const previewPlugin = (origin: PluginOrigin) => call<Preview>('POST', '/api/plugins/preview', origin);
export const previewUpdate = (name: string) => call<Preview>('POST', `${at(name)}/preview`);
export const installPlugin = (origin: PluginOrigin, p: Preview, servers: string[]) =>
  call<InstalledPlugin>('POST', '/api/plugins', {...origin, sha: p.plugin.sha, digest: p.digest, servers});
export const setPluginEnabled = (name: string, enabled: boolean) => call<InstalledPlugin>('POST', `${at(name)}/enabled`, {enabled});
export const deletePlugin = (name: string) => call<{deleted: string}>('DELETE', at(name));

const KIND: Record<string, string> = {
  hooks: 'Hooks',
  commands: tr('Comandos'),
  agents: tr('Subagentes'),
  lspServers: tr('Servidores de linguagem'),
  outputStyles: tr('Estilos de saída'),
  workflows: 'Workflows',
  extensão: tr('Extensão'),
  bin: tr('Executáveis'),
  script: 'Scripts',
  anexo: tr('Anexos'),
  mcp: tr('Servidor MCP'),
  skill: 'Skill',
};
export const kindLabel = (kind: string): string => KIND[kind] ?? kind;

/** "2 skills · 1 subagente · 1 servidor MCP" */
export function contents(p: Pick<PluginInfo, 'skills' | 'servers' | 'agents'>): string {
  const plural = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  return [
    ...plural(p.skills.length, 'skill', 'skills'),
    ...plural(p.agents.length, tr('subagente'), tr('subagentes')),
    ...plural(p.servers.length, tr('servidor MCP'), tr('servidores MCP')),
  ].join(' · ');
}

/** Link para a pasta do plugin no commit exato que foi revisado. */
export const commitUrl = (p: Pick<PluginInfo, 'repo' | 'path' | 'sha'>): string =>
  `https://github.com/${p.repo}/tree/${p.sha}${p.path ? `/${p.path.split('/').map(encodeURIComponent).join('/')}` : ''}`;
