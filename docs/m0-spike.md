# M0 Windows Spike 书面结论（Go/No-Go 待拍板）

> 记录时间：2026-12-27。本文件只写**已实测**的事实与**未验证**的阻塞项，不把假设写成结论。
> 总纲硬约束：M0 未 Go/No-Go 拍板前，03–08、10 一律不得进入实现。

## 已实测通过

| 项 | 证据 |
| --- | --- |
| dsh 钉版本可获取且校验和可核实 | npm registry 可下载 `@deepseek-ai/dsh@0.2.2-rc.5.tgz`（2,201,324 字节）；实测 sha256 `67da5a3c…a52c`、sha1 `b540ae05…40e5` 与 npm `dist.shasum` 一致；已写入 `harness/VERSION`，`versionPin` 与 `system:doctor` 校验通过 |
| 协议通道 | stdio JSON-RPC 分帧、stdout 纯帧/诊断走 stderr、`-32601`/`-32603`、关闭阶梯幂等，单测通过 |
| 迁移与数据层 | 4 步顺序迁移、迁移前备份、失败事务回滚、版本护栏、Repository 参数化查询，均用真实 SQLite 演练通过（测试驱动为 Node 内置 `node:sqlite`，生产代码仍为 better-sqlite3 契约） |
| 安全基线 | 密钥 / Bearer / 绝对路径脱敏后落盘不可检出；`audit_log` 只记动作；审批四值 fail closed、guard 单调拒绝、partial 降级规则，单测通过 |
| 合规门禁 | 借鉴登记 D01–D05 覆盖率 100%、0 项「是」、clean-room 资产扫描、NOTICE 许可比对、patch 覆盖范围文档，均可执行 |
| 工程门禁 | `typecheck` / `lint` / `test` / `build` 全绿（12 个测试文件、58 例） |

## 未验证 / 阻塞（不得当作通过）

1. **Node 版本**：本机 `v22.23.4`，规格要求 `>=24.9.0`；`system:doctor` 如实报错。
2. **pnpm**：本机未安装 `pnpm 11.28.5`；本次依赖安装用 npm，安装包内内置 pnpm 的打包方式未验证。
3. **better-sqlite3 原生模块**：本机无 Visual Studio「Desktop development with C++」，node-gyp 编译失败；
   GitHub prebuilt tarball 经当前代理下载失败（schannel 连接中断）。`system:doctor` 如实报告「原生模块不可用」。
   → **「better-sqlite3 在 Node 24 / ESM 下兼容性」这一 M0 必答项仍未有实机结论。**
4. **Windows ACL `partial` 实际边界**与 `ctx.terminal` / PTY 依赖的替代路径：未做实机越界测试，仅有清单与降级规则。
5. **端到端对话**：未接真实 dsh 进程，无用户自配 provider 凭据；「配模型 → 一次对话 → 流式 → 日志可重放」未跑通，
   `dsh --profile headless` / SDK stdio / Desktop 壳形态参考三项仅完成协议层代码与单测，无实机记录。
6. **安装包**：可装可升级的 Windows 安装包骨架（携带 Node/pnpm 运行时）未做安装演练；CI 构建 lane 仅占位。

## 结论

**M0 代码基线（01 / 02 / 09 M0 基线）已完成并逐模块自测提交；但 Windows Spike 实机证据不足，Go/No-Go 待拍板。**

按总纲第 14 条与模块 02 的 No-Go 场景，拍板前不启动 03–08、10 的产品功能代码。
Go 之前需在目标 Windows 机器上补齐：Node ≥24.9 + pnpm 11.28.5、better-sqlite3 原生模块的打包方式、
一次真实模型对话与日志重放、ACL partial 越界实测、安装包安装/升级演练。

**No-Go 回退方案**：仅借鉴设计、自研内核，或换稳定 harness（见总纲 REMOVED Requirements 与技术文档 §15 风险登记）。
