---
doc_id: "DOC-ARCH-AI-BACKOFFICE-AUTOMATION-JNEL"
title: "AI 后台自动化与 JNEL 执行引擎集成技术方案"
doc_type: "architecture"
layer: "L1"
status: "proposal"
version: "1.0.0"
last_updated: "2026-08-06"
owners:
  - "tech-cc-hub Core"
audience:
  - "architecture"
  - "backend"
  - "electron"
  - "product"
  - "qa"
source_of_truth: false
tags:
  - "tech-cc-hub"
  - "backoffice-automation"
  - "jnel"
  - "browser-workbench"
  - "mcp"
---

# AI 后台自动化与 JNEL 执行引擎集成技术方案

> 本文定义将 JNEL（JSON Node Execution Language）Method 执行引擎接入 tech-cc-hub 的目标架构。
> 目标是让 Agent 以受控、可审计的方式完成内部后台查询、写入与页面验真，而非让模型直接拼接 SQL 或无约束地模拟点击。
>
> 本文是功能架构提案。全局模块边界以《[tech-cc-hub 全局目标架构](./tech-cc-hub-global-architecture.md)》为准；当前已交付的 Electron、Runner 与 Browser Workbench 实现事实以《[当前代码技术架构全景与演进路线](./17-当前代码技术架构全景与演进路线.md)》为准。

## 1. 结论与决策

**决策：采用“已发布 Method 优先、浏览器工作台补位并验真”的双执行面架构。**

- JNEL Method 是业务操作的声明式执行内核：负责受控数据源访问、参数绑定、流程编排与领域返回值。
- tech-cc-hub 是 Agent 编排、身份权限、人工确认、审计和结果交付的控制面。
- Browser Workbench 只承担无法 API 化的遗留后台操作、登录态复用与最终页面验真；不得作为默认数据查询或批量写入通道。
- 模型可生成**候选配置**或选择已发布 Method，但任何实际执行只允许引用已校验、已发布、已授权的 Method 版本。

这样能够同时保留 JNEL 对结构化操作、参数化 SQL 与流程复用的优势，以及 tech-cc-hub 对多系统入口、浏览器登录态与 Agent 可观测性的优势。

## 2. 背景、目标与非目标

### 2.1 建设背景

需求人的日常任务分散于内部管理后台、数据库查询页面、业务配置系统和飞书协作环境。现有人工操作存在以下问题：

1. 同一业务问题需要在多个后台重复查询、筛选和比对。
2. 高价值但低频的操作缺乏标准化入口，依赖熟悉系统的人手工处理。
3. 仅依赖浏览器自动化会受到页面变动、登录态和异步加载影响，且难以审计真实数据影响。
4. 让模型直接生成 SQL 或直接调用写接口会扩大越权、误写和数据泄露风险。

黄泽鸿提供的 `bkqp3d-manage` `dev-custom-method` 演示分支已经具备 JNEL SQL 节点、Method 编译、参数绑定、组合 Method、事务包装和方法观察器等基础，适合作为受控执行层的候选实现。

### 2.2 目标

1. 让 Agent 能从自然语言任务映射到已发布的后台业务能力。
2. 为查询、写入和复合流程提供统一的权限、确认、审计和证据模型。
3. 优先走稳定的结构化 Method；对遗留系统保留浏览器自动化补位能力。
4. 让执行结果可由后端返回值和页面状态双重验证。
5. 支持配置由 AI 辅助生成，但禁止未发布配置直接进入生产执行面。

### 2.3 非目标

- 不在本阶段让 Agent 任意生成并执行原始 SQL、脚本或浏览器选择器。
- 不将 JNEL 源码直接嵌入 Electron 主进程；JNEL 仍以独立后端服务或既有后台模块运行。
- 不替代现有业务系统的身份、数据权限、审批和审计能力。
- 不承诺第一阶段覆盖所有后台页面或实现全自动写入。
- 不把浏览器 Cookie、数据库密码、服务 Token 暴露给模型、Renderer 或插件。

## 3. 设计原则

1. **已发布能力优先**：实际执行只能调用稳定 ID 与版本确定的 Method / API。
2. **接口优先、浏览器兜底**：数据读写优先走服务端执行面；浏览器用于无接口系统和结果验证。
3. **默认只读、写入显式升级**：按操作风险分级控制自动执行、预览和人工确认。
4. **最小数据与最小权限**：按用户、项目、业务域、数据源、表字段和操作类型交集授权。
5. **声明与执行分离**：生成、校验、试运行、发布、执行为独立状态，不允许跳过发布直接执行。
6. **证据优先**：每次任务都输出可追踪的输入摘要、执行计划、影响结果、页面验证和审计 ID。
7. **失败可解释、恢复可控**：失败应返回明确阶段、脱敏错误、重试建议和人工接管入口；不得静默重复高风险操作。

