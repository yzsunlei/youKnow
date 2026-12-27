# 操作手册：自定义 Agent 编写（ctx.skills）

本手册是**自制的**操作说明索引，供 `ctx.skills` 挂载；只描述纪律，不承载业务数据、不调用模型、不复制任何既有项目的内置资产。

## 配置形态

1. 一个 Agent 由 `id` / `name` / `prompt` / `model` / `skills` / `tools` 六项描述，写入 `agent_profiles` 后经 `pluginRegistry` 生效。
2. 新增同类 Agent 只加配置 + 自制提示词 + 自制手册，外层运行时代码零改动；显隐由 `agentEcosystem` patch 整块控制。
3. 内置 Agent 只放 3~5 个学习向配置，提示词与手册必须自撰，逐条在借鉴登记表区分概念层来源。

## 绑定纪律

- `skills` 只能绑定 `skill_index` 中已登记且 `enabled` 的自制手册 id。
- `tools` 只能绑定已审查的 `ctx.tools` 插件 id 或 MCP 服务器贡献的普通 Harness 工具名。
- 模型配置只存引用名，凭据经本机 seam 单独保管，不进 Agent 配置、日志与前端载荷。

## 子代理纪律

- 通过 `SubagentActivation` 启动时，工具面强制剔除全局自管理类工具（清单在 `agents.json` 的 `subagent.excludedGlobalTools`）。
- Compaction / Goal / Todo / Plan / Schedule / Jobs 状态插件按 scope 生效，不在主代理与子代理之间共享全局自管理面。
