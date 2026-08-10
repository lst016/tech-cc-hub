---
doc_id: "DOC-ARCH-TECH-CC-HUB-PLUGIN-PLATFORM"
title: "tech-cc-hub 插件平台"
doc_type: "architecture"
layer: "L1"
status: "active"
version: "1.5.0"
last_updated: "2026-08-07"
owners:
  - "tech-cc-hub Core"
audience:
  - "architecture"
  - "electron"
  - "frontend"
  - "plugin-authors"
  - "qa"
source_of_truth: true
supersedes:
  - "docs/superpowers/specs/2026-07-17-codex-compatible-plugin-platform-design.md"
  - "doc/20-specs/plugins-system-plan.md"
superseded_by: null
tags:
  - "tech-cc-hub"
  - "architecture"
  - "plugins"
  - "agent-plugins"
  - "codex-app"
  - "mcp"
  - "workbench"
---

# tech-cc-hub 插件平台

> 本文是 tech-cc-hub 的插件、工作台扩展、权限、生命周期与兼容策略的唯一事实来源。
> 所有插件——无论内置或第三方——都使用统一的 Agent Plugin Package 格式；内置与第三方仅在来源、实现绑定、加载时机和信任边界上不同。
> 可移植核心对齐 [Agent Plugins Specification v1.0.0](https://agent-plugins.org/specification)（Working Draft）；页面预览、统一 Surface、右侧 Workbench Tab、聊天区 Chat Slot、`window.openai` 与宿主授权是 tech-cc-hub 的扩展契约。

## 1. 设计决策：统一包格式，双实现载体

所有插件均以同一套包目录、根 `plugin.json`、`skills/` 和 `mcp.json` 声明。内置插件并非绕开插件规范的普通源码模块；它们的 manifest 在构建期注册并绑定到已编译进 Electron 应用的源码实现。第三方插件则在安装后由运行时发现、校验、授权和加载。

```mermaid
flowchart TB
    subgraph package[统一 Agent Plugin Package]
        manifest[plugin.json]
        skills[skills/]
        mcp[mcp.json]
        extension[io.tech-cc-hub/]
    end

    manifest --> classify{分发与实现类型}
    skills --> classify
    mcp --> classify
    extension --> classify

    subgraph builtin[内置：built-in + compiled-module]
        build[构建期校验与注册]
        source[已编译的源码模块]
        nativeSurface[已注册 Surface Renderer]
        build --> source --> nativeSurface
    end

    subgraph external[第三方：third-party + packaged-runtime]
        install[安装期校验、授权、激活]
        sandbox[Skills / MCP / 隔离 BrowserView]
        bridge[window.openai 白名单 bridge]
        install --> sandbox --> bridge
    end

    classify --> build
    classify --> install
    nativeSurface --> surface[统一 Plugin Surface]
    bridge --> surface
    artifact[受限 Artifact / Intent] --> surface
    surface --> chatSlot[聊天区 Chat Slot]
    surface --> workbench[右侧 Workbench Tab]
```

| 维度 | 内置插件 | 第三方插件 |
|---|---|---|
| 包格式 | 与第三方完全相同：`plugin.json`、`skills/`、`mcp.json`、`io.tech-cc-hub/` | 与内置完全相同 |
| 分发 | 随 Electron 应用构建与发布 | 可安装目录、市场或远程来源 |
| 清单校验 | 构建期必须校验；启动时可再次核验 | 安装期与激活期校验 |
| 实现绑定 | `compiled-module` 指向已编译的内部 module ID | `packaged-runtime` 指向包内页面、Skills 与 MCP |
| UI 运行时 | 构建期注册的 React Surface；可投影为 Chat Slot 或右侧 Workbench Tab | 隔离 BrowserView 或 headless runtime；可投影为 Chat Slot 或右侧 Workbench Tab |
| 调用方式 | 通过已注册模块直接调用内部 React、Store、IPC contract | manifest 驱动，仅能通过 Skills、MCP 或 bridge 请求宿主 |
| 信任边界 | 仓库权限、代码审查、构建和发布链路 | 来源、内容哈希、用户授权、沙箱、broker、lease 与审计 |
| 宿主投影 | 可声明并绑定已注册 Renderer；宿主可投影为 Chat Slot 或右侧 Workbench Tab | 可声明隔离 Surface；宿主决定是否投影为 Chat Slot 或右侧 Workbench Tab |

### 1.1 核心不变量

1. 所有插件必须有根 `plugin.json`；内置插件也不得以裸源码注册表替代 manifest。
2. 内置插件必须为 `distribution: "built-in"`、`implementation.kind: "compiled-module"`；其 `moduleId` 必须在应用构建期注册表中存在。
3. 第三方插件必须为 `distribution: "third-party"`、`implementation.kind: "packaged-runtime"`；不得引用或伪造内置 `moduleId`。
4. 两类实现均可声明统一 `surfaces`；`compiled-module` 由构建期 Renderer 承载，`packaged-runtime` 由隔离 BrowserView 承载。Chat Slot 与 Workbench Tab 仅是宿主投影。
5. 第三方插件不得 import 主应用源码、动态注入 React 组件、访问 Zustand Store、调用任意 Electron IPC，或创建任意内部 Tab。
6. 第三方可提交符合 schema 的 Artifact / Intent；宿主决定是否、如何投影到 Chat Slot 或 Workbench Tab，以及是否允许编辑。
7. Agent Plugins v1 只标准化 portable core，不标准化 UI 页面、Tab placement、`window.openai` 或权限；这些均由 tech-cc-hub extension 版本化治理。

### 1.2 目标与非目标

**目标：**

- 所有新插件使用同一套 Agent Plugin Package 目录与 manifest 编写方式。
- 内置插件在不破坏规范一致性的前提下，绑定编译期源码实现并创建内部 Tab。
- 第三方插件支持 Skills、MCP 和 BrowserView 强交互，同时保持严格运行时隔离。
- 使用 Artifact / Intent Contract 在两种实现载体间传递数据，而不是交换可执行 UI 代码。
- 保留 Codex App 与 legacy Workspace Plugin 的兼容适配，不让其改变统一包格式的安全边界。

**非目标：**

- 不支持第三方把 React/JS 模块注入主应用 React Tree。
- 不把 Agent Plugins metadata、远程 MCP headers 或 Codex `interface.capabilities` 当作宿主授权。
- 不向第三方暴露模型 API Key、`ipcRenderer`、Node、Electron、通用 IPC、任意文件路径或未声明工具。
- 不将 `native-local` MCP 风险类别与 `compiled-module` 内置实现混为一谈。

## 2. 统一 Agent Plugin Package

每一个插件根目录必须包含 `plugin.json`。新插件不得使用 `.codex-plugin/plugin.json`、`tech-cc-hub.json` 或 `tech-cc-hub.plugin.json` 替代根清单。

内置插件统一位于 `src/plugins/<plugin-id>/`；构建流程扫描其根 `plugin.json`、校验并绑定 `compiled-module.moduleId` 到该插件包内已编译的 Surface Renderer。**源码模式不携带 HTML，也不从包目录加载 UI 页面**：React Surface、插件 Store 与主进程 IPC contract 都位于插件根的 `io.tech-cc-hub/` 源码目录，随后随 Electron 主应用一同编译；`plugin.json` 提供稳定身份、能力声明和贡献元数据。

第三方插件安装到宿主受管目录后使用同一份 Agent Plugin Package 根格式，但 `packaged-runtime` 的 Surface 才从包内 `io.tech-cc-hub/ui/` 加载 HTML。两种实现共享 manifest、Skills 与 MCP 的发现/校验规则，不共享 UI 资源载体。

```text
# 内置源码模式：compiled-module
src/plugins/<plugin-id>/
├─ plugin.json                         # 必需：绑定已编译的 moduleId 与 Surface 元数据
├─ skills/                             # 可选：固定位置
│  └─ <skill-name>/SKILL.md
├─ mcp.json                            # 可选：固定位置
└─ io.tech-cc-hub/
   ├─ surface/                         # React Surface Renderer：Chat Slot / Workbench Tab 投影
   ├─ store/                           # 插件隔离状态与 Artifact 适配
   ├─ electron/                        # 插件主进程服务、受限 IPC contract
   └─ assets/                          # 可选：随应用构建的非执行资源；没有 ui/index.html

# 第三方包模式：packaged-runtime
<managed-plugin-root>/<plugin-id>/
├─ plugin.json                         # 必需：声明隔离 Surface 与 entry
├─ skills/                             # 可选：固定位置
│  └─ <skill-name>/SKILL.md
├─ mcp.json                            # 可选：固定位置
├─ io.tech-cc-hub/
│  ├─ ui/
│  │  └─ index.html                    # entry 指向的隔离 BrowserView 页面
│  └─ assets/                          # 包内非执行资源
├─ .codex-plugin/plugin.json           # 可选：仅 Codex 兼容输入
├─ .app.json                           # 可选：仅 Codex App UI 兼容输入
└─ tech-cc-hub.plugin.json             # 可选：仅旧 Workspace 兼容输入
```

`plugin.json` 顶层字段以 Agent Plugins v1 为准：`$schema`、`name`、`version`、`description`、`author`、`homepage`、`repository`、`license`、`keywords` 和 `extensions`。`$schema` 与 `name` 必填；v1.0.0 的 schema 为：

```text
https://agent-plugins.org/schemas/1.0.0/plugin.schema.json
```

Loader 只能使用本地已识别的 schema 映射，不得在加载时联网获取 schema。根清单致命错误拒绝整个插件；未知顶层字段需报告并忽略；非 object 的 `extensions` 只忽略该字段，portable components 仍可继续加载。

所有规范定义为插件相对路径的值必须以 `./` 开头，真实解析后仍位于插件根内。符号链接、junction、reparse point 不能绕过该限制。

### 2.1 固定组件发现与 MCP

| 组件 | 固定位置 | 故障边界 |
|---|---|---|
| Agent Skills | `skills/*/SKILL.md` | 只扫描 `skills/` 直接子目录；无效 Skill 被跳过。 |
| MCP Servers | 根 `mcp.json` | 顶层 MCP 配置无效只禁用 MCP；单条 server 无效只跳过该 server。 |
| 内置 compiled-module Surface | manifest 的 `moduleId` → 主应用构建期注册表 | Renderer、Store 与受限 IPC contract 位于插件包 `io.tech-cc-hub/surface/`、`store/`、`electron/`；构建后注册，不加载 HTML；绑定失败使构建失败。 |
| 第三方 packaged-runtime Surface | manifest 的 `entry` → `io.tech-cc-hub/ui/` | 仅加载包内 HTML 到隔离 BrowserView；extension 无效只禁用其宿主贡献。 |

`mcp.json` 必须含自身 `$schema` 与 `mcpServers`，且 schema 版本须与根 `plugin.json` 一致。支持的 portable transport：

| transport | 配置 | runtimeClass | 规则 |
|---|---|---|---|
| `stdio` | `command`、可选 `args`/`env`/`cwd` | `native-local` | command 是单 executable token；包内 binary 必须用 `./` 路径。 |
| `streamable-http` | HTTPS URL、可选 headers | 无本地证据时 `declarative` | 非 loopback endpoint 必须 HTTPS。 |
| `sse` | HTTP(S) URL、可选 headers | 无本地证据时 `declarative` | 旧 HTTP+SSE，可选支持。 |

远程 headers 只是可见包数据，不能包含密钥；OAuth、凭据发现、用户交互和凭据存储由宿主负责。stdio 启动时，宿主必须提供 `PLUGIN_ROOT` 与每个已安装插件实例独立、可写、跨更新保留的 `PLUGIN_DATA`。`${PLUGIN_ROOT}` 与 `${PLUGIN_DATA}` 只允许在 `args`、`env` 的值和 `cwd` 中作一次非递归替换；不得替换 command、env key 或固定组件位置。

## 3. `io.tech-cc-hub` 实现与 UI 扩展契约

Agent Plugins v1 不定义页面预览或内部 Tab。tech-cc-hub 使用 `extensions["io.tech-cc-hub"]` 声明实现类型和宿主贡献；同名包内文件位于顶层 `io.tech-cc-hub/`。其他 Agent Plugins 客户端可忽略该 namespace，这表示 portable core 可移植，不表示 UI 可跨宿主展示。

### 3.1 统一 Surface：一个能力模型，两个宿主投影

Agent Plugins v1 不定义页面预览、右侧 Workbench Tab 或聊天区交互。tech-cc-hub 使用 `extensions["io.tech-cc-hub"]` 声明实现类型与 **Plugin Surface**；同名包内资源位于顶层 `io.tech-cc-hub/`。其他 Agent Plugins 客户端可忽略此 namespace：portable core 仍可移植，但宿主 Surface 不保证跨客户端展示。

Surface 是插件的交互单元，`workbench-tab` 与 `chat-slot` 只是同一 Surface 的两种宿主投影，不是两类权限或两份状态：

- **右侧 Workbench Tab**：适合多步骤编辑、宽表、长生命周期任务与已保存 Artifact 的反复查看；在活动工作区右侧以可打开、隐藏、关闭和恢复的 Tab 展示。
- **聊天区 Chat Slot**：适合与某个 tool result、Artifact 或 Intent 紧密关联的一次性配置、审批、确认或进度交互；嵌在对应消息位置，确认后显示摘要并可继续同一会话。
- 两个投影共享同一份 `sessionId`、`artifactId` / `requestId`、capability grant、operation lease、审计记录与持久化状态；从 Slot “在工作台继续编辑”不得复制草稿、扩大权限或重新解释数据。

![统一 Surface 的产品形态位置图](assets/plugin-surface-host-placement.jpg)

*图 3-1：产品界面位置图。Chat Slot 位于中间聊天消息流内，Workbench Tab 位于右侧活动工作区；两者是同一 Plugin Surface 的不同展示形态，复用同一份会话、Artifact、授权、lease 与持久化状态。*

当前后台数据集插件是 Chat Slot 的内置样板：`woo_configure_dataset` 返回经 schema 校验的 `{ ui: "techcc-dataset-config", requestId }`，`EventCard` 只在对应工具结果处渲染 `BackendDatasetConfigCard`。用户确认后，宿主将结构化数据集作为同一会话的后续输入提交给 Agent；取消同样以绑定 `requestId` 的结果回传。该实现说明聊天内嵌 UI 是正式宿主能力，不是 Workbench 的降级替代。

### 3.2 根扩展示例：内置数据集 Surface

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "techcc-backend-dataset",
  "version": "1.0.0",
  "description": "tech-cc-hub 内置后台数据集配置器",
  "extensions": {
    "io.tech-cc-hub": {
      "schemaVersion": 1,
      "distribution": "built-in",
      "implementation": {
        "kind": "compiled-module",
        "moduleId": "tech-cc-hub.backend-dataset"
      },
      "contributes": {
        "surfaces": [{
          "id": "dataset-configurator",
          "title": "数据集配置",
          "placements": ["chat-slot", "workbench-tab"],
          "activation": {
            "kind": "tool-result",
            "discriminator": "techcc-dataset-config"
          },
          "resourceTypes": ["dataset"]
        }]
      },
      "capabilities": {
        "required": ["session.context.read"],
        "optional": ["tools.call:woo_configure_dataset"]
      }
    }
  }
}
```

### 3.3 根扩展示例：第三方隔离 Surface

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "acme.github-assistant",
  "version": "1.0.0",
  "description": "GitHub 工作流辅助插件",
  "extensions": {
    "io.tech-cc-hub": {
      "schemaVersion": 1,
      "distribution": "third-party",
      "implementation": { "kind": "packaged-runtime" },
      "contributes": {
        "surfaces": [{
          "id": "github-dashboard",
          "title": "GitHub 助手",
          "placements": ["chat-slot", "workbench-tab"],
          "entry": "./io.tech-cc-hub/ui/index.html",
          "activation": {
            "kind": "intent",
            "discriminator": "github-dashboard.open"
          },
          "navigationPolicy": "same-origin"
        }]
      },
      "capabilities": {
        "required": ["session.context.read"],
        "optional": ["tools.call:github_search"]
      }
    }
  }
}
```

