/** SDK 无逐提示词取消 / 逐会话关闭方法，取消只能靠进程级收敛。 */
export const CANCEL_BOUNDARY_NOTE =
  'dsh SDK 不提供逐提示词取消或逐会话关闭；本工程取消 = 关闭运行时进程 + 业务库事务回滚 + UI 复位（见 docs/known-boundaries.md）。';

export interface CancelDeps {
  closeRuntime(): Promise<void>;
  rollback(): void;
  resetUi(): void;
  log?(message: string): void;
}

export class CancelGuard {
  private done = false;
  readonly steps: string[] = [];

  constructor(private readonly deps: CancelDeps) {}

  async cancel(): Promise<string[]> {
    if (this.done) return [...this.steps];
    this.done = true;
    await this.deps.closeRuntime();
    this.steps.push('close-runtime');
    this.deps.rollback();
    this.steps.push('rollback-transaction');
    this.deps.resetUi();
    this.steps.push('reset-ui');
    this.deps.log?.('已按 cancelGuard 收敛：关闭进程 → 事务回滚 → UI 复位');
    return [...this.steps];
  }

  get isCancelled(): boolean {
    return this.done;
  }
}
