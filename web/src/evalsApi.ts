// Avaliações de agentes (`/api/evals`, só admin): perguntas de teste e o placar de cada execução.
import {call} from './mcpApi';
import {tr} from './i18n';

export type EvalCase = {
  prompt: string;
  contains: string[];
  not_contains: string[];
  agents: string[];
  tools: string[];
  forbid_tools: string[];
  approval: boolean | null;
  max_tokens: number;
};
export type EvalSuite = {name: string; description: string; cases: EvalCase[]};
export type Check = {check: 'error' | 'contains' | 'not_contains' | 'agent' | 'tool' | 'forbid_tool' | 'approval' | 'max_tokens'; target: string; ok: boolean};
export type CaseResult = {
  prompt: string;
  ok: boolean;
  checks: Check[];
  answer: string;
  agents: string[];
  tools: string[];
  approvals: string[];
  tokens: number;
  seconds: number;
};
export type EvalRun = {id: number; status: 'running' | 'done' | 'error'; by: string; started_at: string; finished_at: string; passed: number; total: number; results?: CaseResult[]};
export type SuiteInfo = EvalSuite & {updated_by: string; updated_at: string; last_run: EvalRun | null; running: boolean};

export const listEvals = () => call<{suites: SuiteInfo[]}>('GET', '/api/evals');
export const createEval = (s: EvalSuite) => call<EvalSuite>('POST', '/api/evals', s);
export const updateEval = (name: string, s: EvalSuite) => call<EvalSuite>('PUT', `/api/evals/${encodeURIComponent(name)}`, s);
export const deleteEval = (name: string) => call<{ok: boolean}>('DELETE', `/api/evals/${encodeURIComponent(name)}`);
export const runEval = (name: string) => call<{run_id: number}>('POST', `/api/evals/${encodeURIComponent(name)}/run`);
export const listRuns = (name: string) => call<{runs: EvalRun[]; running: boolean}>('GET', `/api/evals/${encodeURIComponent(name)}/runs`);

export const EMPTY_CASE: EvalCase = {prompt: '', contains: [], not_contains: [], agents: [], tools: [], forbid_tools: [], approval: null, max_tokens: 0};

/** Itens separados por ";" ou quebra de linha (trechos de texto podem ter vírgula). */
export const splitItems = (text: string) => [...new Set(text.split(/[;\n]+/).map(x => x.trim()).filter(Boolean))];
/** Nomes de agentes e ferramentas: vírgula, ponto e vírgula ou espaço. */
export const splitNames = (text: string) => [...new Set(text.split(/[\s,;]+/).map(x => x.trim()).filter(Boolean))];

/** O que falta para salvar, em ordem; vazio = pode salvar. */
export function suiteProblems(s: EvalSuite): string[] {
  const out: string[] = [];
  if (!/^[a-z][a-z0-9_-]{1,40}$/.test(s.name)) out.push(tr('Dê um nome com minúsculas, números, - ou _.'));
  if (s.cases.length === 0) out.push(tr('Adicione ao menos uma pergunta.'));
  s.cases.forEach((c, i) => {
    if (c.prompt.trim().length < 3) out.push(tr('Escreva a pergunta {i}.', {i: i + 1}));
    else if (!hasCheck(c)) out.push(tr('Diga o que conferir na pergunta {i}.', {i: i + 1}));
  });
  return out;
}

export const hasCheck = (c: EvalCase) =>
  c.contains.length + c.not_contains.length + c.agents.length + c.tools.length + c.forbid_tools.length > 0 || c.approval !== null || c.max_tokens > 0;

/** Frase curta de uma conferência ("contém “argocd”"). */
export function checkLabel(c: Check): string {
  switch (c.check) {
    case 'contains': return tr('contém “{target}”', {target: c.target});
    case 'not_contains': return tr('não contém “{target}”', {target: c.target});
    case 'agent': return tr('passou por {target}', {target: c.target});
    case 'tool': return tr('usou {target}', {target: c.target});
    case 'forbid_tool': return tr('não usou {target}', {target: c.target});
    case 'approval': return c.target === 'sim' ? tr('pediu aprovação') : tr('não pediu aprovação');
    case 'max_tokens': return tr('até {target} tokens', {target: c.target});
    default: return tr('erro: {error}', {error: c.target});
  }
}

export const score = (r: {passed: number; total: number}) => (r.total ? Math.round((r.passed / r.total) * 100) : 0);
