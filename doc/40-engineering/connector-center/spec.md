---
doc_id: "DOC-SPEC-EMBEDDED-CONNECTOR-CENTER"
title: "内置完整连接器中心 Spec"
doc_type: "spec"
layer: "L4"
status: "draft"
version: "1.0.0"
last_updated: "2026-08-04"
owners:
  - "tech-cc-hub Core"
audience:
  - "frontend"
  - "electron"
  - "agent-runtime"
  - "release"
source_of_truth: false
supersedes:
  - "DOC-ARCH-OPEN-CONNECTOR-ELECTRON"
superseded_by: null
tags:
  - "tech-cc-hub"
  - "open-connector"
  - "connector-center"
  - "electron"
  - "oauth"
  - "mcp"
  - "spec"
---

# 内置完整连接器中心 Spec

## 1. 交付结论

本功能交付的是一个**随 tech-cc-hub 安装包分发、由 Electron 主进程受控启动的 OpenConnector runtime**，以及软件内原生的完整连接器中心。

用户不需要安装 Docker、Node.js、OpenConnector，不需要填写本机 URL 或 runtime token，也不需要把 Web Console 当作日常管理界面。用户将在软件中浏览平台、连接账号、完成 OAuth 或填写 API Key、查看账号状态和执行记录、断开账号；Agent 只会取得经过授权的动作结果，绝不取得 Provider 原始凭据。

本 spec 明确替代当前的“外部 OpenConnector 地址 + token 配置页”方向。当前 `src/electron/libs/openconnector/openconnector-runtime.ts` 实际是远端 runtime 的配置/访问器，不是内嵌 runtime 的生命周期管理器；本功能完成后不得再把它作为主路径保留。

## 2. 目标、范围与非目标

### 2.1 必须达成的用户结果

1. 新安装的软件首次打开连接器中心时，自动按需启动内置 runtime，并显示可用平台目录。
2. 用户可搜索、筛选、查看平台详情，并支持 OAuth2、API Key、自定义凭据、联合凭据和无需授权的平台。
3. OAuth 在系统默认浏览器中完成；回到软件后连接状态自动更新，不需要复制 URL、token 或手动刷新。
4. 同一平台允许多个账号/连接别名；用户可查看状态、重连、断开某个账号或整个服务。
5. Agent 能按需发现可用动作、读取动作 schema、在用户授权后执行；不把全量 Provider/Action 定义塞入 Prompt。
6. Provider 凭据、runtime bearer token、OAuth code/refresh token 不出现在 renderer 状态、IPC 返回值、日志、Agent 上下文、MCP 输出或 `agent-runtime.json`。
7. Windows、macOS、Linux 的正式安装包均可离线启动 runtime；安装后不得执行 `npm install`、下载源代码或生成 Provider catalog。

### 2.2 首发范围

- 个人本地连接器中心，不依赖 Wanta/OOMOL 登录、团队、组织 cookie 或云端 Connector 服务。
- 内置 OpenConnector runtime、原生连接器目录、连接/断开、OAuth、账号列表、执行日志、Agent MCP 接入。
- 标准 Provider 目录由固定的上游 OpenConnector revision 在构建时生成并打入产品。
- 高级诊断入口可打开本地 Web Console，但它不是主产品流程，也不嵌入 WebView。

### 2.3 非目标

- 不保留“用户输入 baseUrl、consoleUrl、runtime token”的外部运行时模式。
- 不迁移 Wanta 的 OOMOL 团队共享连接、组织权限、计费或托管 OAuth。
- 不在首发支持远程 OpenConnector、用户自建服务器、自动同步 Provider catalog 或应用内独立升级 runtime。
- 不删除或重命名现有 Figma 官方 MCP、Figma REST/PAT 工具；迁移期间它们必须与连接器 runtime 并存。
- 不默认开放任意 HTTP proxy/任意 Provider Action 的静默写入能力。

## 3. Wanta 调研结论与采用边界

Wanta 不能被作为可直接复制的完整本地实现：

