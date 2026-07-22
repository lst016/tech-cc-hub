---
name: techcc-backend-dataset
description: 在 Tech CC Hub 聊天区域内配置 Woo 后台数据集。用户要求选择数据库源、表或视图、配置列表字段，或准备基于 Woo 元数据生成后台页面时使用；通过内嵌配置器收集项目、测试地址、实体和字段，并把结构化结果交回当前 Agent。
---

# 后台数据集

## 工作流

1. 调用 `mcp__tech-cc-hub-woo__woo_configure_dataset` 打开聊天内嵌数据集配置器。已知 Woo 项目 ID 时传入 `projectId`，否则让用户在卡片中选择。
2. 停止追问项目、地址、表和字段，等待用户在卡片中确认。
3. 从用户下一条消息的 `<techcc_dataset>` 中读取结构化数据集。
4. 按数据集的 `entityName`、`entityKind` 和 `fields` 继续当前任务。`visible` 控制默认展示，`filterable` 控制筛选项，`sortable` 控制排序能力，`required` 表示不可缺少的字段。
5. 生成或修改页面时，继续遵守当前业务项目已有技术栈、目录、组件和项目级 Skill；不要因为数据集配置引入新的前后端框架。

## 边界

- 只把 Woo 接口当作数据库结构元数据来源，不声称它返回业务表原始行数据。
- 不要求用户提供 Woo token，不输出或保存访问令牌。
- 不用长问卷替代内嵌配置器。
- 不向用户展示 Generation Pack、锁文件、技术栈指纹等内部实现。
- 配置器不可用时，才回退到 Woo repository/entity/detail 只读工具，并明确说明无法提供内嵌选择体验。
