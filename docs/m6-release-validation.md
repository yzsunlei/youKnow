# M6 发行验收记录（全量复核与升级演练留档）

> 依据：`.trae/specs/youKnowV1/10-release-tooling/checklist.md` 验证说明。
> 本文件是 `npm run release:check` 的验收留档，复用 09 的 `compliance:check` 做全量复核；
> 结论如实标注：真实安装包 `not-built`、可发版 false、M5 能力「未启用」。

## 1. 01–09 验收结果汇总

| 模块 | 里程碑 | 验收结论 | 证据 |
| --- | --- | --- | --- |
| 01 工程骨架与 Windows 基线 | M0 | 装配顺序、统一响应、可回退迁移、日志与 doctor 可用 | `914ca21`、`docs/m0-spike.md` |
| 02 dsh 运行时桥接与插件治理 | M0 | stdio JSON-RPC、审批 / 取消 / 日志同步、patch 治理可用（未接真实 dsh 进程） | `0820571`、`docs/known-boundaries.md` |
| 09 安全与合规基线 | M0 | 借鉴登记、clean-room、许可、三层防线门禁可用 | `76b83fe`、`docs/partial-consumers.md` |
| Node / pnpm 工具链 | M0 | Node 24.9.0 + pnpm 11.28.5 独立目录，doctor 真实探测 | `1d3cc4a`、`docs/toolchain.md` |
| Windows ACL partial 实测 | M0 | 平台级 ACL 越界实测与三层防线结论 | `15a8d03`、`docs/acl-partial-boundary.md` |
| 03 对话工作台与会话溯源 | M1 | 五个 chat 通道、SessionEvent、provider / usage 可用 | `8af7a7a`、`docs/m1-chat-workspace.md` |
| 04 资料 / 笔记 / 检索 | M1 | 导入、上下文包、引用回指、U1→U5 闭环可用 | `d2500f3`、`docs/m1-source-notes.md` |
| 05 创作工具与产物体系 | M2 | 三形态 executor、Schema / 提示词版本、配置扩展验证通过 | `6aa7bc7`、`docs/m2-creation-tools.md` |
| 06 Wiki 知识库与提案制 | M3 | 三档检索、提案制、citation 回指、只读审计可用 | `1d39c67`、`docs/m3-wiki-proposal.md` |
| 07 Agent 生态与扩展 | M4 | 四级 Skill、MCP 连接插件、Subagent 收敛、内置资产门禁可用 | `79aac50`、`docs/m4-agent-ecosystem.md` |
| 08 高级能力插件 | M5 | 八项能力默认不加载、逐项许可审计、出网总闸关闭 | `d63622c`、`docs/m5-advanced-plugins.md` |
| 10 打磨与正式发行 | M6 | 设置 / 用量 / 备份 / 工作区 / 发行门禁 / CI lane 可用，本地演练通过 | 本模块提交、`docs/m6-release-tooling.md` |

## 2. 全量复核（`compliance:check`）

复用 09 的 `runComplianceCheck()`，M6 追加 `releaseGate` 门禁，检查项与结论：

- 借鉴登记 D01–D22 连续起号、覆盖率 100%、「是否复制代码」全为「否」；M6 追加 D20–D22。
- clean-room 资产扫描 0 命中；内置资产来源审计 0 命中；NOTICE 逐项登记依赖与版本，含 M6 自制资源段。
- 版本钉 `harness/VERSION` 与 `desktop-runtime.json` 一致；patch 顶层键均在 `docs/patch-coverage.md` 登记（含 `releasePolicy`）。
- `advancedAudit`：八项能力默认不加载、出网总闸关闭、SDK 单独许可审计齐备，六项二进制 / SDK 仍 `blocked`。
- `releaseGate`：配置强校验、CI lane 顺序、安装包 payload 版本组合、README 如实披露关键词、升级五步与验收留档齐备。
- 遥测关闭、环境变量前缀合规；结论：门禁通过，且 `installerArtifact: not-built`、`releaseAllowed: false`。

