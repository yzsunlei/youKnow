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

## 高级能力（M5 默认不加载、可裁剪）

八项能力按价值顺序登记在 `harness/plugins/advanced.json`，`advancedCapabilities` patch 默认
`enabled: []` + `network: disabled`；启用单项须显式 enabled、许可审计非 blocked、出网面放行，
缺一返回 `ADVANCED_CAPABILITY_NOT_ENABLED` / `ADVANCED_LICENSE_PENDING` / `ADVANCED_OUTBOUND_DISABLED`。
ffmpeg / Python venv / OfficeCLI 类二进制与微信桥 SDK 未引入、许可未核实、审计 `blocked`；
八个 executor 均为本地确定性 seam，不出网、不创建监听、不调用模型。
详见 `docs/m5-advanced-plugins.md` 与 `docs/advanced-license-audit.md`。

## 发行与升级（M6）

`releasePolicy` patch 默认 `default: disabled` / `network: disabled`；更新渠道 `none`、安装包产物 `not-built`、
`releaseAllowed=false`，`release:update` 的 `check` 返回 `UPDATE_CHANNEL_UNAVAILABLE`，不访问更新服务器。
托盘 / 全局快捷键 / 新手教程只登记配置边界，未做系统级注册。
`compliance:check` 新增 `releaseGate` 全量复核；CI 八道顺序门禁与本地安装 / 升级 / 备份恢复演练结果见
`docs/m6-release-validation.md`。升级 dsh 的五步门禁（版本钉 + 校验和 → 全量回归 → 会话日志反查 →
登记与 NOTICE → 安装包回归）缺一不发版，最后一步因真实安装包未产出而**未完成**。
