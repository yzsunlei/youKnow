/** 从备份恢复业务库：恢复前先给当前库做一次保护性备份。 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const workspace = process.env.YOUKNOW_WORKSPACE ?? path.join(root, 'workspace');
const source = process.argv[2];
if (!source || !fs.existsSync(source)) {
  console.error('用法：node scripts/restore.mjs <备份文件路径>');
  process.exit(1);
}
const dbPath = path.join(workspace, 'youknow.db');
const backupDir = path.join(workspace, 'backup');
fs.mkdirSync(backupDir, { recursive: true });
if (fs.existsSync(dbPath)) {
  fs.copyFileSync(dbPath, path.join(backupDir, `youknow-prerestore-${Date.now()}.sqlite`));
}
fs.copyFileSync(source, dbPath);
console.log(`已恢复：${source} → ${dbPath}`);
