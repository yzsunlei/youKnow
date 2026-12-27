/** 手工备份业务库：与迁移自动备份同目录同命名口径。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const workspace = process.env.YOUKNOW_WORKSPACE ?? path.join(root, 'workspace');
const dbPath = path.join(workspace, 'youknow.db');
if (!fs.existsSync(dbPath)) {
  console.error('业务库不存在，无需备份');
  process.exit(1);
}
const backupDir = path.join(workspace, 'backup');
fs.mkdirSync(backupDir, { recursive: true });
const target = path.join(backupDir, `youknow-manual-${Date.now()}.sqlite`);
fs.copyFileSync(dbPath, target);
console.log(`备份完成：${target}`);
