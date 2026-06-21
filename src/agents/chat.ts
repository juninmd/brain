import type { Megabrain } from "../context.ts";
import { think } from "../llm.ts";
import { IDENTITY } from "./persona.ts";

const CHAT_SYSTEM = `${IDENTITY}

Papel: CHAT. Voce conversa diretamente com o seu dono pelo Telegram (texto ou voz transcrita).
Seja util, direto e em pt-BR. Use a memoria relevante quando fizer sentido.
Se ele pedir uma acao irreversivel (criar repo, mexer no cluster), explique que isso passa por
aprovacao via gate — nunca finja ter feito.`;

/**
 * Responde uma mensagem do dono. Consulta memoria, gera resposta, grava o
 * dialogo como fato de longo prazo. Tudo auditado.
 */
export async function chat(mb: Megabrain, message: string): Promise<string> {
  mb.kill.assertAlive();
  const hits = await mb.memory.recall(message, 4).catch(() => []);
  const context = hits.length ? `\n\nMemoria relevante:\n${hits.map((h) => `- ${h.text}`).join("\n")}` : "";
  const reply = await think({
    actor: "chat",
    model: mb.brain.work,
    system: CHAT_SYSTEM,
    messages: [{ role: "user", content: `${message}${context}` }],
    audit: mb.audit,
  });
  mb.audit.append({ type: "ACTION", actor: "chat", payload: { kind: "chat", inLen: message.length } });
  await mb.memory.remember("fact", `Dono disse: "${message}" | Resposta: "${reply}"`, "chat").catch(() => "");
  return reply;
}
