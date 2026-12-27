import { describe, expect, it } from 'vitest';
import { DSH_RUNTIME_ENV, checkEnv, readConfig } from '../electron/src/server/config.js';

describe('环境变量前缀纪律', () => {
  it('允许 YOUKNOW_* 与 DSH_* 运行时白名单', () => {
    expect(checkEnv({ YOUKNOW_WORKSPACE: 'D:\\ws', DSH_TELEMETRY_DISABLED: '1', DSH_HOME: 'D:\\dsh', PATH: 'x' }).ok).toBe(true);
    expect(DSH_RUNTIME_ENV).toContain('DSH_TELEMETRY_DISABLED');
  });

  it('拒绝以其它前缀承载业务配置', () => {
    const r = checkEnv({ DEEPSEEK_API_KEY: 'sk-abcdefgh123456', YOUKNOW_MODEL_PROVIDER: 'x' });
    expect(r.ok).toBe(false);
    expect(r.violations).toContain('DEEPSEEK_API_KEY');
  });

  it('拒绝不在白名单内的 DSH_* 业务变量', () => {
    const r = checkEnv({ DSH_MODEL_KEY: 'sk-abcdefgh123456' });
    expect(r.ok).toBe(false);
    expect(r.violations).toContain('DSH_MODEL_KEY');
  });

  it('readConfig 只从 YOUKNOW_* 取业务目录，遥测状态取自 DSH_*', () => {
    const c = readConfig({ YOUKNOW_WORKSPACE: 'D:\\my-ws', DSH_TELEMETRY_DISABLED: '1' }, 'D:\\root');
    expect(c.dbPath).toContain('youknow.db');
    expect(c.migrationsDir).toContain('migrations');
    expect(c.telemetryDisabled).toBe(true);
    expect(c.workspaceDir).toBe('D:\\my-ws');
  });
});
