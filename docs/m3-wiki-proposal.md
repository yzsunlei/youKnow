# M3 · 模块 06 Wiki 知识库与提案制

> 记录时间：2026-12-27。对应 `.trae/specs/youKnowV1/06-wiki-proposal/` 三件套；依赖 04 的来源模型、05 的插件框架、02 的 `pluginRegistry` 与 09 的门禁。

## 实现范围

| 规格任务 | 落点 |
| --- | --- |
| 6.1 Wiki 服务 | `electron/src/wiki/{bookService,retriever,contextPack,citation,proposeUpdate,wikiService,handlers}.ts`；`db/migrations/v003_wiki.sql`（M0 已建表） |
| 6.2 插件化 | `harness/plugins/wiki.json`、`harness/plugins/skills/wiki-maintenance.md`、`electron/src/wiki/wikiPlugins.ts` |
| 6.3 提案制状态机 | `electron/src/wiki/proposeUpdate.ts`；`kb_proposals` 留痕、`PROPOSAL_SOURCE_MISSING` |
| 6.4 前端与验证 | `apps/desktop/src/views/WikiView.vue`、`tests/wiki-*.test.ts` |
| 配置扩展（Spec 总纲 §9） | `cordis.patch.yml` 的 `wikiTiers` 整块、`docs/patch-coverage.md`、`readWikiTiers()` |

## 关键设计口径

- **配置即扩展，无运行时分支**：`wiki.json` 的 `tiers` 每档只声明 `plugins` 序列与 `limit`；`tools` 每条声明 `executor` 名，
  `wikiPlugins.ts` 的 `WIKI_EXECUTORS` 是六类原子能力的查表，**没有 `switch(toolId)` 或 `switch(tier)`**。
  三档分别是 `tier-lexical`（`wiki-retrieve`）、`tier-context`（+`wiki-expand`）、`tier-cited`（+`wiki-cite`）；
  每步都经 02 的 `PluginRegistry.runWaterfall()` 三段执行，前一步结果即后一步入参。
  `cordis.patch.yml` 的 `wikiTiers` 整块用 `enabled` / `default` / `deny` 控制挂载组合与默认档，
  `checkPatchScope()` 逐键比对覆盖表，新增键未登记返回 `PATCH_SCOPE_UNDOCUMENTED`。
- **三档检索复用 04 来源模型**：`lexicalScan` 在 `document_chunks JOIN source_files` 上词面打分；
  `expandNeighbours` 按同来源 `seq±1` 扩窗；`citationAnchor` 生成 `citations` 并复核每条锚点都能回指到业务库切块。
  `bookId` 只作**范围标签**（校验 `kb_books` 存在），**不新建 book↔source 关联表、不复制来源数据**；
  上下文包沿用 04 的 `sourceIds` / `passageIds` / `anchors` / `citations` 字段，便于 03 的 `contextPackProvider` seam 复用。
- **引用回指与日志一致**：主进程把 03 的 `contextPackProvider` 接到 `contextPackForChat()`（默认档 `wiki:search`），
  `chat:start` 的带引用追问把上下文包作为 `tool-call` / `tool-result` 持久事实写入 `SessionEvent` 日志，
  满足 "model-visible ⟺ logged"；**引用跳转只按 `passageId` 查业务库，不解析会话日志自由文本**。
- **提案制是写页唯一入口**：`wiki:propose` → `assertSourceRefs()` 强校验 `sourceIds` + `passageIds`
  （缺字段、悬空 id、来源无对应切块一律 `PROPOSAL_SOURCE_MISSING`，且不写 `kb_pages`、不留待审提案）
  → 写 `pending` 提案 → 人工 `wiki:decide`。
  **M3 一律先 `pending`，不做低风险自动合入**（比规格更严格）；`risk: high` 或命中 `highRiskPatchKeys` /
  超长正文标记 `highRisk`，在审核队列显示。只有 `approved` 才在单事务里合入 `kb_pages`，
  合入前**再次复核来源**（资料可能在排队期间被删除）；`rejected` 只写原因与 `decided_at`，
  **不做「AI 自动重写直到通过」**。`kb_pages.source_ids_json` / `passage_ids_json` 由合入分支保证非空。
