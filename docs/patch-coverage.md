# cordis.patch.yml 覆盖范围文档

> 因 patch 为**整块覆盖而非深合并**，任何变更必须先写明覆盖范围，并用 `--dump-config` 检查组合树；
> 未文档化返回 `PATCH_SCOPE_UNDOCUMENTED`。

## 配置层叠加顺序

1. `bundles` — 有序 bundle（`harness/bundles/`）
2. `profile-patch` — 本工程 `harness/profiles/cordis.patch.yml`
3. `home-patch` — `$DSH_HOME` 级 patch
4. `--patch` — 命令行层 patch

## 当前 `cordis.patch.yml` 覆盖的整块键

| 键 | 覆盖内容 | 影响范围 |
| --- | --- | --- |
| `profile` | 指定 youknow profile | 整块覆盖 profile 选择 |
| `sandbox` | `workspace-write` | 整块覆盖沙箱模式；不使用禁用的越权模式 |
| `approvalPolicy` | `ask` | 整块覆盖审批策略；`never` 在 waterfall 分发前强制 |
| `telemetry` | `disabled` | 整块覆盖遥测开关 |
| `sessionLogUpload` | `disabled` | 整块覆盖远端会话日志上传 |
| `toolLayer` | `filtered` | 整块覆盖工具面分层过滤 |

变更流程：改本表 → 改 patch → `npm run dump-config` 核对组合树 → `compliance:check` → 提交。
