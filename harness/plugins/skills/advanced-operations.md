# 高级能力操作手册（自制）

> 本手册只写纪律，不写页面、不复制任何既有项目的内置资产。供 `ctx.skills` 登记，
> M5 八项能力共享；能力是否挂载只由 `advancedCapabilities` patch 整块决定。

## 1. 启用纪律

- 默认**全部不加载**：`advancedCapabilities.enabled` 为空，不产生额外进程、端口、出网请求或依赖。
- 启用单项须同时满足：patch 显式 `enabled`、许可审计条目 `approved`、出网总闸允许该能力的 `network` 面。
- 三者任一不满足即不加载，返回明确错误码，不静默退化、不伪造实现。
- 未启用项不得被 03–07 反向依赖；整体裁剪不影响既有模块验收。

## 2. 二进制与 SDK

- ffmpeg / Python venv / OfficeCLI 类二进制：启用前须记录打包方式、许可条款与再分发义务，
  写入 `NOTICE` 与 `docs/advanced-license-audit.md`；未完成即 `blocked`，不随安装包分发。
- 微信桥 SDK 单独许可审计，须有书面结论；未通过不加载。
- 本仓库当前**不引入**上述二进制与 SDK，只登记审计结论。

## 3. 出网面

- `none`：只用本机数据；`localhost`：仅绑本机地址，不向公网暴露端口；`outbound`：需出网总闸放行。
- 本地网关可完全关闭且不残留监听；关闭全部高级能力或断网时，M1 闭环仍全部可用。
- 任何出网能力不得上传会话日志、凭据或业务库原文。

## 4. 成长画像与自管理

- 成长画像只使用 `usage_daily` / `notes` / `session_index` / `artifacts` 等本机派生数据，
  不生成人格、性格、疾病、诊断类标签，不上传。
- 应用自管理只改本工程配置与 `settings` 表白名单键，
  不修改 dsh 核心包、`harness/VERSION`、profile 可执行包与 `node_modules`。

## 5. 回归

- 每项能力有独立启用开关、状态 Schema、回归用例与许可审计条目；
- 变更前先用 `--dump-config` 检查组合树，再跑 `compliance:check`；
- 扩展验证只加配置 + patch 放行，外层运行时代码零改动。
