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
| `toolVisibility` | `enabled` / `order` / `deny` | 整块覆盖创作工具显隐与排序；运行时只按此查表，不写按工具 id 的分支 |
| `wikiTiers` | `enabled` / `default` / `deny` | 整块覆盖三档检索的挂载组合与默认档；每档的插件序列由 `harness/plugins/wiki.json` 的 `tiers` 定义，运行时按档名查表，不加 `switch(tier)` 分支 |
| `agentEcosystem` | `enabled` / `default` / `deny` | 整块覆盖 M4 生态能力挂载、默认 Skill scope 与拒绝能力；内置 Agent / 四级 scope / MCP 连接插件 / 子代理剔除清单在 `harness/plugins/agents.json`，运行时按 id 查表，不写按能力名的分支 |
| `advancedCapabilities` | `enabled` / `deny` / `network` | 整块覆盖 M5 八项高级能力的启用清单、拒绝清单与出网总闸；默认 `enabled: []`、`network: disabled`，不加载任何插件。八项能力的顺序 / executor / `ctx.tools` 插件 / 必要 Skill / 二进制 / 许可审计条目在 `harness/plugins/advanced.json`，运行时按 id 查表，不写按能力名的分支；状态 Schema 在 `harness/plugins/advanced/advanced-state-1.json` |
| `releasePolicy` | `enabled` / `default` / `deny` / `network` | 整块覆盖 M6 发行能力挂载、默认更新策略与发行侧出网面；默认 `default: disabled`、`network: disabled`，不接更新服务器、不产生出网请求。设置白名单 / 外观枚举 / 用量分组 / 备份口径 / CI lane 顺序 / 升级门禁五步 / 如实披露关键词在 `harness/plugins/release.json`，运行时按 id 查表，不写按能力名的分支；CI lane 命令在 `build/ci-lanes.json`，安装包版本组合清单在 `build/installer-manifest.json` |

`checkPatchScope()` 会逐一比对 patch 顶层键与本表登记项，新增键未登记即返回
`PATCH_SCOPE_UNDOCUMENTED`；`npm run dump-config` 输出组合树与全部顶层键。

变更流程：改本表 → 改 patch → `npm run dump-config` 核对组合树 → `compliance:check` → 提交。
