# MCP 能力缺口（如实披露，不伪造实现）

> 对应 `.trae/specs/youKnowV1/07-agent-ecosystem/` 与技术文档 §6.3、§9、§16；M4 启用。

## 接入面

dsh 客户端**不发布共享 `ctx.mcp`**，只有管理器发布 `ctx.mcpManager`。因此本工程：

- 以 `ctx.mcpManager` 为唯一 MCP 管理面，配置里每台服务器对应**一个连接插件**（`electron/src/agents/mcpManager.ts` 的 `ConnectionPlugin`）。
- 服务器贡献的工具作为**普通 Harness 工具**进入 Agent 工具面（`bindableTools` 白名单查表），不引入全局服务、不写按服务器 id 的分支。
- 传输形态只声明 `http` / `sse` 两类，由 `harness/plugins/agents.json` 的 `mcpServers` 配置；不启用其它协议。

## 明确不支持的四项

| 能力 | 配置 id | 处理方式 |
| --- | --- | --- |
| 提示词模板 | `prompt-templates` | `MCP_CAPABILITY_UNSUPPORTED` + 可读提示 |
| 人工输入征询 | `elicitation` | `MCP_CAPABILITY_UNSUPPORTED` + 可读提示 |
| 基于任务的执行 | `task-based-execution` | `MCP_CAPABILITY_UNSUPPORTED` + 可读提示 |
| 资源订阅 | `resource-subscription` | `MCP_CAPABILITY_UNSUPPORTED` + 可读提示 |

四项逐条登记在 `agents.json` 的 `mcpUnsupported`，前端 `AgentsView` 如实展示；
`McpManager.assertSupported()` 对任一能力请求抛 `AppError('MCP_CAPABILITY_UNSUPPORTED', hint)`，
由 `toResponse` 转成统一响应信封。**不伪造实现、不静默忽略、不降级成近似能力**。
`MCP_CAPABILITY_UNSUPPORTED` 登记在 `electron/src/server/errors.ts` 的统一错误码清单。

## 凭据与探测边界

- 连接 / 探测返回只含 `serverId` / `transport` / `connected` / `toolCount` / `hasCredential`（布尔）；
  **不含 endpoint、凭据引用名或任何凭据明文**。
- 健康检查与 `agents:list` 输出统一过 `assertNoSecretFields()` 断言：命中凭据字段名、`sk-` 形态明文或 endpoint 即拒绝输出。
- `credentialRef` 只作为本机 seam 引用名存在于配置，不进前端、日志、错误提示与工具参数。

## M4 实现口径（未验证项）

M4 的 `connect` / `probe` / `invoke` 是**本地确定性 seam**，不发起真实 HTTP/SSE 网络请求，断网可用；
`agents:invoke` 只回报工具归属与入参键摘要。真实 MCP 服务器联调、真实网络凭据流转与
dsh 原生 Subagent / Compaction 进程端到端仍列在未验证项，见 `docs/m4-agent-ecosystem.md`。
