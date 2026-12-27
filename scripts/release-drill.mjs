/**
 * M6 本地安装 / 升级演练（不产出真实安装包）：
 * 安装时按 MIGRATIONS 顺序迁移并逐步备份 → 会话日志与 session_index 指纹 → 全量备份 / 篡改拒绝 / 恢复重查
 * → 工作区归属隔离 → 旧版库升级只补新迁移 → 坏迁移失败回滚 → 版本组合与升级五步门禁。
 * 全部为本地确定性演练，真实 Windows 安装包（artifact: not-built）的安装 / 升级仍如实标注未做。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSqliteDriver } from '../dist/tests/helpers/sqlite-driver.js';
import { appliedVersions, loadMigrations, runMigrations } from '../dist/electron/src/db/migrations.js';
import { fingerprint, syncSession } from '../dist/electron/src/bridge/sessionLogSync.js';
import { readHarnessVersion, readRuntimeCombo } from '../dist/electron/src/server/doctor.js';
import { createFullBackup, restoreFullBackup, verifyFullBackup } from '../dist/electron/src/release/fullBackup.js';
import { assertSessionOwnership, switchWorkspace } from '../dist/electron/src/release/workspaces.js';
import { loadReleaseConfig } from '../dist/electron/src/release/releaseConfig.js';
import { upgradeChecklist } from '../dist/electron/src/release/updatePolicy.js';

const root = path.resolve(import.meta.dirname, '..');
const config = loadReleaseConfig(root);
const migrationsDir = path.join(root, 'db', 'migrations');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'youknow-drill-'));
const steps = [];
let tick = 1800000000000;
const now = () => ++tick;

function assert(cond, msg) {
  if (!cond) throw new Error(`演练断言失败：${msg}`);
}
function record(id, detail) {
  steps.push({ id, ok: true, ...detail });
}
function codeOf(e) {
  return e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
}

try {
  const workspaceDir = path.join(tmp, 'workspace');
  const sessionsDir = path.join(workspaceDir, config.backup.sessionsDir);
  const backupDir = path.join(workspaceDir, 'backup');
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.mkdirSync(backupDir, { recursive: true });
  const dbPath = path.join(workspaceDir, config.backup.dbFile);
  fs.writeFileSync(dbPath, '');
  const paths = { dbPath, sessionsDir, backupDir };
  let db = createSqliteDriver(dbPath);

  // 1) 安装：按 MIGRATIONS 顺序迁移，每步迁移前自动备份
  const versions = loadMigrations(migrationsDir);
  const install = runMigrations({ db, migrationsDir, backupDir, dbPath, now });
  assert(install.applied.join(',') === versions.map((m) => m.version).join(','), '安装迁移顺序');
  assert(install.fromVersion === 'v000' && install.toVersion === versions.at(-1).version, '版本范围');
  assert(install.backupPaths.length === install.applied.length, '每步迁移前自动备份');
  assert(install.backupPaths.every((p) => /youknow-v\d{3}-\d+\.sqlite$/.test(p) && fs.existsSync(p)), '备份命名与存在性');
  record('install-migrations', { applied: install.applied, backups: install.backupPaths.length });

  // 2) 会话日志真源 + session_index 只存指针 / 指纹
  const logText = '{"type":"user_message","seq":1,"text":"事件溯源"}\n'
    + '{"type":"assistant_message","seq":2,"text":"日志即真源"}\n';
  const logFile = 'session-1.jsonl';
  fs.writeFileSync(path.join(sessionsDir, logFile), logText);
  syncSession(db, {
    sessionId: 's-1', workspaceId: 'ws-main', dshVersion: '0.2.2-rc.5', profile: 'youknow',
    logPath: path.join(sessionsDir, logFile), logText, eventCount: 2, syncedAt: now(),
  });
  for (const [id, name, active] of [['ws-main', '主工作区', 1], ['ws-other', '第二工作区', 0]]) {
    db.prepare('INSERT INTO workspaces (id, name, root_path, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, name, workspaceDir, active, now(), now());
  }
  assert(fingerprint(logText).length === 64, '指纹算法');
  record('session-index', { fingerprint: fingerprint(logText), events: 2 });

  // 3) 全量备份（业务库 + 会话日志目录）、篡改拒绝、指纹校验
  const backup = createFullBackup(db, config, paths, now);
  const verify = verifyFullBackup(backup.manifestPath, db);
  assert(verify.checkedSessions === 1 && verify.checkedIndexes === 1 && verify.comparedWithDb, '备份内部与索引一致性');
  const backupLog = path.join(backup.dir, config.backup.sessionsDir, logFile);
  fs.writeFileSync(backupLog, `${logText}{"type":"tampered"}\n`);
  let tamperRejected = false;
  try { verifyFullBackup(backup.manifestPath, db); } catch (e) { tamperRejected = codeOf(e) === 'BACKUP_VERIFY_FAILED'; }
  assert(tamperRejected, '篡改会话日志须被拒绝');
  fs.writeFileSync(backupLog, logText);
  verifyFullBackup(backup.manifestPath, db);
  record('full-backup-verify', { sessions: verify.checkedSessions, indexes: verify.checkedIndexes, tamperRejected });

  // 4) 恢复演练：污染索引 → 恢复 → 重开库比对 session_index 指纹
  db.prepare("UPDATE session_index SET log_fingerprint = 'stale' WHERE session_id = 's-1'").run();
  db.close();
  const restored = restoreFullBackup(config, paths, backup.name, now);
  assert(restored.dbRestored && restored.sessionsRestored.length === 1 && Boolean(restored.protectiveBackup), '恢复动作与保护性备份');
  db = createSqliteDriver(dbPath);
  const after = verifyFullBackup(backup.manifestPath, db);
  assert(after.comparedWithDb && after.checkedIndexes === 1, '恢复后索引与日志可校验');
  record('restore-and-recheck', { sessions: restored.sessionsRestored, comparedWithDb: after.comparedWithDb });

  // 5) 工作区归属隔离
  const ws = switchWorkspace(db, config, 'ws-other');
  assert(ws.id === 'ws-other' && ws.isActive, '工作区单事务切换');
  syncSession(db, {
    sessionId: 's-2', workspaceId: 'ws-other', dshVersion: '0.2.2-rc.5', profile: 'youknow',
    logPath: path.join(sessionsDir, logFile), logText, eventCount: 2, syncedAt: now(),
  });
  let mismatchRejected = false;
  try { assertSessionOwnership(db, 'ws-main', 's-2'); } catch (e) { mismatchRejected = codeOf(e) === 'WORKSPACE_MISMATCH'; }
  assert(mismatchRejected, '跨工作区会话混读须被拒绝');
  assertSessionOwnership(db, 'ws-other', 's-2');
  record('workspace-isolation', { active: ws.id, sessionHome: `sessions/${ws.id}`, mismatchRejected });
  db.close();

  // 6) 升级：模拟 v003 旧版库 → 只补 v004，且迁移前自动备份
  const oldDir = path.join(tmp, 'mig-v003');
  fs.mkdirSync(oldDir, { recursive: true });
  const oldVersions = versions.slice(0, 3);
  for (const m of oldVersions) fs.copyFileSync(path.join(migrationsDir, m.file), path.join(oldDir, m.file));
  fs.writeFileSync(path.join(oldDir, 'MIGRATIONS.json'), JSON.stringify({ versions: oldVersions.map((m) => m.file) }));
  const upgradeFile = path.join(tmp, 'youknow-old.db');
  fs.writeFileSync(upgradeFile, '');
  let oldDb = createSqliteDriver(upgradeFile);
  runMigrations({ db: oldDb, migrationsDir: oldDir, backupDir: path.join(tmp, 'b-old') });
  assert(appliedVersions(oldDb).join(',') === 'v001,v002,v003', '旧版库构造');
  oldDb.close();
  oldDb = createSqliteDriver(upgradeFile);
  const upgrade = runMigrations({ db: oldDb, migrationsDir, backupDir: path.join(tmp, 'b-upgrade'), dbPath: upgradeFile, now });
  assert(upgrade.applied.join(',') === 'v004', '升级只补新迁移');
  assert(upgrade.backupPaths.length === 1 && /youknow-v003-\d+\.sqlite$/.test(upgrade.backupPaths[0]), '升级前自动备份');
  assert(appliedVersions(oldDb).join(',') === versions.map((m) => m.version).join(','), '升级后迁移顺序');
  record('upgrade-migration', { applied: upgrade.applied, backup: path.basename(upgrade.backupPaths[0]) });
  oldDb.close();

  // 7) 坏迁移失败回滚，备份仍存在
  const badDir = path.join(tmp, 'mig-bad');
  fs.mkdirSync(badDir, { recursive: true });
  for (const m of oldVersions) fs.copyFileSync(path.join(migrationsDir, m.file), path.join(badDir, m.file));
  fs.writeFileSync(path.join(badDir, 'v004_broken.sql'), 'THIS IS NOT VALID SQL;');
  fs.writeFileSync(path.join(badDir, 'MIGRATIONS.json'),
    JSON.stringify({ versions: [...oldVersions.map((m) => m.file), 'v004_broken.sql'] }));
  const badFile = path.join(tmp, 'youknow-bad.db');
  fs.writeFileSync(badFile, '');
  const badDb = createSqliteDriver(badFile);
  runMigrations({ db: badDb, migrationsDir: oldDir, backupDir: path.join(tmp, 'b-bad') });
  let rollbackOk = false;
  try {
    runMigrations({ db: badDb, migrationsDir: badDir, backupDir: path.join(tmp, 'b-bad2'), dbPath: badFile, now });
  } catch {
    rollbackOk = appliedVersions(badDb).join(',') === 'v001,v002,v003';
  }
  assert(rollbackOk, '失败回滚不留下半步状态');
  assert(fs.readdirSync(path.join(tmp, 'b-bad2')).length === 1, '失败前自动备份仍存在');
  record('rollback', { applied: appliedVersions(badDb), backups: 1 });
  badDb.close();

  // 8) 版本组合与升级五步门禁
  const combo = readRuntimeCombo(root);
  const harness = readHarnessVersion(root);
  assert(combo.dsh === harness.version && Boolean(harness.checksum), '版本组合与 harness/VERSION 一致');
  const checklist = upgradeChecklist(config);
  assert(checklist.steps.length === 5 && checklist.releaseAllowed === false, '升级门禁默认不放行发版');
  record('combo-and-gate', { dsh: combo.dsh, checksum: Boolean(harness.checksum), steps: checklist.steps.length });

  console.log(JSON.stringify({
    ok: true, steps,
    note: '本地安装 / 升级 / 备份恢复演练；真实 Windows 安装包未产出（not-built），不宣称已完成实机安装升级',
  }, null, 2));
} catch (e) {
  console.error('发行演练失败：', e instanceof Error ? e.message : String(e));
  console.error(JSON.stringify({ ok: false, completed: steps }, null, 2));
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
