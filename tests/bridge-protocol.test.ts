import { describe, expect, it } from 'vitest';
import { HarnessDriver, JsonRpcRouter, RPC_HANDLER_FAILED, RPC_METHOD_NOT_FOUND, classifyFrame, encodeFrame, parseFrame } from '../electron/src/bridge/harnessDriver.js';

describe('SDK stdio JSON-RPC 通道', () => {
  it('分帧：每行一条 JSON-RPC 2.0 消息', () => {
    const frame = encodeFrame({ id: 1, method: 'session/prompt', params: { text: 'hi' } });
    expect(frame.endsWith('\n')).toBe(true);
    expect(parseFrame(frame)).toMatchObject({ jsonrpc: '2.0', id: 1, method: 'session/prompt' });
  });

  it('分类：id+method 请求 / 只有 id 响应 / 只有 method 通知', () => {
    expect(classifyFrame({ id: 1, method: 'x' })).toBe('request');
    expect(classifyFrame({ id: 1, result: 2 })).toBe('response');
    expect(classifyFrame({ method: 'session.event' })).toBe('notification');
    expect(classifyFrame({})).toBe('invalid');
  });

  it('格式错误行被忽略，不中断协议', () => {
    expect(parseFrame('not json at all')).toBeNull();
    expect(parseFrame('[1,2,3]')).toBeNull();
    const router = new JsonRpcRouter();
    return expect(router.handle('garbage')).resolves.toBeNull();
  });

  it('无处理器 -32601、处理器失败 -32603', async () => {
    const router = new JsonRpcRouter();
    router.register('boom', () => { throw new Error('C:\\secret sk-abcdefgh123456'); });
    expect(parseFrame((await router.handle(encodeFrame({ id: 'a', method: 'missing' }))) ?? '')?.error)
      .toEqual({ code: RPC_METHOD_NOT_FOUND, message: 'Method not found' });
    const failed = parseFrame((await router.handle(encodeFrame({ id: 'b', method: 'boom' }))) ?? '');
    expect(failed?.error?.code).toBe(RPC_HANDLER_FAILED);
    expect(JSON.stringify(failed)).not.toContain('sk-');
    expect(await router.handle(encodeFrame({ method: 'session.event', params: { type: 'text-delta' } }))).toBeNull();
  });

  it('stdout 只含 JSON-RPC 帧，诊断一律 stderr', async () => {
    const driver = new HarnessDriver({ profile: 'sdk', root: process.cwd() });
    await driver.start();
    await driver.send('session/prompt', { text: 'hi' });
    driver.notify('session.event', { type: 'text-delta' });
    driver.diagnose('插件日志：C:\\Users\\Administrator\\secret.txt');
    for (const frame of driver.stdoutFrames) {
      expect(frame.endsWith('\n')).toBe(true);
      expect(parseFrame(frame)?.jsonrpc).toBe('2.0');
    }
    expect(driver.stdoutFrames.join('')).not.toContain('插件日志');
    expect(driver.stderrLines.join('')).toContain('插件日志');
    expect(parseFrame(driver.stdoutFrames[0] ?? '')?.method).toBe('initialize');
    expect(parseFrame(driver.stdoutFrames[0] ?? '')?.params).toMatchObject({
      dshVersion: '0.2.2-rc.5', capabilities: { approvalRequests: true, userQuestions: true },
    });
  });

  it('关闭阶梯 close() → shutdown → stdin EOF → SIGTERM → SIGKILL 且幂等', async () => {
    let alive = true;
    const driver = new HarnessDriver({
      profile: 'headless',
      processHandle: {
        alive: () => alive,
        sendFrame: () => {},
        endStdin: () => {},
        signal: (sig) => { if (sig === 'SIGKILL') alive = false; },
      },
    });
    await driver.close();
    expect(driver.closeSteps).toEqual(['close()', 'shutdown', 'stdin-EOF', 'SIGTERM', 'SIGKILL']);
    const frames = driver.stdoutFrames.length;
    await driver.close();
    expect(driver.closeSteps).toHaveLength(5);
    expect(driver.stdoutFrames).toHaveLength(frames);
    expect(driver.isClosed).toBe(true);
  });
});
