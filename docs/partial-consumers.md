# Windows `partial` 沙箱消费方清单与降级规则

> D14 待拍板项的 M0 书面结论：`SandboxEnforcement=partial` 时，**要求绝对保证的消费方一律按不安全处理**，
> 返回 `SANDBOX_PARTIAL_UNSAFE` 并降级或拒绝，不假装 `full`。清单与 `electron/src/compliance/threeLayerDefense.ts`
> 的 `PARTIAL_CONSUMERS` 一一对应。

| 消费方 | 是否要求绝对保证 | partial 下的降级规则 |
| --- | --- | --- |
| `workspace-write-tools` | 是 | 降级为 `read-only` + 审批 `ask`，或拒绝；不静默放行 |
| `external-binary` | 是 | 默认不加载，须单独许可审计与人工确认（M5 逐项验证） |
| `session-log-sync` | 否 | 仅本机文件写入，不依赖沙箱绝对保证，正常执行 |

## 三层防线顺序

1. `never` 策略或 guard 单调拒绝 → 在 waterfall 分发**之前**强制拒绝；
2. 沙箱层：`read-only` / `workspace-write`，禁用的越权模式不启用，partial 按上表降级；
3. 审批层：`ask`，仅 `allowed-once` 放行；`rejected` / `cancelled` / `unavailable` 一律 fail closed；
4. 一次性提权重试须经 `ctx.approval` 批准且不得永久提权。

Plan 模式不与沙箱 / 审批互相读写，不作为安全边界。

## 实机边界证据（2026-12-27）

`npm run acl:probe` 的实机记录见 `docs/acl-partial-boundary.md`：管理员令牌经直接路径与硬链接别名
都能改写受 ACL 保护的文件，基本用户受限令牌被挡住 → **`partial` 不是绝对边界**，本清单的降级规则与
三层防线有平台级实机依据。AppContainer 令牌边界与 dsh 内核端到端仍未覆盖。