## 4. 总体架构

```mermaid
flowchart LR
    user["需求人"] --> hub["tech-cc-hub\nAgent 与执行控制面"]
    hub --> policy["意图解析与策略决策\n能力发现 / 权限 / 风险分级"]
    policy --> gateway["后台自动化网关\n执行计划 / 确认 / 审计"]

    gateway --> method["JNEL Method 服务\n参数绑定 / SQL 编译 / 组合流程"]
    method --> systems["业务数据源与内部服务\n数据库 / 领域 API"]

    gateway --> browser["Browser Workbench\n登录态 / 遗留后台 / 页面验真"]
    browser --> pages["内部管理后台"]

    gateway --> evidence["证据与审计\n执行事件 / 产物 / 追踪 ID"]
    evidence --> hub
```

### 4.1 职责划分

| 组件 | 主要职责 | 禁止承担的职责 |
| --- | --- | --- |
| Agent / Runner | 解析用户目标、选择能力、组织执行计划、呈现结果 | 持有数据源凭据、直接拼接 SQL、绕过确认 |
| 后台自动化网关 | 鉴权、策略、版本解析、执行编排、审计与错误归一化 | 直接暴露数据库连接给客户端 |
| JNEL Method 服务 | 参数解析、SQL 编译、Method 编排、事务和领域操作 | 自行决定用户是否有权执行 |
| Browser Workbench | 浏览器实例、登录态隔离、页面读取、动作执行、页面验真 | 批量数据写入的主通道 |
| 业务系统 | 业务事实、数据权限、领域规则和最终写入 | 依赖 Agent 内部状态 |
| 审计与证据仓库 | 保存脱敏执行记录、产物指针、验证结果和关联 ID | 保存明文凭据或不必要的业务全量数据 |

### 4.2 集成边界

JNEL 服务以 HTTP 或受控 MCP Capability 形式由网关调用。无论采用何种 transport，Agent 看到的都是**业务化工具**，例如：

- `backoffice_method_describe`
- `backoffice_method_plan`
- `backoffice_method_execute`
- `backoffice_execution_get`
- `browser_workbench_verify`

不得把通用 `SQLJNELCompiler`、任意 JDBC 数据源名称、原始 SQL 节点或数据库连接参数暴露为 Agent 工具参数。

## 5. 核心对象与生命周期

### 5.1 对象模型

| 对象 | 含义 | 关键字段 |
| --- | --- | --- |
| Capability | 对 Agent 可发现的业务能力 | `capabilityId`、`methodId`、风险等级、适用范围 |
| Method | 可被运行时调用的 JNEL 单元 | `methodId`、版本、输入/输出 Schema、权限策略 |
| API Binding | 对外 API 与 Method 的映射 | 路由、Method 版本、调用策略、状态 |
| Execution Plan | 单次任务的不可变执行计划 | 解析目标、步骤、确认要求、预估影响、证据要求 |
| Execution | 一次实际运行 | `executionId`、状态、操作者、时间、结果摘要 |
| Evidence Package | 可审计结果包 | Method 返回摘要、浏览器页面指纹、截图/录制指针、审计事件 |

### 5.2 配置发布状态机

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Validated: Schema + 策略校验
    Validated --> Staged: 测试数据源试运行
    Staged --> Published: 审批并发布
    Published --> Deprecated: 替代版本发布
    Deprecated --> Retired: 下线
    Draft --> Rejected
    Validated --> Rejected
    Staged --> Rejected
