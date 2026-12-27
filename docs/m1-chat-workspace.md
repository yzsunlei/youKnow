# M1 · 模块 03 对话工作台与会话溯源

> 记录时间：2026-12-27。对应 `.trae/specs/youKnowV1/03-chat-workspace/` 三件套；Go 拍板后进入实现。

## 实现范围

| 规格任务 | 落点 |
| --- | --- |
| 3.1 对话域通道 / 单 Agent 生命周期 / 复用 cancelGuard | `electron/src/chat/chatService.ts`、`electron/src/chat/handlers.ts` |
| 3.2 模型配置两类 provider / 凭据 seam / `model_calls` | `electron/src/chat/providerConfig.ts`、`electron/src/usage/modelCalls.ts` |
| 3.3 `agent:chunk` 分发 / 自研 Vue 组件族 | `electron/src/chat/chunkDispatch.ts`、`apps/desktop/src/components/chat/`、`apps/desktop/src/views/WorkbenchView.vue` |
| 3.4 会话溯源（resume / fork / replay / 压缩遮蔽 / 撕裂行） | `electron/src/chat/sessionEvents.ts` |
| 3.5 用量统计 | `electron/src/usage/modelCalls.ts`、`usage:summary` 通道 |
| 3.6 验证 | `tests/chat-*.test.ts` |

## 关键设计口径

- **日志即真源**：`SessionLog` 只追加 `SessionEvent`；`deriveMessages()` 同时供前端视图与模型历史使用。
  压缩用 `surface: { op:'replace', startSeq, endSeq }` 遮蔽跨度，原始事件一条不删；`compaction/start` 有 `compaction/end` 配对才视为完成，遗留锁可检测且不声称完成。
- **交接面**：回合结束时复用 02 的 `syncSession()` 写 `session_index`（7 字段），`assertNoEventBody()` 兜底禁止事件正文入库；
  指纹冲突时以日志为准并告警（`SESSION_LOG_CONFLICT`），不人工补写日志。
- **取消**：`chat:cancel` 只构造 02 的 `CancelGuard`，步骤恒为「关闭进程 → 事务回滚 → UI 复位」，
  不假设 SDK 有逐提示词取消。回滚丢弃本轮未 sync 的交接面写入，不留半截索引。
- **崩溃恢复**：`recover()` 用 `readJsonl()` 重建，只丢弃物理尾部撕裂行；未知类型 / seq 断裂 / 中间损坏一律拒绝，
  再调用 `resume` 修复最后一个被中断轮次（不发送新输入）。
- **凭据零泄漏**：配置只存凭据引用名；`createCredentialSeam()` 进程内存保管 Key。
  `toPublicConfig()`、`ProviderConfigStore.descriptor()`、`sanitizeProviderError()` 与 `assertNoSecretLeak()` 构成四道兜底；
  返回前端的数据只有 `hasCredential` 布尔值。M1 不做真实网络请求，密钥持久化属设置中心（模块 10）。
- **展示层不进日志**：`agent:chunk` 四种类型只更新 `ChunkState`；工具卡片最终由 `deriveToolCards()` 从原始
  call/result 事件推导，草稿经 `reconcileToolCards()` 以日志为准覆盖。
- **IPC**：新增 `M1_ENABLED_DOMAINS`（M0 两域 + `chat` / `usage` / `providers`）；`providers` 域为模型配置面板专用，
  不在规格 §10.1 通道表内，属实现细节。`createPreloadApi()` 增加白名单 `on()`，事件名由 `EVENT_CHANNELS` 约束。

## 自研 Vue 组件族

`ChunkStream`、`StepTimeline`、`ToolCard`、`ApprovalCard`（四值结果只有 `allowed-once` 放行）、
`ConversationGroups`（分组与 fork 分支）、`ModelConfigPanel`、`UsageSummary`；
`WorkbenchView` 组合订阅 `agent:chunk` / `session:synced`。均为自研 Vue 3，不引入 React 与上游 Client。

## 借鉴登记

D06 工作台布局 → `apps/desktop/src/components/WorkbenchLayout.vue`；
D07 学习台三栏与步骤时间线形态 → `apps/desktop/src/components/chat/StepTimeline.vue`。
两者均为设计概念，「是否复制代码」=「否」；`compliance:check` 校验落点存在且覆盖率 100%。

## 未联调 / 未验证（如实披露）

1. **U1→U5 端到端闭环需模块 04**：资料导入、带引用追问的上下文包、`notes:save` 关联 `session_id` 尚未实现；
   `chat:replay` 与 `notes` 的联动只能在 04 后完整验收。本模块已提供 `notes:save` 所需的 session_id 契约。
2. **真实模型对话**：未接真实 dsh 进程、无用户自配 provider 凭据；`session/prompt` / `session/resume` 只到驱动帧层，
   「配模型 → 一次对话 → 流式 → 日志可重放」仍列在 `docs/m0-spike.md` 未验证清单。
3. **安装包演练**与 Windows ACL `partial` 的 AppContainer 令牌、PTY 替代路径未覆盖（后者见 `docs/acl-partial-boundary.md`）。
4. 断网验收中「资料 / 检索」依赖 04；本模块已验证的断网可用部分是会话回放、fork、用量查询（纯本地业务库）。
