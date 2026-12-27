import { describe, expect, it } from 'vitest';
import { PARTIAL_CONSUMERS, evaluateDangerousCall, evaluateEnforcement } from '../electron/src/compliance/threeLayerDefense.js';

const base = {
  mode: 'workspace-write' as const,
  policy: 'ask' as const,
  guardDenied: false,
  approvalOutcome: 'allowed-once' as const,
  enforcement: 'partial' as const,
  consumerId: 'session-log-sync',
};

describe('Windows partial 与三层防线', () => {
  it('消费方清单与降级规则齐备', () => {
    expect(PARTIAL_CONSUMERS.map((c) => c.id)).toEqual(['workspace-write-tools', 'external-binary', 'session-log-sync']);
    expect(PARTIAL_CONSUMERS.filter((c) => c.requiresAbsoluteGuarantee)).toHaveLength(2);
  });

  it('要求绝对保证的消费方在 partial 下返回 SANDBOX_PARTIAL_UNSAFE', () => {
    const r = evaluateEnforcement('partial', 'workspace-write-tools');
    expect(r.errCode).toBe('SANDBOX_PARTIAL_UNSAFE');
    expect(r.degrade).toContain('read-only');
    expect(evaluateEnforcement('full', 'workspace-write-tools').ok).toBe(true);
    expect(evaluateEnforcement('partial', 'session-log-sync').ok).toBe(true);
    expect(evaluateEnforcement('partial', 'unknown').errCode).toBe('SANDBOX_PARTIAL_UNSAFE');
  });

  it('never 策略与 guard 在 waterfall 分发之前强制拒绝', () => {
    const never = evaluateDangerousCall({ ...base, policy: 'never' });
    expect(never.steps).toEqual(['guard-deny']);
    expect(never.allowed).toBe(false);
    const guard = evaluateDangerousCall({ ...base, guardDenied: true, guardReason: '危险操作' });
    expect(guard.steps).toEqual(['guard-deny']);
    expect(guard.errCode).toBe('APPROVAL_REJECTED');
    expect(guard.reason).toBe('危险操作');
  });

  it('rejected / cancelled / unavailable 一律 fail closed，仅 allowed-once 放行', () => {
    for (const outcome of ['rejected', 'cancelled', 'unavailable'] as const) {
      const r = evaluateDangerousCall({ ...base, approvalOutcome: outcome });
      expect(r.allowed).toBe(false);
      expect(r.steps).toContain('fail-closed');
      expect(r.errCode).toBe(outcome === 'unavailable' ? 'APPROVAL_UNAVAILABLE' : 'APPROVAL_REJECTED');
    }
    const allowed = evaluateDangerousCall(base);
    expect(allowed.allowed).toBe(true);
    expect(allowed.steps).toEqual(['sandbox', 'approval', 'allowed-once']);
    expect(allowed.reason).toContain('不得永久提权');
  });

  it('partial 消费方要求绝对保证时先降级，不再进入审批', () => {
    const r = evaluateDangerousCall({ ...base, consumerId: 'external-binary' });
    expect(r.errCode).toBe('SANDBOX_PARTIAL_UNSAFE');
    expect(r.steps).toEqual(['sandbox', 'partial-degrade']);
    expect(r.steps).not.toContain('approval');
  });
});
