# 已知边界（如实披露，不假装能力存在）

## SDK 取消能力

dsh SDK 不提供**逐提示词取消**与**逐会话关闭**方法。本工程 `chat:cancel` 由 `electron/src/bridge/cancelGuard.ts` 实现为：
关闭运行时进程 → 业务库事务回滚 → UI 复位，且关闭阶梯 `close()` → `shutdown` → stdin EOF → `SIGTERM` → `SIGKILL` 幂等收敛。

## Windows 沙箱

`SandboxEnforcement=partial` 时，凡要求绝对保证的消费方一律按不安全处理并返回 `SANDBOX_PARTIAL_UNSAFE`；
三层防线 = 沙箱(`workspace-write` + ask) + 审批 seam + guard 硬规则；不使用 `danger-full-access`，不依赖 `ctx.terminal` / 持久 PTY。

## 协议通道

stdout 只承载 JSON-RPC 2.0 帧（每行一帧），诊断一律写 stderr；格式错误行被忽略，不中断协议；
无处理器返回 `-32601`，处理器失败返回 `-32603`。

## 双真源

会话 / 留痕真源 = `$DSH_HOME/sessions/*.jsonl` 的 `SessionEvent` 仅追加日志；业务事实源 = `youknow.db`。
`session_index` 是唯一交接面，只存 `session_id` / `dsh_version` / `profile` / `log_path` / `log_fingerprint` / `event_count` / `synced_at`；
不一致时以日志为准并告警，重建派生视图，**不允许人工补写日志**。

## 扩展生态（M4 已启用）

dsh 客户端不发布共享 `ctx.mcp`，只有 `ctx.mcpManager`；MCP 服务器是每服务器一个连接插件，贡献普通 Harness 工具。
不支持项：提示词模板、人工输入征询、基于任务的执行、资源订阅，统一返回 `MCP_CAPABILITY_UNSUPPORTED`，
不做模拟承诺。详见 `docs/mcp-gaps.md` 与 `docs/m4-agent-ecosystem.md`。

`ctx.skills` 四级优先级只做单层发现，不支持递归通配；`skills/change` 不带 diff，消费方须自行 `snapshot()` 重取。
子代理工具面强制剔除全局自管理类工具，协作状态插件按 scope 生效。
