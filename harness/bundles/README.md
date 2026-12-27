# 有序 bundles

配置层叠加顺序：`bundles` → `profile-patch`（本工程 `cordis.patch.yml`）→ `$DSH_HOME` 级 patch → `--patch`。
patch 为**整块覆盖而非深合并**，变更覆盖范围须在 `docs/patch-coverage.md` 登记并先用 `--dump-config` 检查组合树。

- `base-runtime`：M0 起登记的运行时占位 bundle。
- `creation-tools`：M2 创作工具首批（测验 / 闪卡 / 思维导图）所属 bundle；工具清单在 `harness/plugins/tools.json`，
  显隐与排序仍只由 `toolVisibility` patch 整块决定。
- `wiki-proposal`：M3 知识库检索 / 提案 / 审计插件所属 bundle；工具与三档组合在 `harness/plugins/wiki.json`，
  三档启用与默认档由 `wikiTiers` patch 整块决定。
- `agent-ecosystem`：M4 自定义 Agent / Skill 索引 / MCP 连接插件 / Subagent 协作状态插件所属 bundle；
  配置在 `harness/plugins/agents.json`，能力挂载与默认 scope 由 `agentEcosystem` patch 整块决定。
- `advanced-plugins`：M5 八项高级能力所属 bundle，**默认不挂载、可整体裁剪**；能力清单与许可审计条目在
  `harness/plugins/advanced.json`，启用清单与出网总闸由 `advancedCapabilities` patch 整块决定（`enabled: []` / `network: disabled`）。
  未启用时不得成为 03–07 的依赖，也不产生额外进程、端口与出网面。

新增 bundle 只加配置，不改外层运行时分支。
