# 操作手册：知识库维护（ctx.skills）

本手册是**自制的**操作说明索引，供 `ctx.skills` 挂载；只描述纪律，不承载业务数据、不调用模型、不写页面。

## 写页唯一入口

1. 先用 `wiki:search` 得到上下文包，取回 `sourceIds` / `passageIds` / `anchors` / `citations`。
2. 用 `wiki:propose` 提交 `pageId` + `patch` + `sourceIds` + `passageIds`。
   缺少任一来源字段返回 `PROPOSAL_SOURCE_MISSING`，页面不变。
3. 高风险提案进入人工审核队列（`pending`）；只有 `wiki:decide` 为 `approved` 才合入 `kb_pages`。
4. `rejected` 记录原因与决定时间，不做「自动重写直到通过」。

## 引用纪律

- 任一引用都按 `passageId` 回指 `document_chunks` 与 `source_files`，锚点只是展示线索。
- 引用跳转不解析会话日志自由文本；模型可见内容由会话日志派生，业务事实只在业务库。

## 审计纪律

- `wiki-lint` 与 `wiki-semantic-audit` 是独立只读工具插件，可单独运行。
- 审计只产出结果列表，不改写 `kb_pages`；发现问题须再走一次提案。
