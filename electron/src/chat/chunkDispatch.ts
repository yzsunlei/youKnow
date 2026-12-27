/**
 * `agent:chunk` 单通道流式分发（技术文档 §10.3、规格 03 §3.3）。
 *
 * 纪律：
 * - 前端按类型分发渲染，工具卡片由原始 call/result 事件推导，不另存消息副本。
 * - 本文件只维护**展示层状态**，任何卡片样式 / 时间线 / 分组变化都不产生 SessionEvent；
 *   模型可见内容恒由 sessionEvents.deriveMessages(日志) 派生。
 */
import { AppError } from '../server/errors.js';
import { deriveToolCards, type ToolCard } from './sessionEvents.js';

export const AGENT_CHUNK_TYPES = ['text-delta', 'reasoning-delta', 'tool-call-delta', 'tool-result'] as const;
export type AgentChunkType = (typeof AGENT_CHUNK_TYPES)[number];

export interface AgentChunk {
  sessionId: string;
  type: AgentChunkType;
  text?: string;
  callId?: string;
  name?: string;
  args?: unknown;
  result?: unknown;
}

export interface ChunkState {
  sessionId: string;
  text: string;
  reasoning: string;
  /** 流式期间的卡片草稿；最终以事件推导结果为准。 */
  cards: ToolCard[];
  received: AgentChunkType[];
}

export function isAgentChunk(value: unknown): value is AgentChunk {
  if (!value || typeof value !== 'object') return false;
  const c = value as Partial<AgentChunk>;
  return typeof c.sessionId === 'string'
    && (AGENT_CHUNK_TYPES as readonly string[]).includes(c.type as string);
}

export function createChunkState(sessionId: string): ChunkState {
  return { sessionId, text: '', reasoning: '', cards: [], received: [] };
}

/** 按类型分发；未知类型拒绝而非静默吞掉（格式错误行被忽略只针对 SDK 分帧层）。 */
export function applyChunk(state: ChunkState, chunk: AgentChunk): ChunkState {
  if (chunk.sessionId !== state.sessionId) throw new AppError('INVALID_ARGUMENT', 'chunk 的 sessionId 不匹配');
  if (!isAgentChunk(chunk)) throw new AppError('INVALID_ARGUMENT', '未知 chunk 类型');
  const next: ChunkState = { ...state, received: [...state.received, chunk.type] };
  switch (chunk.type) {
    case 'text-delta':
      next.text += typeof chunk.text === 'string' ? chunk.text : '';
      break;
    case 'reasoning-delta':
      next.reasoning += typeof chunk.text === 'string' ? chunk.text : '';
      break;
    case 'tool-call-delta': {
      const callId = chunk.callId ?? '';
      if (callId && !next.cards.some((c) => c.callId === callId)) {
        next.cards = [...next.cards, {
          callId, name: chunk.name ?? 'tool', args: chunk.args ?? null,
          result: null, status: 'pending', seq: state.received.length + 1,
        }];
      }
      break;
    }
    case 'tool-result': {
      const callId = chunk.callId ?? '';
      next.cards = next.cards.map((c) => c.callId === callId
        ? { ...c, result: chunk.result ?? null, status: 'done' } : c);
      break;
    }
  }
  return next;
}

/** 流式草稿与日志推导的卡片对齐：以日志为准，不把草稿写回会话日志。 */
export function reconcileToolCards(state: ChunkState, cards: readonly ToolCard[]): ChunkState {
  return { ...state, cards: [...cards] };
}

export function cardsFromEvents(events: Parameters<typeof deriveToolCards>[0]): ToolCard[] {
  return deriveToolCards(events);
}
