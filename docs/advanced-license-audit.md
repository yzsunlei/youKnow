# M5 二进制 / SDK 许可审计清单（书面结论）

> 依据：08 规格 8.2、09 规格「每期合并前审计 npm 依赖、Electron、ffmpeg / Manim / Pandoc、字体、图标的许可与再分发义务」。
> 本清单与 `harness/plugins/advanced.json` 的 `binaryAssets` / `licenseAudit` 逐条对应，
> 由 `compliance:check` 的 `advancedAudit` 门禁校验（默认不加载、出网总闸关闭、SDK 单独审计）。
> **本工程当前不引入下列任何二进制或 SDK**，不产生再分发义务；结论为「不加载」。

## 1. 逐项结论（与 `licenseAudit` 条目一一对应）

| 条目 | 能力 | 组件 / 种类 | 状态 | 单独审计 | 书面结论 |
| --- | --- | --- | --- | --- | --- |
| `la-01` | `document-office` | `officecli` / binary | `blocked` | 否 | Office 转换类二进制未引入、许可未核实、未取得再分发授权，不允许启用 |
| `la-02` | `media-asr` | `ffmpeg` / binary | `blocked` | 否 | 音视频解码与 ASR 依赖的二进制未引入，许可与再分发义务未核实，不允许启用 |
| `la-03` | `kbp-external` | `custom-http` / network | `blocked` | 否 | 自定义 HTTP 出网面未核定，出网总闸默认关闭，不允许启用 |
| `la-04` | `local-gateway` | `loopback` / network | `blocked` | 否 | 本地网关仅允许绑本机地址且可完全关闭，未启用前不产生监听 |
| `la-05` | `url-import` | `http-fetch` / network | `blocked` | 否 | URL 导入出网面未核定，出网总闸默认关闭，不允许启用 |
| `la-06` | `growth-profile` | `local-db` / local | `not-required` | 否 | 只用本机业务库与会话派生数据，不引入第三方资产、不上传 |
| `la-07` | `app-selfmanage` | `local-settings` / local | `not-required` | 否 | 只改本工程配置与 `settings` 表，不引入第三方资产 |
| `la-08` | `wechat-bridge` | `wechat-sdk` / sdk | `blocked` | **是** | 微信桥 SDK 单独许可审计：未引入、许可条款与再分发义务未取得书面结论，未通过前不加载 |

## 2. Windows 二进制打包 / 许可 / 再分发义务（逐项）

| 资产 | 种类 | 打包方式 | 许可条款 | 再分发义务 | 依赖能力 |
| --- | --- | --- | --- | --- | --- |
| `officecli` | binary | 未引入 | 未核实 | 禁止随包分发 | `document-office` |
| `python-venv` | binary | 未引入 | 未核实 | 禁止随包分发 | `document-office`、`media-asr` |
| `ffmpeg` | binary | 未引入 | 未核实 | 禁止随包分发 | `media-asr` |
| `wechat-sdk` | sdk | 未引入 | 未核实 | 禁止随包分发 | `wechat-bridge` |

启用任一含二进制 / SDK 的能力前必须补齐：① 官方来源与精确版本；② 许可全文与是否允许再分发；
③ Windows 打包方式（免安装 / 随包 / 用户自备）与体积；④ `NOTICE` 新增第三方声明行；
⑤ 本清单把对应条目改为 `approved` 并写明结论；⑥ `compliance:check` 与安装包回归通过。
`advancedConfig` 强校验禁止在二进制能力未随包核实前把审计状态标为 `approved`。

## 3. 微信桥 SDK 单独许可审计

- 结论：**未通过，不加载**。`la-08` 标 `separateAudit: true`，是本清单唯一 SDK 单独审计条目；
  `auditAdvancedCompliance` 会检查该条目存在且有书面结论，缺失即阻断合并。
- 未引入 SDK 包、未引入头文件 / 动态库 / 协议实现，无端口、无进程、无出网请求。
- 后续若启用：须单独取得 SDK 许可条款、商标与接口使用条款、再分发授权的书面结论，
  且不把 SDK 作为 03–07 的依赖；未通过前 `wechat-bridge` 恒为 `license-pending` / `disabled`。

## 4. 出网面（与 `networkBoundary` 一致）

| 模式 | 含义 | 总闸关闭时 |
| --- | --- | --- |
| `none` | 只用本机数据 | 可放行（仍须显式 `enabled` 且审计非 `blocked`） |
| `localhost` | 仅绑 `127.0.0.1` / `::1`，不向公网暴露端口 | 拒绝，返回 `ADVANCED_OUTBOUND_DISABLED` |
| `outbound` | 需出网总闸放行 | 拒绝，返回 `ADVANCED_OUTBOUND_DISABLED` |

`advancedCapabilities.network: disabled` 为默认总闸；`auditGateway()` 给出 `onlyLoopback` / `canClose` /
`listening: false` 的可举证结论（本模块为本地确定性 seam，不创建真实监听）。

## 5. 合规门禁接线

- `compliance:check` 的 `advancedAudit` 校验：配置强校验通过、`enabled` 默认空、`network: disabled`、
  SDK 单独审计条目齐备、二进制能力不得擅自标 `approved`；任一不满足则 `[高级能力]` 问题并阻断合并。
- `NOTICE` 自制资源段登记 `advanced.json` / `advanced-state-1.json` / `advanced-operations.md` 为本工程自撰，
  并复述本清单「未引入 / 不加载」结论。
- 借鉴登记新增 D17–D19；M6 发行前按 10 规格复核启用项许可与 `NOTICE`。