### 3.4 公共扩展类型

```ts
/** 一个可由宿主投影到聊天区或右侧工作台的插件交互 Surface。 */
export type PluginSurfacePlacement = "chat-slot" | "workbench-tab" | "settings";

export type PluginSurfaceActivation = {
  /** 明确限定 Surface 的聊天挂载来源；不得扫描或劫持任意消息。 */
  kind: "tool-result" | "artifact" | "intent";
  /** 由宿主 schema 校验的 UI kind、Artifact type 或 Intent type。 */
  discriminator: string;
};

export type PluginSurfaceContribution = {
  /** 同一插件内唯一的 Surface ID。 */
  id: string;
  title: string;
  icon?: string;

  /** 同一 Surface 可复用的宿主投影；权限与状态不因 placement 改变。 */
  placements: PluginSurfacePlacement[];

  /** packaged-runtime 必填，必须以 ./ 开头且 realpath 仍在包根内。 */
  entry?: string;

  /** chat-slot 必须声明；workbench-tab 可以由用户或宿主 Intent 打开。 */
  activation?: PluginSurfaceActivation;

  /** Surface 可读取或编辑的宿主 Artifact 类型。 */
  resourceTypes?: string[];

  navigationPolicy?: "same-origin" | "allowlisted-origins";
  allowedOrigins?: string[];
  singleton?: boolean;
};

export type TechCcHubPluginExtension = {
  schemaVersion: 1;
  distribution: "built-in" | "third-party";
  implementation:
    | { kind: "compiled-module"; moduleId: string }
    | { kind: "packaged-runtime" };
  contributes: {
    /** 两类插件都声明统一 Surface；载体由 implementation.kind 决定。 */
    surfaces?: PluginSurfaceContribution[];
    commands?: PluginCommandContribution[];
    hooks?: string[];
  };
  capabilities?: { required?: string[]; optional?: string[] };
};
```

