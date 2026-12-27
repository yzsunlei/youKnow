# 借鉴设计登记 · youKnow

> 纪律：**只借鉴设计，不复制源码**。新工程重新编号 D01…，「是否复制代码」一律「否」；
> 由「否」改「是」须先取得书面授权并在此登记凭证，否则禁止合并（`compliance:check` 会阻断）。
> 本表沿用 pyEdu 的表格格式，但两个工程互不复用代码。

| 编号 | 借鉴点 | 来源项目 | 来源位置 | 本仓库落点 | 是否复制代码 |
| --- | --- | --- | --- | --- | --- |
| D01 | 服务装配顺序（先协议/配置，后服务、IPC、窗口） | DeepSeek Harness 0.2.2-rc.5（MIT）／Reviva 1.5.2（设计概念） | `electron/main.js` 概念 | `electron/src/server/serviceAssembly.ts`、`apps/desktop/electron/main.ts` | 否 |
| D02 | 单通道流式事件 + 前端按类型分发 | DeepSeek Harness 0.2.2-rc.5（MIT）／Reviva 1.5.2（设计概念） | `session.event` 概念 | `electron/src/server/ipc.ts`（`agent:chunk` 分发契约） | 否 |
| D03 | 工具面分层过滤 | Reviva 1.5.2（设计概念） | `toolSelection.js` 概念 | `electron/src/bridge/pluginRegistry.ts`（已审查插件 + 三段 waterfall） | 否 |
| D04 | 审批中断与恢复 | DeepSeek Harness 0.2.2-rc.5（MIT）／Reviva 1.5.2（设计概念） | `ctx.approval` 概念 | `electron/src/bridge/approvalBridge.ts`、`electron/src/compliance/threeLayerDefense.ts` | 否 |
| D05 | 事件溯源留痕（仅追加日志为会话真源） | DeepSeek Harness 0.2.2-rc.5（MIT） | `SessionEvent` / JSONL provider 概念 | `electron/src/bridge/sessionLogSync.ts`（概念层，非代码复制） | 否 |
| D06 | 工作台布局（图标栏 / 侧栏 / 主区 / 右栏） | Reviva 1.5.2（设计概念） | 工作台外壳形态 | `apps/desktop/src/components/WorkbenchLayout.vue` | 否 |
| D07 | 学习台三栏与步骤时间线形态 | Reviva 1.5.2（设计概念） | 学习台视图概念 | `apps/desktop/src/components/chat/StepTimeline.vue` | 否 |
| D08 | 检索 → 上下文包 → 引用回指（简化版） | Reviva 1.5.2（设计概念） | 检索链路概念 | `electron/src/source/retrieval.ts` | 否 |
| D09 | 创作工具三形态与产物 Schema / 提示词版本索引 | Reviva 1.5.2（设计概念）／DeepSeek Harness 0.2.2-rc.5（MIT） | 创作工具与 `ctx.tools` 概念 | `electron/src/artifacts/toolPlugins.ts`、`harness/plugins/tools.json` | 否 |
| D10 | 提案制知识维护（来源必填、人工审核后写页） | Reviva 1.5.2（设计概念） | 知识库维护流程概念 | `electron/src/wiki/proposeUpdate.ts` | 否 |
| D11 | citation 锚点回指到来源与切块 | Reviva 1.5.2（设计概念） | 引用回指概念 | `electron/src/wiki/citation.ts` | 否 |
| D12 | Wiki 页面 Lint / 语义审计思路（只读工具） | Reviva 1.5.2（设计概念） | 页面审计概念 | `electron/src/wiki/lint.ts`、`electron/src/wiki/semanticAudit.ts` | 否 |
| D13 | 自定义 Agent / Skill 配置模型（提示词 / 模型 / 技能 / 工具绑定） | DeepSeek Harness 0.2.2-rc.5（MIT）／Reviva 1.5.2（设计概念） | 自定义 Agent 与 `ctx.skills` 概念 | `electron/src/agents/agentConfig.ts`、`harness/plugins/agents.json` | 否 |
| D14 | `ctx.skills` 宿主层 + scope 层四级优先级本地发现 | DeepSeek Harness 0.2.2-rc.5（MIT） | skills provider / `skills/change` 概念 | `electron/src/agents/skillDiscovery.ts` | 否 |
| D15 | `ctx.mcpManager` 每服务器一个连接插件 | DeepSeek Harness 0.2.2-rc.5（MIT） | MCP 服务器连接插件概念 | `electron/src/agents/mcpManager.ts` | 否 |
| D16 | 子代理工具面收敛与协作状态插件按 scope 生效 | DeepSeek Harness 0.2.2-rc.5（MIT） | `SubagentActivation` / Goal-Todo-Plan 状态插件概念 | `electron/src/agents/subagentGuard.ts` | 否 |
| D17 | 高级能力按价值排序、独立可开关且可整体裁剪的插件化组织 | Reviva 1.5.2（设计概念） | 高级能力分期与可裁剪插件概念 | `electron/src/advanced/capabilityRuntime.ts`、`harness/plugins/advanced.json` | 否 |
| D18 | 本地网关（OpenAI / Responses 兼容）仅绑本机地址、出网面明确且可关闭 | Reviva 1.5.2（设计概念） | 本地网关与出网面概念 | `electron/src/advanced/networkBoundary.ts` | 否 |
| D19 | 成长画像与应用自管理工具只用本机业务库与会话派生数据 | Reviva 1.5.2（设计概念） | 画像 / 自管理工具概念 | `electron/src/advanced/growthProfile.ts`、`electron/src/advanced/selfManage.ts` | 否 |
| D20 | 设置中心（主题 / 强调色 / 自定义 CSS）与用量成本可视化 | Reviva 1.5.2（设计概念） | 设置视图与用量面板概念 | `electron/src/release/settingsStore.ts`、`apps/desktop/src/views/SettingsView.vue` | 否 |
| D21 | 全量备份（业务库 + 会话日志）/ 软删除回收站 / 多工作区归属隔离 | Reviva 1.5.2（设计概念）／DeepSeek Harness 0.2.2-rc.5（MIT） | 备份 / 回收站 / 工作区概念 | `electron/src/release/fullBackup.ts`、`electron/src/release/workspaces.ts` | 否 |
| D22 | 升级五步门禁与 CI 构建 lane 顺序门禁 | DeepSeek Harness 0.2.2-rc.5（MIT） | 版本钉与回归流程概念 | `electron/src/release/releaseGate.ts`、`build/ci-lanes.json` | 否 |

