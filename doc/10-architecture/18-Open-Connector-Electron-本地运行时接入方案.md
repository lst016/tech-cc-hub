---
doc_id: "DOC-ARCH-OPEN-CONNECTOR-ELECTRON"
title: "Open Connector Electron 本地运行时接入方案"
doc_type: "architecture"
layer: "L1"
status: "proposal"
version: "1.0.0"
last_updated: "2026-07-27"
owners:
  - "tech-cc-hub Core"
audience:
  - "contributors"
  - "architecture"
source_of_truth: false
tags:
  - "tech-cc-hub"
  - "open-connector"
  - "electron"
  - "mcp"
---

# Open Connector Electron 本地运行时接入方案

## 1. 结论与决策

**决策：采用“随应用分发的自托管 Open Connector runtime + 本地 HTTP MCP”方案；第一阶段不接入 OOMOL 托管服务，也不替换现有 Figma 工具。**

`@oomol-lab/connector` 是访问 Open Connector 网关的薄 TypeScript HTTP client，不是可嵌入启动的 server。`open-connector` runtime 则是独立 HTTP 服务：启动时自行监听端口、持有 SQLite 凭证库和运行记录，并提供 `/mcp` 与 `/v1/actions/*`。

因此 Electron 的正确职责划分是：

```text
Electron Main
  ├─ 管理本机 Open Connector 子进程的启动、就绪、退出与日志
  ├─ 为 Claude Agent SDK 注册 localhost HTTP MCP
  ├─ 将 runtime 的连接管理能力暴露给设置页 / IPC
  └─ 仅保存 runtime 的启动配置与受控 token，不读取 provider 原始凭证

Open Connector Runtime（127.0.0.1 独立进程）
  ├─ SQLite：连接、加密后的 provider 凭证、运行日志
  ├─ Figma 等 provider 的 action executor
  └─ HTTP API、MCP、Web Console（开发与诊断用途）
```

Claude Agent SDK 已经支持 HTTP MCP server：运行器在 `src/electron/libs/runner/runner.ts:1450` 将 `getExternalMcpServers(...)` 合并进 `mcpServers`；配置解析器也已接受 `{ type: "http", url, headers? }`（`src/electron/libs/external-mcp-servers.ts:10`）。这使 Open Connector 能以普通外部 MCP 注册，而无需改写 Agent 的工具循环。

## 2. 目标、范围与非目标

### 目标

1. 应用启动后可按需在本机启动受控的 Open Connector runtime。
2. Claude Agent SDK 可通过 `http://127.0.0.1:<port>/mcp` 发现并执行 Open Connector 的 `search_actions`、`get_action_guide`、`execute_action` 等工具。
3. 用户可在应用内完成 runtime 状态查看、Figma PAT 连接、断开和故障诊断；provider 密钥不进入 renderer、Claude prompt 或 MCP 工具参数。
4. 保持现有 `tech-cc-hub-figma`、Figma official plugin 和 PAT REST 工具的行为不变，允许 agent 在迁移期并存使用。
5. Windows、macOS、Linux 打包产物均可使用同一管理模型。

### 第一阶段非目标

- 不将 `open-connector` 的全部 Web Console 嵌入主产品界面。
- 不删除或重命名现有 Figma MCP server、Figma REST 工具和对应提示词。
- 不直接让 renderer 请求 `localhost` runtime；所有控制操作走 Electron IPC。
- 不在 P0/P1 将 1000+ provider 自动写入全局系统提示词或显式工具清单。
- 不使用 OOMOL SaaS `Connector` / `ProjectConnector`，不依赖 OOMOL API key。

## 3. 现有代码基础

| 现有能力 | 依据 | 方案中的作用 |
|---|---|---|
| Claude Agent SDK 运行器 | `src/electron/libs/runner/runner.ts:1417-1455` | 将受控 runtime MCP 合入每轮 `query()` 的 `mcpServers`。 |
| HTTP MCP 配置解析 | `src/electron/libs/external-mcp-servers.ts:10-137` | 复用现有 `{ type: "http", url, headers }` 配置形态。 |
| Figma 官方 / PAT 配置编排 | `src/electron/libs/figma-official-plugin.ts:126-255` | 参照其“插件状态 + MCP 配置”的写入方式，新增独立的 Open Connector 配置，不覆盖 `figma`。 |
| 已有打包资源机制 | `electron-builder.json:25-50,58-66` | 将已构建的 runtime 与其生产依赖作为 `extraResources` 分发，并放在 asar 外。 |
| 本地端口守卫 | `src/electron/libs/local-port-guard.ts:48-91` | 仅供主应用已有 HTTP 服务使用；runtime 不得沿用“杀掉占用进程再重试”的策略。 |

## 4. 推荐架构

