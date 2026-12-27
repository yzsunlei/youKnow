import { runDoctor } from './doctor.js';
import type { IpcRegistry } from './ipc.js';

export function registerSystemDomain(registry: IpcRegistry): void {
  registry.register('system', 'doctor', () => runDoctor());
}
