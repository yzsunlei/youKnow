# youKnow · AI 学习工作台

> Windows 单机桌面应用；基于 DeepSeek Harness（`dsh`，MIT）作本地运行时内核，外层为 clean-room 自研的 Electron + Vue 3 工作台。
> 许可：MIT。借鉴设计逐条登记在 `LICENSES/borrowed-designs.md`，「是否复制代码」一律「否」。

## 分期覆盖策略

本项目不追求「保持某个既有项目的大部分功能」，而是按 M0–M6 分期补齐**最小学习闭环**，每期独立验收、独立回退。

| 里程碑 | 内容 | 当前状态 |
| --- | --- | --- |
| M0 | 工程骨架、dsh 桥接、合规基线、Windows 可行性 Spike | 代码基线已落地，Spike 实机结论与 Go/No-Go 待拍板 |
| M1 | 对话工作台 + 资料 / 笔记 / 检索 + 首个可开源版本 | 未启动（M0 门禁） |
| M2 | 创作工具首批 3 个（测验 / 闪卡 / 思维导图） | 未启动 |
| M3 | Wiki 知识库与提案制 | 未启动 |
| M4 | Agent 生态与扩展 | 未启动 |
| M5 | 高级能力插件（可选、可裁剪） | 未启动 |
| M6 | 打磨与正式发行 | 未启动 |

**M0 Go/No-Go 拍板前，不启动 M1–M6 的产品功能代码。**

## 当前功能覆盖矩阵

| 能力 | 状态 |
| --- | --- |
| 主进程装配顺序 / 服务登记表 | 可用（模块 01） |
| 统一响应与错误码、preload 白名单 | 可用（模块 01） |
| better-sqlite3 数据层 / 可回退迁移 | 可用（模块 01） |
| 日志按天分文件与脱敏 / audit_log | 可用（模块 01） |
| `system:doctor` / 版本组合清单 | 可用（模块 01） |
| dsh 钉版本校验 / stdio JSON-RPC 驱动 | 可用（模块 02，未接真实 dsh 进程） |
| 审批桥接 / 取消守卫 / 会话日志交接 | 可用（模块 02） |
| 借鉴登记 D01–D05 / clean-room 门禁 / 许可审计 / 三层防线 | 可用（模块 09） |
| 与真实模型的一次端到端对话 | 未验证（需 Windows 实机 Spike 与用户自配 provider） |

## 已知安全缺口（如实披露）

- `dsh 0.2.2-rc.5` 为**开发者预览版，官方无 GA 稳定版，未经安全审计**，且明示破坏性变更；本工程钉死该版本 + 校验和，不匹配返回 `DSH_VERSION_MISMATCH` 并拒绝启动内核。
- Windows 沙箱 `SandboxEnforcement=partial`，凡要求绝对保证的消费方一律按不安全处理（`SANDBOX_PARTIAL_UNSAFE`），依赖沙箱 + 审批 + guard 三层防线。
- 不使用 `danger-full-access`，不依赖 `ctx.terminal` / 持久 PTY。
- 遥测关闭：`DSH_TELEMETRY_DISABLED=1`，禁用 `dsh-session-log-deepseek` 远端增量上传；会话日志不出本机。
- 模型 Key 只在本机凭据 seam 中存在，不进前端 / 日志 / 错误提示 / 工具参数 / 模型上下文。

## 工程纪律

- Node ≥ 24.9、全 ESM、TS strict、pnpm 11.28.5、Vitest；类型 / lint / 测试 / 构建顺序门禁。
- 本机工具链（Node 24.9.0 + pnpm 11.28.5，独立目录免安装）与启用方式见 `docs/toolchain.md`；M0 Spike 结论见 `docs/m0-spike.md`。
- 环境变量仅 `YOUKNOW_*`（例外：dsh 运行时 `DSH_*`），不用于业务配置。
- 提交信息中文、一次一件事、带里程碑前缀 `[M0]`…`[M6]`。
- 会话 / 留痕真源是 `SessionEvent` JSONL 日志；业务事实源只在 `youknow.db`；两者以 `session_index` 为唯一交接面，只存指针与指纹。

```bash
npm run check          # 类型 → lint → 单测
npm run doctor         # 环境诊断
npm run compliance:check
```
