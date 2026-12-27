/** 从纯配置构造 ctx.tools 插件并经 02 的 PluginRegistry 登记；本文件不含按工具 id 的分支。 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ApprovalBridge, type ApprovalOutcome } from '../bridge/approvalBridge.js';
import { checkPatchScope, readToolVisibility } from '../bridge/patchGovernance.js';
import { defineTool, PluginRegistry, type ToolContext, type ToolDefinition, type ToolSchema } from '../bridge/pluginRegistry.js';
import { evaluateDangerousCall, type Enforcement } from '../compliance/threeLayerDefense.js';
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import { runExecutor, type ExecutorDeps } from './executors.js';
import { getPromptVersion } from './promptVersions.js';
import { checkSchema, loadSchemaRegistry, validateArtifact, type ArtifactSchema, type SchemaRegistry } from './schemaRegistry.js';

export interface ToolConfig {
  id: string;
  form: string;
  executor: string;
  schemaVersion: string;
  promptPurpose: string;
  promptVersion: number;
  preview: string;
  dangerous: boolean;
  input: ArtifactSchema;
}

export interface PluginAssembly {
  registry: PluginRegistry;
  tools: ToolConfig[];
  schemas: SchemaRegistry;
  approvals: ApprovalBridge;
  visibility: ReturnType<typeof readToolVisibility>;
}

export interface PluginAssemblyDeps {
  root: string;
  db: DbLike;
  executorDeps?: ExecutorDeps;
}

export interface ArtifactDraft {
  toolId: string;
  schemaVersion: string;
  content: Record<string, unknown>;
  previewKey: string;
  promptVersion: number;
  workspaceId: string;
  steps: string[];
}

export function loadToolConfigs(root: string): ToolConfig[] {
  const file = path.join(root, 'harness', 'plugins', 'tools.json');
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { forms: string[]; tools: ToolConfig[] };
  const forms = new Set(parsed.forms);
  const ids = new Set<string>();
  for (const tool of parsed.tools) {
    if (!/^[a-z][a-z0-9-]*$/.test(tool.id) || ids.has(tool.id)) {
      throw new AppError('INVALID_ARGUMENT', `工具 id 不规范或重复：${tool.id}`);
    }
    ids.add(tool.id);
    if (!forms.has(tool.form)) throw new AppError('INVALID_ARGUMENT', `执行形态未声明：${tool.form}`);
  }
  return parsed.tools;
}

function orderedTools(configs: ToolConfig[], visibility: ReturnType<typeof readToolVisibility>): ToolConfig[] {
  const enabled = new Set(visibility.enabled);
  const byId = new Map(configs.map((c) => [c.id, c]));
  const ordered = visibility.order.filter((id) => enabled.has(id) && byId.has(id))
    .map((id) => byId.get(id) as ToolConfig);
  // order 未列出的已启用工具按配置顺序补齐，仍是配置驱动而非运行时分支。
  for (const c of configs) if (enabled.has(c.id) && !ordered.includes(c)) ordered.push(c);
  return ordered;
}

/** 登记前先过 patch 覆盖范围门禁；未文档化返回 PATCH_SCOPE_UNDOCUMENTED。 */
export function createToolPluginRegistry(deps: PluginAssemblyDeps): PluginAssembly {
  const scope = checkPatchScope(deps.root);
  if (!scope.ok) throw new AppError('PATCH_SCOPE_UNDOCUMENTED', scope.problems.join('；'));
  const visibility = readToolVisibility(deps.root);
  const schemas = loadSchemaRegistry(deps.root);
  const configs = loadToolConfigs(deps.root);
  const approvals = new ApprovalBridge();
  const registry = new PluginRegistry();
  for (const id of visibility.deny) registry.guardRef.deny(id, 'patch toolVisibility.deny 单调拒绝');

  for (const config of orderedTools(configs, visibility)) {
    if (!schemas.has(config.schemaVersion)) {
      throw new AppError('ARTIFACT_SCHEMA_INVALID', `产物 Schema 未登记：${config.schemaVersion}`);
    }
    const definition = defineTool<Record<string, unknown>, ArtifactDraft>({
      id: config.id,
      schema: config.input as ToolSchema,
      pre(ctx: ToolContext, params) {
        const problems = checkSchema(config.input, params);
        if (problems.length) throw new AppError('INVALID_ARGUMENT', problems.slice(0, 3).join('；'));
        const prompt = getPromptVersion(deps.db, config.id, config.promptPurpose, config.promptVersion);
        const workspaceId = typeof params.workspaceId === 'string' && params.workspaceId
          ? params.workspaceId : ctx.workspaceId ?? 'default';
        const steps = ['pre'];
        if (config.dangerous) {
          const outcome = (ctx.approvalOutcome ?? 'unavailable') as ApprovalOutcome;
          const enforcement = (ctx.enforcement ?? 'partial') as Enforcement;
          const defense = evaluateDangerousCall({
            mode: 'workspace-write', policy: 'ask', guardDenied: registry.guardRef.isDenied(config.id),
            guardReason: registry.guardRef.reason(config.id),
            approvalOutcome: outcome, enforcement, consumerId: 'workspace-write-tools',
          });
          // 审批事件成对入日志，但绝不进模型 transcript。
          const requestId = randomUUID();
          approvals.ask({ requestId, callId: config.id, toolId: config.id, reason: '创作工具带破坏性执行' });
          approvals.decide(requestId, outcome);
          steps.push(...defense.steps);
          if (!defense.allowed) throw new AppError(defense.errCode === 0 ? 'INVALID_ARGUMENT' : defense.errCode, defense.reason);
        }
        return { ...params, workspaceId, __prompt: prompt, __steps: steps };
      },
      async execute(_ctx, params) {
        const prompt = params.__prompt as ReturnType<typeof getPromptVersion>;
        const steps = params.__steps as string[];
        const { __prompt: _p, __steps: _s, ...rest } = params;
        const result = await runExecutor(config.executor, {
          toolId: config.id, params: rest, prompt, schemaVersion: config.schemaVersion, preview: config.preview,
        }, deps.executorDeps ?? {});
        steps.push('execute');
        return {
          toolId: config.id, schemaVersion: config.schemaVersion, content: result.content,
          previewKey: result.previewKey, promptVersion: prompt.version,
          workspaceId: typeof rest.workspaceId === 'string' ? rest.workspaceId : 'default',
          steps,
        };
      },
      postExecute(_ctx, result) {
        validateArtifact(schemas, result.schemaVersion, result.content);
        result.steps.push('post-execute');
        return result;
      },
    });
    registry.register(definition as unknown as ToolDefinition<unknown, ArtifactDraft>, { reviewed: true, reviewedBy: 'M2' });
  }
  return { registry, tools: orderedTools(configs, visibility), schemas, approvals, visibility };
}
