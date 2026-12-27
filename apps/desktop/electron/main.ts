/** 主进程入口：只做装配，不含业务逻辑。 */
import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { assemble } from '../../../electron/src/server/serviceAssembly.js';
import { checkEnv, readConfig } from '../../../electron/src/server/config.js';
import { createConnection } from '../../../electron/src/db/connection.js';
import { runMigrations } from '../../../electron/src/db/migrations.js';
import { createRepositories } from '../../../electron/src/db/repositories.js';
import { createLogger } from '../../../electron/src/server/logger.js';
import { attachIpc, createIpcRegistry } from './ipc/index.js';

async function main(): Promise<void> {
  await app.whenReady();
  await assemble({
    config: (registry) => {
      const envCheck = checkEnv();
      if (!envCheck.ok) throw new Error(`环境变量前缀违规：${envCheck.violations.join(', ')}`);
      const config = readConfig();
      registry.register('config', config);
      registry.register('logger', createLogger({ logDir: config.logDir }));
    },
    db: (registry) => {
      const config = registry.get<ReturnType<typeof readConfig>>('config');
      const db = registry.register('db', createConnection(config.dbPath));
      registry.register('migration', runMigrations({
        db,
        migrationsDir: config.migrationsDir,
        backupDir: config.backupDir,
        dbPath: config.dbPath,
      }));
    },
    services: (registry) => {
      const db = registry.get<ReturnType<typeof createConnection>>('db');
      registry.register('repositories', createRepositories(db));
    },
    ipc: (registry) => {
      registry.register('ipc', createIpcRegistry());
      attachIpc(registry.get<ReturnType<typeof createIpcRegistry>>('ipc'));
    },
    window: () => {
      const win = new BrowserWindow({
        width: 1280,
        height: 800,
        webPreferences: {
          preload: path.join(__dirname, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      void win.loadFile(path.join(__dirname, '..', 'index.html'));
    },
  });
}

void main();
