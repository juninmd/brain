import { existsSync } from "node:fs";

/**
 * Kill switch global. Presenca do arquivo KILL ou flag em memoria
 * aborta toda acao. Checado ANTES de qualquer execucao.
 */
export class KillSwitch {
  private tripped = false;

  constructor(private readonly killFile: string) {}

  /** Aciona via comando (ex: /kill no Telegram). */
  trip(): void {
    this.tripped = true;
  }

  /** True se desligado por flag ou arquivo. */
  isActive(): boolean {
    return this.tripped || existsSync(this.killFile);
  }

  /** Lanca se acionado. Usar como guarda no inicio de cada acao. */
  assertAlive(): void {
    if (this.isActive()) throw new KillSwitchError();
  }
}

export class KillSwitchError extends Error {
  constructor() {
    super("kill switch ativo — acao abortada");
    this.name = "KillSwitchError";
  }
}
