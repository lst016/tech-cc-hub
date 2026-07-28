# 后台页面 Demo Runtime 设计

**状态：** 方案方向已于 2026-07-25 确认，规格待评审。

## 1. 摘要

Tech CC Hub 将在聊天区域提供一个内置的“后台配置”插件，面向没有源码和 Git 权限的策划人员。

策划先从 Woo 选择一个或多个数据源，随后选择“标准 CRUD 表格”或“自定义页面”。Agent 根据数据集和对话生成结构化 `PageSpec`，再把它交给目标后台 test 包中预埋的项目原生 Demo Runtime。Demo Runtime 使用目标项目自己的前端框架、主题和组件渲染页面，因此预览效果与真实后台保持一致。

一期严格遵守以下边界：

- Woo 只提供数据库、表、视图和字段等元数据；未来 Woo 明确返回的关系可以使用，当前关系必须由用户确认；
- 真实业务行数据只能读取；
- 新增、编辑、删除只改变当前 Demo 的内存状态，不调用写接口；
- `PageSpec`、Demo 草稿和模拟数据状态保存在 Tech CC Hub 本地，不上传目标测试服务器；
- 策划运行流程不修改目标项目源码、不创建 Git 分支，也不向项目注入 Agent 生成的 JavaScript；一期上线前仍需要由开发完成一次 Ligu Runtime 和只读查询端点的预埋；
- 策划验收本地 Demo 后，Agent 生成开发方案，并通过统一“交付开发”Event Card 发送飞书任务、TB 任务或飞书个人消息。

二期接入 Git 后，复用同一份 `PageSpec`、项目 Skill 和验收结果生成并提交真实项目代码。

## 2. 已确认的产品决策

1. 使用“项目原生 Demo Runtime + Tech CC Hub Host Bridge”，不在 Tech CC Hub 中复刻每个后台的 UI。
2. Ligu 是第一个接入项目，直接复用 Vue 2、Element UI 和现有搜索、表格、分页、表单组件。
3. 策划没有源码；一期预览能力必须在 test 包构建时预埋。
4. 项目配置只要求用户保存一个 test 接口地址；该地址可以是现有的 `/api` 基础地址，数据集不保存测试地址或接口地址。
5. 每个项目可以发布自己的 Runtime Manifest 和项目 Skill，Tech CC Hub 根据 Woo 项目拉取并缓存。
6. 真实数据只读；CRUD 写操作只做页面效果。
7. Demo、PageSpec 和模拟写入状态只保存在 Tech CC Hub 本地。
8. 页面配置和预览结果都以 Event Card 形式嵌入聊天区域，不能把大段 XML 标签或 JSON 直接显示给策划。
9. 一期验收产物是开发方案和任务交付，不是自动修改项目源码。
10. 二期接入 Git 后再增加代码生成、分支、提交和 PR 流程。
11. Demo 的入口卡片留在聊天中；完整项目原生页面在独立的右侧 Demo 预览面板打开，不覆盖用户已经打开的普通浏览器页面。
12. 一期在接入 Host Bridge 前，先把现有 Browser Workbench 从已弃用的 `BrowserView` 迁移为 `WebContentsView`；迁移必须独立提交并保持现有浏览、登录态、标注、录制、截图和网络调试能力不变。

## 3. 目标

- 让策划不接触代码也能基于真实数据结构设计后台页面。
- 用最少配置生成可以操作和验收的本地 Demo。
- 让 Demo 使用目标项目原生组件，避免视觉和交互走样。
- 支持一个数据集选择多张表、显式关系和多区域页面。
- 将真实读取和模拟写入严格分开。
- 让不同技术栈的后台通过 Runtime Manifest、项目 Skill 和 Demo Runtime 可拔插接入。
- 把策划验收结果整理成开发可以直接执行的任务文档。
- 保留一期产物，使二期可以无损升级到 Git 代码生成。

## 4. 非目标

一期策划使用流程不包含：

- 在策划确认 Demo 时即时修改目标项目源码；Ligu 的一次性 Runtime/只读接口接入属于一期前置开发；
- 创建 Git 分支、提交、PR 或自动部署；
- 向测试数据库写入新增、修改或删除数据；
- 执行 Agent 生成的任意 JavaScript、Vue 模板或 SQL；
- 在 Tech CC Hub 中复制并长期维护每个项目的组件库；
- 自动推断未在 Woo 数据集中确认的表关系；
- 允许策划输入或执行任意 SQL；
- 用 URL 查询参数承载完整 `PageSpec`、数据行或访问令牌；
- 在没有用户确认收件人和内容的情况下发送外部任务或消息。

## 5. 用户流程

### 5.1 入口

策划在聊天中表达类似需求：

> 帮我配置一个 ligu-manage 的后台页面，数据源使用 Woo。

Agent 调用内置后台配置插件，在当前聊天中打开“选择后台数据集”Event Card。

### 5.2 数据集配置

数据集卡片保持简单：

1. 选择 Woo 项目；
2. 选择一个或多个数据库/数据源；
3. 选择表或视图；
4. 为每张表勾选显示、筛选、排序字段；
5. 当存在多张表时选择主表；Woo 明确关系可以直接选择，同名字段等建议必须由用户确认后才能成为关联；
6. 确认并返回当前 Agent。

数据集只保存结构，不保存 test 地址、接口地址、Cookie 或 Token。

### 5.3 页面类型 Event Card

数据集确认后，Agent 必须先展示页面类型 Event Card：

