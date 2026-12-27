# youKnow · AI 学习工作台

> Windows 单机桌面应用；基于 DeepSeek Harness（`dsh`，MIT）作本地运行时内核，外层为 clean-room 自研的 Electron + Vue 3 工作台。
> 许可：MIT。借鉴设计逐条登记在 `LICENSES/borrowed-designs.md`，「是否复制代码」一律「否」。

## 分期覆盖策略

本项目不追求「保持某个既有项目的大部分功能」，而是按 M0–M6 分期补齐**最小学习闭环**，每期独立验收、独立回退。

| 里程碑 | 内容 | 当前状态 |
| --- | --- | --- |
| M0 | 工程骨架、dsh 桥接、合规基线、Windows 可行性 Spike | **Go 已拍板**；实机证据与剩余项见 `docs/m0-spike.md` |
| M1 | 对话工作台 + 资料 / 笔记 / 检索 + 首个可开源版本 | 模块 03 / 04 已落地并跑通 U1→U5 闭环（见 `docs/m1-chat-workspace.md`、`docs/m1-source-notes.md`） |
| M2 | 创作工具首批 3 个（测验 / 闪卡 / 思维导图） | 模块 05 已落地（见 `docs/m2-creation-tools.md`）；后续批次按配置扩展 |
| M3 | Wiki 知识库与提案制 | 模块 06 已落地（见 `docs/m3-wiki-proposal.md`）；三档检索 / 提案审核 / 只读审计可用 |
| M4 | Agent 生态与扩展 | 模块 07 已落地（见 `docs/m4-agent-ecosystem.md`、`docs/mcp-gaps.md`）；自定义 Agent / 四级 Skill 发现 / MCP 连接插件 / 子代理工具面收敛可用 |
| M5 | 高级能力插件（可选、可裁剪） | 模块 08 已落地（见 `docs/m5-advanced-plugins.md`、`docs/advanced-license-audit.md`）；**八项能力默认不加载**，二进制 / SDK 许可审计未通过不加载 |
| M6 | 打磨与正式发行 | 模块 10 已落地（见 `docs/m6-release-tooling.md`、`docs/m6-release-validation.md`）；设置 / 用量 / 备份 / 工作区 / 发行门禁与 CI lane 可用，**真实 Windows 安装包未产出（`not-built`）**，只完成本地安装 / 升级演练 |

M0 Go 拍板后按「实现 → 自测 → 提交」逐模块推进 M1；Go 是决策授权，不等于未验证实机项自动通过。

## 当前功能覆盖矩阵

