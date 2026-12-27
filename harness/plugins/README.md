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
| `skills/wiki-maintenance.md` | 自制操作手册，供 `ctx.skills` 登记到 `skill_index`；只写纪律，不写页面 |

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
