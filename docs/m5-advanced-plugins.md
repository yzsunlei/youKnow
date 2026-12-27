# M5 · 高级能力插件（模块 08，可选、可裁剪）

> 依据：`.trae/specs/youKnowV1/08-advanced-plugins/` 三件套、技术文档 §2 / §3 / §6 / §12 / §15 / §16。
> 依赖 07（配置模型）与 05（插件框架），复用 02 的 patch 治理与 01 的 `settings` 表；
> **本模块不得被 03–07 反向依赖**；整体裁剪不影响 03–07 与 10。

## Why

八项能力每一项都可能引入新的二进制、协议、许可与出网面。若默认加载或成为 03–07 的依赖，
M1 的稳定性与 MIT 许可审计都会被污染。本模块把「按价值排序、独立插件化、默认不加载、可裁剪」
落成可举证的门禁，而不是把能力伪装成已交付。

## 1. 八项能力（按价值顺序）

| 序 | 能力 id | executor | `ctx.tools` 插件 | 出网面 | 许可审计 | 默认状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `document-office` | `document-parse` | doc/office/pdf/ocr 四个 | `none` | `la-01` blocked | 未启用 |
| 2 | `media-asr` | `media-asr` | media-probe / audio-asr | `none` | `la-02` blocked | 未启用 |
| 3 | `kbp-external` | `kbp-query` | kbp-http-query | `outbound` | `la-03` blocked | 未启用 |
| 4 | `local-gateway` | `gateway-serve` | local-gateway-serve（`bind: 127.0.0.1`） | `localhost` | `la-04` blocked | 未启用 |
| 5 | `url-import` | `url-import` | url-fetch | `outbound` | `la-05` blocked | 未启用 |
| 6 | `growth-profile` | `profile-build` | growth-profile-build | `none` | `la-06` not-required | 未启用 |
| 7 | `app-selfmanage` | `selfmanage-apply` | settings-get/set / tool-visibility / app-status / agent-list | `none` | `la-07` not-required | 未启用 |
| 8 | `wechat-bridge` | `wechat-bridge` | wechat-bridge-connect | `outbound` | `la-08` blocked（单独审计） | 未启用 |

每项共享必要 Skill `advanced-operations`（自制手册 `harness/plugins/skills/advanced-operations.md`），
状态 Schema `advanced-state-1`（`harness/plugins/advanced/advanced-state-1.json`），
八项 executor 在 `electron/src/advanced/advancedPlugins.ts` 查表登记，运行时按 id / executor 名分发，
**无 `switch(capability)`、无按能力 id 的分支**。显隐与出网总闸由 `cordis.patch.yml` 的
`advancedCapabilities` 整块控制，已登记 `docs/patch-coverage.md`。

## 2. 启用判定（三条件缺一不加载）

```
deny 命中                    → denied
未显式 enabled               → disabled（默认不加载 / 整体裁剪）
许可审计 blocked             → license-pending（ADVANCED_LICENSE_PENDING）
network != none 且总闸关闭   → outbound-disabled（ADVANCED_OUTBOUND_DISABLED）
localhost 未绑回环白名单     → outbound-disabled
三项全满足                   → enabled（注册插件）
```

`createAdvancedRuntime()` 装配期逐项算状态；`createAdvancedPluginAssembly()` 对未启用能力只登记
`ToolGuard` 单调拒绝，**不注册插件、不产生进程 / 端口 / 出网请求或依赖**。
默认配置 `enabled: []` + `network: disabled` → `pluginIds: []`、8 个 `deniedIds`。
`advancedCapabilities` 里出现未登记 id 或非法 `network` 取值在装配期直接拒绝，不静默忽略。

## 3. 主进程结构（`electron/src/advanced/`）

| 文件 | 职责 |
| --- | --- |
| `advancedConfig.ts` | 配置强校验：8 项顺序连续、executor 一一对应、出网面枚举、回环绑定白名单、二进制 / 审计条目对应、SDK 必须单独审计、成长画像与自管理边界、状态 Schema 加载 |
| `capabilityRuntime.ts` | 能力状态机、`assertCapabilityActive()`（状态 → 明确错误码） |
| `licenseAudit.ts` | 许可审计清单、`assertLicenseApproved()`、`auditAdvancedCompliance()`（接入合规门禁） |
| `networkBoundary.ts` | 出网总闸、`assertNetworkAllowed()` / `assertLoopbackBind()` / `auditGateway()` |
| `advancedPlugins.ts` | 8 executor 查表 + 入参 Schema 查表 + 02 的 `PluginRegistry` 三段 waterfall |
| `growthProfile.ts` | 只按 `TABLES` 白名单做本机计数，不产出标签、不上传 |
| `selfManage.ts` | 只写 `settings` 白名单键，拒绝 dsh 核心包 / profile 可执行包等禁止目标 |
| `advancedService.ts` | `listCapabilities` / `invokeCapability` / `advancedHealth`，出参恒不含凭据 |
| `handlers.ts` | 注册 `advanced:list` / `advanced:invoke` / `advanced:health` |