## 3. 升级演练与安装 / 升级 / 备份恢复

`npm run release:drill` 本地确定性演练（`scripts/release-drill.mjs`，真实 SQLite + 真实迁移框架）：
内容见 `docs/m6-release-tooling.md` §5；结论记录：

- 安装：`v001 → v004` 按 `MIGRATIONS` 顺序迁移，每步独立事务、迁移前自动备份，备份命名 `youknow-v<old>-<timestamp>.sqlite`。
- 升级：v003 旧版库只补 `v004`，升级前自动备份 `youknow-v003-<timestamp>.sqlite`，升级后版本序列完整。
- 失败回滚：坏 `v004` 迁移抛错后 `appliedVersions` 仍为 `v001,v002,v003`，失败前备份存在，无半步状态。
- 全量备份恢复：业务库与会话日志目录一起备份，篡改备份日志返回 `BACKUP_VERIFY_FAILED`；
  恢复前保护性备份，恢复后重开业务库比对 `session_index` 指纹与日志一致。
- 工作区：单事务切换 `is_active`，跨工作区会话读取返回 `WORKSPACE_MISMATCH`，无会话混读。
- 版本组合与升级五步门禁：`dsh` 与 `harness/VERSION` 一致且校验和已登记；五步默认未完成、`releaseAllowed: false`。

## 4. 门禁日志与如实披露

- `npm run check`（类型 → lint → 单测）、`npm run ci:lanes`（八道顺序门禁）、
  `npm run compliance:check`、`npm run doctor`、`npm run dump-config`、`npm run release:drill`、`npm run release:check` 均为发版前必跑项。
- README 明示分期覆盖策略、当前功能覆盖矩阵、dsh `0.2.2-rc.5` 开发者预览版、无 GA 稳定版、
  未经安全审计、破坏性变更与升级策略；M5 未启用项标注「未启用」，不宣称覆盖 Reviva 大部分功能。
- **未做 / 未验证**：真实 Windows 安装包产出与实机安装 / 升级、自动更新连接真实更新服务器、
  托盘与全局快捷键系统级注册、真实 dsh 进程端到端对话、真实 MCP 网络调用、真实模型参与的语义审计、
  ffmpeg / Python venv / OfficeCLI 类二进制与微信桥 SDK 的许可审计通过与打包验证。

## 5. 实测记录（模块 10 提交时）

| 门禁 | 结果 |
| --- | --- |
| `npm run check` | 54 文件 233 例全绿；lint 132 文件、24 错误码、无禁用模式 |
| `npm run ci:lanes` | typecheck / lint / test / build / compliance / doctor / dump-config / release-drill 八道全绿 |
| `npm run compliance:check` | D01–D22 覆盖率 100%、0 命中；`advancedAudit` 20 项 / 8 条 / 阻断 6 项；`releaseGate` 通过 |
| `npm run doctor` | `ok=true`（导出 `DSH_TELEMETRY_DISABLED=1`），8 项诊断 + 可操作提示 |
| `npm run dump-config` | 4 层组合树、11 个顶层键含 `releasePolicy` |
| `npm run release:drill` | 8 步演练：安装迁移 4 步 / 会话索引 / 备份篡改拒绝 / 恢复重查 / 工作区隔离 / 升级补 v004 / 失败回滚 / 版本组合与门禁 |
| `npm run release:check` | 验收记录 12 项齐备，汇总通过；可发版 false |

发行门禁变异验证：影子工程改动安装包 dsh 版本、CI lane 顺序、README 未启用标注、删除验收留档、
放开 `releasePolicy.network`，均被 `RELEASE_GATE_BLOCKED` 阻断并给出具体问题。
配置扩展验证：只加配置新增设置键 / 主题 / 强调色，运行时查表零改动即生效。
