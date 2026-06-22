import type { Config } from "./config.ts";
import type { AuditLog } from "./audit/log.ts";
import type { Gate } from "./gates/hitl.ts";
import type { KillSwitch } from "./killswitch.ts";
import type { Brain, TokenBudget } from "./llm.ts";
import type { MemoryStore } from "./memory/store.ts";
import type { GoalStore } from "./goals/store.ts";

/** Estado compartilhado que todo agente/tool recebe. */
export interface Megabrain {
  cfg: Config;
  brain: Brain;
  audit: AuditLog;
  gate: Gate;
  kill: KillSwitch;
  memory: MemoryStore;
  goals?: GoalStore;
  budget?: TokenBudget;
}
