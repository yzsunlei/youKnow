# M2 · 模块 05 创作工具与产物体系

> 记录时间：2026-12-27。对应 `.trae/specs/youKnowV1/05-creation-tools/` 三件套；依赖 03、04，复用 02 的桥接与 09 的门禁。

## 实现范围

| 规格任务 | 落点 |
| --- | --- |
| 5.1 插件框架 | `harness/plugins/tools.json`、`electron/src/artifacts/toolPlugins.ts`、`artifact:ready` 事件通道 |
| 5.2 首批 3 个工具 | `harness/plugins/schemas/*.json`、`electron/src/artifacts/executors.ts`、`apps/desktop/src/components/artifacts/` |
| 5.3 产物与提示词版本 | `electron/src/artifacts/{artifactService,promptVersions,schemaRegistry,handlers}.ts`、`artifacts:run/list/preview` |
| 5.4 显隐与配置 | `harness/profiles/cordis.patch.yml` 的 `toolVisibility`、`docs/patch-coverage.md`、增强后的 `checkPatchScope` |
| 5.5 前端与验证 | `apps/desktop/src/views/ArtifactsView.vue`、`apps/desktop/src/components/chat/PreviewFrame.vue`、`tests/artifacts-*.test.ts` |

## 关键设计口径

- **配置即扩展**：工具清单、产物 Schema、提示词版本分别是 `tools.json` / `schemas/*.json` / `prompts/creation.json`；
  运行时 `createToolPluginRegistry()` 读配置后逐条 `defineTool(...)` 并经 02 的 `PluginRegistry.register({ reviewed: true })` 登记，
  `pre` / `execute` / `post-execute` 三段 waterfall 与 ToolGuard 全部沿用 02，不另造实现。
  **三种执行形态对应 `executors.ts` 里三个已登记 executor，插件只声明 `executor` 名，运行时查表分发**，
  没有 `switch (toolId)` 或按工具 id 的运行时分支；新增同类工具只加三条配置，运行时文件零改动。
- **三形态（首批）**：`quiz` → `structured-json`（结构化 JSON 产物）；`flashcards` → `builtin-agent`
  （`agentRunner` seam，默认本地确定性组装）；`mindmap` → `render-service`（`externalRenderer` seam，
  静态 HTML 预览，禁止脚本与远端资源）。三种均为本地、断网可用，与 03 的凭据 / 上下文包 seam 口径一致，
  **M2 不做真实模型调用、不接真实外部渲染服务**。
- **产物校验**：`schemaRegistry` 登记 `schema_version`，`checkSchema()` 为自研最小 JSON Schema 子集
  （`type` / `required` / `properties` / `items` / `minItems`），**未登记属性视为自由文本一并拒绝**。
  校验发生在 `postExecute` 与写库前两次，失败返回 `ARTIFACT_SCHEMA_INVALID`，事务外抛错，不写半成品 `artifacts` 记录，
  也没有「AI 自动重写直到通过」的重试循环。
- **版本与可重放**：`prompt_versions` 由 `syncPromptVersions()` 只追加同步；库中已有版本被改写即拒绝。
  `artifacts` 记录 `schema_version` 与 `preview_key`，`artifacts:preview` 的 `replay` 字段按
  `artifacts.schema_version` + `prompt_versions.version` 取回 Schema 定义与提示词正文 / params。
  缺版本返回 `PROMPT_VERSION_MISSING`。
- **显隐与排序**：`cordis.patch.yml` 新增 `toolVisibility` 整块（`enabled` / `order` / `deny`），
  `readToolVisibility()` 只接受本工程声明的行内列表子集；`createToolPluginRegistry()` 按 `order` 登记 `enabled` 中的工具，
  对 `deny` 调用 `guard.deny()` 单调拒绝。`checkPatchScope()` 现逐键比对 patch 顶层键与 `docs/patch-coverage.md` 覆盖表，
  **新增键未登记返回 `PATCH_SCOPE_UNDOCUMENTED`**；`npm run dump-config` 输出组合树与全部顶层键。
- **安全**：`mindmap` 配置 `dangerous: true`，`pre` 阶段调用 `evaluateDangerousCall()` 走三层防线；
  审批 `ask` / `decide` 成对入 `ApprovalBridge` 审计且 `transcriptEvents()` 恒为空（不进模型 transcript）。
  Windows `partial` 下 `workspace-write-tools` 消费方一律 `SANDBOX_PARTIAL_UNSAFE` 拒绝；
  仅在注入 `enforcement: full` 且 `approvalOutcome: allowed-once` 时一次性放行（不得永久提权），
  `rejected` / `cancelled` / `unavailable` 全部 fail closed。
- **IPC 与前端**：`M2_ENABLED_DOMAINS = M1 + artifacts`；`artifacts:list` 随 patch 下发工具清单，
  前端不写显隐分支。`ArtifactsView` 按 `previewKey` 查 `PREVIEWS` 组件表渲染，
  `PreviewFrame`（03 预览骨架补齐）提供文本 / 静态 HTML 两态，HTML 走 `sandbox=""` 的 iframe srcdoc。
- **借鉴登记**：D09「创作工具三形态与产物 Schema / 提示词版本索引」→ `electron/src/artifacts/toolPlugins.ts`、
  `harness/plugins/tools.json`，设计概念，「是否复制代码」=「否」；自制提示词 / Schema 已在 `NOTICE` 登记来源。

## 验证结果

- `npm run check`：typecheck + lint + Vitest 全绿，**31 个测试文件 140 例**（模块 05 新增 5 个文件 23 例）。
  `tests/artifacts-*.test.ts` 覆盖三形态用例、Schema 回归、扩展验证用例、patch 组合树检查、
  危险调用审批与 guard、真实 SQLite + 真实 IPC 的 run/list/preview 与 `artifact:ready`。
- `npm run lint`：扫描 79 个文件、16 个错误码，无禁用模式。
- `npm run compliance:check`：借鉴登记 D01–D09 共 9 条覆盖率 100%、clean-room 扫描 140 文件 0 命中、
  许可 9 依赖 / NOTICE 12 行、版本钉一致、patch 范围已文档化、遥测关闭。
- `npm run dump-config`：4 层组合树、7 个顶层键（含 `toolVisibility`），覆盖表逐键核对通过。
- `npm run doctor`（导出 `DSH_TELEMETRY_DISABLED=1`）：`ok=true`，Node 24.9.0 / pnpm 11.28.5 /
  dsh `0.2.2-rc.5` 校验和一致 / better-sqlite3 已加载。

**扩展验证用例结论**：在临时 root 里只往 `tools.json` / `prompts/creation.json` 加配置、
并在 patch 的 `enabled` / `order` 放行，即登记出第 4 个工具且产物通过 Schema 校验；
`executorIds()` 与运行时文件均无改动。

## 仍未验证

- 真实 dsh 进程下的模型对话与日志重放（M1 起即未做）；真实内置 Agent / 外部渲染服务接入。
- Windows 安装包（携带 Node/pnpm/prebuilt）安装 / 升级演练与交付下载策略。
- AppContainer 令牌、PTY 替代路径；`partial` 之外强制完整性 `full` 的实机来源。
