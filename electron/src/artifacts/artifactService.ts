/** 产物服务：run / list / preview；校验在写库之前，失败不写半成品，不做「自动重写直到通过」。 */
import type { DbLike } from '../db/connection.js';
import { withTransaction } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import { EVENT_CHANNELS } from '../server/ipc.js';
import type { ExecutorDeps } from './executors.js';
import { getPromptVersion, loadPromptVersions, syncPromptVersions } from './promptVersions.js';
import { validateArtifact } from './schemaRegistry.js';
import { createToolPluginRegistry, type ArtifactDraft, type PluginAssembly } from './toolPlugins.js';

export interface ArtifactContext {
  db: DbLike;
  plugins: PluginAssembly;
  emit: (event: string, payload: unknown) => void;
}

export interface ArtifactContextDeps {
  root: string;
  emit?: (event: string, payload: unknown) => void;
  executorDeps?: ExecutorDeps;
}

export function createArtifactContext(db: DbLike, deps: ArtifactContextDeps): ArtifactContext {
  // 提示词版本先只追加同步，pre 阶段才能按版本取回配置。
  syncPromptVersions(db, loadPromptVersions(deps.root));
  return {
    db,
    plugins: createToolPluginRegistry({ root: deps.root, db, executorDeps: deps.executorDeps }),
    emit: deps.emit ?? (() => {}),
  };
}

export interface RunParams {
  toolId: string;
  material?: string;
  title?: string;
  count?: number;
  workspaceId?: string;
  approvalOutcome?: string;
  enforcement?: string;
}

interface ArtifactRow {
  id: string; workspace_id: string; tool_id: string; schema_version: string;
  content_json: string; session_id: string | null; preview_key: string | null; created_at: number | null;
}

export interface RunResult {
  id: string;
  toolId: string;
  schemaVersion: string;
  previewKey: string;
  promptVersion: number;
  steps: string[];
  content: Record<string, unknown>;
  auditInTranscript: number;
}

function toParams(payload: unknown): RunParams & Record<string, unknown> {
  const p = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown> : {};
  if (typeof p.toolId !== 'string' || !p.toolId) throw new AppError('INVALID_ARGUMENT', 'toolId 不合法');
  const out: RunParams & Record<string, unknown> = { toolId: p.toolId };
  if (typeof p.material === 'string') out.material = p.material;
  if (typeof p.title === 'string') out.title = p.title;
  if (typeof p.count === 'number') out.count = p.count;
  if (typeof p.workspaceId === 'string') out.workspaceId = p.workspaceId;
  return out;
}

export async function runArtifact(ctx: ArtifactContext, payload: unknown): Promise<RunResult> {
  const p = toParams(payload);
  const raw = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown> : {};
  if (!ctx.plugins.registry.ids().includes(p.toolId)) {
    throw new AppError('NOT_ENABLED', `创作工具未启用：${p.toolId}`);
  }
  const toolCtx = {
    workspaceId: p.workspaceId ?? 'default',
    approvalOutcome: raw.approvalOutcome,
    enforcement: raw.enforcement,
  };
  // 只传实际给出的参数：严格 Schema 会把值为 undefined 的未登记键当作自由文本拒绝。
  const params: Record<string, unknown> = {};
  if (typeof p.material === 'string') params.material = p.material;
  if (typeof p.title === 'string') params.title = p.title;
  if (typeof p.count === 'number') params.count = p.count;
  if (typeof p.workspaceId === 'string') params.workspaceId = p.workspaceId;
  const waterfall = await ctx.plugins.registry.runWaterfall(p.toolId, toolCtx, params);
  if (waterfall.denied) throw new AppError('APPROVAL_REJECTED', waterfall.reason ?? '工具被 guard 拒绝');
  const draft = waterfall.result as ArtifactDraft | null;
  if (!draft) throw new AppError('ARTIFACT_SCHEMA_INVALID', '工具未产出结构化产物');
  // 写库前复核 Schema；校验失败不做重试、不写半成品记录。
  validateArtifact(ctx.plugins.schemas, draft.schemaVersion, draft.content);
  const id = `art-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const createdAt = Date.now();
  withTransaction(ctx.db, () => {
    ctx.db.prepare('INSERT INTO artifacts (id, workspace_id, tool_id, schema_version, content_json, session_id, preview_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, draft.workspaceId, draft.toolId, draft.schemaVersion, JSON.stringify(draft.content), null, draft.previewKey, createdAt);
  });
  ctx.emit(EVENT_CHANNELS[3], { id, toolId: draft.toolId, schemaVersion: draft.schemaVersion, previewKey: draft.previewKey });
  return {
    id, toolId: draft.toolId, schemaVersion: draft.schemaVersion, previewKey: draft.previewKey,
    promptVersion: draft.promptVersion, steps: draft.steps, content: draft.content,
    auditInTranscript: ctx.plugins.approvals.transcriptEvents().length,
  };
}

export interface ArtifactSummary {
  id: string; toolId: string; schemaVersion: string; previewKey: string | null; createdAt: number | null;
}

export function listArtifacts(ctx: ArtifactContext, workspaceId = 'default'): ArtifactSummary[] {
  const rows = ctx.db.prepare('SELECT * FROM artifacts WHERE workspace_id = ? ORDER BY created_at DESC, id')
    .all(workspaceId) as ArtifactRow[];
  return rows.map((r) => ({
    id: r.id, toolId: r.tool_id, schemaVersion: r.schema_version, previewKey: r.preview_key, createdAt: r.created_at,
  }));
}

export interface PreviewResult {
  id: string;
  toolId: string;
  schemaVersion: string;
  previewKey: string | null;
  content: Record<string, unknown>;
  replay: {
    schema: Record<string, unknown>;
    prompt: { purpose: string; version: number; body: string; params: Record<string, unknown> };
  } | null;
}

/** 预览按 schema_version 渲染结构化数据；不解析自由文本。replay 给出所用模板与提示词版本。 */
export function previewArtifact(ctx: ArtifactContext, payload: unknown): PreviewResult {
  const p = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload as Record<string, unknown> : {};
  if (typeof p.id !== 'string' || !p.id) throw new AppError('INVALID_ARGUMENT', '产物 id 不合法');
  const row = ctx.db.prepare('SELECT * FROM artifacts WHERE id = ?').get(p.id) as ArtifactRow | undefined;
  if (!row) throw new AppError('INVALID_ARGUMENT', '产物不存在');
  const content = JSON.parse(row.content_json) as Record<string, unknown>;
  validateArtifact(ctx.plugins.schemas, row.schema_version, content);
  const config = ctx.plugins.tools.find((t) => t.id === row.tool_id);
  let replay: PreviewResult['replay'] = null;
  if (config) {
    const prompt = getPromptVersion(ctx.db, row.tool_id, config.promptPurpose, config.promptVersion);
    replay = {
      schema: ctx.plugins.schemas.get(row.schema_version) as unknown as Record<string, unknown>,
      prompt: { purpose: prompt.purpose, version: prompt.version, body: prompt.body, params: prompt.params },
    };
  }
  return {
    id: row.id, toolId: row.tool_id, schemaVersion: row.schema_version,
    previewKey: row.preview_key, content, replay,
  };
}
