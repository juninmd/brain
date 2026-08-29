import { generateText, stepCountIs, tool as createAiTool, type ToolSet } from "ai";
import type { Megabrain } from "../context.ts";
import type { AdkAgentConfig, AdkEvent, AdkSession, AdkToolContext } from "./types.ts";
import { AdkSessionStore } from "./session.ts";

export interface RunnerOpts {
  mb: Megabrain;
  agent: AdkAgentConfig;
  sessionStore?: AdkSessionStore;
}

export class AdkRunner {
  private sessionStore: AdkSessionStore;

  constructor(private readonly opts: RunnerOpts) {
    this.sessionStore = opts.sessionStore ?? new AdkSessionStore();
  }

  /**
   * Executa um turno multi-step completo do agente Google ADK.
   */
  async runTurn(
    sessionId: string,
    userInput: string,
    actor = "adk-runner",
  ): Promise<{ response: string; events: AdkEvent[] }> {
    const { mb, agent } = this.opts;
    mb.kill.assertAlive();

    const session = this.sessionStore.getOrCreateSession(sessionId, actor);
    const events: AdkEvent[] = [{ type: "user_input", message: userInput }];

    // Atualiza o histórico da sessão
    this.sessionStore.appendMessage(sessionId, {
      role: "user",
      parts: [{ text: userInput }],
    });

    const toolContext: AdkToolContext = {
      mb,
      sessionId,
      userId: actor,
      actor,
    };

    // Constrói o ToolSet do AI SDK a partir das ferramentas ADK
    const aiTools: ToolSet = {};
    for (const t of agent.tools ?? []) {
      aiTools[t.name] = createAiTool({
        description: t.description,
        inputSchema: t.parameters,
        execute: async (args: any) => {
          events.push({ type: "tool_call", toolName: t.name, args });
          mb.audit.append({
            type: "TOOL_CALL",
            actor,
            payload: { adkAgent: agent.name, tool: t.name, args },
          });
          try {
            const res = await t.execute(args, toolContext);
            events.push({ type: "tool_result", toolName: t.name, result: res });
            return res;
          } catch (err) {
            const errStr = String(err);
            events.push({ type: "error", error: `Erro na tool ${t.name}: ${errStr}` });
            return { error: errStr };
          }
        },
      });
    }

    const messages = session.history.map((h) => {
      const textParts = h.parts
        .filter((p): p is { text: string } => "text" in p)
        .map((p) => p.text)
        .join("\n");
      return {
        role: h.role === "model" ? ("assistant" as const) : ("user" as const),
        content: textParts || "(tool execution)",
      };
    });

    const maxSteps = agent.maxSteps ?? 5;

    const result = await generateText({
      model: mb.brain.work,
      system: agent.instruction,
      messages,
      tools: Object.keys(aiTools).length > 0 ? aiTools : undefined,
      stopWhen: stepCountIs(maxSteps),
    });

    const finalText = result.text.trim();
    events.push({ type: "final_response", text: finalText });

    // Salva a resposta do modelo no histórico
    this.sessionStore.appendMessage(sessionId, {
      role: "model",
      parts: [{ text: finalText }],
    });

    mb.audit.append({
      type: "ACTION",
      actor,
      payload: {
        kind: "adk-turn-complete",
        agent: agent.name,
        sessionId,
        steps: result.steps?.length ?? 1,
      },
    });

    return { response: finalText, events };
  }
}
