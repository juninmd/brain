import type { AuditLog } from "../audit/log.ts";
import type { KillSwitch } from "../killswitch.ts";
import type { Telegram } from "../telegram.ts";
import type { Brain } from "../llm.ts";
import { runDebate } from "../agents/debate.ts";
import { classify, type ActionRequest } from "./policy.ts";

export type Decision = "approve" | "deny" | "timeout";

/**
 * Fonte da decisao humana. Producao = Telegram; testes = stub.
 * Resolve com a decisao para um requestId especifico.
 */
export interface DecisionSource {
  /** Envia o card de aprovacao. */
  prompt(requestId: string, req: ActionRequest): Promise<void>;
  /** Aguarda a decisao humana para requestId, respeitando timeoutMs. */
  await(requestId: string, timeoutMs: number): Promise<Decision>;
}

export interface GateDeps {
  audit: AuditLog;
  kill: KillSwitch;
  source: DecisionSource;
  timeoutMs: number;
  brain?: Brain;
}

let counter = 0;
function nextId(): string {
  counter += 1;
  return `gate-${counter}-${process.pid}`;
}

/**
 * Porta de autonomia. Reversivel passa direto; irreversivel bloqueia ate
 * aprovacao humana; forbidden e negado sempre. Toda decisao e auditada.
 * Retorna true se a acao pode prosseguir.
 */
export class Gate {
  constructor(private readonly deps: GateDeps) {}

  async authorize(actor: string, req: ActionRequest): Promise<boolean> {
    this.deps.kill.assertAlive();
    const risk = classify(req);

    if (risk === "forbidden") {
      this.deps.audit.append({ type: "GATE_DECISION", actor, payload: { kind: req.kind, risk, decision: "deny", reason: "forbidden por policy" } });
      return false;
    }
    if (risk === "reversible") {
      this.deps.audit.append({ type: "GATE_DECISION", actor, payload: { kind: req.kind, risk, decision: "auto-approve" } });
      return true;
    }

    // irreversivel -> gate humano
    const id = nextId();
    this.deps.audit.append({ type: "GATE_REQUEST", actor, payload: { id, kind: req.kind, summary: req.summary, detail: req.detail } });
    
    let finalReq = req;
    if (this.deps.brain) {
      try {
        const fakeMb = { brain: this.deps.brain, audit: this.deps.audit } as any;
        const debate = await runDebate(fakeMb, req);
        finalReq = {
          ...req,
          detail: `${debate.formattedText}\n\n${req.detail ? `--- Detalhes Originais ---\n${req.detail}` : ""}`,
        };
      } catch (e) {
        this.deps.audit.append({ type: "ACTION", actor: "gate", payload: { kind: "debate-fail", error: String(e) } });
      }
    }

    await this.deps.source.prompt(id, finalReq);
    const decision = await this.deps.source.await(id, this.deps.timeoutMs);
    this.deps.audit.append({ type: "GATE_DECISION", actor, payload: { id, kind: req.kind, risk, decision } });
    return decision === "approve";
  }
}

/**
 * DecisionSource via Telegram. NAO faz polling: o TelegramHub e o dono unico do
 * loop getUpdates e chama handleCallback() quando o humano clica em Aprovar/Negar.
 */
export class TelegramDecisionSource implements DecisionSource {
  private pending = new Map<string, (d: Decision) => void>();

  constructor(private readonly tg: Telegram) {}

  async prompt(requestId: string, req: ActionRequest): Promise<void> {
    const detail = req.detail ? `\n\`\`\`\n${req.detail}\n\`\`\`` : "";
    await this.tg.send(`🔐 *Aprovacao necessaria* (${req.kind})\n${req.summary}${detail}`, [
      { label: "✅ Aprovar", data: `approve:${requestId}` },
      { label: "⛔ Negar", data: `deny:${requestId}` },
    ]);
  }

  await(requestId: string, timeoutMs: number): Promise<Decision> {
    return new Promise<Decision>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve("timeout");
      }, timeoutMs);
      this.pending.set(requestId, (d) => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        resolve(d);
      });
    });
  }

  /** Chamado pelo TelegramHub ao receber um callback de botao. */
  handleCallback(action: string, id: string): void {
    if (action === "approve" || action === "deny") this.pending.get(id)?.(action);
  }
}