### 4.1 Runtime 分发与启动

将上游源码以**已验证的固定 commit**引入 `vendor/open-connector/`，保留 `UPSTREAM.md`（来源 URL、commit SHA、许可证、同步说明）。CI 在构建阶段完成：

1. 安装 upstream 的锁定依赖；
2. 运行 upstream 必需的 registry/catalog 生成步骤；
3. 将 runtime 转译为可由 Electron 内置 Node 执行的 JavaScript 产物；
4. 将产物、生产依赖、许可证和必要静态资源复制到 `resources/open-connector/`；
5. 由 `electron-builder.json` 的 `extraResources` 收录该目录；在打包后校验 runtime manifest、哈希、入口、生产依赖、macOS/Linux 可执行权限和 asar 外路径。
6. macOS 对独立 Node binary 与嵌套 native module 做显式 codesign/notarization 验证；若 electron-builder 未自动覆盖该资源树，则在 `afterPack` 增加签名/验证步骤。Windows runtime 与安装包必须纳入发布签名，Linux 产物验证执行权限。

**不要**在终端用户机器上执行 `npm install`、下载上游仓库或运行代码生成；这会引入网络依赖、供应链漂移和不可复现启动结果。

主进程使用一个新的 `OpenConnectorRuntimeManager` 管理运行时。它启动独立子进程并显式传入：

```text
HOST=127.0.0.1
PORT=<预留的高位端口>
OOMOL_CONNECT_ORIGIN=http://127.0.0.1:<port>
OOMOL_CONNECT_DATA_DIR=<app.getPath('userData')>/open-connector
OOMOL_CONNECT_ENCRYPTION_KEY=<仅主进程可读的本地密钥>
OOMOL_CONNECT_RUNTIME_TOKEN=<仅主进程可读的随机 token>
```

子进程不得使用项目工作目录保存数据。所有 SQLite、transit files 和 provider 凭证必须位于应用 `userData` 目录下独立的 `open-connector` 子目录。

### 4.2 Electron 与 Node 执行策略

P0 必须验证上游 runtime 的**实际可执行产物**后才固定启动命令。默认方案是随应用分发上游支持版本的独立 Node runtime，并以绝对路径执行已经转译的 JavaScript 入口；这避免将 Electron 运行时版本、ABI、启动开销和上游依赖兼容性耦合在一起。仅当 P0 证明上游依赖均为纯 JavaScript、Electron ABI 完全兼容且体积收益明确时，才可将 Electron 自带 Node 作为受控 fallback（子进程环境带 `ELECTRON_RUN_AS_NODE=1`）。

不得直接在 Electron 主进程 import 上游 `src/server/index.ts`：上游入口具有顶层监听、顶层 await、全局 SIGINT/SIGTERM handler 和基于 cwd 的默认数据目录，无法获得应用级的启动/关闭控制。

### 4.3 端口、就绪和退出

- 首选让 runtime 自行绑定 `127.0.0.1:0`，并通过受保护的结构化 ready 事件报告实际端口；若上游不支持该协议，manager 才可选择高位端口并处理竞态重试。不使用 3000/3300 这类共享默认端口。
- manager 通过 `/healthz` 或上游等价健康端点轮询，最多 20 秒；失败时采集最近 stderr、退出码和端口信息。
- 若发现端口被其他进程占用，重新选择端口；**禁止按 PID 杀死进程**，避免伤害用户独立启动的服务。
- 仅 manager 创建的子进程可被终止。新增幂等的异步退出协调器：首次 `before-quit` 调用 `preventDefault()`，停止接收 Connector 工具调用，等待 manager 在短时限内优雅退出；超时后按平台终止整个子进程树，确认 `close` 后才执行一次最终 `app.quit()`。该流程必须覆盖窗口关闭、SIGINT/SIGTERM/SIGHUP 与 updater 安装退出，且防止重入。
- Windows 在优雅超时后使用受控的 `taskkill /PID <pid> /T /F`；POSIX 以独立进程组先发 SIGTERM、再发 SIGKILL。不得对非 manager 创建的 PID 执行终止。
- 发生崩溃时记录状态并使用指数退避重启；连续失败后停用本次会话并提示用户诊断，不进入无限重启。

### 4.4 MCP 注册与调用边界

runtime 成功就绪后，由 runner 运行时合并以下**内建、只存在于主进程内存、不可由 renderer 或 `agent-runtime.json` 覆盖**的 MCP 定义：

