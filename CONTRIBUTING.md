# 贡献指南 · youKnow

本项目为 MIT 许可的 clean-room 自研工程，主体版权归 youKnow contributors。
外层是 Electron + Vue 3 工作台，内核经 `harness/` 接入 DeepSeek Harness（`dsh`，MIT，开发者预览版）。
贡献前请先读 `README.md` 的「已知安全缺口」与 `docs/known-boundaries.md`。

## 1. 环境与工具链

- Node ≥ 24.9、pnpm 11.28.5、全 ESM、TypeScript strict、Vitest。
- 本机独立目录免安装工具链（Node 24.9.0 + pnpm 11.28.5）与启用方式见 `docs/toolchain.md`；
  Git Bash 下执行 `source /c/Users/Administrator/.youknow/toolchain/env.sh` 后即可使用，不改系统 PATH。
- `better-sqlite3` 原生模块须与 Node 24 的 ABI 137 匹配；`npm install --ignore-scripts` 后须另装 prebuilt，
  否则 `system:doctor` 的 `nativeModule` 检查不通过（测试可用 Node 内置 `node:sqlite` 驱动演练）。
- 遥测关闭：`DSH_TELEMETRY_DISABLED=1`，会话日志不出本机。

## 2. 门禁顺序（提交前必跑）

```bash
npm run check          # 类型 → lint → 单测
npm run compliance:check
npm run doctor
npm run dump-config
npm run release:drill
npm run release:check
npm run ci:lanes       # 八道 lane 按声明顺序全跑一遍
```

CI lane 顺序固定为 `typecheck → lint → test → build → compliance → doctor → dump-config → release-drill`，
声明在 `harness/plugins/release.json` 的 `ciLanes`，命令在 `build/ci-lanes.json`，两者顺序必须一致。
任一 lane 失败即终止，不允许跳过。

## 3. 配置扩展纪律

- 差异用配置表达：profile / bundle / patch 整块覆盖，运行时只按 id 查表，**不写按能力或工具 id 的分支**。
- 新增配置键必须先登记 `docs/patch-coverage.md` 的覆盖表，并用 `npm run dump-config` 核对组合树；
  未文档化的 patch 键返回 `PATCH_SCOPE_UNDOCUMENTED`。
- 新增创作工具 = `harness/plugins/tools.json` + `schemas/` 产物 Schema + `prompts/creation.json` 版本 +
  `toolVisibility` patch 放行；新增 Wiki 档位 / Agent / 高级能力同理由各自配置清单表达。
- 新增设置键只需加入 `harness/plugins/release.json` 的 `settingsKeys`；运行时白名单查表零改动。
- M5 八项高级能力默认不加载，启用单项须显式 `enabled` + 许可审计 `approved` + 出网面放行；
  外部二进制与 SDK 未通过逐项书面审计前不得引入。

## 4. 数据与双真源

- 会话 / 留痕真源是 `SessionEvent` JSONL 日志（`$DSH_HOME/sessions/`），业务事实源只在 `youknow.db`；
  `session_index` 是唯一交接面，只存指针与指纹，不存事件正文，不允许人工补写日志。
- 业务表只经 `Repository` 访问；迁移只追加 `MIGRATIONS` 索引，不改既有列语义；
  迁移前自动备份、每步独立事务、失败回滚、版本高于代码支持时拒绝写入。
- 成本口径统一整数微元 `cost_micro`，时间戳毫秒整数，报表时区 Asia/Shanghai。
- 模型 Key 只在本机凭据 seam 中存在，不进前端 / 日志 / 错误提示 / 工具参数 / 模型上下文。

## 5. 合规与登记

- 不复制 `Reviva`（AGPL-3.0）的源码、内置资产与品牌；借鉴设计逐条登记在
  `LICENSES/borrowed-designs.md`，编号从 D01 连续起号，「是否复制代码」一律「否」。
- 新增自制资源 / 第三方组件必须登记来源与许可并追加 `NOTICE`；`compliance:check` 会逐项校验。
- 升级 dsh 的固定五步门禁：更新 `harness/VERSION` 与校验和 → 全量回归 → 会话日志反查 →
  更新登记与 NOTICE → 安装包回归，缺一不发版；安装包产物当前 `not-built`、可发版 false。
- 发行说明必须如实披露开发者预览版、无 GA 稳定版、未经安全审计、破坏性变更与升级策略；
  成功指标只看闭环与门禁，不看功能数量，不宣称覆盖某个既有项目的大部分功能。

## 6. 提交纪律

- 提交信息使用中文，一次一件事，带里程碑前缀 `[M0]` … `[M6]`。
- 顺序：实现 → 自测（含门禁）→ 独立提交 → 再开发下一个模块；提交前工作树保持干净。
- 新增测试覆盖新配置 / 新通道 / 新边界，禁止用禁用模式或占位符换取门禁通过。
