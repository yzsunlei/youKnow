# 本机工具链（Node 24.9.0 + pnpm 11.28.5）

> 安装时间：2026-12-27。与 `desktop-runtime.json` 的钉版本组合一致；只记录已实测事实。

## 为什么用独立目录

本机原先有两套 Node：WorkBuddy 托管的 `v22.23.4`（PATH 首位，宿主运行时依赖它）与系统级
`C:\Program Files\nodejs` 的 `v26.13.1`。直接覆盖任一处都会影响宿主或偏离钉版本，因此采用
**免安装 zip + 独立目录**，不改系统 PATH、不写注册表、不覆盖任何既有 Node。

```
C:\Users\Administrator\.youknow\toolchain\
├─ node-v24.9.0-win-x64\    # 官方 zip 解压；node.exe / npm 11.6.0 / corepack 0.34.0
├─ pnpm-home\                # npm 全局安装 pnpm@11.28.5 的 prefix
├─ env.sh                     # Git Bash：source 后生效
├─ env.cmd                    # cmd.exe：直接调用生效
└─ env.ps1                    # PowerShell：点源后生效
```

## 来源与校验

| 项 | 值 |
| --- | --- |
| Node | `https://nodejs.org/dist/v24.9.0/node-v24.9.0-win-x64.zip`，36,405,077 字节 |
| sha256 | `6873514c3e6a012917cc6f95ce48a6289253370d025f1b69db290d70feebfa6e`（实测与官方 `SHASUMS256.txt` 一致） |
| pnpm | `npm install -g pnpm@11.28.5 --prefix <toolchain>\pnpm-home`（npm CLI 走本机代理成功） |
| 工程契约 | `package.json` 的 `engines.node >= 24.9.0` 与 `packageManager: pnpm@11.28.5` 不变 |

**corepack 未启用**：`corepack prepare pnpm@11.28.5 --activate` 失败，其内置 undici 请求
`registry.npmjs.org` 时经本机代理（`127.0.0.1:59762`）返回 `Proxy response (400) !== 200 when HTTP Tunneling`；
npm CLI 的 http 栈则正常。已移除 corepack 生成的 `pnpm`/`pnpx` shim，避免遮蔽真实 pnpm。

## better-sqlite3 原生模块（Node 24 / ABI 137）

本机无 VS C++ 工具链，GitHub Release 直连经代理仍失败（`http=000`）。改用 npm 二进制镜像取
`better-sqlite3@12.4.1` 的官方 prebuilt 产物：

| 项 | 值 |
| --- | --- |
| 来源 | `https://registry.npmmirror.com/-/binary/better-sqlite3/v12.4.1/better-sqlite3-v12.4.1-node-v137-win32-x64.tar.gz`（302 到镜像 CDN） |
| tarball | 1,025,227 字节，sha256 `c5e81040cc13c44404d9b033d01ed4b246de9908404c13218e31d7e2db44fd78` |
| 内容 | `build/Release/better_sqlite3.node`（1,897,472 字节），解压到工程 `node_modules/better-sqlite3/` |
| 实机验证 | Node 24.9.0 下 `require('better-sqlite3')` 成功，内存库 `select sqlite_version()` = `3.50.4`；`system:doctor` 报 `ok: true`、`problems: []` |

`node_modules` 不进版本库；安装包内携带该 prebuilt 的打包与安装/升级演练仍未做（见 `docs/m0-spike.md`）。

## 启用方式

```bash
# Git Bash
source /c/Users/Administrator/.youknow/toolchain/env.sh
node -v && npm -v && pnpm -v        # v24.9.0 / 11.6.0 / 11.28.5
```

```
:: cmd.exe
C:\Users\Administrator\.youknow\toolchain\env.cmd
```

```powershell
# PowerShell
. C:\Users\Administrator\.youknow\toolchain\env.ps1
```

如需新开的任意终端默认可用，可自行把上述两个目录**前置**到用户级 PATH（会改变该用户所有终端的
`node` 解析，未在本次安装中执行）：

```
setx PATH "C:\Users\Administrator\.youknow\toolchain\node-v24.9.0-win-x64;C:\Users\Administrator\.youknow\toolchain\pnpm-home;%PATH%"
```

## 与工程门禁的关系

`system:doctor` 原来把 pnpm 版本写死为 `null`（不诚实），现已改为真实探测：Windows 下经
`cmd.exe` 解析 `pnpm -v`，未安装/超时/噪声输出一律返回 `null`；测试通过 `pnpmProbe` 注入保持确定性。

在启用工具链后实测：

- `npm run check` 于 `v24.9.0` 全绿：16 个测试文件、76 例。
- `npm run compliance:check` 通过。
- `DSH_TELEMETRY_DISABLED=1 npm run doctor` 读到 `node 24.9.0 / pnpm 11.28.5`、dsh 钉版本与校验和一致、
  原生模块内存库探测通过，**`ok: true` 且 `problems: []`**（不关遥测则如实报 `DSH_TELEMETRY_DISABLED 未设为 1`）。
- 仍未验证的端到端对话、ACL partial 越界、安装包演练见 `docs/m0-spike.md` 未验证清单。
