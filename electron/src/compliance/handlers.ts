import type { IpcRegistry } from '../server/ipc.js';
import { runComplianceCheck } from './check.js';

export function registerComplianceDomain(registry: IpcRegistry, root = process.cwd()): void {
  registry.register('compliance', 'check', () => runComplianceCheck(root));
}