```

- `Draft` 可由人或 AI 创建，但不进入生产执行面。
- `Validated` 必须通过 JSON Schema、引用解析、数据源与字段白名单、参数 Schema 校验。
- `Staged` 必须在隔离或只读测试环境完成最小试运行并保存结果。
- `Published` 才能被 Capability Catalog 发现和实际执行。
- 发布版本不可原地修改；修订必须产生新版本并保留版本关联。

## 6. 执行链路设计

### 6.1 只读查询链路（P0）

1. 用户描述查询目标，例如“查询某玩家近七日充值与封禁记录”。
2. Agent 根据已授权 Capability Catalog 选择 Method，不接触原始 SQL。
3. 网关基于用户身份、项目、环境和字段策略校验访问范围。
4. 网关生成 `Execution Plan`，记录 Method 版本、参数摘要、风险为 `read`。
5. JNEL `query_sql_method` 对参数进行绑定，编译为参数化 SQL 并执行。
6. 网关将结果按输出 Schema 过滤、脱敏和分页后返回给 Agent。
7. 如用户要求或策略指定页面验证，Browser Workbench 打开对应后台页面，等待内容稳定并提取页面语义指纹。
8. 生成包含查询摘要、证据与审计 ID 的结果包。

只读查询可在满足数据范围和行数上限时自动执行；超过阈值时改为缩小条件或请求确认。

### 6.2 受控写入链路（P1）

1. Agent 先调用 `backoffice_method_plan`，获取预期影响范围、幂等要求、前置条件和是否支持回滚。
2. 网关使用请求参数和当前状态执行预检查；不满足条件时拒绝执行。
3. 对 `write`、`sensitive-write` 级别任务向用户展示清晰预览：对象、前后变化摘要、预计影响数、环境和 Method 版本。
4. 用户确认后，网关生成不可重放的确认令牌和 `idempotencyKey`。
5. JNEL 执行已发布的 `update_sql_method` 或 `composite_method`；组合流程由事务包装器控制原子性。
6. Method Observer 记录开始、步骤、异常和结束事件；日志中的敏感参数必须脱敏。
7. 网关回读关键业务状态，必要时启动 Browser Workbench 页面验证。
8. 返回影响行数、业务返回值、验证结果、可用回滚信息和审计 ID。

确认令牌必须绑定执行计划哈希、操作者、Method 版本与有效期，不能被另一份计划复用。

### 6.3 浏览器遗留系统链路（P2）

1. 网关确认不存在等价的已发布 Method，或策略明确要求页面验证。
2. Browser Workbench 从受隔离的浏览器 Profile 中取得目标系统登录态；不向模型传递 Cookie。
3. Agent 只能调用经能力定义约束的导航、读取、等待和动作工具。
4. 动作前后读取页面语义、网络/控制台错误和截图产物，形成页面证据。
5. 若页面状态无法稳定、选择器语义不匹配或系统提示二次确认，任务进入人工接管而非盲目重试。

浏览器动作以小步、可观测、可中断为原则。对批量操作必须优先改造成 Method，不以循环点击替代服务端能力。

## 7. 安全、权限与治理

### 7.1 风险等级与默认策略

| 等级 | 示例 | 默认策略 |
| --- | --- | --- |
| `read` | 查询用户信息、配置、日志 | 命中权限与范围阈值后可自动执行 |
| `sensitive-read` | 导出个人信息、跨项目查询 | 明确确认，结果脱敏与限量 |
| `write` | 修改单条配置、提交受控状态变更 | 预览 + 用户确认 + 幂等键 |
| `sensitive-write` | 批量更新、权限变更、资金/账号相关操作 | 双重确认或审批，强制页面/回读验证 |
| `prohibited` | 删除核心数据、绕过权限、执行任意 SQL | 永不由 Agent 执行 |

### 7.2 策略校验层次

一次调用必须同时通过以下校验：

1. **身份校验**：当前用户与会话身份有效。
2. **能力校验**：用户所属项目和角色可发现并调用该 Capability。
3. **Method 校验**：引用版本为 `Published`，且输入符合 Schema。
4. **数据范围校验**：数据源、表、字段、租户、环境与行数限制满足策略。
5. **风险校验**：按风险等级获得确认、审批或拒绝。
6. **执行校验**：幂等键、前置状态、并发锁、事务边界和限流有效。

任何一层失败都应产生明确拒绝码和脱敏原因，不能退化为任意 SQL 或浏览器绕过。

### 7.3 凭据与敏感数据

- 数据库凭据、后台 Cookie、服务 Token 仅保留于业务服务、Electron Main 或操作系统受保护存储。
- Renderer、插件 UI、Agent Prompt、执行事件和普通日志只接触脱敏状态与引用 ID。
- 审计记录保存参数摘要、策略命中、影响统计和证据指针；不保存默认可见的全量个人数据。
- 查询结果与附件按数据分级设置保留期限、下载权限和删除流程。

## 8. 与 tech-cc-hub 的集成

### 8.1 当前能力复用

| 现有能力 | 集成方式 |
| --- | --- |
| Agent Runner | 通过受控 MCP 或内建工具将 Capability Catalog 与执行网关接入会话运行时。 |
| 工具权限与确认 | 写操作、敏感查询与浏览器动作进入现有确认链路，并在网关再做强制校验。 |
| Browser Workbench | 复用 BrowserView、多实例、渲染内容读取、内容等待、截图和录制产物。 |
| 会话与事件存储 | 将 `Execution Plan`、运行状态、审计 ID 和证据链接投影为会话事件。 |
| Plugin Platform | 将后台自动化作为内置或部门插件交付；插件不得绕开主进程能力代理。 |
| MCP Plane | 对外部业务系统的接入统一注册为 Capability；内部 Adapter 不直接暴露给 Agent。 |

### 8.2 事件模型

建议新增以下与既有会话事件兼容的领域事件：

```text
backoffice.execution.planned
backoffice.execution.confirmation_required
backoffice.execution.started
backoffice.execution.step_completed
backoffice.execution.verification_completed
backoffice.execution.succeeded
backoffice.execution.failed
backoffice.execution.cancelled
```

每个事件至少携带 `executionId`、`sessionId`、`capabilityId`、`methodVersion`、状态、时间戳和脱敏摘要。产物使用引用而非内嵌大对象，避免会话数据库和 UI 状态承载业务敏感原文。

## 9. 分阶段落地计划

### Phase 0：契约与只读 PoC

- 定义 Method Catalog、输入输出 Schema、风险等级和执行结果契约。
- 接入 3 至 5 个高频只读 Method，覆盖用户、订单、配置或日志查询。
- 打通 Agent → 网关 → JNEL → 审计的最小闭环。
- 为一类查询增加 Browser Workbench 页面验真。

**退出门槛**：已发布 Method 可被发现并执行；所有调用具有审计 ID；越权和未发布 Method 被拒绝；至少一个查询完成接口结果与页面结果比对。

### Phase 1：受控写入与组合流程

- 接入单条配置变更等可回读、低影响写操作。
- 实现执行计划预览、确认令牌、幂等键、影响范围回读和事务策略。
- 接入 JNEL `composite_method`、步骤事件和 Method Observer。

**退出门槛**：写操作无确认不可执行；重复提交不产生重复副作用；失败可定位到步骤；关键状态有接口或页面回读。

### Phase 2：浏览器补位与模板化

- 将遗留后台动作建模为受控浏览器能力模板。
- 接入登录态隔离、页面语义等待、失败诊断、截图/录制证据和人工接管。
- 对常见任务提供“查询—判断—写入—验真”的复合模板。

**退出门槛**：浏览器失败可解释且不无限重试；所有页面动作产出证据；高风险批量场景不采用浏览器循环执行。

### Phase 3：生成、发布与运营治理

- 引入 AI 辅助生成 Draft Method / API Binding，强制经过校验、试运行和审批。
- 建立版本差异、灰度发布、弃用和回滚流程。
- 建立质量看板：成功率、确认率、人工接管率、页面验真率、拦截率与平均完成时长。

**退出门槛**：AI 生成内容无法越过发布流程；版本回滚可用；核心运营指标可按业务域和 Capability 追踪。

## 10. 验收指标

| 指标 | P0 目标 | P1/P2 目标 |
| --- | --- | --- |
| 已发布 Method 的可审计覆盖率 | 100% | 100% |
| 未发布或越权 Method 拦截率 | 100% | 100% |
| 高风险写入的确认覆盖率 | 不适用 | 100% |
| 查询端到端成功率 | ≥ 95% | ≥ 97% |
| 需要页面验真的任务证据覆盖率 | ≥ 90% | ≥ 98% |
| 高风险失败后的重复副作用 | 0 | 0 |
| 浏览器失败的可诊断事件覆盖率 | ≥ 90% | ≥ 95% |

## 11. 风险与待决事项

| 风险 / 待决事项 | 影响 | 应对策略 |
| --- | --- | --- |
| JNEL Method 与现有业务权限模型脱节 | 越权执行 | 网关与原系统双重鉴权；Method 不自行放宽权限 |
| 表名/字段名等结构性节点可被 AI 任意构造 | 绕过参数化 SQL 的保护范围 | 仅执行已发布 AST/Method；数据源、节点与字段白名单校验 |
| 浏览器页面频繁变化 | 自动化不稳定 | 接口优先；浏览器模板语义化、页面指纹、人工接管 |
| 写操作缺少业务幂等语义 | 重复副作用 | `idempotencyKey` + 原系统幂等约束 + 状态回读 |
| 证据包含敏感信息 | 数据泄露 | 分级脱敏、最小保留、访问控制和引用化存储 |
| 演示项目未拆出独立 JAR | 跨项目复用成本高 | 在 PoC 阶段明确独立模块边界、版本和服务封装方式 |
| AI 生成配置质量不稳定 | 错误发布 | Draft 隔离、Schema 校验、测试环境试运行、人工审批 |

## 12. 下一步

1. 与 JNEL 维护方确认独立服务或依赖包的发布边界、版本策略和鉴权接入方式。
2. 选定首批 3 至 5 个只读业务场景，建立 Capability 与 Method Contract。
3. 在 tech-cc-hub 中实现最小的执行网关适配器与会话事件投影，不直接开放原始 SQL 工具。
4. 选择一个已有后台页面完成“Method 查询结果 + Browser Workbench 页面验真”PoC。
5. 经 PoC 验收后，再进入写入、组合流程与 AI 辅助配置生成阶段。
