/**
 * M6 发行门禁：复用 09 的 compliance:check 入口，在发版前对配置、patch、CI 顺序、安装包版本组合、
 * 如实披露、升级五步与全量复核留档做全量复核。
 * 门禁检查的是「如实披露与配置一致」，不是「已经发版」：未产出真实安装包时 releaseAllowed 恒为 false。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ErrorCode } from '../server/errors.js';
import { readHarnessVersion, readRuntimeCombo } from '../server/doctor.js';
import { readReleasePolicy, type ReleasePolicyVisibility } from '../bridge/patchGovernance.js';
import { CI_LANES, POLICY_CAPABILITIES, UPGRADE_GATE, loadReleaseConfig } from './releaseConfig.js';

export interface ReleaseGateAudit {
  ok: boolean;
  errCode: 0 | ErrorCode;
  problems: string[];
  settingsKeys: string[];
  ciLanes: readonly string[];
  upgradeGate: readonly string[];
  policy: ReleasePolicyVisibility;
  combo: { dsh: string; harness: string; checksum: string | null; consistent: boolean };
  disclosure: { required: string[]; missing: string[]; unenabledMarked: boolean };
  installerArtifact: string;
  releaseAllowed: boolean;
  releaseReason: string;
  validationRecord: boolean;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function auditReleaseGate(root: string): ReleaseGateAudit {
  const problems: string[] = [];
  let settingsKeys: string[] = [];
  let disclosureKeywords: string[] = [];
  try {
    const config = loadReleaseConfig(root);
    settingsKeys = config.settingsKeys;
    disclosureKeywords = config.disclosure;
  } catch (e) {
    problems.push(`[发行] 配置强校验未通过：${(e as Error).message}`);
  }

  const policy = readReleasePolicy(root);
  const policyIds = POLICY_CAPABILITIES as readonly string[];
  if (!policy.enabled.length) problems.push('[发行] releasePolicy 未挂载任何发行能力');
  for (const id of [...policy.enabled, ...policy.deny]) {
    if (!policyIds.includes(id)) problems.push(`[发行] releasePolicy 出现未登记能力：${id}`);
  }
  if (!['disabled', 'manual', 'prompt'].includes(policy.defaultStrategy)) {
    problems.push('[发行] releasePolicy 默认更新策略未登记');
  }
  if (policy.defaultStrategy !== 'disabled') problems.push('[发行] 未产出可举证安装包前默认更新策略必须为 disabled');
  if (policy.network !== 'disabled') problems.push('[发行] 发行侧出网面必须关闭');
  const coverageDoc = path.join(root, 'docs', 'patch-coverage.md');
  if (!fs.existsSync(coverageDoc) || !fs.readFileSync(coverageDoc, 'utf8').includes('`releasePolicy`')) {
    problems.push('[发行] docs/patch-coverage.md 未登记 releasePolicy 整块');
  }

  const lanes = readJson<{ lanes?: { id: string; command: string }[] }>(path.join(root, 'build', 'ci-lanes.json'));
  const laneIds = lanes?.lanes?.map((l) => l.id) ?? [];
  if (!lanes || !Array.isArray(lanes.lanes) || laneIds.join(',') !== CI_LANES.join(',')) {
    problems.push('[发行] build/ci-lanes.json 的 lane 顺序与配置清单不一致');
  }
  if (lanes?.lanes?.some((l) => !l.command?.trim())) problems.push('[发行] CI lane 缺少可执行命令');
  if (!laneIds.includes('typecheck') || !laneIds.includes('test') || !laneIds.includes('release-drill')) {
    problems.push('[发行] CI lane 缺少类型 / 测试 / 发行演练门禁');
  }

  if (UPGRADE_GATE.join(',') !== 'update-version-pin,full-regression,session-log-recheck,register-and-notice,installer-regression') {
    problems.push('[发行] 升级门禁五步顺序被改动');
  }

  const combo = readRuntimeCombo(root);
  const harness = readHarnessVersion(root);
  const consistent = combo.dsh === harness.version && Boolean(harness.checksum);
  if (!consistent) problems.push('[发行] 版本组合清单与 harness/VERSION 不一致');
  const installer = readJson<{
    artifact?: string; runtimeComboFile?: string; dshChecksumFile?: string;
    payload?: { id: string; version?: string }[];
    upgrade?: { migrationsIndex?: string; installerRegressionRequired?: boolean };
  }>(path.join(root, 'build', 'installer-manifest.json'));
  if (!installer) problems.push('[发行] 缺少 build/installer-manifest.json');
  else {
    if (installer.artifact !== 'not-built') problems.push('[发行] 无真实安装包产物时不得标记已构建');
    if (installer.runtimeComboFile !== 'desktop-runtime.json' || installer.dshChecksumFile !== 'harness/VERSION') {
      problems.push('[发行] 安装包清单未绑定版本组合与校验和文件');
    }
    const payload = installer.payload ?? [];
    const expectedVersions: Record<string, string> = {
      electron: combo.electron, node: combo.node, pnpm: combo.pnpm,
      'better-sqlite3': combo.betterSqlite3, dsh: combo.dsh,
    };
    for (const [key, expected] of Object.entries(expectedVersions)) {
      const entry = payload.find((p) => p.id === key);
      if (!entry || entry.version !== expected) problems.push(`[发行] 安装包 payload ${key} 版本与组合清单不一致`);
    }
    if (installer.upgrade?.migrationsIndex !== 'db/migrations/MIGRATIONS.json'
      || installer.upgrade?.installerRegressionRequired !== true) {
      problems.push('[发行] 安装包升级策略未绑定 MIGRATIONS 索引与安装包回归');
    }
  }

  const readmeFile = path.join(root, 'README.md');
  const readme = fs.existsSync(readmeFile) ? fs.readFileSync(readmeFile, 'utf8') : '';
  const missing = disclosureKeywords.filter((k) => !readme.includes(k));
  for (const k of missing) problems.push(`[发行] README 缺少如实披露关键词：${k}`);
  const unenabledMarked = readme.includes('未启用');
  if (!unenabledMarked) problems.push('[发行] README 覆盖矩阵未标注 M5 未启用项');
  const validationRecord = fs.existsSync(path.join(root, 'docs', 'm6-release-validation.md'));
  if (!validationRecord) problems.push('[发行] 缺少全量复核与升级演练留档 docs/m6-release-validation.md');

  const releaseAllowed = false;
  const releaseReason = '真实 Windows 安装包未产出（artifact: not-built），升级五步门禁未完成安装包回归；只完成本地安装 / 升级演练，不宣称已发版';
  return {
    ok: problems.length === 0,
    errCode: problems.length ? 'RELEASE_GATE_BLOCKED' : 0,
    problems,
    settingsKeys,
    ciLanes: CI_LANES,
    upgradeGate: UPGRADE_GATE,
    policy,
    combo: { dsh: combo.dsh, harness: harness.version ?? '', checksum: harness.checksum, consistent },
    disclosure: { required: disclosureKeywords, missing, unenabledMarked },
    installerArtifact: installer?.artifact ?? 'missing',
    releaseAllowed,
    releaseReason,
    validationRecord,
  };
}
