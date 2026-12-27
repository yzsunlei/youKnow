/**
 * M5 成长画像：只按配置声明的本机业务库数据源做只读计数聚合，
 * 不生成人格 / 疾病类标签、不上传、不调用模型。数据源白名单复用 01 的 TABLES。
 */
import { AppError } from '../server/errors.js';
import type { DbLike } from '../db/connection.js';
import { TABLES } from '../db/repositories.js';
import type { AdvancedConfig } from './advancedConfig.js';

export interface GrowthProfileView {
  localOnly: true;
  uploaded: false;
  sources: string[];
  counts: Record<string, number>;
  /** 永远为空：画像只给本机计数，不产出任何标签。 */
  generatedLabels: [];
}

export function buildGrowthProfile(db: DbLike, config: AdvancedConfig): GrowthProfileView {
  const counts: Record<string, number> = {};
  for (const source of config.growthProfile.dataSources) {
    if (!(TABLES as readonly string[]).includes(source)) {
      throw new AppError('INVALID_ARGUMENT', `画像数据源不在业务表白名单内：${source}`);
    }
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${source}`).get() as { n?: number } | undefined;
    counts[source] = Number(row?.n ?? 0);
  }
  if (config.growthProfile.upload !== false) {
    throw new AppError('INVALID_ARGUMENT', '画像配置禁止上传，但配置被改写');
  }
  return {
    localOnly: true,
    uploaded: false,
    sources: [...config.growthProfile.dataSources],
    counts,
    generatedLabels: [],
  };
}

/** 出参不含任何禁用标签词；配置里的禁用清单只在边界声明中展示，不进入画像输出。 */
export function assertNoForbiddenLabels(view: GrowthProfileView, config: AdvancedConfig): void {
  const text = JSON.stringify(view);
  for (const label of config.growthProfile.forbiddenLabels) {
    if (text.includes(label)) throw new AppError('INVALID_ARGUMENT', `画像输出越界：${label}`);
  }
}
