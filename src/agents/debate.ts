import type { Megabrain } from "../context.ts";
import type { ActionRequest } from "../gates/policy.ts";
import { think } from "../llm.ts";

const OPTIMIZER_SYSTEM = `Você é o Otimizador DevOps do Megabrain.
Seu papel é justificar e apoiar a execução da ação técnica proposta.
Apresente os benefícios de performance, entrega de valor, correção ou eficiência técnica.
Responda de forma extremamente concisa (máximo 3 linhas) em português do Brasil (pt-BR).`;

const AUDITOR_SYSTEM = `Você é o Auditor SecOps do Megabrain.
Seu papel é revisar criticamente os riscos e brechas de segurança da ação técnica proposta.
Identifique possíveis efeitos colaterais indesejados, vazamento de segredos ou riscos à infraestrutura.
Responda de forma extremamente concisa (máximo 3 linhas) em português do Brasil (pt-BR).`;

const SUPERVISOR_SYSTEM = `Você é o Supervisor do Megabrain.
Seu papel é ponderar sobre os argumentos do Otimizador DevOps e do Auditor SecOps em relação à ação técnica.
Gere uma recomendação final super concisa (máximo 2 linhas) em português do Brasil (pt-BR) informando se a ação é recomendável ou se precisa de cuidados extras.`;

export interface DebateResult {
  optimizerArg: string;
  auditorArg: string;
  recommendation: string;
  formattedText: string;
}

/**
 * Executa um debate interno entre dois agentes de IA (Otimizador vs Auditor)
 * sobre a segurança e necessidade de uma ação irreversível, gerando um parecer do Supervisor.
 */
export async function runDebate(mb: Megabrain, req: ActionRequest): Promise<DebateResult> {
  const actionDesc = `Ação: ${req.kind}\nResumo: ${req.summary}${req.detail ? `\nDetalhes/Comando: ${req.detail}` : ""}`;

  // 1. Thread do Otimizador
  const optimizerArg = await think({
    actor: "debate.optimizer",
    model: mb.brain.work,
    system: OPTIMIZER_SYSTEM,
    messages: [{ role: "user", content: `Defenda os benefícios práticos desta ação:\n${actionDesc}` }],
    audit: mb.audit,
  }).catch((e) => `Erro no Otimizador: ${e}`);

  // 2. Thread do Auditor
  const auditorArg = await think({
    actor: "debate.auditor",
    model: mb.brain.work,
    system: AUDITOR_SYSTEM,
    messages: [{ role: "user", content: `Analise criticamente os riscos de segurança desta ação:\n${actionDesc}` }],
    audit: mb.audit,
  }).catch((e) => `Erro no Auditor: ${e}`);

  // 3. Recomendação do Supervisor
  const debateContext = `Argumento do Otimizador:\n${optimizerArg}\n\nArgumento do Auditor:\n${auditorArg}`;
  const recommendation = await think({
    actor: "debate.supervisor",
    model: mb.brain.work,
    system: SUPERVISOR_SYSTEM,
    messages: [{ role: "user", content: `Com base no debate abaixo, dê uma recomendação final sobre a ação:\n${actionDesc}\n\n${debateContext}` }],
    audit: mb.audit,
  }).catch((e) => `Erro no Supervisor: ${e}`);

  const formattedText = `⚖️ *Parecer Técnico do Debate Interno* ⚖️
🤖 *Otimizador DevOps*: "${optimizerArg.trim()}"
🛡️ *Auditor SecOps*: "${auditorArg.trim()}"
💡 *Supervisor*: "${recommendation.trim()}"`;

  return {
    optimizerArg,
    auditorArg,
    recommendation,
    formattedText,
  };
}