```ts
{
  "open-connector": {
    type: "http",
    url: `http://127.0.0.1:${port}/mcp`,
    headers: { Authorization: `Bearer ${runtimeToken}` },
  },
}
```

配置名固定为 `open-connector`，不能叫 `figma`，以免覆盖当前 Figma 官方 MCP。`agent-runtime.json` 只保存不含 endpoint 与 token 的启用偏好；manager 把实际 endpoint 与 bearer header 作为内存覆盖层交给 runner。当 runtime 未就绪时，不注册该 MCP，而是在执行状态中提供可诊断错误。

端口或 token 因崩溃重启而变化时，manager 必须先完成新 endpoint 的鉴权健康检查，再原子发布新的 MCP snapshot。runner 需要订阅此状态，对所有活动 `Query` 调用 `setMcpServers()` 以完整重建 MCP map；替换成功前暂停 Connector 工具调用，替换失败则让本轮得到明确的 runtime-unavailable 错误。不能仅依赖新会话重连。

P1 仅暴露 Open Connector 的发现型 MCP 接口。Agent 应先调用 `list_connections` / `search_actions` / `get_action_guide`，再调用 `execute_action`。不允许在提示词中静态塞入上千 provider 或 action 定义。由于当前 runner 会自动允许所有配置的外部 MCP 工具，P1 必须先为 `open-connector` 建立 tool-level deny-by-default 策略，并在 PreToolUse 硬策略和 `bypassPermissions` 路径共同执行：发现与连接查询可自动允许，`execute_action` 和未知工具必须进入现有权限确认链路。

### 4.5 凭证与安全模型

1. runtime 对外仅监听 `127.0.0.1`，即使默认开发环境也启用 runtime bearer token。
2. runtime 的 encryption key 与 runtime token 由主进程生成，存放在现有本机安全存储/受保护配置路径；不得写入 `agent-runtime.json`、日志、renderer 状态或 provider metadata。
3. provider PAT/OAuth secret 由 runtime 连接 API 直接写入其加密 SQLite；IPC 只接收连接状态、账号标签、授权范围和脱敏错误。
4. 用户配置的外部 MCP 与内建 `open-connector` 分开处理，避免用户配置意外注入或覆盖内部 token header。
5. 默认 action policy 为允许已发现 action，但 provider proxy 默认关闭；代理能力必须在独立设置中显式开启，并受上游 allow/block policy 限制。
6. 诊断日志须脱敏 `Authorization`、`X-Figma-Token`、OAuth code、refresh token、runtime token 和请求体中的 secret 字段。

## 5. 分阶段实施计划

### Phase 0：可执行性 PoC（不修改产品行为）

**目的**：验证上游固定 commit 在 Windows/macOS/Linux 可构建、可随包执行，且 Figma PAT 可完成最小 action 调用。

- 固定上游 commit、许可证与同步记录。
- 确认其生成步骤、生产依赖、转译入口与健康端点。
- 用临时 `userData` 启动一次 runtime，调用 `/healthz`、连接 Figma PAT、执行 `figma.get_current_user`。
- 用 Claude Agent SDK 的 HTTP MCP 配置列出 Open Connector 工具并执行一个只读 action。
- 输出跨平台构建体积与启动时延基线。

**退出门槛**：三平台至少各完成一次 runtime 启动；MCP 发现和 Figma 只读 action 成功；没有 provider secret 出现在子进程 stdout/stderr 或 app log。

### Phase 1：主进程 runtime manager 与受控 MCP

**建议文件**：

- `src/electron/libs/open-connector/runtime-manager.ts`（新增）
- `src/electron/libs/open-connector/runtime-config.ts`（新增）
- `src/electron/libs/runner/runner.ts`（最小集成）
- `src/electron/main.ts`（应用退出清理）
- `src/electron/types.ts`、preload 与 IPC handler（仅 runtime 状态与控制）

**交付**：lazy start、健康检查、受控 token header、活动 Query 的 MCP snapshot 刷新、进程清理、故障状态和只读诊断。应用启动不因 runtime 启动失败而失败；首次需要 Connector 工具时启动。

**验收**：反复启动/退出不留 orphan 子进程；端口冲突不杀死其他进程；runtime 重启后活动 Query 不使用过期 endpoint/token；runtime 故障时普通 Claude 会话仍可运行；Connector 的 `execute_action` 进入权限确认，而发现型工具遵循显式 allowlist。

### Phase 2：连接管理 UI 与 Figma 共存

**建议文件**：Settings 的插件/集成页面、对应 Zustand/IPC 类型、Open Connector 连接服务。

**交付**：显示 runtime 状态、安装版本/commit、启动日志摘要、连接列表；支持通过受控 IPC 写入/删除 Figma PAT，并显示脱敏账号状态。Figma OAuth 单独作为后续子任务，先不伪造“已支持”。

**验收**：renderer 无法读取 token；现有 `tech-cc-hub-figma` MCP 和 Figma PAT REST 工具仍可用；Open Connector Figma 连接可独立启停。

### Phase 3：provider 策略、回归与发布

- 增加 action allow/block policy UI 与默认安全模板。
- 在提示词和工具选择中说明：已有专用 Figma 工具优先用于设计还原，Open Connector 用于其覆盖的通用 REST action 与其他 provider。
- 添加 Windows/macOS/Linux 打包 smoke、升级兼容、数据库迁移和网络离线测试。
- 评估使用数据与功能覆盖后，另立 ADR 决定是否迁移某些现有 Figma action；不作为本方案的默认结果。

## 6. 风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| 上游没有可直接消费的 runtime npm 包 | 不能只靠 SDK 启动服务 | 将固定源码转译后作为受控资源分发；PoC 先验证。 |
| Electron Node 与 upstream 依赖/原生模块不兼容 | 打包后无法启动 | P0 分平台验证；必要时分发匹配 Node runtime，禁止运行时安装。 |
| runtime 的默认数据/信号行为干扰 Electron | 数据污染或意外退出 | 子进程隔离 cwd、显式环境变量、manager 控制退出。 |
| 本地端口被劫持或被其他进程占用 | MCP 调到错误服务 | loopback + 随机 token + 动态端口；禁止 kill 端口占用者。 |
| Figma 工具重复导致 agent 选错 | 视觉任务回归 | 固定 MCP 名称、提示词路由、迁移期共存、针对 Figma 任务做回归。 |
| 上游 provider/action 数量导致上下文膨胀 | 工具发现慢、prompt 变大 | 仅接 5 个发现型 MCP 工具，按需搜索 action。 |
| 上游更新引入行为或安全变更 | 供应链回归 | 固定 commit、SBOM/许可证记录、人工升级 PR、PoC 回归矩阵。 |

## 7. 验收矩阵

| 场景 | 预期结果 |
|---|---|
| 无网络启动桌面应用 | 主应用正常打开；Connector 显示未就绪/可重试；不阻断聊天。 |
| 首次调用 Connector 工具 | runtime 在 20 秒内就绪，MCP 被注册；失败可见退出码与脱敏日志。 |
| 已配置 Figma PAT | `figma.get_current_user` 只返回账号公开信息；token 不出现在 renderer、Agent 消息或日志。 |
| 已有 Figma 配置 | Figma official MCP、现有 REST 工具和 Open Connector MCP 名称均存在且不互相覆盖。 |
| 端口冲突 | manager 改用新端口；不终止第三方 PID。 |
| runtime 崩溃重启 | manager 先验证新 endpoint，再刷新所有活动 Query 的 MCP map；不会带着旧 header 重试。 |
| 工具授权 | 发现型 Connector 工具仅在显式 allowlist 内自动允许；`execute_action` 与未知工具要求确认，即使在 `bypassPermissions` 路径也受硬策略限制。 |
| 应用退出和重启 | 子进程树被回收；SQLite 可再次打开；没有残留监听端口。 |
| 打包产物 | Windows/macOS/Linux 从 asar 外资源成功启动 runtime，不执行 npm install；macOS runtime/natives 通过签名与 notarization 验证。 |

## 8. 待确认事项

1. 上游 Open Connector 的目标 commit、其许可证审查结论以及允许纳入发布包的依赖清单。
2. P0 的实际 JavaScript 构建入口、独立 Node 版本与 Windows/macOS/Linux 兼容结果。
3. 上游是否支持 `127.0.0.1:0`、结构化 ready 事件、per-launch bearer token 和优雅关闭；若不支持，内部 fork 的最小补丁范围。
4. 现有本机安全存储 API 的复用点：runtime encryption key 与 bearer token 的持久化位置。
5. 是否在 P2 暴露独立 Web Console 诊断窗口，或只提供产品原生状态界面。
6. provider proxy 是否需要在首个正式版本关闭（本方案建议关闭）。

## 9. 评审结论

架构评审已确认四项必须前置到 Phase 1 的门槛：Connector tool-level deny-by-default、runtime 重启时活动 Query 的 MCP snapshot 刷新、异步且有界的 Electron 退出协调器、macOS 嵌套 runtime 的签名/notarization 验证。以上要求已合并入本方案；在这些门槛满足前，不得发布具备第三方写入能力的 Open Connector integration。

## 10. 来源

- 上游 runtime：<https://github.com/oomol-lab/open-connector>
- 上游 client SDK：<https://github.com/oomol-lab/connector-sdk>
- 当前项目主架构：[`17-当前代码技术架构全景与演进路线.md`](./17-当前代码技术架构全景与演进路线.md)
- 当前 Electron MCP 配置：`src/electron/libs/external-mcp-servers.ts`
- 当前 Claude Agent SDK 启动选项：`src/electron/libs/runner/runner.ts`