### 3.5 实现载体与宿主投影约束

| 实现类型 | Surface 渲染载体 | 可用投影 | 调用边界 |
|---|---|---|---|
| `compiled-module` | 构建期注册的 React Surface Renderer | `chat-slot`、`workbench-tab`、`settings` 或 headless | 已注册内部 contract；输入 schema、资源归属与审计仍为必需。 |
| `packaged-runtime` | 隔离 BrowserView / `window.openai` facade | `chat-slot`、`workbench-tab`、`settings` 或 headless | Capability Broker、grant、operation lease、用户确认、输入校验与审计。 |

`compiled-module.moduleId` 不等价于文件路径、npm package 名或动态 import 字符串；缺失构建期绑定时构建失败。`packaged-runtime` 不能声明或模拟内部 React、Zustand、任意 Electron IPC 或未声明 Surface。第三方即使显示在聊天区，仍然是隔离页面，不能因 placement 获得额外权限。

### 3.6 Chat Slot 的启动、回传与迁移

Chat Slot 必须由已声明的 `activation` 精确触发：宿主首先校验 tool result / Artifact / Intent 的 discriminator 与 payload schema，再把当前消息锚点、`sessionId`、`requestId` 和可见 Artifact 引用交给 Surface。插件不得扫描聊天记录来注入任意 UI，也不得以页面脚本伪造消息来源。

