/**
 * M6 发行服务：把设置 / 用量 / 备份 / 工作区 / 回收站 / 更新 / 升级门禁装配成只读状态与受控动作。
 * 只做装配与参数转发，业务边界在各子模块；出参恒不含凭据，不产生出网请求。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import { readConfig } from '../server/config.js';
import { readHarnessVersion, readRuntimeCombo } from '../server/doctor.js';
import { readReleasePolicy, type ReleasePolicyVisibility } from '../bridge/patchGovernance.js';
import { auditReleaseGate } from './releaseGate.js';
import { loadReleaseConfig, type ReleaseConfig } from './releaseConfig.js';
import { getSetting, listSettings, setSetting, settingsDefaults } from './settingsStore.js';
import { usageBy } from './usageView.js';
import { createFullBackup, restoreFullBackup, verifyFullBackup, type BackupPaths } from './fullBackup.js';
import { activeWorkspace, listWorkspaces, sessionHomeFor, switchWorkspace } from './workspaces.js';
import { listTrash, moveToTrash, restoreFromTrash } from './recycleBin.js';
import { assertUpdateCheck, updateStatus, upgradeChecklist } from './updatePolicy.js';

export interface ReleaseContext {
  db: DbLike;
  root: string;
  config: ReleaseConfig;
  policy: ReleasePolicyVisibility;
  paths: BackupPaths;
  now: () => number;
}

export interface ReleaseOptions {
  root?: string;
  workspaceDir?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

export function createReleaseContext(db: DbLike, options: ReleaseOptions = {}): ReleaseContext {
  const root = options.root ?? process.cwd();
  const config = loadReleaseConfig(root);
  const policy = readReleasePolicy(root);
  const host = readConfig(options.env ?? process.env, root);
  const workspaceDir = options.workspaceDir ?? host.workspaceDir;
  return {
    db, root, config, policy,
    paths: {
      dbPath: path.join(workspaceDir, config.backup.dbFile),
      sessionsDir: path.join(workspaceDir, config.backup.sessionsDir),
      backupDir: path.join(workspaceDir, 'backup'),
    },
    now: options.now ?? (() => Date.now()),
  };
}

function payloadOf(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown> : {};
}

export function backupNames(ctx: ReleaseContext): string[] {
  if (!fs.existsSync(ctx.paths.backupDir)) return [];
  return fs.readdirSync(ctx.paths.backupDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && new RegExp(`^${ctx.config.backup.namePrefix}-\\d+$`).test(e.name))
    .map((e) => e.name).sort();
}

/** 只读发行状态：配置、patch、设置、工作区、回收站、备份、更新、门禁、版本组合与如实披露。 */
export function releaseStatus(ctx: ReleaseContext): Record<string, unknown> {
  const gate = auditReleaseGate(ctx.root);
  const combo = readRuntimeCombo(ctx.root);
  const harness = readHarnessVersion(ctx.root);
  const active = activeWorkspace(ctx.db);
  return {
    readOnly: true,
    config: {
      schemaVersion: ctx.config.schemaVersion,
      settingsKeys: ctx.config.settingsKeys,
      themes: ctx.config.appearance.themes,
      accents: ctx.config.appearance.accents,
      groupBy: ctx.config.usage.groupBy,
      costUnit: ctx.config.usage.costUnit,
      ciLanes: ctx.config.ciLanes,
      upgradeGate: ctx.config.upgradeGate,
      disclosure: ctx.config.disclosure,
    },
    policy: ctx.policy,
    settings: listSettings(ctx.db, ctx.config),
    defaults: settingsDefaults(ctx.config),
    workspaces: listWorkspaces(ctx.db),
    activeWorkspace: active,
    sessionHome: active ? sessionHomeFor(ctx.config, active.id) : '',
    trash: listTrash(ctx.db, ctx.config),
    backups: backupNames(ctx),
    update: updateStatus(ctx.config, ctx.policy),
    upgrade: upgradeChecklist(ctx.config),
    gate: {
      ok: gate.ok, problems: gate.problems, installerArtifact: gate.installerArtifact,
      releaseAllowed: gate.releaseAllowed, releaseReason: gate.releaseReason,
      disclosure: gate.disclosure, validationRecord: gate.validationRecord,
    },
    combo: { ...combo, harnessVersion: harness.version, checksum: harness.checksum },
    note: '设置 / 备份 / 工作区不改动会话日志真源；安装包产物未构建，不宣称已发版',
  };
}

