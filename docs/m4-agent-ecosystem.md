# M4 · 模块 07 Agent 生态与扩展

> 记录时间：2026-12-27。对应 `.trae/specs/youKnowV1/07-agent-ecosystem/` 三件套；依赖 03 的模型配置、05 的插件框架、06 的 `ctx.skills` 手册索引与 02 的 `pluginRegistry`。

## 实现范围

| 规格任务 | 落点 |
| --- | --- |
| 7.1 Agent 与 Skill 索引 | `electron/src/agents/{agentConfig,agentRuntime,agentProfiles,skillDiscovery,agentService,handlers}.ts`；`db/migrations/v004_agents.sql`（M0 已建 `agent_profiles` / `skill_index`） |
| 7.2 MCP 与扩展能力 | `electron/src/agents/{mcpManager,subagentGuard,agentPlugins,healthProbes}.ts`、`harness/plugins/agents.json`、`docs/mcp-gaps.md` |
| 7.3 前端与资产审查 | `apps/desktop/src/views/AgentsView.vue`、`electron/src/agents/assetAudit.ts`（接入 `compliance:check`） |
| 7.4 验证 | `tests/agents-*.test.ts` |
| 配置扩展（Spec 总纲 §9） | `cordis.patch.yml` 的 `agentEcosystem` 整块、`docs/patch-coverage.md`、`readAgentEcosystem()` |

## 关键设计口径

- **配置即扩展，无运行时分支**：`agents.json` 声明 `capabilities`（每条给 `executor` 名）、四级 `skillScopes`、
  4 个自制内置 Agent、自制 `skills`、`mcpServers`（每服务器一个连接插件）、`mcpUnsupported`、
  `subagent.excludedGlobalTools`、`bindableTools`、`healthChecks` 与 `executors` 查表名。
  `electron/src/agents/agentPlugins.ts` 的 `AGENT_EXECUTORS` 是五类原子能力的查表，
  装配时按 capability id / executor 名查表登记 `defineTool`，**没有 `switch(capability)` 或按 Agent id 的分支**；
  三段 waterfall 与 ToolGuard 全部沿用 02 的 `PluginRegistry`。
  `agentEcosystem` patch 整块用 `enabled` / `default` / `deny` 控制能力挂载与默认 scope，
  `deny` 走 `ToolGuard` 单调拒绝；`checkPatchScope()` 逐键比对覆盖表。
- **自定义 Agent 是配置能力**：`agents:save` 先 `validateAgentProfile()` 强校验，
  skills 只认 `skill_index` 中已启用的自制手册、tools 只认 `bindableTools` 白名单，
  然后经 `agent-profile-save` 执行形态的 waterfall 在**单事务**里写 `agent_profiles`；
  与内置 Agent id 冲突 / 重复 id 一律 `INVALID_ARGUMENT` 且不写半成品。
  内置 4 个学习向 Agent（学习教练 / 出题助手 / 阅读笔记员 / 知识整理员）与提示词**全部自撰**，
  `syncBuiltinAgents()` 只追加同步、已有版本被改写即拒绝。
- **`ctx.skills` 四级优先级与非递归发现**：`project-dsh`(100, host) > `project-agents`(200, scope)
  > `user-dsh`(400, host) > `user-agents`(500, scope)，优先级严格递增且宿主层 / scope 层齐备。
  `SkillIndex.discover()` 只扫描每个 scope 目录的**下一层** `<name>/SKILL.md`，**不做递归通配发现**；
  配置声明的自制手册优先于同 scope 目录发现，同 id 由数值小的优先级胜出。
  `skills/change` 不带 diff：`SkillIndex.change()` 只递增 version 并返回 `{ changed: true }`，
  消费方必须重新 `snapshot()` 重取；`SkillSnapshot.diffIncluded` 恒为 `false`。
- **`ctx.mcpManager` 唯一管理面**：每台服务器一个 `ConnectionPlugin`，贡献普通 Harness 工具；
  **不发布 / 不依赖全局 `ctx.mcp`**。四项不支持能力（提示词模板 / 人工输入征询 / 基于任务的执行 / 资源订阅）
  逐条登记并统一返回 `MCP_CAPABILITY_UNSUPPORTED`，细节见 `docs/mcp-gaps.md`。
  `connect` / `probe` / `invoke` 为本地确定性 seam，**不发起真实网络请求**。
- **子代理工具面收敛**：`activateSubagent()` 按配置里的 `excludedGlobalTools` 过滤工具面，
  `assertToolSurface()` 可二次断言；Compaction / Goal / Todo / Plan / Schedule / Jobs 状态插件
  按 scope 以 `{ id, scope }` 生效，不与主代理共享全局自管理面。