Surface 确认或取消时只提交结构化 `SurfaceResult`；宿主负责将其绑定回原会话、写入审计、去重处理并决定是否续跑 Agent。插件不得自行修改 Composer、伪造用户消息、跨会话投递或直接创建 Agent run。后台数据集当前的 `<techcc_dataset request_id="…">` 回传是内置兼容实现；平台契约应收敛为以下语义：

```ts
await host.continuation.submit({
  requestId,
  kind: "techcc.dataset.confirmed",
  payload: dataset,
});

await host.continuation.cancel({
  requestId,
  reason: "user_cancelled",
});
```

Slot 可请求“在工作台继续编辑”，但宿主只能打开同一 Surface 的 `workbench-tab` 投影，并保留相同的 `requestId`、Artifact、grant 与 lease。反向从 Tab 回到聊天区时只展示同一交互的摘要或恢复入口；不得创建第二份草稿或重复确认。

### 3.7 Surface Host Contract

图片中的 GPT/Agent Plugin 能力补充了本规范不可缺失的 **Surface Host API**：页面或组件不仅需要调用工具，还需要获得当前调用输入/输出、受限状态持久化、文件、显示、布局、关闭和环境能力。

这套 API 是 `io.tech-cc-hub` 的宿主扩展，不属于 Agent Plugins v1 portable core。内置与第三方插件共享**同名、同语义、同 payload schema** 的 Surface Host Contract；差异仅在调用落点：

| 调用方 | API 落点 | 安全边界 |
|---|---|---|
| `compiled-module` 内置插件 | 直接调用受类型约束的内部 Workbench Host 服务 | 构建期 module binding、内部 contract、输入 schema、资源归属与审计。 |
| `packaged-runtime` 第三方插件 | BrowserView preload 注入的 `window.openai` facade | Capability Broker、grant、operation lease、用户确认、输入校验与审计。 |

Surface Host API 不暴露 `ipcRenderer`、Electron、Node、任意 Store、任意文件路径或任意 HTML/React 注入能力。第三方获得的仅是当前已激活 Surface 的最小化、能力裁剪后的 facade；普通网页、Codex 内置浏览器页面或已失活页面不存在该对象。

