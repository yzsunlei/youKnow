import type { ApprovalOutcome } from '../bridge/approvalBridge.js';
import { isAllowed } from '../bridge/approvalBridge.js';
import type { ErrorCode } from '../server/errors.js';

export type SandboxMode = 'read-only' | 'workspace-write';
export type ApprovalPolicy = 'ask' | 'never';
export type Enforcement = 'full' | 'partial';

/** partial 消费方清单与降级规则，与 docs/partial-consumers.md 保持一致。 */
export interface Consumer {
  id: string;
  requiresAbsoluteGuarantee: boolean;
  degrade: string;
}

export const PARTIAL_CONSUMERS: readonly Consumer[] = [
  { id: 'workspace-write-tools', requiresAbsoluteGuarantee: true, degrade: '降级为 read-only + 审批 ask，或拒绝' },
  { id: 'external-binary', requiresAbsoluteGuarantee: true, degrade: '默认不加载，须单独许可审计与人工确认' },
  { id: 'session-log-sync', requiresAbsoluteGuarantee: false, degrade: '仅本机文件写入，不依赖沙箱绝对保证' },
];

export interface EnforcementResult {
  ok: boolean;
  errCode: 0 | ErrorCode;
  degrade?: string;
}

export function evaluateEnforcement(enforcement: Enforcement, consumerId: string): EnforcementResult {
  const consumer = PARTIAL_CONSUMERS.find((c) => c.id === consumerId);
  if (!consumer) return { ok: false, errCode: 'SANDBOX_PARTIAL_UNSAFE', degrade: '消费方未登记，拒绝' };
  if (enforcement === 'partial' && consumer.requiresAbsoluteGuarantee) {
    return { ok: false, errCode: 'SANDBOX_PARTIAL_UNSAFE', degrade: consumer.degrade };
  }
  return { ok: true, errCode: 0 };
}

export interface DefenseInput {
  mode: SandboxMode;
  policy: ApprovalPolicy;
  guardDenied: boolean;
  guardReason?: string;
  approvalOutcome: ApprovalOutcome;
  enforcement: Enforcement;
  consumerId: string;
}

export interface DefenseResult {
  allowed: boolean;
  steps: string[];
  errCode: 0 | ErrorCode;
  reason: string;
}

/**
 * 三层防线 = 沙箱(workspace-write + ask) + 审批 seam + guard 硬规则。
 * never 在 waterfall 分发之前强制；rejected / cancelled / unavailable 一律 fail closed。
 * Plan 模式不与沙箱 / 审批互相读写，不作为安全边界。
 */
export function evaluateDangerousCall(input: DefenseInput): DefenseResult {
  const steps: string[] = [];
  if (input.policy === 'never' || input.guardDenied) {
    steps.push('guard-deny');
    return {
      allowed: false, steps, errCode: input.guardDenied ? 'APPROVAL_REJECTED' : 'APPROVAL_UNAVAILABLE',
      reason: input.guardReason ?? '审批策略 never，在 waterfall 分发前强制拒绝',
    };
  }
  steps.push('sandbox');
  const enforcement = evaluateEnforcement(input.enforcement, input.consumerId);
  if (!enforcement.ok) {
    steps.push('partial-degrade');
    return { allowed: false, steps, errCode: 'SANDBOX_PARTIAL_UNSAFE', reason: enforcement.degrade ?? 'partial 按不安全处理' };
  }
  steps.push('approval');
  if (!isAllowed(input.approvalOutcome)) {
    steps.push('fail-closed');
    return {
      allowed: false, steps,
      errCode: input.approvalOutcome === 'unavailable' ? 'APPROVAL_UNAVAILABLE' : 'APPROVAL_REJECTED',
      reason: `审批结果 ${input.approvalOutcome} 一律 fail closed`,
    };
  }
  steps.push('allowed-once');
  return { allowed: true, steps, errCode: 0, reason: '一次性放行（不得永久提权）' };
}