- **健康检查可诊断且不暴露凭据**：`runHealthProbes()` 按 `healthChecks` 查表执行四项探针
  （`agent-profiles` / `skill-index` / `mcp-connections` / `subagent-tool-surface`），
  每项与整体结果都过 `assertNoSecretFields()`：命中凭据字段名、`sk-` 形态明文或 endpoint 即拒绝输出；
  `hasCredential` 只给布尔值。
- **内置资产来源门禁**：`assetAudit.ts` 扫描内置 Agent 提示词与自制 Skill 手册内容，
  命中受保护品牌 / 内置 PROMPT 资产 / vendored / 模板与素材标志即拒绝；
  结果 `builtinAssets` 接入 `runComplianceCheck()` 的 `checks` 与 `problems`，`compliance:check` 合并门禁生效。
- **IPC**：`M4_ENABLED_DOMAINS = M3 + agents`；`agents` 域在规格 `save` / `list` 之外增加模块内动作
  `health` / `skills` / `mcp` / `invoke`，不引入新域、不改 preload 白名单机制。
  `AgentsView` 覆盖 Agent 列表与编辑、Skill 管理、MCP 服务器配置与健康检查面板。
- **借鉴登记顺延**：按登记表「后续期次从 D13 起」追加 **D13 自定义 Agent/Skill 配置模型、
  D14 `ctx.skills` 四级优先级发现、D15 `ctx.mcpManager` 每服务器连接插件、
  D16 子代理工具面收敛与协作状态插件 scope 生效**，均为概念层、「是否复制代码」=「否」；
  自制配置与手册已在 `NOTICE` 登记来源。

## 验证结果

- `npm run check`：typecheck + lint + Vitest 全绿，**42 个测试文件 186 例**（模块 07 新增 6 个文件 24 例）。
  `tests/agents-*.test.ts` 覆盖配置强校验与扩展验证、四级优先级非递归发现与 `skills/change` 重取、
  MCP 连接插件 / 不支持项 / 凭据不泄露、子代理工具面收敛、内置资产审计、
  真实 SQLite + 真实 IPC 的「创建 Agent + 绑定自制 Skill + MCP 接入外部工具并调用 + 健康检查」闭环。
- `npm run lint`：扫描 105 个文件、17 个错误码（新增 `MCP_CAPABILITY_UNSUPPORTED`），无禁用模式。
- `npm run compliance:check`：借鉴登记 D01–D16 共 16 条覆盖率 100%、clean-room 扫描 183 文件 0 命中、
  **内置资产扫描 6 项 0 命中**、许可 9 依赖 / NOTICE 12 行、版本钉一致、patch 范围已文档化、遥测关闭。
- `npm run dump-config`：4 层组合树、9 个顶层键（新增 `agentEcosystem`），覆盖表逐键核对通过。
- `npm run doctor`（导出 `DSH_TELEMETRY_DISABLED=1`）：`ok=true`，Node 24.9.0 / pnpm 11.28.5 /
  dsh `0.2.2-rc.5` 校验和一致 / better-sqlite3 已加载。

**扩展验证用例结论**：临时 root 里只往 `agents.json` 加一条内置 Agent、一台 MCP 服务器与白名单工具，
即登记出第 5 个内置 Agent、第 3 个连接插件与新工具，`agentExecutorIds()` 与运行时文件均无改动；
`agentEcosystem.deny` 整块把 `health` 拒绝后对应 executor 不挂载且走 ToolGuard 单调拒绝。
**Skill / 子代理 / MCP 用例结论**：四级优先级数值小者覆盖同 id、深层 `SKILL.md` 不进入索引；
`skills/change` 返回无 diff 通知且 `snapshot()` 版本递增；子代理工具面剔除全部 7 个全局自管理类工具，
协作状态插件按 scope 标注；四项不支持能力逐一返回 `MCP_CAPABILITY_UNSUPPORTED`，
健康检查与所有列表输出不含 endpoint、凭据字段名与 `sk-` 形态明文。

## 仍未验证

- 真实 MCP HTTP/SSE 网络调用与真实网络凭据流转（M4 走本地确定性 seam）。
- 真实 dsh 进程下的 Subagent / `SubagentActivation`、Compaction、Goal/Todo/Plan 协作状态插件端到端。
- AI 生成 Skill 的真实模型调用（M4 为本地草稿 seam，不写 `skill_index`）。
- Windows 安装包安装 / 升级演练、AppContainer 令牌与 PTY 替代路径；真实 dsh 进程端到端对话仍未验证。
