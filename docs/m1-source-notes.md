# M1 · 模块 04 资料、笔记与基础检索

> 记录时间：2026-12-27。对应 `.trae/specs/youKnowV1/04-source-notes/` 三件套；与模块 03 联调。

## 实现范围

| 规格任务 | 落点 |
| --- | --- |
| 4.1 资料导入 | `electron/src/source/importer.ts`、`electron/src/source/pdfText.ts`、`source:import/list/remove` |
| 4.2 笔记 | `electron/src/notes/notes.ts`、`notes:save/list` |
| 4.3 基础检索与上下文包 | `electron/src/source/retrieval.ts`、`source:search`、`electron/src/source/handlers.ts` |
| 4.4 前端视图 | `apps/desktop/src/views/{SourceView,NotesView}.vue`、`apps/desktop/src/components/chat/CitationList.vue`、`router.ts` |
| 4.5 验证 | `tests/source-*.test.ts`（含 U1→U5 闭环） |

## 关键设计口径

- **业务事实源**：资料、切块、笔记只写 `source_files` / `document_chunks` / `notes`（better-sqlite3）；
  不写会话 JSONL。`importSource()` 把「类型识别 → 解析 → 哈希去重 → 写库」放在单事务里，
  解析失败在事务外先抛 `SOURCE_PARSE_UNSUPPORTED`，不留半成品记录。
- **去重**：`sha256(原始内容)` + `idx_source_hash(workspace_id, content_hash)` 唯一索引；
  重复导入返回既有 `sourceId` 与提示，不产生重复切块。不同工作区各自一份。
- **切块与锚点**：md/txt 按空行分段（超 600 字再切），锚点 `#pN`；
  pdf 每页文本切块，锚点 `#pageN#pM`，`meta_json` 记 `page` / `chars`。
- **PDF 边界（如实披露）**：`pdfText.ts` 为**自研最小纯 JS 文本层解析器**（`node:zlib` 解 FlateDecode，
  提取 `(text) Tj` / `[...] TJ`），不引入 pdfjs-dist 之类依赖，也不引入 OCR / 二进制。
  支持未加密、FlateDecode 或未压缩内容流；加密 PDF、图像流编码、LZW/ASCII85/ASCIIHex、
  十六进制字符串与缺 ToUnicode CMAP 的高位字节一律抛 `SOURCE_PARSE_UNSUPPORTED`。
  **页码按内容流出现顺序推断**（未解析 `/Type /Page` 对象树），属 M1 简化口径；M5 高级能力可换成熟解析器。
- **引用可回指**：`buildContextPack()` 从 `document_chunks JOIN source_files` 构造上下文包，
  携带 `sourceIds` / `passageIds` / `anchors` / `citations`；`chunkIds` 参数用于引用跳转精确定位。
  检索能力用 `defineTool` 定义 `search-context` 插件，经 02 的 `PluginRegistry`（reviewed）三段 waterfall + ToolGuard 执行，
  不在外层写运行时分支；M3 三档检索在同一来源模型上扩展。
- **03 联动**：`ChatService` 增加 `contextPackProvider` seam；`chat:start` 带 `citationQuery` 时经
  检索插件构造上下文包，把 `tool-call` / `tool-result` 作为持久事实写入会话日志，并作为 `session/prompt` 的 `context` 参数。
  `WorkbenchView` 从 `chat:replay` 的工具卡片还原 citations，`CitationList` 点击后按 `chunkIds` 从业务库取回切块，
  不依赖会话日志里的自由文本。
- **IPC**：`M1_ENABLED_DOMAINS` 追加 `source` / `notes`；`source` 域新增 `search` 动作（实现细节，不在规格 §10.1 通道表内）。
  新增统一错误码 `SOURCE_PARSE_UNSUPPORTED`。

## 借鉴登记

D08「检索 → 上下文包 → 引用回指（简化版）」→ `electron/src/source/retrieval.ts`，设计概念，「是否复制代码」=「否」；
`compliance:check` 校验 D01–D08 编号连续、覆盖率 100%。

## 验证结果

- U1→U5 端到端闭环（配置模型 → 导入资料 → 带引用追问 → 存笔记 → `chat:resume` 继续追问）在 `tests/source-ipc.test.ts` 以真实 SQLite 与真实 IPC 注册跑通；
  引用跳转、去重、失败边界、笔记不随压缩/fork 改写、检索 P95 < 1s 均有断言。
- 断网可用部分已验证：资料列表、笔记保存、基础检索、会话回放与 fork 全为本地业务库 / 内存日志操作。
- **仍未验证**：真实 dsh 进程与模型凭据下的一次端到端对话、Windows 安装包安装升级演练、
  AppContainer 令牌与 PTY 替代路径（见 `docs/m0-spike.md`、`docs/acl-partial-boundary.md`）。
