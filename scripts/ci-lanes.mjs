/** CI 构建 lane 顺序门禁：按 build/ci-lanes.json 顺序执行，任一失败立即终止并打印该 lane 输出。 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const lanesFile = path.join(root, 'build', 'ci-lanes.json');
const releaseFile = path.join(root, 'harness', 'plugins', 'release.json');
const cfg = JSON.parse(fs.readFileSync(lanesFile, 'utf8'));
const release = JSON.parse(fs.readFileSync(releaseFile, 'utf8'));
const ids = (cfg.lanes ?? []).map((l) => l.id);

if (ids.join(',') !== (release.ciLanes ?? []).join(',')) {
  console.error('CI lane 顺序与 harness/plugins/release.json 声明不一致');
  process.exit(1);
}

const win = process.platform === 'win32';
const started = Date.now();
for (const lane of cfg.lanes) {
  const t0 = Date.now();
  try {
    execFileSync(win ? 'cmd.exe' : 'sh',
      win ? ['/d', '/s', '/c', lane.command] : ['-c', lane.command], {
        cwd: root, encoding: 'utf8', timeout: 300000, windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, DSH_TELEMETRY_DISABLED: '1' },
      });
    console.log(`✓ ${lane.id}（${Date.now() - t0}ms）`);
  } catch (e) {
    console.error(`✗ lane 失败：${lane.id}`);
    console.error(String(e.stdout ?? '').slice(-3000));
    console.error(String(e.stderr ?? '').slice(-3000));
    process.exit(1);
  }
}
console.log(`CI lane 顺序门禁通过：${ids.length} 道，合计 ${Date.now() - started}ms`);
