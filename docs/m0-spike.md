# M0 Windows Spike 书面结论（Go 已拍板，剩余实机证据待补）

> 记录时间：2026-12-27。本文件只写**已实测**的事实与**未验证**的阻塞项，不把假设写成结论。
> 总纲硬约束：M0 未 Go/No-Go 拍板前，03–08、10 一律不得进入实现。
> 2026-12-27 用户给出 **Go**：实现门禁解除。**Go 是决策授权，不等于下列未验证项已通过**；
> 后续模块按「实现 → 自测 → 提交」推进时，这些项仍需逐条补实机证据。

## 已实测通过

| 项 | 证据 |
| --- | --- |
| dsh 钉版本可获取且校验和可核实 | npm registry 可下载 `@deepseek-ai/dsh@0.2.2-rc.5.tgz`（2,201,324 字节）；实测 sha256 `67da5a3c…a52c`、sha1 `b540ae05…40e5` 与 npm `dist.shasum` 一致；已写入 `harness/VERSION`，`versionPin` 与 `system:doctor` 校验通过 |
| 协议通道 | stdio JSON-RPC 分帧、stdout 纯帧/诊断走 stderr、`-32601`/`-32603`、关闭阶梯幂等，单测通过 |
| 迁移与数据层 | 4 步顺序迁移、迁移前备份、失败事务回滚、版本护栏、Repository 参数化查询，均用真实 SQLite 演练通过（测试驱动为 Node 内置 `node:sqlite`，生产代码仍为 better-sqlite3 契约） |
| 安全基线 | 密钥 / Bearer / 绝对路径脱敏后落盘不可检出；`audit_log` 只记动作；审批四值 fail closed、guard 单调拒绝、partial 降级规则，单测通过 |
| 合规门禁 | 借鉴登记 D01–D05 覆盖率 100%、0 项「是」、clean-room 资产扫描、NOTICE 许可比对、patch 覆盖范围文档，均可执行 |
| 工程门禁 | `typecheck` / `lint` / `test` / `build` 在 Node 24.9.0 下全绿（16 个测试文件、76 例）；`compliance:check` 通过 |
| Node 24.9.0 | 官方 zip 36,405,077 字节，实测 sha256 `6873514c…fa6e` 与 `SHASUMS256.txt` 一致；独立目录免安装，未改系统 PATH、未覆盖宿主 Node |
| pnpm 11.28.5 | npm 全局安装到独立 `pnpm-home`；corepack 因 undici 代理隧道 400 弃用并移除 shim；工程内 `pnpm -v` = 11.28.5 |
| doctor 真实探测 | 校验和钉版本、Node 24.9.0、pnpm 11.28.5 均被 `system:doctor` 实测读出（此前 pnpm 写死 null 已修正）；详见 `docs/toolchain.md` |
| better-sqlite3 在 Node 24 / ESM 的兼容性 | 官方 prebuilt（ABI 137，npm 二进制镜像，tarball sha256 `c5e81040…fd78`）在 Node 24.9.0 下加载成功，内存库 `sqlite_version()` = `3.50.4`；`system:doctor` 首次 `ok: true`、`problems: []` → **M0 必答项已得实机结论** |
| Windows ACL `partial` 实际边界 | 实机探针（`npm run acl:probe`）构造 `workspace-write` / 受保护区 ACL，管理员令牌经直接路径与硬链接别名**两条越界写均成功**，基本用户受限令牌（whoami 确认 Administrators 为 deny-only）两条均被挡 → **partial 不是绝对边界，不得当 full**；三层防线实机演练与消费方清单一致。书面结论见 `docs/acl-partial-boundary.md` |

## 未验证 / 阻塞（不得当作通过）

1. **端到端对话**：未接真实 dsh 进程，无用户自配 provider 凭据；「配模型 → 一次对话 → 流式 → 日志可重放」未跑通，
   `dsh --profile headless` / SDK stdio / Desktop 壳形态参考三项仅完成协议层代码与单测，无实机记录。
2. **安装包**：可装可升级的 Windows 安装包骨架（携带 Node/pnpm/prebuilt 运行时）未做安装演练；本次工具链是
   独立目录免安装，安装包内内置这三者的打包方式仍未验证；CI 构建 lane 仅占位。
3. **AppContainer 边界与 PTY 替代路径**（ACL 越界实测的未覆盖部分）：探针用 `runas /trustlevel` 基本用户受限
   令牌近似，未建 AppContainer 令牌；`ctx.terminal` / 持久 PTY 仍只有清单与降级规则。详见
   `docs/acl-partial-boundary.md` 的「未覆盖」节。

> 已解决并移入上表：better-sqlite3 在 Node 24 / ESM 下兼容性（prebuilt 实机验证）、Windows ACL `partial`
> 实际边界（越界实机探针）。GitHub Release 直连经代理仍不可用，安装包交付形态仍需另定下载/内置策略。
> 注意：ACL 探针是**平台级**实测，不等同于 dsh 内核端到端跑通。

## 结论

**M0 代码基线（01 / 02 / 09 M0 基线）已完成并逐模块自测提交；Node 24.9.0、pnpm 11.28.5 与
better-sqlite3 原生模块均已装并实测，`system:doctor` 全绿；用户于 2026-12-27 拍板 Go，
按总纲第 14 条解除 03–08、10 的实现门禁。**

仍需在后续开发中补齐的实机证据：一次真实模型对话与日志重放、安装包（携带 Node/pnpm/prebuilt）
安装/升级演练，以及 AppContainer 令牌边界与 PTY 替代路径。这些项不因 Go 而自动变为通过；
原生模块虽已在本机可用，其交付形态仍依赖安装包策略；ACL 越界实测是平台级证据，不是 dsh 内核实机验证。

**若后续证据显示内核不可用，回退方案保持有效**：仅借鉴设计、自研内核，或换稳定 harness
（见总纲 REMOVED Requirements 与技术文档 §15 风险登记）。
