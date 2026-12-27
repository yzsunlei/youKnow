/**
 * M6 配置层：发行工具链只由 harness/plugins/release.json 声明。
 * 设置白名单、外观枚举、用量分组、备份/工作区口径、更新策略、CI lane 顺序、升级门禁步骤与如实披露关键词
 * 必须在装配期强校验；运行时只查表，不写按功能 id 的分支。
 */
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../server/errors.js';

/** CI 构建 lane 的顺序门禁：类型 / lint / 测试 / 构建在前，发行演练在最后。 */
export const CI_LANES = [
  'typecheck', 'lint', 'test', 'build', 'compliance', 'doctor', 'dump-config', 'release-drill',
] as const;

/** 升级 dsh 的五步门禁，缺一不发版。 */
export const UPGRADE_GATE = [
  'update-version-pin', 'full-regression', 'session-log-recheck', 'register-and-notice', 'installer-regression',
] as const;

/** patch 的 releasePolicy.enabled 可挂载的发行能力，全部为本地确定性能力。 */
export const POLICY_CAPABILITIES = [
  'settings', 'usage', 'backup', 'workspaces', 'doctor', 'ci', 'installer',
] as const;

export interface ReleaseConfig {
  schemaVersion: string;
  settingsKeys: string[];
  appearance: { themes: string[]; accents: string[]; customCssMaxBytes: number };
  usage: { groupBy: string[]; costUnit: string };
  backup: { dbFile: string; sessionsDir: string; manifest: string; namePrefix: string };
  workspaces: { sessionHomeTemplate: string; activeFlagColumn: string };
  extras: {
    tray: { default: boolean };
    globalShortcuts: { default: boolean };
    onboarding: { default: boolean };
  };
  update: { strategies: string[]; default: string; channel: string; artifact: string };
  ciLanes: string[];
  upgradeGate: string[];
  disclosure: string[];
}

const ID_RE = /^[a-z][a-z0-9-]*$/;
/** 备份内文件名允许一个扩展名，但不得含路径分隔符或 .. 越界。 */
const FILE_RE = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)?$/;

function bad(message: string): never {
  throw new AppError('INVALID_ARGUMENT', `发行工具链配置强校验失败：${message}`);
}

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((x) => typeof x === 'string' && x.trim().length > 0);
}

function sameOrder(actual: string[], expected: readonly string[]): boolean {
  return actual.length === expected.length && actual.every((x, i) => x === expected[i]);
}

export function loadReleaseConfig(root: string): ReleaseConfig {
  const file = path.join(root, 'harness', 'plugins', 'release.json');
  if (!fs.existsSync(file)) bad('缺少 harness/plugins/release.json');
  const c = JSON.parse(fs.readFileSync(file, 'utf8')) as ReleaseConfig;

  if (c.schemaVersion !== 'release-1') bad('schemaVersion 必须为 release-1');
  if (!Array.isArray(c.settingsKeys) || !c.settingsKeys.every((k) => ID_RE.test(k))
    || new Set(c.settingsKeys).size !== c.settingsKeys.length || c.settingsKeys.length < 5) {
    bad('settingsKeys 白名单缺失、重复或命名不规范');
  }
  if (!c.settingsKeys.includes('recycle-bin')) bad('settingsKeys 必须登记 recycle-bin 软删除清单键');

  const ap = c.appearance;
  if (!ap || !stringList(ap.themes) || !stringList(ap.accents)) bad('外观主题 / 强调色枚举缺失');
  if (!ap.themes.includes('light') || !ap.themes.includes('dark')) bad('外观主题至少须含 light / dark');
  if (!Number.isInteger(ap.customCssMaxBytes) || ap.customCssMaxBytes < 64 || ap.customCssMaxBytes > 65536) {
    bad('自定义 CSS 上限必须是 64..65536 的整数');
  }

  const us = c.usage;
  if (!us || !sameOrder(us.groupBy ?? [], ['day', 'model', 'purpose'])) bad('用量分组必须恰为 day / model / purpose');
  if (us.costUnit !== 'cost_micro') bad('成本口径必须统一为整数微元 cost_micro');

  const bk = c.backup;
  if (!bk || !FILE_RE.test(bk.dbFile ?? '') || !ID_RE.test(bk.sessionsDir ?? '')
    || !FILE_RE.test(bk.manifest ?? '') || !ID_RE.test(bk.namePrefix ?? '')) {
    bad('备份口径字段缺失或含路径分隔符');
  }

  const ws = c.workspaces;
  if (!ws || !ws.sessionHomeTemplate?.includes('<workspace>')
    || ws.sessionHomeTemplate.includes('..') || ws.activeFlagColumn !== 'is_active') {
    bad('工作区会话目录模板必须含 <workspace> 且不得越界');
  }

  const ex = c.extras;
  if (!ex || typeof ex.tray?.default !== 'boolean' || typeof ex.globalShortcuts?.default !== 'boolean'
    || typeof ex.onboarding?.default !== 'boolean') bad('托盘 / 全局快捷键 / 新手教程默认值未声明');

  const up = c.update;
  if (!up || !stringList(up.strategies) || !sameOrder(up.strategies, ['disabled', 'manual', 'prompt'])) {
    bad('更新策略枚举必须恰为 disabled / manual / prompt');
  }
  if (!up.strategies.includes(up.default) || up.default !== 'disabled') bad('更新策略默认必须为 disabled');
  if (up.channel !== 'none') bad('未产出可举证安装包前更新渠道必须为 none');
  if (up.artifact !== 'not-built') bad('安装包产物未构建时不得标记为已构建');

  if (!Array.isArray(c.ciLanes) || !sameOrder(c.ciLanes, CI_LANES)) bad('CI lane 顺序必须与技术文档门禁顺序一致');
  if (!Array.isArray(c.upgradeGate) || !sameOrder(c.upgradeGate, UPGRADE_GATE)) bad('升级门禁必须恰为五步且顺序固定');
  if (!stringList(c.disclosure) || c.disclosure.length < 8) bad('如实披露关键词清单缺失');
  return c;
}

/** 配置即扩展：白名单 / 外观枚举 / 门禁步骤全部由配置查表给出。 */
export function releaseSettingsKeys(root: string): string[] {
  return [...loadReleaseConfig(root).settingsKeys];
}