export function releaseHealth(ctx: ReleaseContext): Record<string, unknown> {
  const gate = auditReleaseGate(ctx.root);
  return {
    readOnly: true,
    settingsKeys: ctx.config.settingsKeys.length,
    workspaces: listWorkspaces(ctx.db).length,
    activeWorkspace: activeWorkspace(ctx.db)?.id ?? null,
    trashItems: listTrash(ctx.db, ctx.config).length,
    backups: backupNames(ctx).length,
    ciLanes: ctx.config.ciLanes.length,
    upgradeSteps: ctx.config.upgradeGate.length,
    updateChannel: ctx.config.update.channel,
    outboundUsed: false,
    gateOk: gate.ok,
    releaseAllowed: gate.releaseAllowed,
    noCredentials: true,
  };
}

export function settingsGet(ctx: ReleaseContext, payload: unknown): Record<string, unknown> {
  const p = payloadOf(payload);
  if (typeof p.key === 'string') {
    return { key: p.key, row: getSetting(ctx.db, ctx.config, p.key), defaults: settingsDefaults(ctx.config) };
  }
  return { rows: listSettings(ctx.db, ctx.config), defaults: settingsDefaults(ctx.config) };
}

export function settingsSet(ctx: ReleaseContext, payload: unknown): Record<string, unknown> {
  const p = payloadOf(payload);
  if (typeof p.key !== 'string' || !('value' in p)) throw new AppError('INVALID_ARGUMENT', '设置键或值缺失');
  return { row: setSetting(ctx.db, ctx.config, p.key, p.value, ctx.now) };
}

export function usageDetail(ctx: ReleaseContext, payload: unknown): Record<string, unknown> {
  const p = payloadOf(payload);
  const from = typeof p.from === 'number' ? p.from : 0;
  const to = typeof p.to === 'number' ? p.to : 4102444800000;
  const by = typeof p.by === 'string' ? p.by : (ctx.config.usage.groupBy[0] ?? 'day');
  return usageBy(ctx.db, ctx.config, from, to, by) as unknown as Record<string, unknown>;
}

export function runReleaseBackup(ctx: ReleaseContext): Record<string, unknown> {
  const result = createFullBackup(ctx.db, ctx.config, ctx.paths, ctx.now);
  const verify = verifyFullBackup(result.manifestPath);
  return {
    name: result.name,
    manifest: result.manifest,
    verify,
    note: '业务库与会话日志目录一起纳入备份；恢复前须重新校验指纹',
  };
}

export function runReleaseRestore(ctx: ReleaseContext, payload: unknown): Record<string, unknown> {
  const p = payloadOf(payload);
  if (typeof p.name !== 'string') throw new AppError('INVALID_ARGUMENT', '备份名称缺失');
  const result = restoreFullBackup(ctx.config, ctx.paths, p.name, ctx.now);
  const manifestPath = path.join(ctx.paths.backupDir, p.name, ctx.config.backup.manifest);
  return {
    ...result,
    verify: verifyFullBackup(manifestPath),
    note: '恢复后需重新打开业务库，再比对 session_index 指纹与会话日志',
  };
}

export function releaseWorkspaces(ctx: ReleaseContext, payload: unknown): Record<string, unknown> {
  const p = payloadOf(payload);
  if (typeof p.id === 'string') {
    const row = switchWorkspace(ctx.db, ctx.config, p.id);
    return { active: row, sessionHome: sessionHomeFor(ctx.config, row.id), workspaces: listWorkspaces(ctx.db) };
  }
  const active = activeWorkspace(ctx.db);
  return {
    workspaces: listWorkspaces(ctx.db),
    active,
    sessionHome: active ? sessionHomeFor(ctx.config, active.id) : '',
  };
}

export function releaseTrash(ctx: ReleaseContext, payload: unknown): Record<string, unknown> {
  const p = payloadOf(payload);
  if (p.action === 'add') {
    if (typeof p.id !== 'string' || typeof p.kind !== 'string'
      || typeof p.refId !== 'string' || typeof p.title !== 'string') {
      throw new AppError('INVALID_ARGUMENT', '回收站条目字段不完整');
    }
    return { item: moveToTrash(ctx.db, ctx.config,
      { id: p.id, kind: p.kind, refId: p.refId, title: p.title }, ctx.now), trash: listTrash(ctx.db, ctx.config) };
  }
  if (p.action === 'restore') {
    if (typeof p.id !== 'string') throw new AppError('INVALID_ARGUMENT', '回收站条目 id 缺失');
    return { item: restoreFromTrash(ctx.db, ctx.config, p.id, ctx.now), trash: listTrash(ctx.db, ctx.config) };
  }
  return { trash: listTrash(ctx.db, ctx.config) };
}

export function releaseUpdate(ctx: ReleaseContext, payload: unknown): Record<string, unknown> {
  const p = payloadOf(payload);
  if (p.action === 'check') return { status: assertUpdateCheck(ctx.config, ctx.policy) };
  if (p.action === 'gate') return { checklist: upgradeChecklist(ctx.config, payloadOf(p.evidence) as Record<string, boolean>) };
  return { status: updateStatus(ctx.config, ctx.policy), checklist: upgradeChecklist(ctx.config) };
}