```ts
/**
 * Surface 调用上下文。
 *
 * 内置模块可直接读取此快照；第三方页面通过扁平的 window.openai 字段读取。
 * 所有字段均由宿主生成，页面提交的数据不得覆盖它们。
 */
export type WorkbenchInvocationContext = {
  /** 当前插件 ID。 */
  pluginId: string;

  /** 当前插件版本。 */
  packageVersion: string;

  /** 当前会话 ID。 */
  sessionId: string;

  /** 当前调用或激活实例 ID。 */
  invocationId: string;

  /** 当前工具调用传入的、已脱敏的结构化参数。 */
  toolInput?: unknown;

  /** 当前工具的结构化结果；只返回此 Surface 已获授权的最小数据。 */
  toolOutput?: unknown;

  /** 工具调用的非敏感运行元数据，例如状态、资源引用和耗时。 */
  toolResponseMetadata?: Record<string, unknown>;
};

/**
 * Surface 持久化状态。
 * 由 pluginId、surface/tab ID、会话或资源 scope 隔离，不能跨插件读取。
 */
export type WorkbenchStateStore = {
  /** 读取当前 scope 的 JSON 状态；不存在时返回 null。 */
  getWidgetState: () => Promise<unknown | null>;

  /**
   * 保存当前 scope 的 JSON 状态。
   * 宿主必须限制大小、校验可序列化性并记录版本；不得保存 secret。
   */
  setWidgetState: (state: unknown) => Promise<void>;
};

/**
 * 宿主内部使用的 Surface Host API。
 * 它用于 compiled-module 的类型约束与 Broker 实现，不是第三方页面的 window 对象形状。
 */
export type SurfaceHostApi = {
  invocation: WorkbenchInvocationContext;
  widgetState: unknown | null;
  setWidgetState: (state: unknown) => Promise<void>;
  callTool: (name: string, args: unknown) => Promise<unknown>;
  sendFollowUpMessage: (input: { prompt: string; scrollToBottom?: boolean }) => Promise<void>;
  selectFiles: (options?: { accept?: string[]; multiple?: boolean }) => Promise<WorkbenchFileRef[]>;
  uploadFile: (file: WorkbenchFileRef, options?: { purpose?: string }) => Promise<WorkbenchFileRef>;
  getFileDownloadUrl: (input: { fileId: string }) => Promise<{ url: string; expiresAt: string }>;
  requestDisplayMode: (mode: "inline" | "focus" | "fullscreen") => Promise<{ granted: boolean; mode: string }>;
  requestModal: (input: { template: string; params?: unknown }) => Promise<{ action: string; data?: unknown }>;
  requestClose: () => Promise<void>;
  notifyIntrinsicHeight: (height: number) => void;
  openExternal: (input: { href: string; redirectUrl?: string }) => Promise<void>;
  setOpenInAppUrl: (input: { href: string }) => Promise<void>;
  environment: {
    theme: "light" | "dark" | "system";
    displayMode: "inline" | "focus" | "fullscreen";
    maxHeight?: number;
    safeArea?: { top: number; right: number; bottom: number; left: number };
    view: "chat" | "activity-rail" | "settings" | "workbench";
    locale: string;
  };
};

/**
 * packaged-runtime 的兼容 facade。第三方只能使用这些扁平成员；
 * 不提供也不新增 window.openai.workbench 命名空间。
 */
export type OpenAiSurfaceFacade = {
  toolInput?: unknown;
  toolOutput?: unknown;
  toolResponseMetadata?: Record<string, unknown>;
  widgetState?: unknown;
  setWidgetState: (state: unknown) => Promise<void>;
  callTool: (name: string, args: unknown) => Promise<unknown>;
  sendFollowUpMessage: (input: { prompt: string; scrollToBottom?: boolean }) => Promise<void>;
};

/** 经宿主授权的文件引用；不暴露本地绝对路径。 */
export type WorkbenchFileRef = {
  /** 宿主管理的文件 ID。 */
  id: string;

  /** 用户可见文件名。 */
  name: string;

  /** MIME 类型。 */
  mimeType: string;

  /** 文件大小。 */
  sizeBytes: number;
};
```

第三方页面的实际全局入口为扁平的 `window.openai` 兼容 facade，例如：

```ts
const input = window.openai.toolInput;
const output = window.openai.toolOutput;
const state = window.openai.widgetState;

await window.openai.setWidgetState({ selectedTab: "overview" });
await window.openai.callTool("github_search", { query: "open PRs" });
await window.openai.sendFollowUpMessage({ prompt: "继续分析这些 PR" });
```

不得暴露或要求 `window.openai.workbench`。宿主可以在内部用 `SurfaceHostApi` 组织实现，但对第三方的兼容层必须保持上述扁平路径。

任何 `callTool`、文件上传/下载、续聊、显示模式、Modal、关闭和外链请求都必须经过当前 Surface 的 grant、lease、用户激活要求及宿主策略。`toolInput`、`toolOutput`、`toolResponseMetadata`、`widgetState` 和环境快照必须按插件、Surface/Tab、会话或资源 scope 隔离；不可把一个插件或会话的数据泄露给另一个插件。

## 4. 内置插件：构建期绑定 Surface Renderer

内置插件的 manifest、Skills 和 MCP 仍按统一包格式被发现；区别是构建期会读取其 `compiled-module` 声明，验证 `moduleId` 并把它绑定到已编译的实现。运行时依据 manifest 创建 Tab，而非用 manifest 替代源码实现。

