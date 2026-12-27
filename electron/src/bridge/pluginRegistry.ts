import { AppError } from '../server/errors.js';

export interface ToolSchema {
  type: 'object';
  properties: Record<string, { type: string; description?: string }>;
  required?: string[];
}

export interface ToolDefinition<P = unknown, R = unknown> {
  id: string;
  schema: ToolSchema;
  pre(ctx: ToolContext, params: P): Promise<P | null> | P | null;
  execute(ctx: ToolContext, params: P): Promise<R> | R;
  postExecute(ctx: ToolContext, result: R): Promise<R> | R;
}

export interface ToolContext {
  workspaceId?: string;
  [key: string]: unknown;
}

export function defineTool<P, R>(def: ToolDefinition<P, R>): ToolDefinition<P, R> {
  if (!/^[a-z][a-z0-9-]*$/.test(def.id)) throw new AppError('INVALID_ARGUMENT', `工具 id 不规范：${def.id}`);
  return def;
}

/** guard 硬规则：单调拒绝，一旦拒绝不可恢复。 */
export class ToolGuard {
  private readonly denied = new Map<string, string>();

  deny(toolId: string, reason: string): void {
    if (!this.denied.has(toolId)) this.denied.set(toolId, reason);
  }

  isDenied(toolId: string): boolean {
    return this.denied.has(toolId);
  }

  reason(toolId: string): string | undefined {
    return this.denied.get(toolId);
  }

  deniedIds(): string[] {
    return [...this.denied.keys()];
  }
}

export interface WaterfallResult<R> {
  steps: string[];
  result: R | null;
  denied: boolean;
  reason?: string;
}

/** 只装已审查插件；ctx.tools 三段 waterfall；never 策略在分发之前强制。 */
export class PluginRegistry {
  private readonly tools = new Map<string, ToolDefinition<unknown, unknown>>();
  private readonly reviewedIds: string[] = [];

  constructor(private readonly guard = new ToolGuard()) {}

  register<R>(tool: ToolDefinition<unknown, R>, options: { reviewed: boolean; reviewedBy?: string }): void {
    if (!options.reviewed) throw new AppError('INVALID_ARGUMENT', `插件未经审查不得挂载：${tool.id}`);
    if (this.tools.has(tool.id)) throw new AppError('INVALID_ARGUMENT', `插件重复注册：${tool.id}`);
    this.tools.set(tool.id, tool as ToolDefinition<unknown, unknown>);
    this.reviewedIds.push(tool.id);
  }

  ids(): string[] {
    return [...this.tools.keys()];
  }

  reviewed(): string[] {
    return [...this.reviewedIds];
  }

  get guardRef(): ToolGuard {
    return this.guard;
  }

  async runWaterfall(
    toolId: string,
    ctx: ToolContext,
    params: unknown,
    policy: 'ask' | 'never' = 'ask',
  ): Promise<WaterfallResult<unknown>> {
    const steps: string[] = [];
    if (policy === 'never' || this.guard.isDenied(toolId)) {
      steps.push('guard-deny');
      return { steps, result: null, denied: true, reason: this.guard.reason(toolId) ?? '审批策略为 never' };
    }
    const tool = this.tools.get(toolId);
    if (!tool) throw new AppError('INVALID_ARGUMENT', `工具未登记：${toolId}`);
    steps.push('pre');
    const prepared = await tool.pre(ctx, params);
    if (prepared === null) return { steps, result: null, denied: true, reason: 'pre 阶段拒绝' };
    steps.push('execute');
    const executed = await tool.execute(ctx, prepared);
    steps.push('post-execute');
    const result = await tool.postExecute(ctx, executed);
    return { steps, result, denied: false };
  }
}