| Wanta 路径 | 实际能力 | 是否可直接采用 |
| --- | --- | --- |
| 完整 `ConnectionsPanel` | Provider catalog、详情、OAuth/API Key、多账号、断开、别名、执行日志 | 仅借鉴交互和 API 模型；它依赖 OOMOL session cookie、workspace/organization 边界，不能直接接入本产品 |
| `OpenConnectorConnectionsPanel` | 自托管 runtime 状态、已连接账号只读列表、跳转 Web Console | 不可作为目标实现；这正是当前错误迁移的轻量面板 |
| OpenConnector runtime | Provider catalog、OAuth/凭据、动作执行、策略、日志、MCP/HTTP/OpenAPI | 必须随产品内置，作为本 spec 的 connector gateway |

Wanta 的完整前端流程位于 `.external/wanta/src/routes/Connections/index.tsx`、`.external/wanta/src/hooks/useConnections.ts` 和 `.external/wanta/src/lib/connections-client.ts`。它先读取 `/v1/apps` 和 `/v1/providers`，OAuth 在系统浏览器中发起并通过轮询连接状态完成。自托管面板 `.external/wanta/src/routes/Connections/OpenConnectorConnectionsPanel.tsx` 则只读取 `/v1/health`、`/v1/apps`，不提供连接、断开或目录。

