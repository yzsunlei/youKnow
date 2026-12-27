import { describe, expect, it } from 'vitest';
import { ASSEMBLY_PHASES, ServiceRegistry, assemble } from '../electron/src/server/serviceAssembly.js';

describe('主进程装配', () => {
  it('固定顺序：配置 → 业务库与迁移 → 服务注册 → IPC 域注册 → 窗口', () => {
    expect(ASSEMBLY_PHASES).toEqual(['config', 'db', 'services', 'ipc', 'window']);
  });

  it('按序执行并共享登记表', async () => {
    const calls: string[] = [];
    const steps = Object.fromEntries(ASSEMBLY_PHASES.map((p) => [p, (r: ServiceRegistry) => {
      calls.push(p);
      r.register(`svc-${p}`, { phase: p });
    }])) as Parameters<typeof assemble>[0];
    const { phases, registry } = await assemble(steps);
    expect(phases).toEqual([...ASSEMBLY_PHASES]);
    expect(registry.names()).toHaveLength(5);
    expect(registry.get('svc-config')).toEqual({ phase: 'config' });
  });

  it('服务重复注册被拒绝，避免全局散落变量', () => {
    const r = new ServiceRegistry();
    r.register('db', 1);
    expect(() => r.register('db', 2)).toThrow('服务重复注册');
    expect(() => r.get('missing')).toThrow('服务未注册');
  });

  it('缺少装配步骤时明确报错', async () => {
    const steps = Object.fromEntries(ASSEMBLY_PHASES.map((p) => [p, () => {}])) as unknown as Parameters<typeof assemble>[0];
    delete (steps as Record<string, unknown>).ipc;
    await expect(assemble(steps)).rejects.toThrow('缺少装配步骤：ipc');
  });
});
