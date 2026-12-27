# harness/plugins

本目录只放**自制的** `ctx.tools` 插件与 Skills，全部为 clean-room 自研，不复制任何既有项目的提示词、模板与内置资产。

- 挂载纪律：只装已审查插件，经 `electron/src/bridge/pluginRegistry.ts` 登记，未经审查的 `register()` 会被拒绝。
- 工具形态：`defineTool` + JSON Schema DSL + `pre` / `execute` / `post-execute` 三段 waterfall，外加 ToolGuard 单调拒绝。
- 能力差异用 profile / bundle / patch 表达，不加运行时分支。
- 新增资源（提示词、模板、图标、字体）须登记来源与许可并写入 `NOTICE`。

M0 不挂载任何产品工具；首批创作工具在 M2 落地。
