# 有序 bundles

配置层叠加顺序：`bundles` → `profile-patch`（本工程 `cordis.patch.yml`）→ `$DSH_HOME` 级 patch → `--patch`。
patch 为**整块覆盖而非深合并**，变更覆盖范围须在 `docs/patch-coverage.md` 登记并先用 `--dump-config` 检查组合树。

M0 只登记 `base-runtime` 一个 bundle 占位；新增 bundle 只加配置，不改外层运行时分支。