- **审计只读不改页**：`wiki-lint` / `wiki-semantic-audit` 是独立 `ctx.tools` 插件，可单独运行；
  服务层 `auditWiki()` 在审计前后比对 `kb_pages` 快照并给出 `pagesUnchanged`，不信任插件自述。
  Lint 检查 `missing-sources` / `empty-body` / `broken-passage` / `source-mismatch`；
  语义审计本地确定性核对「页面正文能否找到切块的可核查依据片段」，产出 `unsupported-claim` / `broken-anchor`。
  **M3 不调用模型、不做向量检索**，语义审计是简化口径。
- **ctx.skills**：`skills/wiki-maintenance.md` 自制操作手册，经 `syncSkills()` 只追加同步到 `skill_index`；
  已有条目被改写即拒绝，与提示词版本纪律一致。
- **IPC**：`M3_ENABLED_DOMAINS = M2 + wiki`；`wiki` 域在规格三通道外增加模块内动作
  `wiki:list`（列表快照 + 档位 + executor 查表）与 `wiki:audit`（只读审计），不引入新域、不改 preload 白名单机制。
  `WikiView` 覆盖知识库 / 页面列表、三档检索、引用跳转、提案审核队列与审计结果。
- **借鉴登记编号偏移（如实记录）**：规格 06 起草时写 D09 / D10 / D11，实际 D09 已由模块 05 占用；
  按「新工程从 D01 连续起号」顺延为 **D10 提案制知识维护、D11 citation 锚点回指、D12 Wiki 页面 Lint / 语义审计思路**，
  均为概念层、「是否复制代码」=「否」；自制配置与手册已在 `NOTICE` 登记来源。

## 验证结果

- `npm run check`：typecheck + lint + Vitest 全绿，**36 个测试文件 162 例**（模块 06 新增 5 个文件 22 例）。
  `tests/wiki-*.test.ts` 覆盖配置强校验与三档扩展、插件 waterfall / ToolGuard、citation 锚点回指与日志一致、
  提案状态机与审计只读、真实 SQLite + 真实 IPC 的端到端闭环。
- `npm run lint`：扫描 92 个文件、16 个错误码，无禁用模式。
- `npm run compliance:check`：借鉴登记 D01–D12 共 12 条覆盖率 100%、clean-room 扫描 160 文件 0 命中、
  许可 9 依赖 / NOTICE 12 行、版本钉一致、patch 范围已文档化、遥测关闭。
- `npm run dump-config`：4 层组合树、8 个顶层键（新增 `wikiTiers`），覆盖表逐键核对通过。
- `npm run doctor`（导出 `DSH_TELEMETRY_DISABLED=1`）：`ok=true`，Node 24.9.0 / pnpm 11.28.5 /
  dsh `0.2.2-rc.5` 校验和一致 / better-sqlite3 已加载。

**扩展验证用例结论**：临时 root 里只往 `wiki.json` 的 `tiers` 加一档、并在 patch 的 `enabled` / `default` 放行，
即登记出第 4 档且挂载组合正确，`wikiExecutorIds()` 与运行时文件均无改动。
**提案状态机用例结论**：缺 / 空 / 悬空来源一律 `PROPOSAL_SOURCE_MISSING` 且不写页不留待审提案；
高风险 `pending` 页面不变；`rejected` 留原因与时间且无自动重写；`approved` 才合入且合入前复核来源；
`wiki:audit` 前后 `kb_pages` 完全一致。

## 仍未验证

- 真实 dsh 进程下的模型对话与日志重放；真实模型参与的语义审计 / 向量检索（M3 为本地确定性实现）。
- 知识库创建 / 删除的 IPC 通道（M3 走服务层 `ensureBook()`，设置中心属 08/10）。
- Windows 安装包安装 / 升级演练、AppContainer 令牌与 PTY 替代路径。
