import type { AuditLog } from "../audit/log.ts";
import type { KillSwitch } from "../killswitch.ts";
import type { Telegram } from "../telegram.ts";
import type { Brain } from "../llm.ts";
import { runDebate } from "../agents/debate.ts";
import { classify, isSafeAdaptive, type ActionRequest, type Risk } from "./policy.ts";

export type Decision = "approve" | "deny" | "timeout";

/**
 * Fonte da decisao humana. Producao = Telegram; testes = stub.
 * Resolve com a decisao para um requestId especifico.
 */
export interface DecisionSource {
  /** Envia o card de aprovacao. risk permite reforcar o card p/ acoes criticas. */
  prompt(requestId: string, req: ActionRequest, risk?: Risk): Promise<void>;
  /** Aguarda a decisao humana para requestId, respeitando timeoutMs. */
  await(requestId: string, timeoutMs: number): Promise<Decision>;
}

export interface GateDeps {
  audit: AuditLog;
  kill: KillSwitch;
  source: DecisionSource;
  timeoutMs: number;
  brain?: Brain;
  telegram?: Telegram;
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
  public autonomyLevel: "strict" | "adaptive" = "strict";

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

    // Adaptive nao e permissao global: somente o planejador deterministico de
    // self-healing pode autoaprovar a acao limitada pela policy.
    if (this.autonomyLevel === "adaptive" && actor === "self-healing" && isSafeAdaptive(req)) {
      this.deps.audit.append({ type: "GATE_DECISION", actor, payload: { kind: req.kind, risk, decision: "adaptive-auto-approve", reason: "autonomia adaptativa ativada" } });
      if (this.deps.telegram) {
        void this.deps.telegram.send(`🤖 *Autonomia Megabrain* (Ação executada sem HITL)\nComando: ${req.summary}`);
      }
      return true;
    }

    // irreversivel | critico -> gate humano
    const id = nextId();
    this.deps.audit.append({ type: "GATE_REQUEST", actor, payload: { id, kind: req.kind, risk, summary: req.summary, detail: req.detail } });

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

    await this.deps.source.prompt(id, finalReq, risk);
    const decision = await this.deps.source.await(id, this.deps.timeoutMs);
    this.deps.audit.append({ type: "GATE_DECISION", actor, payload: { id, kind: req.kind, risk, decision } });
    return decision === "approve";
  }
}

/**
 * DecisionSource via Telegram. NAO faz polling: o TelegramHub e o dono unico do
 * loop getUpdates e chama handleCallback() quando o humano clica em Aprovar/Negar.
 */
interface PendingGate {
  resolve?: (d: Decision) => void;
  kind: string;
  summary: string;
  risk: Risk;
  since: number;
}

export class TelegramDecisionSource implements DecisionSource {
  private pending = new Map<string, PendingGate>();
  private proposedCmds = new Map<string, string>();

  constructor(private readonly tg: Telegram) {}

  registerProposal(id: string, cmd: string): void {
    this.proposedCmds.set(id, cmd);
  }

  getProposal(id: string): string | undefined {
    return this.proposedCmds.get(id);
  }

  async prompt(requestId: string, req: ActionRequest, risk: Risk = "irreversible"): Promise<void> {
    // Registra a metadata cedo: o card vai antes do await(), e /approvals ja deve ve-la.
    this.pending.set(requestId, { kind: req.kind, summary: req.summary, risk, since: Date.now() });
    const detail = req.detail ? `\n\`\`\`\n${req.detail}\n\`\`\`` : "";
    const header =
      risk === "critical"
        ? `⚠️ *AÇÃO CRÍTICA — aprovacao necessaria* (${req.kind})\n🚨 Pode causar perda de estado ou disrupcao ampla. Revise com atencao.`
        : `🔐 *Aprovacao necessaria* (${req.kind})`;
    try {
      await this.tg.send(`${header}\n${req.summary}${detail}`, [
        { label: risk === "critical" ? "⚠️ Aprovar CRÍTICO" : "✅ Aprovar", data: `approve:${requestId}` },
        { label: "⛔ Negar", data: `deny:${requestId}` },
      ]);
    } catch (e) {
      // Sem card ninguem pode decidir: nao deixar um pendente fantasma em /approvals.
      this.pending.delete(requestId);
      throw e;
    }
  }

  await(requestId: string, timeoutMs: number): Promise<Decision> {
    return new Promise<Decision>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve("timeout");
      }, timeoutMs);
      const meta = this.pending.get(requestId) ?? { kind: "?", summary: "", risk: "irreversible" as Risk, since: Date.now() };
      this.pending.set(requestId, {
        ...meta,
        resolve: (d) => {
          clearTimeout(timer);
          this.pending.delete(requestId);
          resolve(d);
        },
      });
    });
  }

  /** Chamado pelo TelegramHub ao receber um callback de botao. */
  handleCallback(action: string, id: string): void {
    if (action === "approve" || action === "deny") this.pending.get(id)?.resolve?.(action);
  }

  /** Aprovacoes aguardando decisao humana (p/ comando /approvals). */
  listPending(): Array<{ id: string; kind: string; summary: string; risk: Risk; waitingMs: number }> {
    const now = Date.now();
    return [...this.pending.entries()].map(([id, p]) => ({
      id,
      kind: p.kind,
      summary: p.summary,
      risk: p.risk,
      waitingMs: now - p.since,
    }));
  }
}