| 能力 | 状态 |
| --- | --- |
| 主进程装配顺序 / 服务登记表 | 可用（模块 01） |
| 统一响应与错误码、preload 白名单 | 可用（模块 01） |
| better-sqlite3 数据层 / 可回退迁移 | 可用（模块 01） |
| 日志按天分文件与脱敏 / audit_log | 可用（模块 01） |
| `system:doctor` / 版本组合清单 | 可用（模块 01） |
| dsh 钉版本校验 / stdio JSON-RPC 驱动 | 可用（模块 02，未接真实 dsh 进程） |
| 审批桥接 / 取消守卫 / 会话日志交接 | 可用（模块 02） |
| 借鉴登记 D01–D19 / clean-room 门禁 / 内置资产来源审计 / 许可审计 / 三层防线 | 可用（模块 09 + 03/04 追加 D06–D08、05 追加 D09、06 追加 D10–D12、07 追加 D13–D16、08 追加 D17–D19） |
| 对话工作台：五个 `chat:*` 通道、单 Agent 生命周期、会话事件溯源 | 可用（模块 03） |
| `agent:chunk` 单通道流式、自研 Vue 组件族、模型配置面板 | 可用（模块 03） |
| `model_calls` / `usage_daily` / `usage:summary` | 可用（模块 03） |
| 资料导入（md/txt/pdf 文本层）/ 内容哈希去重 / `SOURCE_PARSE_UNSUPPORTED` 边界 | 可用（模块 04） |
| 笔记 `notes:save/list` 关联 session_id、独立于压缩 / fork | 可用（模块 04） |
| `search-context` 检索插件 / 上下文包 / 引用回指 | 可用（模块 04） |
| 创作工具插件框架：三段 waterfall + ToolGuard + 三形态 executor 查表 | 可用（模块 05） |
| `artifacts:run/list/preview`、`artifact:ready`、产物 Schema 校验 | 可用（模块 05） |
| `prompt_versions` 只追加与历史任务重放 | 可用（模块 05） |
| 工具显隐 / 排序由 `toolVisibility` patch 整块控制 | 可用（模块 05） |
| 自研 Vue 预览骨架与三个工具预览组件 | 可用（模块 05） |
| 三档检索（词面 / 上下文 / 引用）由 `wikiTiers` patch 组合表达 | 可用（模块 06） |
| `citation` 锚点回指 `source_files` + `document_chunks` | 可用（模块 06） |
| 提案制：`wiki:propose` → 人工 `wiki:decide` → `approved` 才写页 | 可用（模块 06） |
| `wiki-lint` / `wiki-semantic-audit` 只读插件与 `ctx.skills` 手册索引 | 可用（模块 06） |
| 自定义 Agent（提示词 / 模型 / 技能 / 工具绑定）落 `agent_profiles`，经 `pluginRegistry` 生效 | 可用（模块 07） |
| `ctx.skills` 宿主层 + scope 层四级优先级非递归发现、`skills/change` 后 `snapshot()` 重取 | 可用（模块 07） |
| `ctx.mcpManager` 每服务器一个连接插件，MCP 工具作为普通 Harness 工具 | 可用（模块 07，本地确定性 seam） |
| MCP 不支持项明确提示 `MCP_CAPABILITY_UNSUPPORTED`，不伪造实现 | 可用（模块 07，见 `docs/mcp-gaps.md`） |
| 子代理工具面强制剔除全局自管理类工具、协作状态插件按 scope 生效 | 可用（模块 07） |
| `agents:save/list/health/skills/mcp/invoke` 与内置资产来源门禁 | 可用（模块 07） |
| `agentEcosystem` patch 整块控制能力挂载与默认 scope | 可用（模块 07） |
| 八项高级能力按价值顺序登记、独立开关、状态 Schema 与 `ctx.tools` 插件清单 | 可用（模块 08，配置驱动；`advancedExecutorIds()` 查表） |
| `advancedCapabilities` patch：`enabled` 默认空、`network: disabled` 出网总闸 | 可用（模块 08，默认不加载任何插件、无进程 / 端口 / 出网请求） |
| 二进制 / SDK 与微信桥单独许可审计清单、未通过不加载 | 可用（模块 08，见 `docs/advanced-license-audit.md`） |
| 本地网关仅绑本机地址、可完全关闭且不残留监听 | 可用（模块 08，配置约束 + 本地 seam，不创建真实监听） |
| 成长画像只用本机业务库计数、无禁用标签、不上传；自管理只写 `settings` 白名单 | 可用（模块 08） |
| 文档 / Office / OCR、音视频 ASR、KBP / URL 导入 / 微信桥等实际能力 | **未启用**（默认裁剪，二进制 / SDK 许可审计未通过，不伪装已交付） |
| 与真实模型的一次端到端对话 | 未验证（需真实 dsh 进程与用户自配 provider） |
| 真实外部渲染服务 / 真实内置 Agent 调用 | 未验证（M2 走本地 executor seam，断网可用） |
| 语义 / 向量检索、真实模型参与的语义审计 | 未实现（M3 为本地确定性核对，见 `docs/m3-wiki-proposal.md`） |
| 真实 MCP HTTP/SSE 网络调用、真实 dsh Subagent / Compaction 进程、AI 生成 Skill 的真实模型调用 | 未验证（M4 走本地确定性 seam，断网可用，见 `docs/m4-agent-ecosystem.md`） |
| ffmpeg / Python venv / OfficeCLI 类二进制打包与 Windows 逐项验证、微信桥 SDK 许可审计通过 | **未做**（M5 逐项登记为未引入 / blocked，见 `docs/advanced-license-audit.md`） |
| KBP 自定义 HTTP、本地网关真实监听、URL 导入、微信桥等出网能力的真实调用 | **未启用**（出网总闸默认关闭，见 `docs/m5-advanced-plugins.md`） |
| 设置中心（主题 / 强调色 / 自定义 CSS）、`settings:get/set`、用量按日 / 模型 / 用途分组 | 可用（模块 10，成本统一 `cost_micro`） |
| 全量备份 / 恢复（业务库 + 会话日志）、指纹校验、软删除回收站、多工作区归属隔离 | 可用（模块 10，本地演练通过，见 `docs/m6-release-validation.md`） |
| CI 八道顺序门禁、安装包版本组合清单、发行门禁与升级五步、`system:doctor` 提示 | 可用（模块 10，`releaseAllowed=false`） |
| 真实 Windows 安装包产出与实机安装 / 升级、自动更新连真实服务器、托盘 / 全局快捷键系统级注册 | **未做**（`artifact: not-built`，只完成本地安装 / 升级演练，不宣称已发版） |

