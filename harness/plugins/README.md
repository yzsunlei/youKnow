# harness/plugins

本目录只放**自制的** `ctx.tools` 插件配置、产物 Schema 与提示词版本，全部为 clean-room 自研，不复制任何既有项目的提示词、模板与内置资产。

- 挂载纪律：只装已审查插件，经 `electron/src/bridge/pluginRegistry.ts` 登记，未经审查的 `register()` 会被拒绝。
- 工具形态：`defineTool` + JSON Schema DSL + `pre` / `execute` / `post-execute` 三段 waterfall，外加 ToolGuard 单调拒绝。
- 能力差异用 profile / bundle / patch 表达，不加运行时分支。
- 新增资源（提示词、模板、图标、字体）须登记来源与许可并写入 `NOTICE`。

## 目录

| 路径 | 作用 |
| --- | --- |
| `tools.json` | 工具清单：id / form / executor / schemaVersion / promptPurpose / promptVersion / preview / input Schema |
| `schemas/<schema_version>.json` | 产物 JSON Schema；由 `schemaRegistry` 登记，校验失败返回 `ARTIFACT_SCHEMA_INVALID` |
| `prompts/creation.json` | 自制提示词版本，只追加；`prompt_versions` 表可重放历史任务 |
| `wiki.json` | M3 检索 / 提案 / 审计工具清单、`tiers` 三档挂载组合、`executors` 查表名、`skills` 手册索引、`riskRules` 高风险规则 |
| `agents.json` | M4 生态配置：`capabilities` / `skillScopes` 四级优先级 / `builtinAgents` 自制内置 Agent / `skills` / `mcpServers` 每服务器连接插件 / `mcpUnsupported` / `subagent` 工具面剔除 / `healthChecks` / `executors` 查表名 |
| `advanced.json` | M5 八项高级能力清单（价值顺序 / `ctx.tools` 插件 / 必要 Skill / `network` 出网面 / `bind` 本机绑定 / `binaries` / `licenseAudit` 条目 / `stateSchema`）、`executors` 查表名、二进制与 SDK 许可审计结论、成长画像与自管理边界 |
| `advanced/advanced-state-1.json` | M5 能力状态 Schema（`advanced-state-1`）；不与 M2 产物 Schema 混用，状态输出走严格校验 |
| `release.json` | M6 发行工具链配置：设置白名单 / 外观枚举 / 用量分组 / 备份口径 / CI lane 顺序 / 升级五步 / 如实披露关键词 |
| `skills/*.md` | 自制操作手册，供 `ctx.skills` 登记到 `skill_index`；只写纪律，不写页面、不复制内置资产 |

## 扩展纪律（M2 首批 3 个）

首批 `quiz`（结构化 JSON 产物）/ `flashcards`（内置 Agent 型）/ `mindmap`（需外部服务或渲染型）覆盖三种执行形态。
三种形态对应 `electron/src/artifacts/executors.ts` 里三个已登记 executor，插件在 `tools.json` 里声明 `executor` 名，
运行时查表分发；显隐与排序由 `harness/profiles/cordis.patch.yml` 的 `toolVisibility` 整块控制。

新增一个同类工具 = `tools.json` 加一条 + `schemas/` 加一个产物 Schema + `prompts/creation.json` 加一个版本，
外层运行时代码零改动；`tests/artifacts-config.test.ts` 用这套流程做扩展验证用例。

## 扩展纪律（M3 Wiki 三档检索）

`wiki.json` 的 `tiers` 每档只声明 `plugins` 序列（检索插件 id）与 `limit`；工具清单里每个插件声明 `executor` 名，
`electron/src/wiki/wikiPlugins.ts` 按 `executors` 查表分发，**不写按工具 id 或档名的运行时分支**。
`cordis.patch.yml` 的 `wikiTiers` 整块用 `enabled` / `default` / `deny` 控制三档挂载组合，
`deny` 走 02 的 `ToolGuard` 单调拒绝；变更覆盖范围先登记 `docs/patch-coverage.md`。
`tests/wiki-config.test.ts` 用「只改配置新增一档」做扩展验证用例。

## 扩展纪律（M4 Agent 生态）

`agents.json` 声明四级 `skillScopes`（`project-dsh` 100 > `project-agents` 200 > `user-dsh` 400 > `user-agents` 500）、
3~5 个自制学习向内置 Agent、每服务器一个 MCP 连接插件、子代理工具面剔除清单与 executor 查表名。
`cordis.patch.yml` 的 `agentEcosystem` 整块用 `enabled` / `default` / `deny` 控制能力挂载与默认 scope，
`checkPatchScope()` 逐键比对覆盖表；`docs/mcp-gaps.md` 登记 MCP 不支持项。
新增一个同类 Agent / skill / MCP 服务器只改配置 + 自制提示词 + 自制手册，外层运行时代码零改动；
`tests/agents-config.test.ts` 用这套流程做扩展验证用例。

## 扩展纪律（M5 高级能力，默认不加载）

八项能力按价值顺序登记在 `advanced.json`，每项声明一个 `executor` 名、一组 `ctx.tools` 插件、必要 Skill、
`network` 出网面、可选 `bind` 本机绑定、依赖的二进制与 `licenseAudit` 条目、`stateSchema`。
`cordis.patch.yml` 的 `advancedCapabilities` 整块用 `enabled` / `deny` / `network` 决定启用清单与出网总闸，
**默认 `enabled: []`、`network: disabled`，不加载任何插件、不产生进程 / 端口 / 出网请求**。
每项启用须同时满足显式 `enabled`、许可审计 `approved`、出网面放行，三者缺一返回明确错误码不静默退化。
`docs/advanced-license-audit.md` 是二进制 / SDK 与微信桥单独许可审计清单；`NOTICE` 同步登记。
`tests/advanced-config.test.ts` 用「只加配置 + patch 放行」做扩展验证用例，运行时 executor 查表零改动。

## 扩展纪律（M6 发行工具链）

`release.json` 声明设置白名单、外观枚举、用量分组、备份 / 工作区口径、CI lane 顺序、升级五步与如实披露关键词；
`cordis.patch.yml` 的 `releasePolicy` 整块用 `enabled` / `default` / `deny` / `network` 控制发行能力挂载，
默认 `default: disabled`、`network: disabled`，不接更新服务器。
CI lane 命令在 `build/ci-lanes.json`，安装包版本组合清单在 `build/installer-manifest.json`（`artifact: not-built`），
验收留档在 `docs/m6-release-validation.md`。新增设置键 / 主题只需改配置，运行时查表零改动；
`tests/release-config.test.ts` 用「只加配置新增设置键与主题」做扩展验证用例。
