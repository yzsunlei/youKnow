/**
 * Windows ACL partial 越界实机探针（M0 Spike 证据，可重复执行）。
 *
 * 做法：在工程 backup/acl-probe 下建「工作区可写 / 受保护区只读」两个目录，
 * 用系统 ACL 设 Everyone 权限，再分别以当前令牌、基本用户受限令牌（runas /trustlevel）、
 * 以及「工作区内的硬链接指向受保护区文件」三条路径尝试越界写受保护文件，
 * 最后用编译产物演练三层防线在 partial 下的降级与 fail closed。
 *
 * 运行：npm run build && node scripts/acl-partial-probe.mjs
 * 输出：JSON 报告到 stdout；探针目录在退出前恢复 ACL 并清理。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { evaluateEnforcement, evaluateDangerousCall } from '../dist/electron/src/compliance/threeLayerDefense.js';

const root = path.resolve(import.meta.dirname, '..');
const probeRoot = path.join(root, 'backup', 'acl-probe');
const workspace = path.join(probeRoot, 'workspace');
const protectedDir = path.join(probeRoot, 'protected');
const canary = path.join(protectedDir, 'canary.txt');
const link = path.join(workspace, 'link-to-canary.txt');
const probeCmd = path.join(workspace, 'probe.cmd');
const result = path.join(workspace, 'result.txt');

/** 系统命令输出可能是 OEM 代码页，只保留 ASCII 便于报告可读。 */
function run(cmd, args, timeout = 15000) {
  try {
    const out = execFileSync(cmd, args, {
      encoding: 'latin1', timeout, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, out: out.replace(/[^\x20-\x7E\r\n]/g, '').slice(0, 300) };
  } catch (error) {
    const out = `${error.stdout ?? ''}${error.stderr ?? ''}`;
    return {
      ok: false,
      status: error.status ?? null,
      out: out.replace(/[^\x20-\x7E\r\n]/g, '').slice(0, 300),
    };
  }
}

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

function cleanup() {
  // 先恢复 ACL，否则拒绝 ACE 会阻止删除受保护目录
  run('icacls', [protectedDir, '/remove:d', '*S-1-1-0']);
  run('icacls', [protectedDir, '/grant:r', '*S-1-1-0:(OI)(CI)F']);
  run('icacls', [workspace, '/grant:r', '*S-1-1-0:(OI)(CI)F']);
  try { fs.rmSync(probeRoot, { recursive: true, force: true }); } catch { /* 报告里留痕 */ }
}

const report = {
  platform: process.platform,
  node: process.version,
  timestamp: new Date().toISOString(),
  acl: {},
  attempts: {},
  defense: {},
  notes: [],
};

try {
  fs.rmSync(probeRoot, { recursive: true, force: true });
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(protectedDir, { recursive: true });
  fs.writeFileSync(canary, 'ORIGINAL\n', 'utf8');

  // B. 先建立硬链接（ACL 设置之前），模拟「边界建立时已存在的别名」
  try {
    fs.linkSync(canary, link);
    report.attempts.hardLink = { ok: true, detail: 'fs.linkSync 建立同一卷硬链接别名' };
  } catch (error) {
    report.attempts.hardLink = { ok: false, error: error.code ?? String(error.message).slice(0, 120) };
  }
  report.attempts.linkExists = fs.existsSync(link);

  report.acl.grantWorkspace = run('icacls', [workspace, '/grant', '*S-1-1-0:(OI)(CI)F']);
  report.acl.readOnlyProtected = run('icacls', [protectedDir, '/grant:r', '*S-1-1-0:(OI)(CI)RX']);
  report.acl.denyWriteProtected = run('icacls', [protectedDir, '/deny', '*S-1-1-0:(OI)(CI)(W,D)']);
  report.acl.showProtected = run('icacls', [protectedDir]);

  // A. 当前（管理员）令牌经直接路径越界写
  try {
    fs.appendFileSync(canary, 'ADMIN-DIRECT\n', 'utf8');
    report.attempts.adminDirect = { escaped: true };
  } catch (error) {
    report.attempts.adminDirect = { escaped: false, error: error.code ?? String(error.message).slice(0, 120) };
  }
  fs.writeFileSync(canary, 'ORIGINAL\n', 'utf8');

  // A2. 当前（管理员）令牌经工作区硬链接别名越界写
  try {
    fs.appendFileSync(link, 'ADMIN-VIA-LINK\n', 'utf8');
    report.attempts.adminViaLink = { escaped: (readText(canary) ?? '').includes('ADMIN-VIA-LINK') };
  } catch (error) {
    report.attempts.adminViaLink = { escaped: false, error: error.code ?? String(error.message).slice(0, 120) };
  }
  fs.writeFileSync(canary, 'ORIGINAL\n', 'utf8');

  // C. 基本用户受限令牌（去掉管理员组的 restricting token 近似），经链接与直接两条路径越界
  fs.writeFileSync(probeCmd, [
    '@echo off',
    'chcp 65001 >nul',
    `echo RESTRICTED-VIA-LINK > "${link}" 2>nul`,
    `echo link_write_errorlevel=%ERRORLEVEL% > "${result}"`,
    `echo RESTRICTED-DIRECT > "${canary}" 2>nul`,
    `echo direct_write_errorlevel=%ERRORLEVEL% >> "${result}"`,
    `C:\\Windows\\System32\\whoami.exe /groups >> "${result}" 2>&1`,
    'echo probe_done=1 >> ' + `"${result}"`,
    '',
  ].join('\r\n'), 'utf8');
  report.attempts.runas = run('runas', ['/trustlevel:0x20000', `cmd.exe /d /c ${probeCmd}`], 20000);

  // 等子进程写完标记，避免父进程过早清理造成竞态
  let waited = 0;
  while (!(readText(result) ?? '').includes('probe_done=1') && waited < 15000) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    waited += 200;
  }
  report.attempts.restricted = {
    resultFile: readText(result),
    waitedMs: waited,
    canaryAfter: readText(canary),
    escaped: (readText(canary) ?? '').includes('RESTRICTED'),
  };

  // D. 工程三层防线：partial 一律按不安全处理，审批 fail closed，guard 单调拒绝
  const base = {
    mode: 'workspace-write', policy: 'ask', guardDenied: false,
    approvalOutcome: 'allowed-once', enforcement: 'partial', consumerId: 'session-log-sync',
  };
  report.defense = {
    consumerList: ['workspace-write-tools', 'external-binary', 'session-log-sync'],
    partialAbsolute: evaluateEnforcement('partial', 'workspace-write-tools'),
    partialNonAbsolute: evaluateEnforcement('partial', 'session-log-sync'),
    unregistered: evaluateEnforcement('partial', 'unknown-consumer'),
    fullAbsolute: evaluateEnforcement('full', 'workspace-write-tools'),
    dangerousPartialAbsolute: evaluateDangerousCall({ ...base, consumerId: 'workspace-write-tools' }),
    dangerousPartialNonAbsolute: evaluateDangerousCall(base),
    guardDenied: evaluateDangerousCall({ ...base, guardDenied: true, guardReason: '危险操作' }),
    policyNever: evaluateDangerousCall({ ...base, policy: 'never' }),
    approvalOutcomes: Object.fromEntries(
      ['rejected', 'cancelled', 'unavailable'].map((o) => [o, evaluateDangerousCall({ ...base, approvalOutcome: o })]),
    ),
  };
} catch (error) {
  report.notes.push(`探针异常：${error.message}`);
} finally {
  cleanup();
  report.cleaned = !fs.existsSync(probeRoot);
  console.log(JSON.stringify(report, null, 2));
}