- **标准 CRUD 表格：** 进入最小配置页面；
- **自定义页面：** 继续通过对话描述布局、信息层级和交互。

Agent 不应在此步骤自行假设页面类型。

### 5.4 标准 CRUD 最小配置

一期 CRUD 配置只暴露策划需要理解的内容：

- 页面名称；
- 主数据表；
- 列表显示字段；
- 筛选字段；
- 默认排序；
- 是否需要新增、编辑、删除、详情、导出等按钮；
- 多表数据展示方式；
- 必填字段和基础表单控件建议。

“新增、编辑、删除”代表要演示对应交互，不代表允许写数据库。

### 5.5 自定义页面

自定义页面继续由策划与 Agent 对话。Agent 只能从项目 Runtime Manifest 声明的安全组件集合生成页面，例如：

- 指标卡；
- 查询表单；
- 数据表格；
- 详情区；
- 标签页；
- 折叠区；
- 只读图表；
- 本地模拟表单和弹窗。

一期不允许 Agent 输出并执行任意前端代码。无法映射到项目组件的需求进入开发交付说明，不在 Demo 中静默伪造。

### 5.6 生成并打开 Demo

Agent 生成 `PageSpec` 后，聊天显示“页面 Demo 已准备”Event Card。卡片包含：

- 页面名称；
- 页面类型；
- 数据源数量；
- 只读状态；
- 模拟操作数量；
- “打开测试 Demo”按钮；
- “继续调整”按钮。

点击打开后，Tech CC Hub 在右侧预览区加载项目 test 地址中的原生 Demo Runtime，并通过 Host Bridge 交付 `PageSpec`。

### 5.7 策划验收

策划可以在 Demo 中：

- 使用真实只读数据查询、筛选、排序和分页；
- 操作本地模拟的新增、编辑、删除和表单校验；
- 截图或标注问题；
- 通过聊天要求 Agent 调整 `PageSpec`；
- 刷新或点击“重置 Demo”恢复真实读取结果。

页面必须持续显示“演示模式：真实读取，写操作不会提交”的轻量提示。

### 5.8 交付开发

策划确认 Demo 后，聊天显示统一“交付开发”Event Card。

卡片允许选择：

- 飞书任务；
- TB 任务；
- 飞书项目任务；
- 直接发送给飞书个人。

发送前展示内容摘要和目标。用户确认后才调用现有任务或飞书消息能力。

现有飞书消息分享能力可以直接复用，但现有 Task Provider 主要负责拉取、状态回写、评论和删除，并没有统一的外部任务创建协议。一期需要显式新增：

```ts
type ExternalTaskCreateInput = {
  title: string;
  description: string;
  assignee?: string;
  priority?: TaskPriority;
  dueDate?: number;
  idempotencyKey: string;
};

interface TaskProvider {
  createTask?(input: ExternalTaskCreateInput): Promise<ExternalTask>;
}
```

同时增加 `create` provider capability 和对应 IPC/客户端事件。飞书、TB、飞书项目只有在各自 provider 声明 `create` 且配置校验通过时才显示为可用交付渠道。直接发送飞书个人消息继续复用现有 `LarkMessageShareDialog`/消息分享链路。

本地交付记录至少包含：

```ts
type BackendDeveloperHandoffRecord = {
  handoffId: string;
  pageSpecId: string;
  pageSpecRevision: number;
  provider: "lark" | "tb" | "feishu-project" | "lark-message";
  recipient: string;
  idempotencyKey: string;
  status: "draft" | "sending" | "sent" | "failed";
  externalId?: string;
  messageId?: string;
};
```

任务重试先读取 `handoffId + pageSpecRevision + provider + recipient` 对应记录。已有 `externalId/messageId` 时不得重复发送；provider 创建成功后必须回填可追踪 ID。直接消息一期以格式化文本为最低保证，截图或 PageSpec 文件附件只在发送通道明确声明附件能力时启用。

交付内容包括：

- 需求背景和页面目标；
- 已验收 Demo 截图或预览信息；
- 页面类型与布局；
- 数据源、字段和显式关系；
- 查询、筛选、排序和分页要求；
- 需要实现的真实 CRUD 动作；
- 项目原生组件映射；
- 权限、异常和空状态；
- 验收标准；
- test 地址；
- `PageSpec` 的开发者附件或格式化摘要；
- 一期 Demo 中哪些操作只是模拟。

## 6. 聊天 Event Card

一期至少包含以下内置 Event Card：

1. `BackendDatasetConfigCard`：选择 Woo 数据集；
2. `BackendPageTypeCard`：选择 CRUD 或自定义页面；
3. `BackendCrudConfigCard`：完成最小 CRUD 配置；
4. `BackendPageSpecSummaryCard`：展示 PageSpec 摘要；
5. `BackendDemoPreviewCard`：打开、刷新、重置 Demo；
6. `BackendDeveloperHandoffCard`：选择交付渠道并发送。

结构化消息使用内部标签传递，但聊天渲染层必须识别并隐藏原始载荷。例如：

```xml
<techcc_page_spec request_id="...">
  {...}
</techcc_page_spec>
```

用户只看到摘要卡片，不能再出现整屏 JSON 或 XML 文本。

## 7. PageSpec

### 7.1 设计原则

`PageSpec` 是框架无关、版本化、可验证的数据结构：