OpenConnector 是完整 gateway，而不是客户端 SDK；它提供本地 Node/Docker 运行方式、凭据/OAuth、动作策略、日志和 MCP。自托管意味着产品方负责 OAuth client、持久化、加密、更新和访问控制。[OpenConnector README](https://github.com/oomol-lab/open-connector) [Wanta README](https://github.com/oomol-lab/wanta)

## 4. 目标架构

```mermaid
flowchart LR
  UI["React: 连接器中心"] --> IPC["最小化 IPC 合约"]
  IPC --> MAIN["Electron Main: EmbeddedConnectorRuntimeManager"]
  MAIN -->|"spawn / health / restart / stop"| RT["安装包内 OpenConnector sidecar"]
  MAIN -->|"打开系统浏览器"| B["OAuth 授权页"]
  B -->|"loopback callback"| RT
  RT --> DATA["userData/openconnector: 加密数据和日志"]
  RT --> SAAS["第三方 SaaS Provider"]
  RUNNER["Claude Agent SDK Runner"] -->|"内存中的认证 MCP 配置"| RT
```

### 4.1 责任边界

| 边界 | 职责 | 禁止事项 |
| --- | --- | --- |
| Renderer | 目录、详情、表单、状态、确认弹窗 | 直接请求 `localhost`、保存/回显 secret、持有 runtime token |
| Electron Main | 启停 sidecar、端口/token、IPC、浏览器打开、脱敏诊断、MCP snapshot | 读取/解析 Provider 原始凭据、把 token 写入持久化配置 |
| OpenConnector sidecar | Provider catalog、OAuth callback、凭据加密、账号、动作执行、策略、运行日志 | 监听非 loopback 地址、依赖项目工作目录、输出 secret |
| Agent Runner | 渐进发现、调用受控 MCP、执行前走授权策略 | 获得 Provider token、硬编码 Provider/Action 全量清单 |

### 4.2 运行时分发

1. 在 `vendor/open-connector/` 固定上游 commit，并提交 `UPSTREAM.md`，记录来源、commit SHA、许可证、构建命令、升级步骤及完整性 hash。
2. CI 构建 runtime、生成 Provider catalog、裁剪为生产依赖，将产物复制至 `resources/openconnector/`。
3. `electron-builder.json` 用 `extraResources` 分发 `resources/openconnector/`，保持在 asar 外。
4. 运行时使用随包分发、与上游兼容的独立 Node binary。不得假设 Electron 内置 Node 的版本/ABI 能运行上游；只有 P0 证明完全兼容后才可改用 `ELECTRON_RUN_AS_NODE=1`。
5. 打包后校验 runtime entry、Node binary、依赖 manifest、hash、许可证、macOS/Linux 执行权限。macOS 额外验证 nested binary 的 codesign/notarization；Windows 与安装包同样纳入发布签名。

### 4.3 启动、健康检查与停止

`EmbeddedConnectorRuntimeManager` 是唯一能启动 runtime 的模块。

1. 首次进入连接器中心或首个 Agent 连接器工具调用触发 lazy start；主应用不得因 runtime 失败而无法启动。
2. 主进程创建 `<userData>/openconnector/`，所有运行数据、SQLite、临时文件和 redacted logs 都位于此目录，绝不使用 workspace/cwd。
3. 每次启动生成随机 runtime bearer token；仅主进程和子进程环境可见，不持久化、不回传 renderer。
4. runtime 只绑定 `127.0.0.1`。优先要求上游支持 `PORT=0` 并以受保护的结构化 ready 消息报告实际端口；P0 必须验证这一点。若上游不支持，新增最小 adapter 实现该协议，不能使用固定 3000/3300 端口。
5. manager 用 token 调用 `/v1/health`，总等待不超过 20 秒。ready 前不发布 MCP endpoint。
6. crash 后采用有限指数退避重启，最多 3 次；之后状态为 `failed`，应用和普通对话继续可用，并给出可复制的脱敏诊断。
7. 端口冲突只能重新选择端口，禁止按端口/PID 杀死任意现有进程。
8. `before-quit` 首次触发时阻止退出，停止新连接器调用，等待 sidecar 优雅关闭；超时后仅终止 manager 自己创建的进程树，完成后再退出应用。

### 4.4 加密与数据目录

```text
<app userData>/
  openconnector/
    runtime-data/       # runtime SQLite、Provider 凭据、OAuth 状态
    transit/            # runtime 临时文件，受生命周期清理
    logs/               # 仅脱敏运行日志
    manifest.json       # 产品写入的版本和完整性信息，无 secret
```

- runtime 加密密钥由主进程创建并仅在启动时传给 sidecar。持久化材料必须经 Electron `safeStorage` 保护；Linux 无安全 keyring 时阻止凭据保存，并显示可操作错误。
- Renderer 输入 API Key/client secret 时可在 DOM 中短暂存在，但只能一次性通过 IPC 传给主进程，再转发 runtime；不得进入 React store、toast、崩溃上报、IPC response 或日志。
- 已存在的 `openconnector-runtime.json` 外部 URL/token 配置不自动迁移、不自动请求。升级后显示一次“旧外部连接器配置未被采用”的信息，不显示其 token，用户可删除该旧配置。

## 5. 原生连接器中心 UX

### 5.1 页面信息架构

连接器中心是 Settings 内独立一级页面，不是“本机设置”折叠表单。

| 区域 | 内容 | 行为 |
| --- | --- | --- |
| 顶部状态 | runtime 状态、版本、最后健康检查、重试 | 启动中显示 skeleton；失败显示重试与诊断入口 |
| 目录工具栏 | 搜索、状态筛选、分类筛选、已连接/待处理计数 | 列表不加载全量 action schema |
| Provider 列表 | 图标、名称、分类、可用 auth 类型、连接状态、账号摘要 | 点击打开详情抽屉/分栏 |
| Provider 详情 | 描述、权限/scopes、账号、连接/重连/断开、最近执行 | 仅显示脱敏账号标签和状态 |
| 连接对话框 | 基于 Provider detail 动态渲染 OAuth/API Key/custom/federated/no-auth | 表单字段完全由 runtime schema 驱动 |
| 账号详情 | alias、状态、最近运行、断开账号、修改 alias | 删除/断开必须二次确认 |

runtime 正常时不展示 baseUrl、consoleUrl 或 runtime token 编辑项。Web Console 只位于页面右上角的“诊断”二级菜单，菜单项为“打开本地控制台”和“复制脱敏诊断”；仅以系统浏览器打开，且不出现在空状态、连接对话框或 Provider 主操作中。

### 5.2 连接流程

#### OAuth2

1. 用户点击“连接”。
2. UI 调用 `connector:begin-connect`；主进程向 runtime 发起连接请求并创建 `ConnectAttempt`。
3. 主进程验证授权 URL 协议为 HTTPS 后用 `shell.openExternal()` 打开系统浏览器；renderer 不接收或渲染 OAuth URL。
4. OAuth 回调到 sidecar 的 loopback callback；sidecar 保存/刷新凭据。
5. manager 轮询或订阅 attempt 状态；完成后广播 `connector:connect-attempt`，UI 刷新相关 Provider 和账号。
6. 超时、拒绝、callback 错配、scope 不足均映射为明确的脱敏错误码，可重试。

桌面端必须使用外部用户代理和 Authorization Code + PKCE；不要用嵌入式 WebView。若某 Provider 不支持公共 PKCE client，产品必须在 Provider metadata 中要求用户配置 client credential，不能把通用 client secret 打进桌面包。[RFC 8252](https://datatracker.ietf.org/doc/html/rfc8252) [RFC 7636](https://datatracker.ietf.org/doc/html/rfc7636)

#### API Key / 自定义凭据 / 联合凭据 / 无授权

1. UI 从 `connector:get-provider-detail` 获取字段定义、secret 标志、校验规则、help URL 和所需 scopes。
2. UI 仅在提交时调用 `connector:submit-credentials`；主进程校验 IPC payload 大小/形状，转发给 runtime。
3. 成功后 UI 只得到更新后的 sanitized account summary；失败时得到字段级非 secret 错误。
4. `no_auth` 不显示秘密表单，但仍创建明确的 runtime connection/alias，便于审计和 Agent 选择。

### 5.3 连接状态

Provider 状态至少包括：`available`、`connected`、`needs_attention`、`connecting`、`disconnected`、`unavailable`。账号状态至少包括：`active`、`reauth_required`、`error`、`disconnected`。

UI 对一次 mutation 必须采用“操作完成后精确刷新 Provider + account”的模型，而不是乐观猜测 runtime 状态。切换页面或关闭对话框不得取消已经交给 runtime 的 OAuth，只取消 UI 监听；重新进入可恢复未过期 attempt。

### 5.4 Provider detail 和动态字段契约

`connector:get-provider-detail` 的返回值必须是稳定的产品 projection，而不是 renderer 直接消费上游任意 JSON：

```ts
type ConnectorCredentialField = {
  key: string;
  label: string;
  description?: string;
  input: "text" | "password" | "textarea" | "select";
  required: boolean;
  secret: boolean;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  options?: Array<{ value: string; label: string }>;
  helpUrl?: string;
};

type ConnectorProviderDetail = {
  service: string;
  displayName: string;
  description?: string;
  iconUrl?: string;
  categories: string[];
  auth: Array<{
    type: "oauth2" | "api_key" | "custom_credential" | "federated" | "no_auth";
    label: string;
    requiredScopes?: string[];
    fields?: ConnectorCredentialField[];
    oauthClientPolicy?: "product_managed" | "user_required";
  }>;
  canDisconnect: boolean;
  apps: ConnectorAppSummary[];
};
```

- Runtime client 必须以 allowlist 解析字段类型、长度和 URL；未知 input 类型、危险 URL scheme、超过限制的 metadata 一律降级为“该 Provider 暂不可配置”，不得让 renderer 渲染原始 HTML。
- UI 只做即时必填/长度/正则校验，runtime 是唯一的最终校验者。错误格式为 `{ field?: string, code: string, message: string }`，错误消息不得回显提交值。
- P2 必须提供 fixture Provider detail：OAuth、API Key、custom credential、federated、no-auth 五种 auth 类型各一份；UI component test 不依赖真实 SaaS。

## 6. IPC 合约

所有 IPC 由 preload 显式白名单暴露，使用现有 frame validation。禁止提供泛型 `connector:invoke` 或把 runtime URL/header 暴露给 renderer。

```ts
type ConnectorRuntimePhase = "stopped" | "starting" | "ready" | "degraded" | "failed";

type ConnectorRuntimeState = {
  phase: ConnectorRuntimePhase;
  runtimeVersion?: string;
  startedAt?: number;
  lastHealthCheckAt?: number;
  retryAfterMs?: number;
  diagnostic?: { code: string; message: string; retryable: boolean };
};

type ConnectorProviderSummary = {
  service: string;
  displayName: string;
  iconUrl?: string;
  categories: string[];
  authTypes: Array<"oauth2" | "api_key" | "custom_credential" | "federated" | "no_auth">;
  status: "available" | "connected" | "needs_attention" | "connecting" | "disconnected" | "unavailable";
  apps: ConnectorAppSummary[];
};

type ConnectorAppSummary = {
  id: string;
  alias?: string;
  connectionName?: string;
  accountLabel?: string;
  status: "active" | "reauth_required" | "error" | "disconnected";
  isDefault: boolean;
  updatedAt?: number;
};

type ConnectAttempt = {
  id: string;
  service: string;
  appId?: string;
  phase: "pending" | "awaiting_browser" | "succeeded" | "failed" | "cancelled" | "expired";
  expiresAt: number;
  error?: { code: string; message: string; retryable: boolean };
};
```

| IPC | 输入 | 输出 | 约束 |
| --- | --- | --- | --- |
| `connector:get-runtime-state` | - | `ConnectorRuntimeState` | 不启动 runtime |
| `connector:ensure-ready` | `{ reason: "ui" \| "agent" }` | `ConnectorRuntimeState` | 可触发 lazy start，幂等 |
| `connector:list-providers` | `{ query?, category?, status? }` | `{ providers, categories }` | 固定上游 schema 的 sanitized projection |
| `connector:get-provider-detail` | `{ service }` | `ConnectorProviderDetail` | 含动态表单定义，不含已保存 secret |
| `connector:list-apps` | `{ service? }` | `ConnectorAppSummary[]` | 支持多账号 |
| `connector:begin-connect` | `{ service, appId?, authType, connectionName? }` | `ConnectAttempt` | 主进程开浏览器；OAuth URL 不返回 |
| `connector:get-connect-attempt` | `{ id }` | `ConnectAttempt` | 只返回当前 app session 的 attempt |
| `connector:submit-credentials` | `{ service, appId?, connectionName?, authType, values }` | `{ app: ConnectorAppSummary }` | `values` 只单向传输且必须脱敏日志 |
| `connector:disconnect` | `{ service, appId? }` | `{ success: true }` | UI 必须先完成二次确认 |
| `connector:update-alias` | `{ appId, alias }` | `{ app: ConnectorAppSummary }` | alias 校验由 runtime 为准 |
| `connector:list-executions` | `{ appId, cursor?, limit?, status? }` | sanitized execution log page | 不返回 secret/request body |
| `connector:retry-runtime` | - | `ConnectorRuntimeState` | 仅 `failed/degraded` 可用 |
| `connector:get-diagnostics` | - | redacted diagnostics | 不含 endpoint token、OAuth code 或 credentials |

事件：`connector:runtime-state`、`connector:connect-attempt`、`connector:provider-changed`。preload 必须提供带 unsubscribe 的订阅函数；每个事件 payload 都采用上述脱敏类型。

## 7. Runtime HTTP 映射

renderer 永远不直接调用下表 API。`connector-runtime-client.ts` 由主进程持有 bearer token，负责 timeout、same-origin redirect 限制、响应 schema 验证和错误归一化。

| 产品操作 | OpenConnector API 类别 | 主进程适配要求 |
| --- | --- | --- |
| 健康检查 | `GET /v1/health` | 仅 ready 后访问；失败不得使主应用退出 |
| 目录 | `GET /v1/providers` | 缓存 Provider metadata，按 runtime version 失效 |
| 账号列表 | `GET /v1/apps` | 映射为 sanitized account summaries |
| Provider 详情 | `GET /v1/providers/:service` | 使用运行时返回的 auth/schema，不在 UI 硬编码字段 |
| 账号详情/日志 | `GET /v1/apps/by-id/:appId`、executions 子资源 | 分页、脱敏、限制单页大小 |
| OAuth 连接 | service/app 的 `connect` endpoint | 管理 attempt，验证 URL 后用系统浏览器打开 |
| 非 OAuth 连接 | api-key/custom/federated/no-auth connect endpoint | values 不落主进程磁盘和日志 |
| 断开/别名 | app/service delete、app patch endpoint | mutation 后精确失效缓存 |
| Agent | `/mcp` | 只由主进程以内存 header 注入 Runner |

具体 route 与 request body 以锁定的 upstream revision 的 runtime API 文档/测试为准。UI IPC contract 是产品稳定边界；上游 API 升级只允许改动 `connector-runtime-client.ts` 及其 contract test。

## 8. Agent 集成与权限

### 8.1 替换当前 CLI 中继

移除 `src/electron/libs/mcp-tools/openconnector.ts` 中基于 `@oomol-lab/oo-cli` 和 `OO_CONNECTOR_URL` 的外部 URL 中继主路径。它可在迁移分支短暂保留为测试工具，但正式版本不得依赖用户配置的地址、token 或每次工具调用新建 CLI 进程。

主进程在 runtime ready 后构造仅内存存在的 MCP 配置：

```ts
{
  "tech-cc-hub-openconnector": {
    type: "http",
    url: "http://127.0.0.1:<ephemeral-port>/mcp",
    headers: { Authorization: "Bearer <launch-token>" },
  },
}
```

端口或 token 因重启变化时，manager 必须先完成新 endpoint 的认证健康检查，再原子替换所有活跃/后续 `query()` 的 MCP snapshot；不得等待新会话才生效。

### 8.2 渐进发现与授权

Agent 只使用以下流程：

```text
list connected apps -> search actions -> inspect action schema -> request confirmation when needed -> execute action
```

- 目录、已连接账号、动作搜索、schema inspection 为只读发现能力，可自动允许。
- `execute_action` 默认要求显式授权，除非 runtime metadata 明确标为只读且本轮用户请求已明确授权该读取目标。
- 对发送、创建、修改、删除、授权、支付、外部通信及未知风险动作，必须复用现有确认 UI；`bypassPermissions` 不能绕过该强制策略。
- 禁止默认启用 Provider proxy、任意 URL fetch 或用户配置的外部 MCP 覆盖 `tech-cc-hub-openconnector` 名称。

动作风险由 runtime metadata 与宿主 allowlist 共同判定，取更严格的结论：

| 分类 | 最低要求 | 默认处理 |
| --- | --- | --- |
| `read` | runtime 明确标记只读，且不包含外部通信/下载到 workspace/权限变更 | 本轮用户意图明确时可自动执行 |
| `write` | 创建、更新、删除、发送、评论、上传、同步、触发工作流 | 每次执行前确认 |
| `sensitive_read` | 返回邮件正文、私有文件、财务/人员/认证相关数据 | 首次执行前确认，并在结果摘要提示数据来源 |
| `admin` | 权限、成员、OAuth、token、billing、组织设置 | 每次执行前确认，不可记忆授权 |
| `unknown` | 缺失风险 metadata、schema 不完整、Provider proxy | 拒绝自动执行，要求确认；缺失 schema 时直接拒绝 |

`read` 自动允许仅对单一 Agent turn 有效，不创建跨会话的永久授权。宿主必须用测试覆盖“runtime 将 write 错标为 read”时依然按照本地 allowlist 升级为确认。
- Action schema、scope、执行日志和错误输出都必须过滤 credential-like 字段。

## 9. 实现拆分与文件所有权

### P0 - 上游可分发性 PoC

目标：证明锁定 revision 可以在 Windows/macOS/Linux 打包后启动、健康检查、连接一个测试 Provider 并执行一个只读动作。

| 新增/修改区域 | 交付 |
| --- | --- |
| `vendor/open-connector/` | 固定上游源码或可复现 vendor 输入、`UPSTREAM.md` |
| `scripts/build-openconnector-runtime.mjs` | 构建、catalog generation、生产依赖裁剪、hash manifest |
| `resources/openconnector/` | 仅构建产物，不能手工编辑 |
| `electron-builder.json`、`scripts/after-pack-*` | extraResources、签名、打包完整性检查 |
| `test/electron/embedded-openconnector-packaging.test.*` | 资源和 manifest 验证 |

退出门槛：三平台都能在无网络条件下拉起 runtime；无 Provider 凭据出现在 stdout/stderr/app log；若 `PORT=0`/ready 协议不成立，先完成最小 adapter，不进入 P1。

### P1 - 主进程 runtime 生命周期

| 新文件 | 职责 |
| --- | --- |
| `src/electron/libs/connector-center/embedded-runtime-manager.ts` | spawn、ready、health、backoff、stop、状态机 |
| `src/electron/libs/connector-center/runtime-client.ts` | authenticated runtime HTTP client、schema/error/redaction |
| `src/electron/libs/connector-center/runtime-secrets.ts` | safeStorage、launch token、encryption material |
| `src/electron/libs/connector-center/types.ts` | 主进程内部类型 |
| `src/electron/libs/connector-center/ipc.ts` | IPC handlers、sender/frame/payload 校验 |
| `src/shared/connector-center-contract.ts` | renderer/preload/main 共享的 sanitized contract |

修改 `src/electron/main.ts`：初始化 manager、注册 IPC、接入退出协调。删除或隔离当前 `src/electron/libs/openconnector/openconnector-runtime.ts` 的外部 profile 逻辑，避免名称和行为混淆。

### P2 - 原生连接器中心 UI

| 新文件 | 职责 |
| --- | --- |
| `src/ui/components/settings/ConnectorCenterPage.tsx` | 状态、目录、详情分栏、刷新协调 |
| `src/ui/components/settings/connector-center/ProviderCatalog.tsx` | 搜索、筛选、Provider cards/list |
| `src/ui/components/settings/connector-center/ProviderDetail.tsx` | 详情、账号、动作入口 |
| `src/ui/components/settings/connector-center/ConnectDialog.tsx` | 动态授权/凭据表单和 OAuth attempt 状态 |
| `src/ui/components/settings/connector-center/AccountActions.tsx` | 重连、断开、alias、日志 |
| `src/ui/hooks/useConnectorCenter.ts` | IPC 查询、订阅、缓存失效、页面状态机 |

修改 `src/ui/components/settings/SettingsSheet.tsx` 注册“连接器中心”。删除当前 [OpenConnectorSettingsPage.tsx](D:/tool/tech-cc-hub/src/ui/components/settings/OpenConnectorSettingsPage.tsx) 中的地址、token 和“打开平台”主流程；不得只在其上继续累加功能。

替换路径：新页面在 feature flag `embeddedConnectorCenter` 后注册，旧页面只在该 flag 关闭时可见。flag 开启时旧页面的导航入口移除，旧 `openconnector:*` 外部 profile IPC 全部返回明确的 `legacy_external_runtime_disabled` 错误；待一个稳定发布周期后删除旧页面、preload 暴露、types 和 profile store。不得在同一安装实例中让旧 URL runtime 与内置 runtime 并行服务 Agent。

### P3 - Agent MCP 与权限

修改 `src/electron/libs/runner/runner.ts`：只在 manager ready 时注入内存 MCP snapshot；重启时刷新 snapshot。新增 connector action permission policy 与回归测试。退役以 `oo` CLI 为生产依赖的中继实现。

### P4 - 发布与迁移

- 在安装包 smoke 中检查 runtime 启动、退出回收、升级后的数据兼容和 sidecar 签名。
- 从旧外部 runtime 配置迁移时不使用旧 endpoint/token；可提供仅删除旧配置的安全操作。
- 用 feature flag 分批发布，首发禁用 Provider proxy，收集仅脱敏的 runtime 版本、启动失败码和连接状态指标。灰度开始前必须验证：flag 关闭时旧安装行为不变；flag 开启时仅内置 runtime 能进入 Agent MCP snapshot；关闭 flag 后不删除用户 runtime 数据。

## 10. 验收标准与测试矩阵

### 10.1 功能验收

- [ ] 新安装的软件无需配置地址或 token，打开连接器中心后可见 Provider catalog。
- [ ] runtime 只监听 loopback，使用动态端口；renderer 控制台中不可找到 bearer token。
- [ ] OAuth 使用系统浏览器，成功/拒绝/超时后 UI 都能收敛到明确状态。
- [ ] GitHub PAT 和至少一个 OAuth sandbox Provider 能连接、显示账号、断开、重连。
- [ ] 同 Provider 的多账号、alias 和默认账号可正确显示和选择。
- [ ] Agent 能用已连接账号执行一个只读 Action；有副作用的 Action 必须出现确认。
- [ ] runtime 崩溃不会中断普通聊天；恢复后 Agent MCP endpoint 自动更新。
- [ ] 关闭软件后无 orphan sidecar；端口冲突不终止其他进程。
- [ ] Provider token、OAuth code、refresh token、runtime token 不出现在 renderer、Agent transcript、应用日志、测试快照或 crash report。

### 10.2 必须自动化的测试

| 层级 | 必测场景 |
| --- | --- |
| Unit | URL/redirect 验证、状态机、退避、redaction、safeStorage 不可用、legacy config 忽略、payload schema |
| IPC | 未授权 frame、未知 channel、超大凭据 payload、secret 不回显、事件 unsubscribe |
| Runtime fake integration | ready 超时、端口冲突、健康失败、crash/restart、catalog/detail/connect/disconnect/log contract |
| UI | loading/failed/ready、搜索筛选、动态字段、OAuth pending/failed/success、多账号、断开二次确认 |
| Agent | 渐进发现顺序、schema 前禁止执行、写动作确认、runtime 重启后 MCP snapshot 更新 |
| Packaged smoke | Windows/macOS/Linux extraResources、签名、首次启动、退出清理、离线启动 |
| Manual sandbox | GitHub PAT、一个 OAuth Provider、OAuth 取消、scope 缺失、回调端口被占用 |

### 10.3 固定测试 fixture

| Fixture | 用途 | 允许的凭据来源 |
| --- | --- | --- |
| `fake-openconnector-runtime` | 绝大多数 CI：health、ready、所有 catalog/detail/auth schema、crash、日志脱敏 | 仓库内 mock，无真实 secret |
| GitHub PAT sandbox | API Key 连接、账号读取、断开、只读 action | CI secret 或受限测试账号 PAT；绝不提交到仓库 |
| Google OAuth sandbox | 系统浏览器、PKCE、callback、取消、scope 缺失、reauth | 独立测试 OAuth client 和测试账号；redirect 仅允许本产品 loopback 地址 |
| no-auth provider | 无表单连接与 read action | 公开 provider，如 Hacker News，禁止写入 |
| malformed-provider fixture | 未知字段、危险 URL、超大 schema、错误风险 metadata | 仓库内 mock |

GitHub/Google 真实 sandbox 为发布前手工 smoke，不作为普通 pull request 的必需在线测试。所有 PR 必须使用 fake runtime 覆盖相同状态机和 IPC 形状。

## 11. 风险与强制决策

| 风险/决策 | 默认结论 | 实施要求 |
| --- | --- | --- |
| OAuth client 归属 | 首发支持用户配置的 OAuth client；不把通用 client secret 打入安装包 | 若要软件统一 OAuth client，逐 Provider 完成合规、PKCE/secret 策略和回调注册后才可开启 |
| 上游运行时兼容性 | 不假设可直接由 Electron Node 启动 | P0 以独立 Node runtime 和三平台包验证为准 |
| 上游升级 | 固定 commit，不在线更新 | 升级走单独 PR、license/SBOM/packaging/回归矩阵 |
| Provider 数量和 Prompt 膨胀 | 不注册全量 Provider action 为显式工具 | 强制渐进发现和 schema inspection |
| Figma 重复能力 | 现有 Figma 工具继续存在 | 通过系统提示和 action routing 说明首选路径，后续 ADR 决定是否收敛 |
| Web Console | 诊断而非产品 UI | 不嵌入 WebView，不作为连接和 OAuth 的唯一入口 |

## 12. Luna 开工顺序

Luna 必须按 P0 -> P1 -> P2 -> P3 -> P4 顺序推进，不能先复制 Wanta 页面或在现有 `OpenConnectorSettingsPage.tsx` 上堆功能。

每个阶段的 PR 必须附带：变更范围、锁定的 upstream revision、运行命令、自动化测试证据、未测试的平台/Provider、以及所有 secret redaction 的验证。P0 未通过时，后续 UI/MCP 工作不开始；P1 未通过时，P2 不开始；P2 和 P3 的交付只有在 packaged smoke 通过后才可声明完成。

## 13. 参考

- [OpenConnector](https://github.com/oomol-lab/open-connector) - runtime、API、MCP、Provider catalog、self-host 责任边界。
- [Wanta](https://github.com/oomol-lab/wanta) - 完整连接器中心与自托管只读面板的对照实现。
- [OAuth 2.0 for Native Apps - RFC 8252](https://datatracker.ietf.org/doc/html/rfc8252) - 系统浏览器与 native redirect 规范。
- [PKCE - RFC 7636](https://datatracker.ietf.org/doc/html/rfc7636) - native OAuth client 的授权码保护机制。
- [Open Connector Electron 本地运行时接入方案](../../10-architecture/18-Open-Connector-Electron-本地运行时接入方案.md) - 运行时接入的前置架构提案；本 spec 以完整连接器中心目标细化并替代其交付范围。
