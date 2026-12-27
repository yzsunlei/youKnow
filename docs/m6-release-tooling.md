# M6 · 打磨与正式发行（模块 10，终点）

> 依据：`.trae/specs/youKnowV1/10-release-tooling/` 三件套、技术文档 §3 / §4 / §13 / §14 / §16。
> 依赖 01–09；复用 09 的 `compliance:check` 做全量复核，复用 01 的迁移 / 备份框架做安装与升级演练。
> **本模块不新增功能范围、不新增 npm 依赖、不新增迁移表**，不把 M5 未启用项伪装成已交付。

## Why

M6 不是「把前面功能打包」，而是让项目以可举证、可升级、可贡献的 MIT 发行版形态交付。
`dsh 0.2.2-rc.5` 是开发者预览版、官方无 GA 稳定版、未经安全审计且明示破坏性变更，
因此发行说明必须如实披露安全缺口与升级策略，不能假装稳定版，也不能宣称覆盖某个既有项目的大部分功能。

## 1. 配置层（配置即扩展）

| 文件 | 作用 |
| --- | --- |
| `harness/plugins/release.json` | 设置白名单、外观枚举、用量分组、备份 / 工作区口径、更新策略、CI lane 顺序、升级五步、如实披露关键词 |
| `harness/profiles/cordis.patch.yml` | `releasePolicy` 整块：`enabled` / `default` / `deny` / `network`，默认 `default: disabled`、`network: disabled` |
| `build/ci-lanes.json` | CI 八道 lane 的命令清单，顺序必须与配置清单一致 |
| `build/installer-manifest.json` | 安装包版本组合清单与升级策略；`artifact: not-built` 如实标注未产出真实安装包 |
| `docs/patch-coverage.md` | 登记 `releasePolicy` 整块覆盖范围 |

`electron/src/release/releaseConfig.ts` 在装配期强校验：白名单键命名与唯一性、主题 / 强调色枚举、
自定义 CSS 上限、用量分组恰为 `day / model / purpose` 且成本口径 `cost_micro`、备份字段不含路径分隔符、
工作区模板含 `<workspace>` 且不得越界、更新策略默认 `disabled`、渠道 `none`、产物 `not-built`、
CI lane 与升级五步顺序固定、披露关键词齐备。
运行时按配置查表，不写按功能 id 的分支；新增设置键 / 主题只改配置。

## 2. 主进程结构（`electron/src/release/`）

| 文件 | 职责 |
| --- | --- |
| `settingsStore.ts` | `settings` 表白名单键读写、主题 / 强调色 / 自定义 CSS / 更新策略 / 开关强校验，出参恒不含凭据 |
| `usageView.ts` | 复用 03 的 `usageSummary`，按 `day / model / purpose` 分组，成本恒为整数微元 |
| `fullBackup.ts` | 全量备份 = 业务库 + 会话日志目录 + `session_index` 指针清单；篡改拒绝、恢复前保护性备份、恢复后指纹重查 |
| `workspaces.ts` | `workspaces.is_active` 单事务切换、会话目录按工作区隔离、`WORKSPACE_MISMATCH` 拒绝跨工作区混读 |
| `recycleBin.ts` | 软删除清单复用 `settings` 白名单键 `recycle-bin`，只登记引用、不删业务行与会话日志 |
| `updatePolicy.ts` | 更新状态本地 seam（`UPDATE_CHANNEL_UNAVAILABLE`）、升级五步门禁清单，`releaseAllowed` 恒 false |
| `releaseGate.ts` | 发行门禁：配置 / patch / CI 顺序 / 安装包版本组合 / README 披露 / 升级五步 / 验收留档 |
| `releaseService.ts` | 只读状态、健康检查与受控本地动作的参数转发 |
| `handlers.ts` | 注册 `settings:get/set`、`usage:detail`、`release:status/backup/restore/workspaces/trash/update/health` |

新增错误码：`RELEASE_GATE_BLOCKED`、`BACKUP_VERIFY_FAILED`、`WORKSPACE_MISMATCH`、`UPDATE_CHANNEL_UNAVAILABLE`。
`M6_ENABLED_DOMAINS` 在 `M5_ENABLED_DOMAINS` 之上只增 `settings` / `release` 域；`usage` 域新增 `detail` 动作。
`compliance:check` 新增 `releaseGate` 门禁，检查的是「如实披露与配置一致」，不是「已经发版」。

## 3. 设置、备份与双真源

- 设置中心 `SettingsView.vue` 提供主题 / 强调色 / 自定义 CSS（禁脚本与远端资源）、用量成本按维度切换、
  备份恢复、工作区切换、回收站、更新探针与诊断面板；接入 `router.ts` 与 `WorkbenchLayout.vue`。
- 全量备份落在 `backup/youknow-full-<timestamp>/`，含 `youknow.db`、`sessions/*.jsonl` 与 `manifest.json`；
  manifest 记录每个会话日志的 sha256 与内容指纹，以及 `session_index` 的指针 / 指纹清单（不存事件正文）。
- `verifyFullBackup()` 用日志内容重算指纹与索引比对，篡改任一日志即返回 `BACKUP_VERIFY_FAILED` 并拒绝恢复；
  `restoreFullBackup()` 只接受备份目录下的合法名称（拒绝目录穿越），先做保护性备份再覆盖。