## 已知安全缺口（如实披露）

- `dsh 0.2.2-rc.5` 为**开发者预览版，官方无 GA 稳定版，未经安全审计**，且明示破坏性变更；本工程钉死该版本 + 校验和，不匹配返回 `DSH_VERSION_MISMATCH` 并拒绝启动内核。
- Windows 沙箱 `SandboxEnforcement=partial`，凡要求绝对保证的消费方一律按不安全处理（`SANDBOX_PARTIAL_UNSAFE`），依赖沙箱 + 审批 + guard 三层防线。
- 不使用 `danger-full-access`，不依赖 `ctx.terminal` / 持久 PTY。
- 遥测关闭：`DSH_TELEMETRY_DISABLED=1`，禁用 `dsh-session-log-deepseek` 远端增量上传；会话日志不出本机。
- 模型 Key 只在本机凭据 seam 中存在，不进前端 / 日志 / 错误提示 / 工具参数 / 模型上下文。

## 发行说明与升级策略

- 当前是 M6 打磨完成态：`compliance:check` 全量复核、CI 八道顺序门禁、本地安装 / 升级 / 备份恢复演练均已留档；
  **真实 Windows 安装包未产出（`not-built`）、`releaseAllowed=false`**，不宣称已发版。
- `dsh 0.2.2-rc.5` 是**开发者预览版，官方无 GA 稳定版，未经安全审计，且明示破坏性变更**；
  钉版本 + 校验和，不匹配返回 `DSH_VERSION_MISMATCH` 并拒绝启动内核，会话日志不出本机。
- **升级策略（五步，缺一不发版）**：更新 `harness/VERSION` 与校验和 → §14 全量回归 → 会话日志反查
  （旧格式未知类型会被拒绝）→ 更新借鉴登记与 `NOTICE` → 安装包回归。
  安装包版本组合由 `desktop-runtime.json` 绑定，任一组件变更须重跑安装包回归。
- 自动更新渠道为 `none`、出网总闸关闭；托盘 / 全局快捷键 / 新手教程只登记配置边界，未做系统级注册。
- 分期覆盖策略按 M0–M6 独立验收、独立回退；成功指标只看闭环与门禁，不看功能数量，
  **不宣称覆盖 Reviva 大部分功能**。M5 八项高级能力在当前功能覆盖矩阵中一律标注「未启用」。
- 贡献方式、工具链、门禁顺序与配置扩展纪律见 `CONTRIBUTING.md`；验收留档见 `docs/m6-release-validation.md`。

## 工程纪律

- Node ≥ 24.9、全 ESM、TS strict、pnpm 11.28.5、Vitest；类型 / lint / 测试 / 构建顺序门禁。
- 本机工具链（Node 24.9.0 + pnpm 11.28.5，独立目录免安装）与启用方式见 `docs/toolchain.md`；M0 Spike 结论见 `docs/m0-spike.md`。
- 环境变量仅 `YOUKNOW_*`（例外：dsh 运行时 `DSH_*`），不用于业务配置。
- 提交信息中文、一次一件事、带里程碑前缀 `[M0]`…`[M6]`。
- 会话 / 留痕真源是 `SessionEvent` JSONL 日志；业务事实源只在 `youknow.db`；两者以 `session_index` 为唯一交接面，只存指针与指纹。

```bash
npm run check          # 类型 → lint → 单测
npm run doctor         # 环境诊断
npm run compliance:check
npm run acl:probe       # Windows ACL partial 越界实机探针
npm run ci:lanes        # 八道顺序门禁
npm run release:drill   # 本地安装 / 升级 / 备份恢复演练
npm run release:check   # 发行验收汇总（含全量复核留档检查）
```
