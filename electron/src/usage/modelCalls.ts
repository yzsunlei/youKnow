/**
 * 基础用量统计（规格 03 §3.5、技术文档 §10.1 `usage:summary`）。
 * 成本统一整数微元 `cost_micro`，不使用浮点；`usage_daily` 按日 / 模型 / 用途聚合。
 */
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';

export interface ModelCallInput {
  id: string;
  sessionId?: string;
  purpose: string;
  modelName: string;
  tokensIn: number;
  tokensOut: number;
  cacheHit: boolean;
  costMicro: number;
  createdAt: number;
}

export interface UsageRow {
  day: string;
  model: string;
  purpose: string;
  tokensIn: number;
  tokensOut: number;
  costMicro: number;
}

export interface UsageSummary {
  from: number;
  to: number;
  rows: UsageRow[];
  totals: { tokensIn: number; tokensOut: number; costMicro: number };
}

const FORBIDDEN_CALL_KEYS = ['apiKey', 'api_key', 'secret', 'token', 'authorization', 'credentialRef', 'headers'];

function assertInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) throw new AppError('INVALID_ARGUMENT', `${name} 必须是非负整数`);
}

function dayOf(createdAt: number): string {
  // 报表口径统一 Asia/Shanghai（UTC+8），按毫秒时间戳取自然日。
  const d = new Date(createdAt + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

/** 记录一次模型调用；`model_calls` 只含模型名 / token / 命中 / 成本，不含凭据信息。 */
export function recordModelCall(db: DbLike, call: ModelCallInput): void {
  for (const key of FORBIDDEN_CALL_KEYS) {
    if (key in (call as unknown as Record<string, unknown>)) {
      throw new AppError('INVALID_ARGUMENT', '模型调用记录不得含凭据字段');
    }
  }
  assertInteger(call.tokensIn, 'tokens_in');
  assertInteger(call.tokensOut, 'tokens_out');
  assertInteger(call.costMicro, 'cost_micro');
  if (!call.id || !call.purpose || !call.modelName) throw new AppError('INVALID_ARGUMENT', '模型调用记录字段不完整');
  assertInteger(call.createdAt, 'created_at');

  db.prepare(
    'INSERT INTO model_calls (id, session_id, purpose, model_name, tokens_in, tokens_out, cache_hit, cost_micro, created_at) '
    + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(call.id, call.sessionId ?? null, call.purpose, call.modelName,
    call.tokensIn, call.tokensOut, call.cacheHit ? 1 : 0, call.costMicro, call.createdAt);
  aggregateDaily(db, call);
}

/** 同日 / 同模型 / 同用途累加；整数运算，无浮点。 */
export function aggregateDaily(db: DbLike, call: ModelCallInput): void {
  const day = dayOf(call.createdAt);
  const existing = db.prepare(
    'SELECT tokens_in, tokens_out, cost_micro FROM usage_daily WHERE day = ? AND model = ? AND purpose = ?',
  ).get(day, call.modelName, call.purpose) as { tokens_in: number; tokens_out: number; cost_micro: number } | undefined;
  if (existing) {
    db.prepare('UPDATE usage_daily SET tokens_in = ?, tokens_out = ?, cost_micro = ? WHERE day = ? AND model = ? AND purpose = ?')
      .run(existing.tokens_in + call.tokensIn, existing.tokens_out + call.tokensOut,
        existing.cost_micro + call.costMicro, day, call.modelName, call.purpose);
  } else {
    db.prepare('INSERT INTO usage_daily (day, model, purpose, tokens_in, tokens_out, cost_micro) VALUES (?, ?, ?, ?, ?, ?)')
      .run(day, call.modelName, call.purpose, call.tokensIn, call.tokensOut, call.costMicro);
  }
}

/** 断网可用：纯本地业务库查询，不触网、不调模型。 */
export function usageSummary(db: DbLike, from: number, to: number): UsageSummary {
  assertInteger(from, 'from');
  assertInteger(to, 'to');
  if (to < from) throw new AppError('INVALID_ARGUMENT', '时间区间不合法');
  const rows = db.prepare(
    'SELECT day, model, purpose, tokens_in, tokens_out, cost_micro FROM usage_daily WHERE day >= ? AND day <= ? ORDER BY day, model, purpose',
  ).all(dayOf(from), dayOf(to)) as {
    day: string; model: string; purpose: string; tokens_in: number; tokens_out: number; cost_micro: number;
  }[];
  const mapped: UsageRow[] = rows.map((r) => ({
    day: r.day, model: r.model, purpose: r.purpose,
    tokensIn: r.tokens_in, tokensOut: r.tokens_out, costMicro: r.cost_micro,
  }));
  return {
    from, to, rows: mapped,
    totals: mapped.reduce((acc, r) => ({
      tokensIn: acc.tokensIn + r.tokensIn,
      tokensOut: acc.tokensOut + r.tokensOut,
      costMicro: acc.costMicro + r.costMicro,
    }), { tokensIn: 0, tokensOut: 0, costMicro: 0 }),
  };
}
