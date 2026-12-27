/** 审批四值：仅 allowed-once 放行，rejected / cancelled / unavailable 一律 fail closed。 */
export type ApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable';

export interface ApprovalRequest {
  requestId: string;
  callId: string;
  toolId: string;
  reason: string;
}

export interface ApprovalEvent {
  event: 'approval:asked' | 'approval:decided';
  requestId: string;
  callId: string;
  outcome?: ApprovalOutcome;
}

export function isAllowed(outcome: ApprovalOutcome): boolean {
  return outcome === 'allowed-once';
}

export class ApprovalBridge {
  private readonly pending = new Map<string, ApprovalRequest>();
  readonly auditTrail: ApprovalEvent[] = [];

  ask(request: ApprovalRequest): ApprovalRequest {
    if (this.pending.has(request.requestId)) throw new Error(`审批请求重复：${request.requestId}`);
    this.pending.set(request.requestId, request);
    this.auditTrail.push({ event: 'approval:asked', requestId: request.requestId, callId: request.callId });
    return request;
  }

  decide(requestId: string, outcome: ApprovalOutcome): { allowed: boolean; event: ApprovalEvent } {
    const request = this.pending.get(requestId);
    if (!request) throw new Error(`审批请求不存在：${requestId}`);
    this.pending.delete(requestId);
    const event: ApprovalEvent = {
      event: 'approval:decided',
      requestId,
      callId: request.callId,
      outcome,
    };
    this.auditTrail.push(event);
    return { allowed: isAllowed(outcome), event };
  }

  /** 审计事件成对入日志，但绝不进入模型 transcript。 */
  transcriptEvents(): [] {
    return [];
  }

  pairs(): number {
    const asked = this.auditTrail.filter((e) => e.event === 'approval:asked').length;
    const decided = this.auditTrail.filter((e) => e.event === 'approval:decided').length;
    return Math.min(asked, decided);
  }
}