## 许可备忘

- **DeepSeek Harness 0.2.2-rc.5**：MIT，开发者预览版、无 GA 稳定版、未经安全审计；本工程经 `harness/VERSION` 钉版本 + 校验和，以独立进程接入，不修改上游源码。
- **Reviva 1.5.2**：AGPL-3.0 + 商业授权双授权。本工程**不**引入其源码、依赖、vendored 目录、内置资产（PROMPT、config、PPT 模板与动画素材、officecli、内置 Python、`docs/images`）、品牌与商标；上表仅登记设计概念，落点均为 clean-room 自研。
- M1 已追加 D06 / D07 / D08（工作台布局、学习台三栏与步骤时间线、检索→上下文包→引用回指简化版）；
  M2 模块 05 追加 D09（创作工具三形态与产物 / 提示词版本索引）。
- 模块 06 规格起草时写的 D09 / D10 / D11 是当时的起号，实际 D09 已由模块 05 占用；
  按「新工程从 D01 连续起号」纪律顺延为 **D10 提案制知识维护、D11 citation 锚点回指、D12 Wiki 页面 Lint / 语义审计思路**，
  编号不跳号、不复用。
- M4 模块 07 追加 D13–D16（自定义 Agent/Skill 配置、`ctx.skills` 四级优先级发现、`ctx.mcpManager` 每服务器连接插件、
  子代理工具面收敛）；内置 Agent / Skill 资产均为自制，`compliance:check` 新增内置资产来源门禁。
  M5 模块 08 追加 D17–D19（高级能力可裁剪插件化组织、本地网关仅本机绑定与可关闭出网面、
  成长画像与自管理只用本机数据）；八项能力默认不加载、二进制 / SDK 均未引入，
  `compliance:check` 新增高级能力默认不加载 / 出网总闸 / SDK 单独审计门禁。
- M6 模块 10 追加 D20–D22（设置中心与用量成本可视化、全量备份/软删除回收站/多工作区归属、
  升级五步门禁与 CI lane 顺序门禁）；`compliance:check` 新增 `releaseGate` 全量复核门禁，
  README 如实披露「安装包产物 not-built、可发版=false、M5 能力未启用」。
- 借鉴登记起号规则（D12 待拍板项）：新工程重新编号 D01…，本表已按此执行。