- 只描述页面，不包含可执行代码；
- 只引用已确认的数据集和项目能力；
- 明确区分真实只读动作和本地模拟动作；
- 可以由一期 Demo Runtime 渲染，也可以由二期项目 Skill 转换为真实代码；
- 未知字段、未知组件和未知动作默认拒绝，而不是忽略。

### 7.2 顶层结构

```ts
type BackendPageSpec = {
  schemaVersion: 1;
  id: string;
  revision: number;
  title: string;
  description?: string;
  project: {
    backendProjectId: string;
    wooMetadataProjectId: string;
    runtimeId: string;
    runtimeProtocol: "techcc.backend-demo.v1";
  };
  pageType: "crud" | "custom";
  dataset: {
    datasetId: string;
    datasetSchemaVersion: 2;
    datasetUpdatedAt: string;
    datasetHash: string;
    primarySourceId: string;
    sources: DatasetSourceBinding[];
    relations: DatasetRelationBinding[];
  };
  queries: PreviewQuerySpec[];
  layout: PageLayoutSpec;
  components: PageComponentSpec[];
  actions: PageActionSpec[];
  safety: {
    dataAccess: "read-only";
    mutationMode: "local-only";
    maxRowsPerQuery: number;
  };
  handoffNotes?: string[];
  createdAt: string;
  updatedAt: string;
};
```

`PageSpec` 必须带一份不包含地址、令牌和业务数据行的结构绑定快照，否则远端 Runtime 无法把 `sourceId` 解析为数据库对象：

```ts
type DatasetSourceBinding = {
  id: string;
  alias: string;
  repositoryId: string;
  repositoryKey: string;
  folderId: string;
  folderKey: string;
  entityId: string;
  entityName: string;
  entityKind: "table" | "view" | "unknown";
  fields: Array<{
    key: string;
    label: string;
    dataType: string;
    visible: boolean;
    filterable: boolean;
    sortable: boolean;
    required: boolean;
  }>;
};

type DatasetRelationBinding = {
  id: string;
  fromSourceId: string;
  fromField: string;
  toSourceId: string;
  toField: string;
  joinType: "inner" | "left";
  provenance: "woo" | "user-confirmed" | "suggested";
};
```

该快照由已确认的本地数据集生成。Runtime 和查询后端仍必须把它当作不可信输入重新校验，不能因为它来自 Tech CC Hub 就跳过标识符和权限检查。

现有数据集允许 `entityKind: "unknown"` 以兼容 Woo 未分类实体，但被查询引用的 source 在生成 Demo 前必须解析为 `table` 或 `view`；无法解析时只进入开发交付说明，不能进入真实预览查询。

打开 Demo 前重新计算本地数据集 hash。若 `datasetId` 相同但 revision/hash 已变化，则阻止继续使用旧 PageSpec，展示字段和关系差异，并要求策划确认后生成下一版 PageSpec。

### 7.3 查询描述

`PageSpec` 不包含 SQL，只包含结构化查询：

```ts
type PreviewQuerySpec = {
  id: string;
  executionScope: {
    mode: "single-repository";
    repositoryId: string;
    dataSourceScope: "current-authenticated";
  };
  sourceIds: string[];
  relationIds: string[];
  select: Array<{
    sourceId: string;
    fieldKey: string;
    alias?: string;
  }>;
  filters: Array<{
    sourceId: string;
    fieldKey: string;
    operator: "eq" | "ne" | "contains" | "gt" | "gte" | "lt" | "lte" | "in" | "between";
    inputKey: string;
  }>;
  sort: Array<{
    sourceId: string;
    fieldKey: string;
    direction: "asc" | "desc";
  }>;
  pagination: {
    defaultPageSize: number;
    allowedPageSizes: number[];
  };
};
```

运行时和后端只能使用数据集中已确认的源、字段和关系。

查询响应使用稳定协议：

```ts
type PreviewQueryResult = {
  queryId: string;
  queryRevision: string;
  columns: Array<{
    sourceId: string;
    fieldKey: string;
    alias: string;
    dataType: string;
  }>;
  rows: Array<Record<string, string | number | boolean | null>>;
  page: number;
  pageSize: number;
  totalCount: number | null;
  hasMore: boolean;
  truncated: boolean;
};
```

日期统一返回 ISO 8601 字符串；超出 JavaScript 安全整数范围的 bigint 和需要保持精度的 decimal 返回字符串。普通单源/同源 JOIN 可在相同过滤条件下执行受超时限制的 `COUNT`；count 超时或当前引擎不支持可靠 count 时返回 `totalCount: null`，Runtime 使用 `hasMore` 模式，不伪造总数。任何一次数据查询最多返回 200 行。

### 7.4 动作描述

```ts
type PageActionSpec = {
  id: string;
  kind:
    | "query"
    | "reset"
    | "view"
    | "create"
    | "edit"
    | "delete"
    | "export";
  execution: "read-only" | "local-only";
  targetComponentId?: string;
};
```

一期映射规则：

- `query`、`reset`、`view`、受限 `export` 可以读取真实数据；
- `create`、`edit`、`delete` 必须是 `local-only`；
- 任何写动作标记为 `read-only` 都是协议校验错误；
- Runtime 不提供可以绕过此规则的通用网络请求能力。

## 8. 多表与多库

### 8.1 不猜关系

多表数据集必须使用 Woo 明确返回或用户明确确认的 `relations`。当前 Woo client 只有 repository/entity/detail 元数据接口，不能假设它已经提供关系 API；现有 UI 通过同名字段得到的候选只能标记为 `suggested`，用户明确确认后才能转为 `user-confirmed`。没有可执行关系时：

