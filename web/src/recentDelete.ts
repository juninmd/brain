/** Confirmação de exclusão em Recentes: estado puro que só apaga a linha armada. */
export class DeleteConfirm {
  private armed: string | null = null;

  get(): string | null {
    return this.armed;
  }

  arm(id: string): void {
    this.armed = id;
  }

  cancel(id?: string): boolean {
    if (id !== undefined && this.armed !== id) return false;
    if (this.armed === null) return false;
    this.armed = null;
    return true;
  }

  take(id: string): boolean {
    if (this.armed !== id) return false;
    this.armed = null;
    return true;
  }

  is(id: string): boolean {
    return this.armed === id;
  }
}
