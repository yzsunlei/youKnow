/** 服务实例登记表：避免全局散落变量，主进程入口只做装配。 */
export class ServiceRegistry {
  private readonly services = new Map<string, unknown>();

  register<T>(name: string, instance: T): T {
    if (this.services.has(name)) throw new Error(`服务重复注册：${name}`);
    this.services.set(name, instance);
    return instance;
  }

  get<T>(name: string): T {
    if (!this.services.has(name)) throw new Error(`服务未注册：${name}`);
    return this.services.get(name) as T;
  }

  has(name: string): boolean {
    return this.services.has(name);
  }

  names(): string[] {
    return [...this.services.keys()];
  }
}

/** 固定装配顺序，不得调整；入口不写业务逻辑。 */
export const ASSEMBLY_PHASES = ['config', 'db', 'services', 'ipc', 'window'] as const;
export type AssemblyPhase = (typeof ASSEMBLY_PHASES)[number];

export interface AssemblyResult {
  phases: AssemblyPhase[];
  registry: ServiceRegistry;
}

export async function assemble(
  steps: Record<AssemblyPhase, (registry: ServiceRegistry) => void | Promise<void>>,
): Promise<AssemblyResult> {
  const registry = new ServiceRegistry();
  const done: AssemblyPhase[] = [];
  for (const phase of ASSEMBLY_PHASES) {
    const step = steps[phase];
    if (!step) throw new Error(`缺少装配步骤：${phase}`);
    await step(registry);
    done.push(phase);
  }
  return { phases: done, registry };
}
