/**
 * M6 更新与升级门禁：更新渠道默认 none，是本地确定性 seam，不出网、不调模型、不创建进程；
 * 升级 dsh 的五步门禁缺一不发版，产物未构建时 releaseAllowed 恒为 false。
 */
import { AppError } from '../server/errors.js';
import type { ReleasePolicyVisibility } from '../bridge/patchGovernance.js';
import { UPGRADE_GATE, type ReleaseConfig } from './releaseConfig.js';

export interface UpdateStatus {
  strategy: string;
  channel: string;
  artifact: string;
  checked: false;
  available: null;
  networkUsed: false;
  source: 'local-seam';
  note: string;
}

export function updateStatus(config: ReleaseConfig, policy: ReleasePolicyVisibility): UpdateStatus {
  return {
    strategy: policy.defaultStrategy || config.update.default,
    channel: config.update.channel,
    artifact: config.update.artifact,
    checked: false,
    available: null,
    networkUsed: false,
    source: 'local-seam',
    note: '更新渠道为 none，未产出可举证安装包；不访问更新服务器、不产生出网请求',
  };
}

/** 检查更新：渠道 none（默认）时明确返回 UPDATE_CHANNEL_UNAVAILABLE，不静默假装已检查。 */
export function assertUpdateCheck(config: ReleaseConfig, policy: ReleasePolicyVisibility): UpdateStatus {
  if (config.update.channel === 'none') throw new AppError('UPDATE_CHANNEL_UNAVAILABLE');
  if (policy.network !== 'disabled') throw new AppError('UPDATE_CHANNEL_UNAVAILABLE');
  return updateStatus(config, policy);
}

export interface UpgradeStep {
  id: string;
  done: boolean;
}

export interface UpgradeChecklist {
  steps: UpgradeStep[];
  missing: string[];
  installerArtifact: string;
  releaseAllowed: boolean;
  note: string;
}

/** 证据只由调用方显式注入；默认全部未完成，安装包产物 not-built 时永不放行发版。 */
export function upgradeChecklist(
  config: ReleaseConfig,
  evidence: Record<string, boolean> = {},
): UpgradeChecklist {
  const steps: UpgradeStep[] = UPGRADE_GATE.map((id) => ({ id, done: evidence[id] === true }));
  const missing = steps.filter((s) => !s.done).map((s) => s.id);
  const releaseAllowed = missing.length === 0 && config.update.artifact !== 'not-built';
  return {
    steps,
    missing,
    installerArtifact: config.update.artifact,
    releaseAllowed,
    note: '更新 harness/VERSION 与校验和 → 全量回归 → 会话日志反查 → 更新登记与 NOTICE → 安装包回归，缺一不发版',
  };
}