- 默认把数据源渲染为独立标签页、独立区块或主从选择器；
- Agent 可以询问策划希望如何组合展示；
- 不生成隐式 JOIN；
- 不通过同名字段猜测主外键。

一期真实查询只执行 `provenance: "woo" | "user-confirmed"` 的关系；`suggested` 永远不能进入查询端。

### 8.2 主表

每个 CRUD 页面必须有一个 `primarySourceId`。新增、编辑和删除的本地模拟状态只作用于主表；关联表默认只读，除非 PageSpec 明确为另一独立本地区域。

### 8.3 关系能力

Runtime Manifest 声明支持的关系范围：

```ts
type RelationCapabilities = {
  sameRepositoryJoin: boolean;
  crossRepositoryJoin: boolean;
  supportedJoinTypes: Array<"inner" | "left">;
};
```

当关系超出项目能力时：

- 不执行降级后的错误 JOIN；
- Event Card 明确指出未支持的关系；
- 允许改为独立区域展示；
- 在开发交付文档中保留真实联表要求。

### 8.4 Ligu 一期

Ligu 一期只支持同一 repository、同一当前登录数据源作用域内可解析的已确认关系。每条联表查询必须声明 `executionScope.mode: "single-repository"`。不同 repository、不同动态数据源、跨连接或跨引擎的数据源只能生成多个独立查询和独立数据区，并在交付文档中标记真实后端聚合需求。

Ligu 的实际数据源还受当前登录态中的 `gcuser` 影响。`gcuser` 不由 PageSpec 指定，查询后端必须从已认证请求上下文解析，防止策划通过 PageSpec 切换到未授权分片。

## 9. 项目接入协议

### 9.1 用户配置

每个 Woo 项目只保存一个用户可见配置：

```ts
type BackendProjectEndpoint = {
  backendProjectId: string;
  wooMetadataProjectId: string;
  testEndpoint: string;
};
```

测试接口地址属于项目配置，不属于数据集。Ligu 可以直接保存当前使用的 `https://.../api`，不要求用户再填写第二个前端地址。

这三个身份不能混用：

- `backendProjectId`：Tech CC Hub 中稳定的后台项目/适配器 ID，例如 `ligu-manage`；
- `wooMetadataProjectId`：Woo 元数据客户端读取 repository/entity/detail 时使用的项目 ID，也是数据集来源 ID；
- Ligu 登录 session：由 test origin 的 Cookie、localStorage 和后端权限决定，不写入项目配置或 PageSpec。

Woo 账号配置中的认证 client ID、`metadataProjectId` 和 Ligu 登录态可能不同。项目配置负责把 `wooMetadataProjectId` 映射到 `backendProjectId`，Manifest 只校验 `backendProjectId`，不拿 Ligu runtime ID 与 Woo 认证 client ID 做相等比较。

`BackendDatasetService.overview()` 后续从可持久化的 Backend Project Registry 返回多个映射，而不是继续硬编码一个 Ligu metadata 项目。Ligu 默认项通过兼容迁移进入 Registry；其他后台只有在 Woo 元数据会话和 test endpoint 均配置有效时才出现在选择器中。

### 9.2 Runtime Manifest

目标 test 后端在保存的接口地址下提供固定清单接口，例如：

```text
GET <testEndpoint>/techcc/backend-demo/manifest
```

示例：

```json
{
  "schemaVersion": 1,
  "protocolVersion": "techcc.backend-demo.v1",
  "backendProjectId": "ligu-manage",
  "displayName": "Ligu Manage",
  "runtimeId": "ligu-vue2-element",
  "demoUrl": "https://ligumanagetest.example.com/#/techcc-backend-demo",
  "queryPreviewPath": "/api/config/datasourceSql/queryPreview",
  "skill": {
    "path": "techcc/backend-demo/skill",
    "sha256": "..."
  },
  "capabilities": {
    "pageTypes": ["crud", "custom"],
    "components": ["search-form", "table", "pagination", "dialog-form", "tabs", "metric-card"],
    "sameRepositoryJoin": true,
    "crossRepositoryJoin": false,
    "supportedJoinTypes": ["inner", "left"]
  }
}
```

Tech CC Hub 验证：

- Manifest 请求地址由保存的 test 接口地址派生；
- Manifest 的 `backendProjectId` 与项目配置一致；
- 协议版本受支持；
- `demoUrl` 使用 HTTPS 或允许的本地开发协议，并且 origin 与 test 接口地址一致；
- `queryPreviewPath` 是同源精确路径，不能包含通配符；
- `skill.path` 是相对 test 接口地址的安全路径，不能跳出已配置 origin；
- Skill 大小、哈希和内容类型有效；
- 未声明的组件和能力不能进入 `PageSpec`。

Manifest 和 Skill 优先通过项目预览 surface 使用的 Electron session 拉取，使其与 test origin 的 Cookie 隔离规则一致。固定 Manifest 可以公开读取；如果返回未登录，Tech CC Hub 先在项目预览 surface 打开 Manifest 返回的同源登录入口，再使用同一 session 重试。

### 9.3 项目 Skill

项目 Skill 描述：

- 项目技术栈；
- 页面目录和开发规范；
- 原生组件映射；
- API 和权限约定；
- CRUD 页面惯例；
- 交付文档需要提醒开发的项目特有事项。

一期 Skill 用于：