```ts
/**
 * 内置插件的构建期实现绑定。
 *
 * 此注册表由主应用源码维护，并与 plugin.json 中的 implementation.moduleId 一一对应。
 * 第三方安装包无法向该注册表追加条目。
 */
export type CompiledPluginModule = {
  /** 必须与 plugin.json 中 implementation.moduleId 一致。 */
  moduleId: string;

  /** 由该源码模块实际实现的 Surface Renderer。 */
  surfaces: Record<string, {
    /** 打开已被 manifest 声明的 Workbench Tab 投影。 */
    open: (input: {
      /** 当前会话 ID。 */
      sessionId: string;

      /** 已持久化 Artifact 的 ID。 */
      artifactId?: string;

      /** 经宿主验证后传入的内部意图。 */
      intent?: BuiltInWorkbenchIntent;
    }) => void;
  }>;
};

/**
 * 内置 Surface 意图。
 * intent 只能由受信任主应用流程创建或经宿主校验后转化；
 * 第三方不能借 payload 直接指定 React 组件或 IPC。
 */
export type BuiltInWorkbenchIntent = {
  /** 宿主定义的意图类型，例如 "workbench.open-visualization"。 */
  type: string;

  /** intent payload 的版本。 */
  schemaVersion: 1;

  /** 与 type 对应的结构化数据；实际实现应细化为联合类型。 */
  payload: unknown;
};
```

画图/可视化是第一个内置样板：`tech-cc-hub.visualization` 通过统一 `plugin.json` 声明 `compiled-module` 与 `surfaces`；构建期将 `moduleId: "tech-cc-hub.visualization"` 绑定到 `VisualizationWorkbench` 源码。Agent 或工具产生 `visualization-document` Artifact 后，宿主根据该 plugin manifest 与构建期注册表创建 `native:visualization:<artifactId>` Tab。

```text
内置 visualization plugin.json
  → 构建期验证 moduleId 与 surfaces
  → 绑定 VisualizationWorkbench 源码
  → Artifact Store 保存 visualization-document
  → ActivityWorkspaceTabs 依据 manifest 创建右侧 Workbench Tab
  → 源码模块直接使用内部 Store、IPC 与导出能力
```

内置插件也应保留能力声明，用于审计、产品展示和未来细粒度策略，但它们不需要第三方安装流程。任何未注册的 `moduleId`、manifest 与源码贡献不一致、或试图动态 import 新模块的情况都必须在构建期失败。

## 5. 第三方插件：运行时隔离 Surface、Skills 与 MCP

第三方插件在安装后由运行时发现、校验、授权和激活。其 UI 由 `packaged-runtime.surfaces` 或 Codex `.app.json` adapter 提供；无论投影到 Chat Slot 还是 Workbench Tab，页面资源都仅在隔离 BrowserView 中加载。

```text
第三方 Agent Plugin Package
  → 安装来源 / 内容哈希 / manifest schema 校验
  → 用户授权 required / optional capabilities
  → BrowserView 或 Skills / MCP runtime 激活
  → window.openai 白名单 bridge
  → Capability Broker → grant → operation lease → 审计
```

BrowserView 必须禁用 Node integration，启用 context isolation、sandbox 与 web security；默认禁止新窗口、WebView、任意导航、通用 IPC 和 Electron 对象。页面脚本、URL 参数和 `postMessage` 不能伪造插件身份、版本、session、activation 或 grant。

```ts
/**
 * 隔离 Surface 激活后的宿主运行时上下文。
 * 全部字段由 Electron Main / preload 生成。
 */
export type ActivatedBrowserSurface = {
  /** 根清单中的稳定插件 ID。 */
  pluginId: string;

  /** 当前已安装且已授权的包版本。 */
  packageVersion: string;

  /** 当前 Surface ID；不同宿主投影共享此稳定身份。 */
  surfaceId: string;

  /** 宿主确认安全后生成的实际入口 URL。 */
  entryUrl: string;

  /** 与其他插件、普通网页隔离的 Electron session partition。 */
  partition: string;

  /** 当前绑定的宿主会话 ID。 */
  sessionId: string;

  /** 当前激活实例 ID，用于失活、升级和撤销后的调用拒绝。 */
  activationId: string;

  /** 当前版本已获用户授权、且此 Surface 可使用的能力。 */
  grantedCapabilities: string[];
};
```

## 6. 统一 Artifact / Intent 边界

Artifact / Intent 是内置插件、Agent 工具和第三方插件之间的数据交换边界；同一 Surface 的 Chat Slot 与 Workbench Tab 必须引用同一个 Artifact / Intent，而非复制状态。第三方可提交符合 schema 的数据，但不能指定 React 组件、Tab props、IPC channel、Zustand store、module import 或任意可执行宿主代码。

