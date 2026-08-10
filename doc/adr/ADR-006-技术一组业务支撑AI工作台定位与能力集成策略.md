---
doc_id: "ADR-006"
title: "ADR-006-技术一组业务支撑AI工作台定位与能力集成策略"
doc_type: "decision"
layer: "adr"
status: "accepted"
version: "1.0.0"
last_updated: "2026-08-06"
owners:
  - "技术一组"
audience:
  - "需求人"
  - "策划（首批）"
  - "技术一组"
  - "内部能力接入方"
source_of_truth: true
supersedes: []
superseded_by: null
tags:
  - "tech-cc-hub"
  - "tech-group"
  - "business-support"
  - "integration"
  - "governance"
---

# ADR-006-技术一组业务支撑AI工作台定位与能力集成策略

- Status: Accepted
- Date: 2026-08-06
- Owners: 技术一组

## Context

tech-cc-hub 已具备 Agent、桌面工作台、任务、插件、MCP、Woo 元数据和后台数据集配置等
技术能力，但这些能力当前更多以研发工作台的形式出现。技术一组需要基于中台部门提供的
能力，打通所有可接入内部系统，为需求人提供稳定的日常业务支撑；策划是首批重点用户。
同时，本部门特有系统需要在统一集成模型上得到特化处理。

若继续以开发者工具为产品定位，需求人会被模型、工具、数据库和配置细节阻挡；若另起一套
后台，则会复制数据、权限和流程事实，形成难以治理的平行系统。

## Decision

1. 产品主定位调整为面向需求人的支撑型 AI 工作台，策划是首批重点用户；不要求需求人理解开发、MCP、模型或底层后台。
2. 以中台部门通用能力为优先底座，并通过 MCP Capability Gateway、Capability Adapter 接入所有可接入内部系统；原系统继续拥有数据、业务规则、权限和审计事实。
3. 本部门特有系统以 Specialization Pack 提供专属规则、流程、提示和页面模板，复用统一权限与审计模型。
4. 工作台负责业务项目、Work Item、Capability Catalog、项目级配置、自动化资产和业务证据链。
5. 后台个性化配置按三级开放：L1 生成 CRUD Requirement Pack 并流转开发；L2 在已批准模板中配置页面；L3 在 Sandbox 中实时预览、测试和提交发布申请。
6. DIY 后台功能采用“模板 + 契约 + 审批 + 版本回滚”机制，只能组合已批准的能力与数据范围。
7. 所有跨系统写入、批量操作、权限扩大和不可逆动作均需明确授权，必要时人工确认或审批；Sandbox 不得绕过生产发布策略。

## Consequences

### 好处

- 需求人有统一、业务化的入口，能通过 Agent/MCP 使用中台能力、内部系统和部门特化功能而非在多个系统间切换。
- 技术一组按统一能力契约接入系统，可明确 Owner、权限、风险、观测和故障处理。
- 策划可先把 CRUD 需求沉淀为完整开发输入，再逐步获得模板配置和 Sandbox 实时预览能力。
- DIY 产物受模板、版本和审计约束，避免“AI 生成一段后台代码后无人维护”。
- 现有 Electron、Agent、MCP、Woo 与后台数据集能力都可保留并下沉为实现基础。
- 产品以内部系统连接和部门特化处理补充 Codex，不重复建设 Codex 的通用 Agent 与研发能力。

### 代价与约束

- 每项接入都必须补齐权限映射、错误模型、审计和回滚，前期交付速度会低于直接调用后台。
- 业务项目与各外部系统的标识需要显式映射，不能假定组织或项目模型天然一致。
- 高风险操作不会完全自动化；人工确认和审批是产品能力的一部分。
- Sandbox、Diff、测试、审批和回滚未完备前，不开放实时修改生产后台。

## Alternatives

- 保持研发 Agent 工作台定位：拒绝。无法服务需求人，也不能清晰承接跨内部系统的业务支撑能力。
- 将产品定位为 Codex 替代品：拒绝。会偏离内部系统连接、MCP 能力和部门特化处理的核心价值。
- 重新建设统一业务后台：拒绝。会复制领域规则、数据与权限事实，范围不可控。
- 允许 AI 自由生成并执行后台代码：拒绝。权限、审计、可维护性和回滚均不可接受。

## Follow-up

1. 以[tech-cc-hub 全局目标架构](../10-architecture/tech-cc-hub-global-architecture.md)作为目标设计。
2. 为首批 Woo / 后台数据集能力定义 Capability 契约、权限模型和验收用例。
3. 建立业务项目、Work Item、Capability、CRUD Requirement Pack、Personalization Asset 和 Evidence 的最小数据与事件契约。
4. 为 CRUD Requirement Pack、Personalization Asset、Sandbox 草稿、Diff、发布与回滚建立专门 Spec 和验收用例。
5. 后续涉及写入权限、数据保留、跨系统接口或自动化发布的选择，必须补充专门 ADR 和 Spec。