- 约束 Agent 生成 `PageSpec`；
- 生成项目化开发方案；
- 将通用组件映射为 Ligu 组件名；
- 生成二期可复用的实现提示。

Skill 只能是声明式 Markdown，不包含可执行脚本。Manifest 和 Skill 来自同一个 test 地址，因此 Manifest 自带的 sha256 只能用于完整性检查，不能单独作为信任根。

项目首次接入由开发者或管理员通过现有 Skill Manager/插件安装链路固定可信来源和 hash，或验证组织公钥签名。Ligu 的首个 Skill 可以作为本仓库内置项目 Skill 随版本发布。远端 hash 与已信任记录不一致时只下载到隔离候选区并提示管理员评审，不能自动进入当前 Agent。

下载的项目 Skill 不是全局激活 Skill。它注册为 `backendProjectId + skillHash` 绑定的项目级贡献，只在当前数据集项目映射匹配时加入 Agent 上下文，防止 Ligu 规范污染其他后台项目。不得另建一套绕过现有安装记录、来源和审计的无信任缓存。

## 10. Demo Runtime 与 Host Bridge

### 10.1 为什么使用原生 Runtime

Tech CC Hub 无法长期准确复刻所有后台的：

- 框架版本；
- 主题变量；
- 组件行为；
- 表格密度；
- 表单校验；
- 路由与权限外壳；
- 响应式规则。

因此每个项目只需一次性预埋自己的 Demo Runtime。Ligu Runtime 直接使用项目中的 Vue 2、Element UI、`ElSearchForm`、`ElPaginationTable` 和现有布局样式。

普通 `ConfigurationTemplate` 会调用真实 `add`、`modify` 和 `remove` 接口，不能原样用于 Demo。Ligu 需要一个 Demo 专用适配层，复用视觉组件但替换请求和写动作。

### 10.2 加载方式

聊天中的 `BackendDemoPreviewCard` 只展示状态和打开按钮。点击后挂载独立的 `BackendDemoPreviewPane`，并打开 Manifest 返回且通过同源校验的地址：

```text
<runtimeManifest.demoUrl>
```

该面板复用 Browser Workbench 已有的隔离 session、preload、Cookie、边界同步和导航基础设施，但使用独立的 Demo surface 实例。普通 Browser Workbench 的 URL、历史和当前页面不能因为打开 Demo 被覆盖。右侧只能显示一个 surface 时，切换标签只 detach/attach 对应 view，不销毁另一方的会话状态。

一期不新建 iframe/webview 体系。现有 `BrowserView` 已被 Electron 弃用，因此新增协议不能依赖 `BrowserView` 专有 API；桥接服务只围绕 `webContents` 和最小 view adapter 编程。Demo surface 可以短期复用现有 view 实现，`WebContentsView` 迁移作为独立兼容性重构，不阻塞一期策划流程。

### 10.3 桥接 API

独立 Demo surface 使用专用 `backend-demo-preload`，通过 `contextBridge` 暴露窄接口。它可以复用现有 annotation bridge 的小型封装以支持标注，但不能加载主窗口 preload，也不能获得通用 `window.electron.invoke`：

```ts
type TechCcBackendDemoBridge = {
  bootstrap(input: {
    protocolVersion: "techcc.backend-demo.v1";
    backendProjectId: string;
    runtimeId: string;
  }): Promise<{
    sessionId: string;
    pageSpec: BackendPageSpec;
  }>;
  reportEvent(input: DemoRuntimeEvent): Promise<void>;
};
```

不暴露：

- 原始 `ipcRenderer`；
- 通用 `send` 或 `invoke`；
- 文件系统；
- shell；
- 任意网络代理；
- 任意代码执行；
- 原始 Woo Token；
- 通用 SQL。

Demo surface 不注册为普通 Browser Workbench 的 MCP 页面，Agent 不能对它调用通用 `browser_http_request`、`browser_eval`、`evaluate_script` 或 storage 写能力。普通 Browser Workbench 仍保留原能力，但不能用它持有的页面 ID 操作 Demo webContents。

### 10.4 授权校验

每次 Bridge 请求都检查：

- IPC sender 是否属于当前 Demo webContents；
- `webContents.id`、frame routing ID 是否绑定当前 Demo bridge session；
- sender frame URL 是否匹配项目允许的 test origin 和 Manifest 声明的 demo URL；
- 当前 Tech CC Hub 会话是否存在活动 Demo；
- `backendProjectId`、`runtimeId`、协议版本是否匹配；
- PageSpec 是否通过完整 schema 校验；
- payload 大小和事件频率是否在上限内。

Bridge session 由 `techCcSessionId + webContents.id + frame routing ID + origin + demoUrl + runtimeId` 共同标识。导航、跨 origin 跳转、关闭和销毁立即撤销；同 URL reload 后必须重新 handshake。目标页面即使能看到 `window.techCcBackendDemo`，也不能在未授权 URL 或未激活会话中获得 PageSpec。

Demo webContents 还需要独立网络策略：

- Demo 激活后只允许同源静态资源的 `GET/HEAD` 和 Manifest 声明的 `queryPreview` 请求；
- 拒绝 `PUT/PATCH/DELETE`；
- 拒绝除精确 `queryPreview` 路径之外的业务 `POST`；
- 登录在独立登录 surface 完成，成功后共享同一持久 partition，再重新打开 Demo；Demo 本身不放开任意登录或业务写请求；
- 网络拦截按 `webContents.id` 生效，不能因为共享 partition 影响普通 Browser Workbench；
- 拦截失败显示“演示模式禁止写请求”，不静默重试。

