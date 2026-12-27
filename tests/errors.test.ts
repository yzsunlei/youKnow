import { describe, expect, it } from 'vitest';
import { AppError, ERROR_CODES, assertCode, fail, ok, toResponse } from '../electron/src/server/errors.js';

describe('统一响应与错误码', () => {
  it('成功响应恒为 errCode:0 / errMsg 空串', () => {
    expect(ok({ id: 1 })).toEqual({ errCode: 0, errMsg: '', data: { id: 1 } });
  });

  it('失败响应使用清单内错误码且 data 为 null', () => {
    const r = fail('DSH_VERSION_MISMATCH');
    expect(r.errCode).toBe('DSH_VERSION_MISMATCH');
    expect(r.data).toBeNull();
    expect(r.errMsg).not.toContain('sk-');
  });

  it('6 个基础错误码均在清单中且大写下划线命名', () => {
    for (const code of [
      'SESSION_LOG_MISSING', 'SESSION_LOG_CONFLICT', 'APPROVAL_UNAVAILABLE',
      'SANDBOX_PARTIAL_UNSAFE', 'DSH_VERSION_MISMATCH', 'BORROW_REGISTER_MISSING',
    ]) {
      expect(ERROR_CODES).toContain(code);
      expect(code).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
  });

  it('业务异常转为对应错误码，未知异常不泄露堆栈', async () => {
    expect(await toResponse(() => { throw new AppError('APPROVAL_REJECTED'); })).toEqual({
      errCode: 'APPROVAL_REJECTED',
      errMsg: '该操作未获批准，已拒绝执行',
      data: null,
    });
    const unknown = await toResponse(() => { throw new Error('C:\\secret\\path sk-abcdefgh123456'); });
    expect(unknown.errCode).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(unknown)).not.toContain('sk-');
    expect(JSON.stringify(unknown)).not.toContain('secret');
  });

  it('异步 handler 正常返回数据', async () => {
    expect(await toResponse(async () => 'done')).toEqual({ errCode: 0, errMsg: '', data: 'done' });
  });

  it('拒绝清单外错误码', () => {
    expect(() => assertCode('SOME_RANDOM_ERROR')).toThrow(AppError);
    expect(() => assertCode('NOT_ENABLED')).not.toThrow();
  });
});
