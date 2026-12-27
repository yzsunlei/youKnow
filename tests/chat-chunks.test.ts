import { describe, expect, it } from 'vitest';
import { AppError } from '../electron/src/server/errors.js';
import {
  AGENT_CHUNK_TYPES, applyChunk, cardsFromEvents, createChunkState, isAgentChunk, reconcileToolCards,
} from '../electron/src/chat/chunkDispatch.js';
import { SessionLog } from '../electron/src/chat/sessionEvents.js';

function log(): SessionLog {
  let t = 1700000000000;
  return new SessionLog('s1', () => ++t);
}

describe('agent:chunk 单通道流式分发', () => {
  it('按四种类型分发累积，未知类型与错配 sessionId 拒绝', () => {
    expect(AGENT_CHUNK_TYPES).toEqual(['text-delta', 'reasoning-delta', 'tool-call-delta', 'tool-result']);
    let state = createChunkState('s1');
    state = applyChunk(state, { sessionId: 's1', type: 'text-delta', text: '你' });
    state = applyChunk(state, { sessionId: 's1', type: 'text-delta', text: '好' });
    state = applyChunk(state, { sessionId: 's1', type: 'reasoning-delta', text: '想一想' });
    state = applyChunk(state, { sessionId: 's1', type: 'tool-call-delta', callId: 'c1', name: 'search', args: { q: 'x' } });
    state = applyChunk(state, { sessionId: 's1', type: 'tool-result', callId: 'c1', result: '命中' });
    expect(state.text).toBe('你好');
    expect(state.reasoning).toBe('想一想');
    expect(state.received).toHaveLength(5);
    expect(state.cards[0]).toMatchObject({ callId: 'c1', status: 'done', result: '命中' });
    expect(() => applyChunk(state, { sessionId: 's2', type: 'text-delta', text: 'x' })).toThrow(AppError);
    expect(() => applyChunk(state, { sessionId: 's1', type: 'nope' as 'text-delta' })).toThrow(AppError);
    expect(isAgentChunk({ sessionId: 's1', type: 'text-delta' })).toBe(true);
    expect(isAgentChunk({ sessionId: 's1', type: 'bad' })).toBe(false);
  });

  it('流式草稿与日志推导卡片对齐时以日志为准', () => {
    const l = log();
    l.append('tool-call', { callId: 'c1', name: 'real-tool', args: {} });
    l.append('tool-result', { callId: 'c1', result: 'real-result' });
    let state = createChunkState('s1');
    state = applyChunk(state, { sessionId: 's1', type: 'tool-call-delta', callId: 'draft', name: 'draft-tool' });
    expect(state.cards[0]?.name).toBe('draft-tool');
    state = reconcileToolCards(state, cardsFromEvents(l.events));
    expect(state.cards.map((c) => c.name)).toEqual(['real-tool']);
    expect(state.cards[0]?.status).toBe('done');
  });

  it('展示层状态变化不产生任何 SessionEvent', () => {
    const l = log();
    l.append('user-message', { text: 'A' });
    const before = l.events.length;
    let state = createChunkState('s1');
    for (const type of AGENT_CHUNK_TYPES) {
      state = applyChunk(state, { sessionId: 's1', type, text: 'display', callId: 'c1', name: 'card' });
    }
    state = reconcileToolCards(state, []);
    expect(state.received).toHaveLength(4);
    expect(l.events).toHaveLength(before);
    expect(l.messages()).toHaveLength(1);
  });
});