```ts
/**
 * 宿主管理的工作台产物。
 * 内置模块、Agent 工具和第三方插件均可作为生产者；
 * 是否创建内部 Tab、使用哪个 Workbench 展示，始终由宿主决定。
 */
export type WorkbenchArtifact = {
  /** Artifact 的稳定 ID。 */
  id: string;

  /** Artifact 结构版本。 */
  schemaVersion: 1;

  /** 宿主认可的产物类型。 */
  type:
    | "visualization-document"
    | "browser-recording"
    | "dataset"
    | "code-preview";

  /** 产物的来源信息，用于审计、展示和权限判断。 */
  producer: {
    /** 产物生产者类别。 */
    kind: "built-in" | "third-party-plugin" | "agent-tool";

    /** 生产者稳定 ID。 */
    id: string;

    /** 生产者版本；无法提供时可省略。 */
    version?: string;
  };

  /** 产物所属会话。 */
  sessionId: string;

  /** ISO 8601 格式的创建时间。 */
  createdAt: string;

  /** 在文件列表和 Tab 中展示的标题。 */
  title: string;

  /** 产物内容的 MIME 类型。 */
  mimeType: string;

  /** 内容存储方式。 */
  storage: {
    /** 托管文件或小型内联 JSON。 */
    kind: "managed-file" | "inline-json";

    /** 托管文件的宿主 URI；kind 为 managed-file 时使用。 */
    uri?: string;

    /** 内联 JSON 内容；kind 为 inline-json 时使用。 */
    value?: unknown;

    /** 可选内容哈希，用于完整性校验。 */
    sha256?: string;
  };

  /**
   * 呈现建议，不具有强制力。
   * 宿主根据 Artifact 类型、权限、plugin manifest 和注册表决定实际呈现方式。
   */
  presentation?: {
    /** 建议承接此 Artifact 的内置插件 moduleId。 */
    preferredPluginModuleId?: string;

    /** 建议以预览或编辑模式打开。 */
    openMode?: "preview" | "editor";
  };
};

/**
 * 第三方插件通过 window.openai 请求提交产物。
 * 请求成功仅表示宿主已接受并校验产物；是否打开内部 Tab 始终由宿主决定。
 */
export type SubmitArtifactRequest = {
  /** bridge 请求类型。 */
  type: "artifact.submit";

  /** bridge payload 结构版本。 */
  schemaVersion: 1;

  /** 待保存的受限产物描述。 */
  artifact: {
    /** 第三方可提交的宿主认可类型。 */
    type: "visualization-document" | "browser-recording";

    /** 用户可见标题。 */
    title: string;

    /** 内容 MIME 类型，宿主必须按 allowlist 校验。 */
    mimeType: string;

    /** 产物内容，禁止携带 React 模块、IPC channel 或宿主可执行代码。 */
    content:
      | {
          /** 适合小型结构化数据的内联 JSON。 */
          kind: "inline-json";

          /** 与 artifact.type 和 mimeType 匹配的 JSON 数据。 */
          value: unknown;
        }
      | {
          /** 适合需要宿主落盘的编码内容。 */
          kind: "base64";

          /** 与 data 对应的媒体类型。 */
          mediaType: string;

          /** Base64 编码内容；宿主必须限制大小、类型并执行完整性检查。 */
          data: string;
        };

    /** 仅是展示建议，不能强制创建任意内部 Tab。 */
    presentation?: {
      /** 建议的已注册内置插件 moduleId。 */
      preferredPluginModuleId?: string;

      /** 第三方只能请求预览；编辑权由宿主另行决定。 */
      openMode?: "preview";
    };
  };
};
```

第三方 Artifact 提交流程：

```text
Third-party BrowserView
  → window.openai.artifacts.submit()
  → Capability Broker 校验 active / grant / lease / MIME / 大小
  → Artifact Store 持久化并记录 producer、hash、session
  → 查找已注册 compiled-module 的 surfaces
  → 宿主决定是否创建 Chat Slot、右侧 Workbench Tab 或只展示附件入口
```

## 7. 权限、lease、确认与审计

Agent Plugins v1 不定义可移植权限、secret 引用或 OAuth 字段。tech-cc-hub 权限属于 `io.tech-cc-hub` 的宿主语义，不能由包内 metadata、MCP headers 或 Codex 展示标签提升。

有效授权为：

```text
当前主机在活跃会话中可提供的能力
∩ 插件 extension 已声明的能力
∩ 用户为该版本授予的能力
∩ 当前用户触发操作的作用域
```

范围型能力使用 `<namespace>:<scope>`，例如：

```text
session.context.read
tools.call:<tool-name>
workspace.read:<root>
workspace.write:<root>
network.connect:<origin>
secrets.use:<secret-id>
desktop.observe
desktop.control
```

所有第三方受保护调用必须绑定由用户显式触发且尚未结束的 operation lease。lease 绑定 `pluginId`、`packageVersion`、`sessionId`、触发操作、创建时间和硬性到期时间。取消、会话替换、到期、失活、版本或能力指纹变化、授权撤销后，宿主必须拒绝 dispatch 且不得触达下游。

内置插件的直接调用仍需经过明确内部 contract、输入 schema、资源归属与审计；它们不因编译期绑定而获得任意越权能力。工作区写入、桌面控制、网络连接、secret 使用及 Artifact 投影均必须通过宿主风险策略，且审计不得记录 secret 明文。

## 8. 兼容与归一

### 8.1 格式优先级

所有新插件以 Agent Plugins v1 包格式为准。兼容输入优先级：

1. **Agent Plugins v1**：根 `plugin.json` 决定身份、portable components 与 schema 版本。
2. **Codex compatible**：`.codex-plugin/plugin.json` 与 `.app.json` 仅作为 Skills、MCP 或 Browser Surface adapter 输入。
3. **Legacy Workspace**：`tech-cc-hub.plugin.json` 仅兼容输入，归类为 `native-local`，禁止新建。

同一包同时存在 Agent Plugins 与兼容清单时，根 `plugin.json` 决定稳定身份与 portable core。若兼容输入与根清单发生身份或贡献冲突，报告 `MANIFEST_CONFLICT`，不得静默择一执行。

### 8.2 Codex UI adapter

Codex `.app.json` 是页面预览的兼容协议来源。adapter 只能将其归一为 `BrowserSurfaceContribution`；它不能让页面取得 `compiled-module`、内部 Tab、React import、任意 IPC 或额外 capability。

