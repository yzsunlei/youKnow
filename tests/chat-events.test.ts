import { describe, expect, it } from 'vitest';
import { AppError } from '../electron/src/server/errors.js';
import {
  SessionLog, deriveMessages, deriveSteps, deriveToolCards, detectCompactionLock,
  forkPrefix, readJsonl, replayView, serializeJsonl, validateEvent,
} from '../electron/src/chat/sessionEvents.js';

function log(id = 's1'): SessionLog {
  let t = 1700000000000;
  return new SessionLog(id, () => ++t);
}

describe('会话事件溯源（日志即真源）', () => {
  it('只追加 SessionEvent；模型可见历史恒由日志派生', () => {
    const l = log();
    l.append('user-message', { text: '什么是事件溯源？' });
    l.append('assistant-message', { text: '日志是真源。' });
    expect(l.events.map((e) => e.seq)).toEqual([1, 2]);
    expect(deriveMessages(l.events).map((m) => [m.role, m.text])).toEqual([
      ['user', '什么是事件溯源？'], ['assistant', '日志是真源。'],
    ]);
    expect(l.messages()).toEqual(deriveMessages(l.events));
  });

  it('压缩只加事件不删原始历史；surface replace 遮蔽跨度', () => {
    const l = log();
    l.append('user-message', { text: 'A' });
    l.append('assistant-message', { text: 'B' });
    l.append('compaction/start', {});
    const summary = l.append('compaction-summary', { text: 'A/B 摘要' }, { op: 'replace', startSeq: 1, endSeq: 2 });
    l.append('compaction/end', {});
    expect(l.events).toHaveLength(5);
    expect(l.events[0]?.payload.text).toBe('A'); // 原始一条没删
    expect(deriveMessages(l.events).map((m) => m.text)).toEqual(['A/B 摘要']);
    expect(summary.surface).toEqual({ op: 'replace', startSeq: 1, endSeq: 2 });
  });

  it('有 start 无 end 的压缩遗留锁可检测，且不声称压缩已完成', () => {
    const l = log();
    l.append('user-message', { text: 'A' });
    l.append('compaction/start', {});
    l.append('compaction-summary', { text: '未完成摘要' }, { op: 'replace', startSeq: 1, endSeq: 1 });
    expect(detectCompactionLock(l.events)).toEqual({ stuck: true, atSeq: 2 });
    expect(deriveMessages(l.events).map((m) => m.text)).toEqual(['A', '未完成摘要']);
  });

  it('工具卡片由原始 call/result 事件配对推导', () => {
    const l = log();
    l.append('tool-call', { callId: 'c1', name: 'search', args: { q: 'x' } });
    l.append('tool-result', { callId: 'c1', result: 'ok' });
    l.append('tool-call', { callId: 'c2', name: 'read', args: {} });
    const cards = deriveToolCards(l.events);
    expect(cards.map((c) => [c.callId, c.status])).toEqual([['c1', 'done'], ['c2', 'pending']]);
    expect(cards[0]?.result).toBe('ok');
    expect(l.toolCards()).toEqual(cards);
  });

  it('JSONL 只丢弃物理尾部撕裂行；中间损坏 / 未知类型 / seq 断裂一律拒绝', () => {
    const l = log();
    l.append('user-message', { text: 'A' });
    l.append('assistant-message', { text: 'B' });
    const text = l.text();
    const torn = text + '{"seq":3,"sessionId":"s1","type":"assistant';
    const r = readJsonl(torn);
    expect(r.tornTail).toBe(true);
    expect(r.events).toHaveLength(2);

    expect(() => readJsonl('{"broken"\n' + text)).toThrow(AppError);
    const unknown = JSON.stringify({ seq: 1, sessionId: 's1', type: 'old-v0-message', ts: 1, payload: {} });
    expect(() => readJsonl(unknown + '\n')).toThrow(/未知事件类型/);
    expect(() => readJsonl(serializeJsonl([
      { ...l.events[0]! }, { ...l.events[1]!, seq: 7 },
    ]))).toThrow(/seq 不连续/);
    expect(() => validateEvent({ seq: 1, sessionId: 's1', type: 'user-message', ts: 1 })).toThrow(AppError);
  });

  it('fork 复制事件前缀，SessionHeader 记录继承数，seq 连续重排', () => {
    const l = log();
    l.append('user-message', { text: 'A' });
    l.append('assistant-message', { text: 'B' });
    l.append('tool-call', { callId: 'c1', name: 'x', args: {} });
    const { events, inheritedEventCount } = forkPrefix(l.events, 2, 's2');
    expect(inheritedEventCount).toBe(2);
    expect(events.map((e) => [e.seq, e.sessionId])).toEqual([[1, 's2'], [2, 's2']]);
    expect(deriveMessages(events)).toHaveLength(2);
    expect(forkPrefix(l.events, undefined, 's2').events).toHaveLength(3); // 不指定 seq 时复制全部
    expect(() => forkPrefix(l.events, 9, 's2')).toThrow(AppError); // 超出范围拒绝
  });

  it('chat:replay 返回事件派生视图，fromSeq / toSeq 可裁剪', () => {
    const l = log();
    l.append('user-message', { text: 'A' });
    l.append('assistant-message', { text: 'B' });
    l.append('turn/end', {});
    const view = replayView(l.events, 2, 3);
    expect(view.eventCount).toBe(2);
    expect(view.messages.map((m) => m.text)).toEqual(['B']);
    expect(view.steps.length).toBe(2);
    expect(deriveSteps(l.events)).toHaveLength(3);
    expect(() => replayView(l.events, 3, 1)).toThrow(AppError);
  });
});
