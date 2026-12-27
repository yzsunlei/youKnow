/**
 * M6 用量与成本可视化：复用 03 的 usageSummary，按配置声明的 day / model / purpose 分组。
 * 成本恒为整数微元 cost_micro，无浮点、无网络、无凭据。
 */
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import { usageSummary, type UsageRow } from '../usage/modelCalls.js';
import type { ReleaseConfig } from './releaseConfig.js';

export interface UsageGroup {
  key: string;
  tokensIn: number;
  tokensOut: number;
  costMicro: number;
  rows: UsageRow[];
}

export interface UsageView {
  by: string;
  from: number;
  to: number;
  costUnit: 'cost_micro';
  groups: UsageGroup[];
  totals: { tokensIn: number; tokensOut: number; costMicro: number };
  rows: number;
}

/** 分组维度只能取配置清单中的值，不写按维度名的分支。 */
export function usageBy(db: DbLike, config: ReleaseConfig, from: number, to: number, by: string): UsageView {
  if (!config.usage.groupBy.includes(by)) throw new AppError('INVALID_ARGUMENT', '用量分组维度未登记');
  const summary = usageSummary(db, from, to);
  const map = new Map<string, UsageGroup>();
  for (const row of summary.rows) {
    const key = by === 'day' ? row.day : by === 'model' ? row.model : row.purpose;
    const group = map.get(key) ?? { key, tokensIn: 0, tokensOut: 0, costMicro: 0, rows: [] };
    group.tokensIn += row.tokensIn;
    group.tokensOut += row.tokensOut;
    group.costMicro += row.costMicro;
    group.rows.push(row);
    map.set(key, group);
  }
  return {
    by, from, to, costUnit: 'cost_micro',
    groups: [...map.values()].sort((a, b) => a.key.localeCompare(b.key)),
    totals: summary.totals,
    rows: summary.rows.length,
  };
}