`window.openai` 是 tech-cc-hub 对 Codex App 交互模式的受控兼容 facade，不是 Electron API，也不是 Agent Plugins v1 的标准组成部分。

### 8.3 legacy Workspace 迁移

旧 `tech-cc-hub.plugin.json` 的 `id` 必须与根 `plugin.json.name` 一致。迁移顺序：创建统一 Agent Plugin Package → 固定 `skills/` / `mcp.json` → 第三方页面迁入 `io.tech-cc-hub/` 或保留 Codex `.app.json` adapter → 内置功能声明 `compiled-module` → 完成验证后移除 legacy 清单。

## 9. 运行时记录与验收

```ts
/**
 * 宿主保存的插件运行时记录。
 * 此数据由宿主管理，包内 manifest 不得写入或覆盖。
 */
export type PluginRuntimeRecord = {
  /** 稳定插件 ID，等于根 plugin.json.name。 */
  pluginId: string;

  /** 当前插件包版本。 */
  packageVersion: string;

  /** 包的分发来源；必须与 extension 的实现声明交叉验证。 */
  distribution: "built-in" | "third-party";

  /** 统一包格式的来源或兼容类型。 */
  packageFormat:
    | "agent-plugins-v1"
    | "codex-compatible"
    | "legacy-workspace";

  /** 实现载体。 */
  implementationKind: "compiled-module" | "packaged-runtime";

  /** 实际渲染载体。 */
  uiMode: "compiled-surface" | "browser-surface" | "headless";

  /** 当前已打开的宿主投影；不参与 capability 判定。 */
  activePlacements?: PluginSurfacePlacement[];

  /** 第三方安装包路径；内置包由应用安装位置或 build manifest 解析。 */
  installPath?: string;

  /** 第三方包内容哈希；内置包由构建产物与 build manifest 保障。 */
  contentHash?: string;

  /** 是否允许本次安装参与激活。 */
  enabled: boolean;

  /** 用户授权状态。 */
  consentState: "not-required" | "awaiting-consent" | "granted" | "revoked";
};

/**
 * 统一包格式下允许的实现组合。
 * 第三方插件不能声明 compiled-module；内置插件不能用 packaged-runtime 创建内部 Tab。
 */
export type ValidPluginRuntimeCombination =
  | {
      distribution: "built-in";
      packageFormat: "agent-plugins-v1";
      implementationKind: "compiled-module";
      uiMode: "compiled-surface" | "headless";
    }
  | {
      distribution: "third-party";
      packageFormat: "agent-plugins-v1" | "codex-compatible" | "legacy-workspace";
      implementationKind: "packaged-runtime";
      uiMode: "browser-surface" | "headless";
    };
```

最低验收：

1. 内置可视化插件与第三方插件均使用根 `plugin.json`、固定 `skills/` 与 `mcp.json`。
2. 构建期校验每一个内置 plugin manifest、`compiled-module.moduleId`、`surfaces` 与源码注册表的一致性；不一致时构建失败。
3. 根 `plugin.json` 不合法时拒绝整个第三方包；单个 Skill、MCP server、MCP 配置或 UI extension 失败只影响自身组件边界。
4. 内置插件能够根据 manifest 在 Chat Slot 或右侧 Workbench Tab 投影同一 Surface，并通过内部 contract 使用已授权的 Artifact、Store 与 IPC。
5. 第三方 Surface 无论显示在 Chat Slot 或右侧 Workbench Tab，均只在隔离 BrowserView 运行，无法取得 Node、Electron、内部 React、Store 或通用 IPC。
6. Codex `.app.json` 只能映射为 Browser Surface，不能绕过 BrowserView、grant、lease 或审计。
7. 第三方 Artifact 必须经过 schema、MIME、大小、hash 与 capability 校验；不得提交 React component、module import、IPC channel、arbitrary script 或 native tab 配置。
8. 第三方 Artifact 可被已注册内置 plugin 的 Surface 消费，但最终由宿主决定是否投影到 Chat Slot 或 Workbench Tab；第三方不得强制创建、编辑内部 Tab 或插入任意聊天 UI。
9. `PLUGIN_ROOT` 与 `PLUGIN_DATA` 注入、替换范围、包根和数据目录 containment 必须得到测试覆盖。
10. 版本升级、哈希变化、授权撤销、lease 过期、会话替换与插件失活后，第三方 dispatch 必须被拒绝且不触达下游。
11. 健康与审计覆盖内置 manifest/模块绑定、第三方安装与激活、MCP 连接、Surface 加载、Chat Slot / Workbench Tab 投影、续跑结果与失败原因，且不泄露 secret。

## 10. 实现锚点与关联文档

当前实现锚点：

- Tab 与页面投影：`src/ui/components/ActivityWorkspaceTabs.tsx`、`src/ui/components/BrowserWorkbenchPage.tsx`。
- 浏览器与隔离页面：`src/electron/browser-manager.ts`、`src/electron/libs/browser-workbench/`。
- Artifact 与录制资源：`src/electron/libs/browser-workbench/recording/artifact-store.ts`。
- 插件清单、权限、加载与激活：`src/shared/plugin-platform/`、`src/electron/libs/plugin-platform/`。

关联资料：

- [Agent Plugins Specification v1.0.0](https://agent-plugins.org/specification)（Working Draft，2026-08-07 参考）
- [tech-cc-hub 全局目标架构](./tech-cc-hub-global-architecture.md)
- [当前代码技术架构全景与演进路线](./17-当前代码技术架构全景与演进路线.md)
- [Electron IPC 契约](../20-contracts/ipc/spec.md)