- 恢复演练重新打开业务库后再次比对 `session_index` 指纹，满足「恢复后指纹与日志可校验」。
- 工作区切换为单事务，切换后会话目录归属 `sessions/<workspace>`；会话索引归属不符返回 `WORKSPACE_MISMATCH`，
  不出现跨工作区会话混读。设置、备份、回收站、工作区切换均不改动会话日志真源。

## 4. 更新、升级门禁与诊断

- 更新渠道 `none`、产物 `not-built`：`release:update` 的 `check` 动作明确返回 `UPDATE_CHANNEL_UNAVAILABLE`，
  不访问更新服务器、不产生出网请求；托盘 / 全局快捷键 / 新手教程只登记默认值与配置边界，不注册系统级快捷键。
- 升级 dsh 的五步门禁固定为：更新 `harness/VERSION` 与校验和 → 全量回归 → 会话日志反查 →
  更新登记与 NOTICE → 安装包回归，缺一不发版；证据只由调用方显式注入，默认全部未完成。
- `system:doctor` 新增 `hints`（不明确项的可操作提示）、`checks`（8 项结构化诊断）与 `dshDoctor` seam 状态，
  如实标注「未执行真实 dsh doctor 进程」；原 Node / pnpm / dsh 校验和 / 原生模块 / 工作区 / 版本组合结论不变。

## 5. CI、安装包与升级演练

- `npm run ci:lanes` 按 `build/ci-lanes.json` 顺序执行：
  `typecheck → lint → test → build → compliance → doctor → dump-config → release-drill`，任一失败立即终止。
- `npm run release:drill` 用真实 SQLite 做本地确定性演练：
  安装按 `MIGRATIONS` 顺序迁移并逐步自动备份 → 会话日志与索引指纹 → 全量备份 / 篡改拒绝 / 恢复后重查 →
  工作区归属隔离 → v003 旧版库升级只补 v004 且迁移前备份 → 坏迁移失败回滚 → 版本组合与升级五步门禁。
- `npm run release:check` 汇总 `compliance:check`、发行门禁、升级五步与 `docs/m6-release-validation.md` 验收留档。
- `desktop-runtime.json` 与 `harness/VERSION` 的版本组合一致性由 doctor、releaseGate、演练三重校验。

## 6. 文档与全量复核

README 明示分期覆盖策略、当前功能覆盖矩阵、dsh `0.2.2-rc.5` 开发者预览版、无 GA 稳定版、
未经安全审计、破坏性变更与升级策略，M5 未启用项如实标注「未启用」。
`CONTRIBUTING.md` 给出工具链、门禁顺序、配置扩展与提交纪律；
`LICENSES/borrowed-designs.md` 追加 D20–D22，`NOTICE` 追加 M6 自制资源与「不新增依赖 / 不新增迁移」结论；
全量复核与 01–09 验收汇总留档在 `docs/m6-release-validation.md`。

## 验证结果（模块 10 提交时实测，Node 24.9.0）

- `npm run check`：**54 文件 233 例全绿**（新增 7 文件 23 例）；lint 扫描 132 文件、24 错误码、无禁用模式。
- `compliance:check`：D01–D22 覆盖率 100%、clean-room / 内置资产 0 命中；`advancedAudit` 扫描 20 项 / 审计 8 条 / 阻断 6 项；
  `releaseGate` 通过（配置 / patch / CI / 安装包版本组合 / 披露 / 升级五步 / 留档齐备），`installerArtifact=not-built`、`releaseAllowed=false`；
  版本钉一致、patch 已文档化、遥测关闭。
- `dump-config`：4 层组合树、11 个顶层键含 `releasePolicy`；`doctor`（导出 `DSH_TELEMETRY_DISABLED=1`）`ok=true`，
  新增 8 项 `checks`、可操作 `hints` 与 `dshDoctor` seam 状态。
- `npm run ci:lanes`：八道顺序门禁全绿（合计约 52.4s）；`npm run release:drill` 八步演练全通过；
  `npm run release:check` 验收记录 12 项齐备、汇总通过。
- **扩展验证通过**：临时 root 只加配置（新增设置键 `font-scale`、主题 `sepia`、强调色 `rose`），
  `releaseSettingsKeys()` 与 `setSetting()` 查表即生效，运行时文件零改动；CI lane、升级五步与 executor 集合不变。
- **发行门禁变异验证**：影子工程分别改动安装包 dsh 版本、CI lane 顺序、README 未启用标注、
  删除验收留档、放开 `releasePolicy.network`，均返回 `RELEASE_GATE_BLOCKED` 对应问题。
- 自测中修掉 3 处：备份文件名（`youknow.db` / `manifest.json`）强校验误用 id 正则、
  `assertUpdateCheck` 渠道判定写反（应明确返回 `UPDATE_CHANNEL_UNAVAILABLE`）、
  Windows 下 IPC 测试临时目录清理须先关闭 SQLite 连接。

## 如实披露

- 真实 Windows 安装包（携带 Node / pnpm / prebuilt）**未产出**，`artifact: not-built`、`releaseAllowed: false`；
  本模块完成的是本地安装 / 升级 / 备份恢复演练，不等于实机安装与升级。
- 自动更新不接更新服务器；托盘与全局快捷键只登记配置边界，未做系统级注册与实机验证。
- M5 八项高级能力仍为「未启用」；真实 dsh 进程端到端对话、真实 MCP 网络调用、真实模型参与的语义审计均未做。
- 成功指标只看闭环与门禁，不看功能数量；不宣称覆盖 Reviva 大部分功能。
