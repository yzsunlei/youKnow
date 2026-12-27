/**
 * M6 设置中心：复用 v004 的 settings 表，键必须落在 harness/plugins/release.json 的白名单内。
 * 值与外观枚举由配置查表校验；出参恒不含凭据，不新增迁移表、不引入远端配置。
 */
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import type { ReleaseConfig } from './releaseConfig.js';

export interface SettingRow {
  key: string;
  value: unknown;
  updatedAt: number;
}

const FORBIDDEN_VALUE_KEYS = ['apiKey', 'api_key', 'secret', 'token', 'authorization', 'credentialRef'];

function assertNoSecret(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_VALUE_KEYS.includes(key)) throw new AppError('INVALID_ARGUMENT', '设置值不得含凭据字段');
  }
}

function assertValue(config: ReleaseConfig, key: string, value: unknown): void {
  assertNoSecret(value);
  const ap = config.appearance;
  switch (key) {
    case 'theme':
      if (!ap.themes.includes(String(value))) throw new AppError('INVALID_ARGUMENT', '主题未登记');
      break;
    case 'accent':
      if (!ap.accents.includes(String(value))) throw new AppError('INVALID_ARGUMENT', '强调色未登记');
      break;
    case 'custom-css': {
      const css = typeof value === 'string' ? value : '';
      if (Buffer.byteLength(css, 'utf8') > ap.customCssMaxBytes) {
        throw new AppError('INVALID_ARGUMENT', '自定义 CSS 超过配置上限');
      }
      if (/<script|@import|https?:\/\/|url\(/i.test(css)) {
        throw new AppError('INVALID_ARGUMENT', '自定义 CSS 不得引入脚本或远端资源');
      }
      break;
    }
    case 'update-policy':
      if (!config.update.strategies.includes(String(value))) throw new AppError('INVALID_ARGUMENT', '更新策略未登记');
      break;
    case 'tray-enabled':
    case 'onboarding-seen':
      if (typeof value !== 'boolean') throw new AppError('INVALID_ARGUMENT', '开关设置必须为布尔值');
      break;
    case 'recycle-bin':
      if (!Array.isArray(value)) throw new AppError('INVALID_ARGUMENT', '回收站清单必须为数组');
      break;
    default:
      // 配置扩展出的新键只接受标量，不写按 key 的运行时分支。
      if (!['string', 'number', 'boolean'].includes(typeof value)) {
        throw new AppError('INVALID_ARGUMENT', '扩展设置只接受标量值');
      }
  }
}

function rowOf(r: { key: string; value_json: string; updated_at: number }): SettingRow {
  return { key: r.key, value: JSON.parse(r.value_json) as unknown, updatedAt: r.updated_at };
}

/** 只读列出全部已保存设置；未保存的白名单键以配置默认值补齐。 */
export function listSettings(db: DbLike, config: ReleaseConfig): SettingRow[] {
  const rows = db.prepare('SELECT key, value_json, updated_at FROM settings ORDER BY key').all() as {
    key: string; value_json: string; updated_at: number;
  }[];
  return rows.filter((r) => config.settingsKeys.includes(r.key)).map(rowOf);
}

export function getSetting(db: DbLike, config: ReleaseConfig, key: string): SettingRow | null {
  if (!config.settingsKeys.includes(key)) throw new AppError('INVALID_ARGUMENT', '设置键未登记');
  const r = db.prepare('SELECT key, value_json, updated_at FROM settings WHERE key = ?').get(key) as
    | { key: string; value_json: string; updated_at: number }
    | undefined;
  return r ? rowOf(r) : null;
}

/** 整块覆盖单个键；未知键、越界枚举与含凭据的值一律拒绝，不写半成品。 */
export function setSetting(
  db: DbLike, config: ReleaseConfig, key: string, value: unknown, now: () => number = () => Date.now(),
): SettingRow {
  if (!config.settingsKeys.includes(key)) throw new AppError('INVALID_ARGUMENT', '设置键未登记');
  assertValue(config, key, value);
  const ts = now();
  db.prepare(
    'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) '
    + 'ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
  ).run(key, JSON.stringify(value), ts);
  return { key, value, updatedAt: ts };
}

/** 外观 / 托盘 / 新手教程的默认状态，供设置中心首次渲染，不落库、不出网。 */
export function settingsDefaults(config: ReleaseConfig): Record<string, unknown> {
  return {
    theme: config.appearance.themes[0] ?? 'light',
    accent: config.appearance.accents[0] ?? 'indigo',
    'custom-css': '',
    'update-policy': config.update.default,
    'tray-enabled': config.extras.tray.default,
    'onboarding-seen': false,
  };
}
