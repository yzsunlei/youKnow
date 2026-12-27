import { describe, expect, it } from 'vitest';
import { defineTool, PluginRegistry, ToolGuard } from '../electron/src/bridge/pluginRegistry.js';
import { ApprovalBridge, isAllowed } from '../electron/src/bridge/approvalBridge.js';

const tool = defineTool<{ text: string }, string>({
  id: 'quiz-gen',
  schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  pre: (_ctx, params) => (params.text.length > 0 ? params : null),
  execute: (_ctx, params) => `generated:${params.text}`,
  postExecute: (_ctx, result) => result.toUpperCase(),
});

describe('插件注册与三段 waterfall', () => {
  it('只装已审查插件，重复注册被拒绝', () => {
    const registry = new PluginRegistry();
    expect(() => registry.register(tool, { reviewed: false })).toThrow('未经审查');
    registry.register(tool, { reviewed: true });
    expect(registry.ids()).toEqual(['quiz-gen']);
    expect(registry.reviewed()).toEqual(['quiz-gen']);
    expect(() => registry.register(tool, { reviewed: true })).toThrow('重复注册');
  });

  it('pre → execute → post-execute 顺序执行', async () => {
    const registry = new PluginRegistry();
    registry.register(tool, { reviewed: true });
    const r = await registry.runWaterfall('quiz-gen', { workspaceId: 'w1' }, { text: 'hi' });
    expect(r.steps).toEqual(['pre', 'execute', 'post-execute']);
    expect(r.result).toBe('GENERATED:HI');
    expect(r.denied).toBe(false);
  });

  it('pre 阶段可拒绝；guard 单调拒绝；never 策略在分发之前强制', async () => {
    const guard = new ToolGuard();
    const registry = new PluginRegistry(guard);
    registry.register(tool, { reviewed: true });
    expect((await registry.runWaterfall('quiz-gen', {}, { text: '' })).denied).toBe(true);
    guard.deny('quiz-gen', '危险操作');
    const denied = await registry.runWaterfall('quiz-gen', {}, { text: 'hi' });
    expect(denied.steps).toEqual(['guard-deny']);
    expect(denied.reason).toBe('危险操作');
    expect(guard.isDenied('quiz-gen')).toBe(true);
    expect((await registry.runWaterfall('quiz-gen', {}, { text: 'hi' }, 'never')).steps).toEqual(['guard-deny']);
  });

  it('defineTool 校验 id 命名', () => {
    expect(() => defineTool({ ...tool, id: 'Bad_ID' })).toThrow();
  });
});

describe('审批四值 fail closed', () => {
  it('仅 allowed-once 放行', () => {
    expect(isAllowed('allowed-once')).toBe(true);
    for (const outcome of ['rejected', 'cancelled', 'unavailable'] as const) {
      expect(isAllowed(outcome)).toBe(false);
    }
  });

  it('asked / decided 成对入日志，审计事件不进模型 transcript', () => {
    const bridge = new ApprovalBridge();
    bridge.ask({ requestId: 'r1', callId: 'c1', toolId: 'quiz-gen', reason: '写入工作区' });
    expect(bridge.decide('r1', 'rejected').allowed).toBe(false);
    expect(bridge.pairs()).toBe(1);
    expect(bridge.auditTrail.map((e) => e.event)).toEqual(['approval:asked', 'approval:decided']);
    expect(bridge.transcriptEvents()).toEqual([]);
    bridge.ask({ requestId: 'r2', callId: 'c2', toolId: 'quiz-gen', reason: '重试' });
    expect(bridge.decide('r2', 'allowed-once').allowed).toBe(true);
  });
});
