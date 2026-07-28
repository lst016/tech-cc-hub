---
name: techcc-backend-dataset
description: 在 Tech CC Hub 聊天区域内配置 Woo 后台数据集。用户要求选择一个或多个数据库表/视图、配置列表字段，或准备基于 Woo 元数据生成后台页面时使用；通过内嵌配置器收集项目、数据表、字段和可选关联，并把结构化结果交回当前 Agent。
---

# 后台数据集

## 工作流

1. 调用 `mcp__tech-cc-hub-woo__woo_configure_dataset` 打开聊天内嵌数据集配置器。已知 Woo 项目 ID 时传入 `projectId`，否则让用户在卡片中选择。
2. 不追问接口地址、表和字段，等待用户在卡片中确认。
3. 从用户下一条消息的 `<techcc_dataset>` 中读取结构化数据集。
4. 读取 `primarySourceId`、`sources` 和 `relations`。每个 source 的 `fields` 描述展示、筛选和排序能力；relations 为空时，各 source 作为独立数据源使用。
5. 需要联合数据时，优先复用目标项目现有接口和查询模式，按 relation 的 `fromSourceId/fromField`、`toSourceId/toField` 与 `joinType` 实现，不臆造关联键。
6. 生成或修改页面时，继续遵守当前业务项目已有技术栈、目录、组件和项目级 Skill；不要因为数据集配置引入新的前后端框架。

## 边界

- 数据集不包含测试地址或接口地址。目标项目接口发现与联调属于项目配置，不属于数据集。
- Woo 只作为数据库结构元数据来源，不声称它返回业务表原始行。
- 不要求用户提供 Woo token，不输出或保存访问令牌。
- 不用长问卷替代内嵌配置器。
- 不向用户展示 Generation Pack、锁文件、技术栈指纹等内部实现。
- 配置器不可用时，才回退到 Woo repository/entity/detail 只读工具，并明确说明无法提供内嵌选择体验。