新增 3 个错误码：`ADVANCED_CAPABILITY_NOT_ENABLED`、`ADVANCED_LICENSE_PENDING`、`ADVANCED_OUTBOUND_DISABLED`。
`M5_ENABLED_DOMAINS` 在 `M4_ENABLED_DOMAINS` 之上只增 `advanced` 域；开放域本身不加载能力。
`compliance:check` 新增 `advancedAudit` 门禁：配置强校验、默认不加载、出网总闸关闭、
微信桥 SDK 单独审计条目齐备、二进制能力不得擅自标 `approved`。

## 4. 出网面与本机边界

- 总闸 `advancedCapabilities.network`，默认 `disabled`；只接受 `disabled` / `enabled`。
- `localhost` 能力必须声明 `bind` 且在 `bindAllowlist`（`127.0.0.1` / `::1`）；其它出网面不得声明 `bind`。
- `auditGateway()` 给出 `onlyLoopback` / `canClose: true` / `listening: false` 的可举证结论；
  本模块为本地确定性 seam，**不创建真实监听**，可完全关闭且不残留端口。
- 断网或关闭全部高级能力时，M1 闭环（资料 / 笔记 / 检索 / 回放）仍全部可用：
  `advancedHealth()` 给出 `m1ClosureUnaffected: true`；本模块不被 03–07 引用。

## 5. 画像与自管理

- 成长画像只按 `growthProfile.dataSources`（`usage_daily` / `notes` / `session_index` / `artifacts`）
  做只读 `COUNT(*)`，`generatedLabels: []`，`uploaded: false`；`assertNoForbiddenLabels()` 断言输出不含
  人格 / 性格 / 疾病 / 诊断 / 心理 / 情绪障碍 / 医疗等禁用词，禁用清单只在边界声明展示。
- 应用自管理只写 v004 已有 `settings` 表，键须在 `settingsKeys` 白名单；
  `forbiddenTargets`（`harness/VERSION`、`cordis.patch.yml`、`dsh-core`、`profile-executable`、`node_modules`）
  命中即 `INVALID_ARGUMENT`，不修改 dsh 核心包与 profile 可执行包。
- **M5 不新增迁移**：能力状态由 patch 表达、自管理复用 `settings`，符合「差异用配置表达」与整体裁剪纪律。

## 6. 前端与登记

`AdvancedView.vue` 展示八项能力清单（状态 / 出网面 / 审计条目 / detail）、许可审计清单、
出网面与健康检查面板、画像与自管理边界，以及「调用未启用能力」探针举证明确错误码。
接入 `router.ts` 与 `WorkbenchLayout.vue` rails。
借鉴登记顺延 **D17–D19**；`NOTICE` 登记自制资源与「未引入 / 不加载」结论；
许可审计书面结论在 `docs/advanced-license-audit.md`；README 覆盖矩阵如实标注「未启用」。

## 验证结果（模块 08 提交时实测，Node 24.9.0）

- `npm run check`：**47 文件 210 例全绿**（新增 5 文件 24 例）；lint 117 文件、20 错误码、无禁用模式。
- `compliance:check`：D01–D19 覆盖率 100%、clean-room 203 文件 0 命中、内置资产 6 项 0 命中；
  `advancedAudit` 扫描 20 项 / 审计 8 条 / 阻断 6 项，`defaultDisabled` / `outboundDisabled` / `sdkSeparateAudit` 均为 true；
  版本钉一致、patch 已文档化、遥测关闭。
- `dump-config`：4 层组合树、10 个顶层键含 `advancedCapabilities`；`doctor`（导出 `DSH_TELEMETRY_DISABLED=1`）`ok=true`。
- **扩展验证通过**：临时 root 只加配置（第 9 项能力复用已有 executor + 新审计条目）+ patch 放行，
  即登记出第 9 项能力并挂载 `profile-build`，`advancedExecutorIds()` 仍为 8、运行时文件零改动。
- **M1 闭环不受影响**：`advancedCapabilities` 全关 / `network: disabled` 下，真实 SQLite + 真实 IPC 跑通
  `source:import` → `source:search`（含引用）→ `notes:save/list`；`M4_ENABLED_DOMAINS` 下 `advanced:list` 返回 `NOT_ENABLED`。
- 自测中修掉 2 处测试装配口径问题（状态 Schema 文件名须与 `schemaVersion` 一致、网关审计断言漏 `bind`）。

## 如实披露

- 八项能力**默认全部不加载、可整体裁剪**，README 与视图均标注「未启用」。
- ffmpeg / Python venv / OfficeCLI 类二进制与微信桥 SDK **未引入**，许可条款与再分发义务未核实，
  审计结论 `blocked`；Windows 逐项打包验证、SDK 许可审计通过与真实网络调用均**未做**。
- 八个 executor 全部是本地确定性 seam（断网可用），不调用模型、不出网、不创建监听、不引入二进制；
  `source: 'local-seam'` 与 `networkUsed: false` / `binariesUsed: []` 在返回值中如实标注。
- 本地网关的「仅绑本机、可完全关闭」是配置约束 + seam 结论，不等于真实监听的 Windows 实测。
- 真实 dsh 进程端到端对话、Windows 安装包（携带二进制）安装 / 升级演练仍未验证。