### 10.5 为什么不使用硬注入

不使用 `executeJavaScript` 把 Agent 生成的 DOM、模板或脚本写进项目页面。该方式会：

- 依赖不稳定 DOM；
- 绕过项目组件约束；
- 难以保证写操作不触发真实接口；
- 破坏 CSP 和安全审计；
- 在页面升级后静默失效。

允许的“注入”只有经过 schema 校验的结构化 `PageSpec`。

## 11. 数据读取

### 11.1 元数据

Woo 是唯一的数据集元数据来源。Tech CC Hub 通过现有 Woo 账号体系读取：

- 项目；
- repository/数据库；
- folder/schema；
- table/view；
- 字段；
- Woo 明确提供的关系；当前接口未提供关系时保持为空。

Woo 不被描述为业务行数据 API。

### 11.2 行数据

真实行数据通过目标项目的只读预览查询接口获取。Ligu 一期可以复用现有 datasource 选择、连接创建和结果转换基础设施，但不能复用 `SqlVo`、`executeSql` controller、敏感词正则或任何 raw SQL 入参模型。

建议增加结构化接口：

```text
POST /config/datasourceSql/queryPreview
```

输入只包含：

- schema/repository 标识；
- 已确认的源和字段；
- 已确认的关系；
- 受支持的筛选条件；
- 排序；
- 页码和页大小。

后端负责：

- 使用独立 `PreviewQueryRequest` DTO、权限点、查询构造器和 service；
- 校验标识符；
- 只生成单条 `SELECT`；
- 禁止多语句；
- 禁止子查询、存储过程和写关键字；
- 只允许已声明关系；
- 参数化所有用户值；
- 从当前已认证 Ligu 请求解析动态数据源/shard，不接受客户端指定 `gcuser`；
- 校验当前 Ligu 用户具有 Demo Preview 权限，以及对目标 repository/table/field 的读取权限；
- 使用只读数据库账号；暂时无法提供独立账号时至少调用 `Connection.setReadOnly(true)` 并开启只读事务；
- 设置 `Statement.setQueryTimeout` 和 `Statement.setMaxRows`；
- 限制最多 200 行；
- 限制查询超时；
- 把数据库错误映射为结构化错误，不返回 SQL、连接信息或完整异常；
- 记录审计但不记录敏感数据行。

当前基于关键字正则的 `executeSql` 只能作为历史能力参考，不足以承担严格只读边界。`queryPreview` 的请求和 service 不能把用户输入拼成 SQL 后再调用 `executeSql`；只能由白名单 query builder 产生 prepared statement 和参数。

### 11.3 登录态

Demo Runtime 使用项目 test 页面已有登录态和项目原生请求封装调用只读接口。Tech CC Hub 不复制 Woo Token 或 Ligu 用户密码。

未登录时在右侧预览区完成项目登录，成功后重新执行 Runtime handshake 和查询，不要求用户回到配置卡重复选择数据集。

Ligu 请求同时依赖 `token` Cookie 和 `gcuser` localStorage。普通 Cookie 同步不能替代完整登录态初始化，因此一期以“在共享持久化 project surface 中完成一次 Ligu 登录”为可靠路径；后续打开同 origin 的 Demo surface 复用同一 Electron partition 中的 Cookie 和 localStorage。

### 11.4 数据持久化

真实查询结果默认只保存在当前 Runtime 内存：

- 不写入 PageSpec；
- 不进入聊天消息；
- 不写入普通日志；
- 不进入开发交付文档；
- 页面关闭或刷新后丢弃。

## 12. 本地模拟写入

Ligu Demo Runtime 提供独立 `DemoStateStore`：

- 初始状态来自真实只读查询结果的内存副本；
- 新增生成带 `demo:` 前缀的临时主键；
- 编辑只更新内存副本；
- 删除只在内存中标记或移除；
- 所有写动作显示“模拟成功”而不是“保存成功”；
- 刷新、重新查询或点击重置时恢复真实只读数据；
- 不调用真实 `add`、`modify`、`remove`、导入或批量写接口。

Runtime 的网络层应为 Demo 路由设置写请求防护。对非查询请求直接拒绝并显示错误，避免项目组件误触真实接口。

## 13. Ligu 原生适配

Ligu test 包增加一个原生 Demo 页面，职责如下：

- 使用现有 Vue 2 和 Element UI；
- 复用表格、搜索、分页、弹窗、表单和主题；
- 接收并校验 `PageSpec`；
- 把通用组件描述映射为 Ligu 组件；
- 使用项目请求封装调用只读预览接口；
- 用 `DemoStateStore` 替代真实 CRUD 请求；
- 向 Tech CC Hub 报告 ready、rendered、query-error、interaction 和 reset 事件。

不直接复用会真实写接口的 `ConfigurationTemplate` 控制器逻辑。可以复用其组件配置计算和视觉组件，但请求适配器和 CRUD 动作必须由 Demo 页面拥有。

Ligu Runtime 的复用白名单为：

- Element UI 纯展示组件、主题和布局样式；
- 不自行发请求的表格渲染层，例如向其直接传入 `rows` 的 functional table；
- 搜索表单的纯字段渲染和本地校验；
- 白名单 formatter，例如日期、枚举、布尔、金额和文本截断；
- 由 DemoStateStore 实现的弹窗、选择和本地写按钮。

