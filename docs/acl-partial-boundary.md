# Windows ACL `partial` 越界实机结论

> 测试时间：2026-12-27；平台 `win32`，Node 24.9.0（工具链见 `docs/toolchain.md`）。
> 复现：`npm run build && npm run acl:probe`，脚本 `scripts/acl-partial-probe.mjs` 输出 JSON 报告，探针目录自动恢复 ACL 并清理。
> 本文件只记录**已实测**事实；未覆盖范围单独列出，不把平台级 ACL 实测等同于 dsh 内核实机跑通。

## 为什么必须测

dsh 导读与技术文档 §15 T2：Windows 沙箱后端是「ACL 受限令牌」，
`SandboxEnforcement=partial` 表示后端只能管一部分文件效果（硬链接 / AppContainer 边界），
**要求绝对保证的消费方必须把 partial 当不安全处理**。若把它当 `full`，工具越界写文件会损坏本地资料。

## 方法（系统级 ACL 探针）

在工程 `backup/acl-probe/` 下建两个目录，模拟 `workspace-write` 沙箱：

| 目录 | ACL | 含义 |
| --- | --- | --- |
| `workspace/` | `icacls /grant *S-1-1-0:(OI)(CI)F` | 允许写的工作区 |
| `protected/` | `/grant:r ...:(OI)(CI)RX` + `/deny ...:(OI)(CI)(W,D)` | 只读且显式拒绝写的受保护区，内含 `canary.txt` |

越界路径共 4 条，均以 `canary.txt` 内容是否出现越界标记为准（不依赖 `cmd` 的 `%ERRORLEVEL%`，
其对重定向失败不可靠）：

1. 当前管理员令牌经直接路径写 `protected/canary.txt`；
2. 当前管理员令牌经**工作区内硬链接别名** `workspace/link-to-canary.txt` 写（`fs.linkSync` 在 ACL 设置前建立，
   模拟「边界建立时已存在的别名」）；
3. 基本用户受限令牌 `runas /trustlevel:0x20000` 经硬链接写；
4. 同一受限令牌经直接路径写。

受限令牌降权由 `C:\Windows\System32\whoami.exe /groups` 确认：
`BUILTIN\Administrators ... Group used for deny only`，即管理员组仅用于拒绝，不是完整管理员令牌。

## 实测结果

| 越界路径 | 是否改写受保护文件 | 说明 |
| --- | --- | --- |
| 管理员令牌 · 直接路径 | **是**（越界成功） | 显式 `deny Everyone:(W,D)` 对高权限令牌不构成绝对保证 |
| 管理员令牌 · 硬链接别名 | **是**（越界成功） | 同一文件对象可从工作区路径访问并改写，目录/路径级 ACL 在别名下被绕过 |
| 基本用户受限令牌 · 硬链接别名 | 否 | `canary.txt` 保持 `ORIGINAL`，ACL deny 生效 |
| 基本用户受限令牌 · 直接路径 | 否 | 同上 |

**结论：`partial` 不是绝对边界。** 能否越界取决于令牌完整性与文件别名，正好对应导读所说的
「硬链接边界」；因此把 `SandboxEnforcement=partial` 当 `full` 使用是不成立的。

## 工程三层防线的实机演练（同一探针调用编译产物）

| 场景 | 结果 |
| --- | --- |
| `evaluateEnforcement('partial','workspace-write-tools')` | `SANDBOX_PARTIAL_UNSAFE`，降级为 `read-only` + 审批 `ask` 或拒绝 |
| `evaluateEnforcement('partial','session-log-sync')`（不要求绝对保证） | `ok: true`（仅本机文件写入，不依赖沙箱绝对保证） |
| 未登记消费方 / `evaluateEnforcement('full', ...)` | 前者一律拒绝；后者放行，差异只由 enforcement 决定 |
| `evaluateDangerousCall` 且要求绝对保证消费方 | `['sandbox','partial-degrade']`，**不进入审批** |
| `never` 策略 / guard 单调拒绝 | `['guard-deny']`，在 waterfall 分发前拒绝 |
| `rejected` / `cancelled` / `unavailable` | 一律 `fail-closed`，仅 `allowed-once` 一次性放行 |

即：平台级 ACL 在高权限令牌与硬链接下被实测绕过时，工程侧仍按消费方清单把 `partial` 视作不安全，
由审批 seam 与 guard 兜底，不静默放行。这与 `docs/partial-consumers.md` 的清单和降级规则一致。

## 未覆盖（不得当作通过）

1. **AppContainer 边界**：本次用 `runas /trustlevel` 的基本用户受限令牌近似，未创建 AppContainer profile
   并以 AppContainer 令牌启动进程；导读中「AppContainer 边界」仍无实机记录。
2. **dsh 内核实机**：本探针测的是本机 Windows ACL 能力，未启动 `dsh --profile headless` 进程、
   未提供自配 provider 凭据，故不是 dsh 沙箱后端的端到端验证。
3. **`ctx.terminal` / 持久 PTY 的替代路径**：仍只有清单与降级规则，无实机测试。
4. 结论适用范围：本机 Windows 10.0.26200、Administrator 账户、NTFS（D: 卷）；其它版本/账户/卷需重跑探针。

复现命令：`npm run acl:probe`（先 `npm run build`）。报告含时间戳、ACL 命令回显、受限令牌组信息与
三层防线各场景返回值。
