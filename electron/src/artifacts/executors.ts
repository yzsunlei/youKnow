/**
 * 三种执行形态的 executor 查表：插件在 tools.json 声明 executor 名，运行时只做查表分发，
 * 不写 `switch (toolId)` 或按工具 id 的运行时分支；新增同类工具不改本文件。
 * M2 全部为本地确定性实现（与 03 的凭据 / 上下文包 seam 口径一致，不做真实模型调用）。
 */
import { AppError } from '../server/errors.js';
import type { PromptVersion } from './promptVersions.js';

export interface ExecutorInput {
  toolId: string;
  params: Record<string, unknown>;
  prompt: PromptVersion;
  schemaVersion: string;
  preview: string;
}

export interface ExecutorResult {
  content: Record<string, unknown>;
  previewKey: string;
}

export interface MindmapNode { id: string; label: string; parentId: string; anchor: string }

/** 内置 Agent 型与需外部服务 / 渲染型的可注入 seam；默认实现均本地、断网可用。 */
export interface ExecutorDeps {
  agentRunner?: (input: ExecutorInput, sentences: string[]) => { front: string; back: string; anchor: string }[];
  externalRenderer?: (nodes: MindmapNode[], title: string) => string;
}

export type Executor = (input: ExecutorInput, deps: ExecutorDeps) => ExecutorResult | Promise<ExecutorResult>;

function splitSentences(material: string): string[] {
  return material.split(/[。！？!?\n；;]+/).map((s) => s.trim()).filter((s) => s.length > 0);
}

function countOf(params: Record<string, unknown>, fallback: number): number {
  const raw = params.count;
  const n = typeof raw === 'number' && Number.isInteger(raw) ? raw : fallback;
  return Math.max(1, Math.min(n, 12));
}

function materialOf(params: Record<string, unknown>): string[] {
  const material = typeof params.material === 'string' ? params.material : '';
  const sentences = splitSentences(material);
  if (!sentences.length) throw new AppError('INVALID_ARGUMENT', '材料为空，无法生成产物');
  return sentences;
}

/** 结构化 JSON 产物：直接产出登记 Schema 内的对象，不返回自由文本。 */
const structuredJson: Executor = (input) => {
  const sentences = materialOf(input.params);
  const count = countOf(input.params, Number(input.prompt.params.count ?? 3));
  const questions = Array.from({ length: count }, (_, i) => {
    const s = sentences[i % sentences.length] as string;
    return {
      stem: `下列关于「${s.slice(0, 20)}」的表述，哪一项与资料一致？`,
      options: [s, '资料未提及该结论', '与资料表述相反'],
      answerIndex: 0,
      explanation: `资料原句：${s}`,
    };
  });
  return { content: { title: '资料测验', questions }, previewKey: input.preview };
};

/** 内置 Agent 型：经 agentRunner seam 组装，可替换为真实 Agent 而不动外层。 */
const builtinAgent: Executor = (input, deps) => {
  const sentences = materialOf(input.params);
  const count = countOf(input.params, Number(input.prompt.params.count ?? 4));
  const selected = sentences.slice(0, Math.min(count, sentences.length));
  const cards = deps.agentRunner
    ? deps.agentRunner(input, selected)
    : selected.map((s, i) => ({
      front: `概念 ${i + 1}：${s.slice(0, 20)}`,
      back: s,
      anchor: `#s${i + 1}`,
    }));
  return { content: { title: '资料闪卡', cards }, previewKey: input.preview };
};

/** 需外部服务或渲染型：节点树由本地构造，HTML 经 externalRenderer seam 生成。 */
const renderService: Executor = (input, deps) => {
  const sentences = materialOf(input.params);
  const title = typeof input.params.title === 'string' && input.params.title
    ? input.params.title : '资料思维导图';
  const depth = Number(input.prompt.params.maxDepth ?? 3);
  const nodes: MindmapNode[] = [
    { id: 'root', label: title, parentId: '', anchor: '#root' },
    ...sentences.slice(0, Math.max(1, depth * 2)).map((s, i) => ({
      id: `n${i + 1}`, label: s.slice(0, 40), parentId: 'root', anchor: `#s${i + 1}`,
    })),
  ];
  const render = deps.externalRenderer ?? ((ns, t) => `<h3>${t}</h3><ul>${ns.filter((n) => n.parentId === 'root').map((n) => `<li>${n.label}</li>`).join('')}</ul>`);
  const html = render(nodes, title);
  // 静态预览：不执行脚本、不加载远端资源；不解析自由文本当产物。
  if (/<script|https?:\/\//i.test(html)) throw new AppError('ARTIFACT_SCHEMA_INVALID', '预览 HTML 含脚本或远端资源');
  return { content: { title, nodes, html }, previewKey: input.preview };
};

export const EXECUTORS: Readonly<Record<string, Executor>> = {
  'structured-json': structuredJson,
  'builtin-agent': builtinAgent,
  'render-service': renderService,
};

export function executorIds(): string[] {
  return Object.keys(EXECUTORS);
}

export function runExecutor(name: string, input: ExecutorInput, deps: ExecutorDeps = {}): Promise<ExecutorResult> {
  const executor = EXECUTORS[name];
  if (!executor) throw new AppError('INVALID_ARGUMENT', `执行形态未登记：${name}`);
  return Promise.resolve(executor(input, deps));
}