明确禁止复用或启用：

- `ConfigurationTemplate` 的 `request()`、`add`、`modify`、`remove`；
- `ElPaginationTable.search()` 等自动网络请求路径，除非替换为 Demo 专用 data adapter；
- `importData`、`exportTask`、批量写入和模板导入；
- 项目 `extraButtons` 和任何未在 Manifest 声明的动作；
- `new Function`、动态 expression、函数型 renderer 或 Agent 提供的 formatter；
- 调用真实接口的权限按钮。

一期 `export` 只允许导出 Runtime 当前内存中的已加载行，不调用现有后台 `exportTask`。

## 14. 本地存储

Tech CC Hub 本地保存：

- 项目 test 接口地址；
- Runtime Manifest 缓存和版本；
- 项目 Skill 缓存和哈希；
- 数据集结构；
- PageSpec 草稿和 revision；
- 策划确认状态；
- 模拟操作配置；
- 开发交付草稿和发送结果引用。

不保存：

- 真实业务数据行；
- Woo Token 明文；
- Ligu 密码；
- 数据库凭证；
- 任意 SQL 执行结果；
- 测试服务器上的 PageSpec 副本。

本地记录应按 Tech CC Hub 会话和 Woo 项目隔离。删除会话或页面草稿时只删除 Tech CC Hub 拥有的本地记录。

## 15. 错误处理

### Runtime 未预埋

显示“当前 test 包未接入 Demo Runtime”，提供：

- 复制项目接入清单；
- 生成开发任务；
- 重新检测。

不回退到硬注入。

### 协议或 Skill 不匹配

保留数据集和 PageSpec 草稿，显示需要更新的项目 Runtime/Skill 版本。不能把未知字段直接传给旧 Runtime。

### 登录失效

在预览区提示重新登录，登录后原地重试，不清空聊天配置。

### 查询失败

保留页面结构和模拟能力，错误区展示可读原因与“重试读取”。不把后端堆栈显示给策划。

### 不支持的多表关系

明确标记关系和原因，允许切换为独立区域，不自动改用错误 JOIN。

### Skill 拉取失败

优先使用同项目已验证缓存；无缓存时使用最小通用能力，只生成通用 PageSpec，并在交付文档标记缺少项目映射。

### 发送失败

保留交付草稿、目标和附件，支持重试或切换渠道，避免重复创建任务。

## 16. 安全边界

- test origin 必须来自项目配置和同源 Manifest，并经过规范化；
- 生产地址不能被 test 接口地址配置自动覆盖；
- Bridge 使用 `contextIsolation: true`、`nodeIntegration: false` 和 sandbox；
- 只暴露按方法封装的 `contextBridge` API；
- IPC 处理器验证 sender、URL、会话、项目和协议；
- PageSpec 使用严格 schema，拒绝未知字段；
- Runtime 只接受声明式组件和动作；
- 查询接口只接受结构化读取请求；
- 写动作由本地状态机执行；
- 真实数据行不进入持久化和任务文档；
- 外部发送必须经过用户确认；
- 所有项目 Skill 更新按哈希识别；
- 不使用 `executeJavaScript` 执行 Agent 产物；
- 不把完整 PageSpec 放到 URL。

## 17. 分期

### 一期

一期包含两个顺序阶段：

1. **项目接入阶段：** 开发人员修改 Ligu 前后端，预埋 Runtime Manifest、项目 Skill、Demo Runtime 和结构化只读查询端点，并发布 test 包；
2. **策划使用阶段：** 策划只消费已发布能力，Tech CC Hub 不再修改 Ligu 源码、创建分支或部署。

一期功能范围：

1. Tech CC Hub 聊天 Event Card 流程；
2. PageSpec schema、解析、摘要和本地存储；
3. 项目 test 地址配置；
4. Runtime Manifest 和项目 Skill 拉取；
5. Host Bridge；
6. Ligu Demo Runtime；
7. Ligu 结构化只读预览查询；
8. 本地模拟 CRUD；
9. 统一开发交付 Event Card；
10. 飞书、TB 和飞书项目任务发送。

### 二期

1. 为项目配置 Git 仓库和分支策略；
2. 根据项目 Skill 将 PageSpec 转为源码改动；
3. 创建分支、提交和 PR；
4. 运行项目测试和构建；
5. 把本地 Demo 验收记录转换为自动化测试；
6. 在交付卡中展示代码差异和部署状态。

## 18. 实现边界

### Tech CC Hub

- Event Card 和流程状态机；
- `PageSpec` 及 Runtime Manifest schema；
- 项目 test 地址与 Skill 缓存；
- 本地草稿存储；
- Demo 会话与 Host Bridge；
- 右侧预览生命周期；
- 开发交付文档生成与发送。

### Ligu 后端

- 结构化只读预览查询；
- 字段、关系、分页和行数校验；
- 复用现有数据源执行基础设施；
- 不提供 Demo 写接口。

### Ligu 前端

- test 包预埋 Demo 路由；
- 原生 Runtime 和组件映射；
- 真实只读查询；
- 本地模拟 CRUD；
- 演示模式标识和错误状态。

### Woo

- 继续提供项目、数据源、实体和字段元数据；未来若提供关系，必须标记明确来源；
- 不负责保存 PageSpec；
- 不负责行数据查询；
- 不负责 Demo 写入。

## 19. 验证策略

### 单元测试

- 数据集、PageSpec、Runtime Manifest 和 Bridge 输入 schema；
- 写动作不能声明为真实执行；
- 未知组件、字段、关系和动作被拒绝；
- 多表无关系时不生成 JOIN；
- `suggested` 关系和跨 repository 查询被拒绝；
- dataset hash 变化后旧 PageSpec 被阻止并要求重新确认；
- 项目 test 接口地址规范化、Manifest 同源校验与生产地址隔离；
- Skill 信任记录、hash、候选更新和项目级激活行为；
- Bridge sender、URL、项目和会话校验；
- 普通 Browser Workbench 与 Demo preview surface 的 URL 和会话互不覆盖；
- Demo surface 不能被普通 browser MCP 的 HTTP、eval 和 storage 写工具操作；
- Demo 网络策略拒绝非 queryPreview 的业务 POST 以及所有 PUT/PATCH/DELETE；
- 本地模拟新增、编辑、删除和重置；
- 交付文档不包含真实数据行；
- 原始 `<techcc_page_spec>` 不在聊天中显示；
- 未声明 `create` capability 的 Task Provider 不出现在交付渠道中；
- 外部任务创建使用幂等键，重试不会重复创建任务。

### Ligu 后端测试

- 结构化查询只生成 `SELECT`；
- 所有筛选值参数化；
- 非法 schema/table/field 被拒绝；
- 客户端指定 `gcuser` 或跨当前数据源 scope 的请求被拒绝；
- 没有 Preview 权限的 Ligu 用户被拒绝；
- 未声明关系被拒绝；
- 多语句和写语句无法进入执行器；
- 最大行数和超时生效；
- read-only connection/transaction 标记生效；
- bigint、decimal、日期和 `totalCount: null` 按协议序列化；
- 同库关系按声明生成；
- 不支持的跨库关系返回结构化错误。

### 集成测试

- 从 Woo 选择单表并生成 CRUD PageSpec；
- 从 Woo 选择多表和显式关系；
- Tech CC Hub 拉取 Ligu Runtime Manifest 和 Skill；
- 下载的 Ligu Skill 只在 Ligu 数据集会话生效；
- 未经管理员固定或签名验证的新 Skill 不进入 Agent 上下文；
- Runtime handshake 返回正确 PageSpec；
- 登录失效后重新登录并继续；
- 查询真实只读数据；
- 新增、编辑、删除只改变 DemoStateStore；
- `importData`、`exportTask`、extra buttons 和动态 function renderer 不可用；
- 刷新后模拟状态消失；
- Runtime 导航离开允许路径后 Bridge 失效；
- 项目 Skill 更新不会静默改变当前草稿；
- 打开 Demo 不覆盖用户普通 Browser Workbench 的页面和历史；
- 飞书/TB/飞书项目 provider 创建任务后返回可追踪的 externalId。

### 端到端测试

1. 策划在聊天选择 Ligu 数据集；
2. 选择标准 CRUD；
3. 完成最小配置；
4. 打开 Ligu test Demo；
5. 查询、筛选、排序和分页读取真实数据；
6. 模拟新增、编辑和删除；
7. 确认数据库没有写入；
8. 通过聊天调整字段和布局；
9. 确认最终 Demo；
10. 创建飞书或 TB 开发任务；
11. 验证任务内容、截图、数据关系和验收标准完整。

## 20. 验收标准

- 策划全程不需要源码、Git、数据库账号或 Woo Token。
- 数据集卡可以选择一个或多个数据源，并保留显式关系。
- 数据集不保存 test 地址。
- 每个项目只需要配置一个 test 接口地址。
- 页面类型通过聊天 Event Card 选择。
- CRUD 配置保持最少字段。
- 聊天中不显示原始 PageSpec JSON/XML。
- Ligu Demo 使用项目原生 Vue 2、Element UI 和现有组件样式。
- 真实查询可用，且后端无法执行 Demo 写入。
- 新增、编辑、删除只在本地内存生效。
- 多表无关系时不会自动 JOIN。
- 跨 repository、跨连接或跨当前 `gcuser` 数据源作用域时只生成独立查询区域。
- PageSpec 只保存在 Tech CC Hub 本地。
- Demo Runtime 未接入时不会回退到不安全硬注入。
- Demo surface 不能被普通 browser MCP 或任意页面 JavaScript 用来执行真实写请求。
- 项目 Skill 未经可信安装记录或签名验证不会进入 Agent 上下文。
- 策划确认后可以生成并发送飞书、TB 或飞书项目开发任务。
- 外部任务 provider 必须声明创建能力并返回可追踪 ID，重试不会重复创建。
- 一期产物可以被二期 Git 代码生成直接复用。

## 21. 建议实现顺序

1. 独立迁移 Browser Workbench 到 `WebContentsView`，完成现有能力回归；
2. 锁定 PageSpec、Runtime Manifest 和 Bridge 协议测试；
3. 实现 Tech CC Hub 页面类型、CRUD 配置和 PageSpec 摘要 Event Card；
4. 实现项目 test 地址、Manifest/Skill 拉取和本地存储；
5. 实现 Host Bridge 与独立 Demo surface；
6. 实现 Ligu 结构化只读查询接口；
7. 实现 Ligu 原生 Demo Runtime 和本地 CRUD 状态机；
8. 打通聊天调整、刷新和重置；
9. 实现统一“交付开发”Event Card；
10. 完成 Ligu 端到端验收；
11. 再扩展第二个不同技术栈项目验证可拔插协议。
