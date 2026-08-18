---
name: techcc-backend-dataset
description: 在 Tech CC Hub 聊天区域内配置 Woo 后台数据集。用户要求选择一个或多个数据库表/视图、配置列表字段，或准备基于 Woo 元数据生成后台页面时使用；通过内嵌配置器收集项目、数据表、字段和可选关联，并把结构化结果交回当前 Agent。
---

# 后台数据集

## 工作流

1. 调用 `mcp__tech-cc-hub-woo__woo_configure_dataset` 打开聊天内嵌数据集配置器。已知 Woo 项目 ID 时传入 `projectId`，否则让用户在卡片中选择。
2. 不追问接口地址、表和字段，等待用户在卡片中依次确认数据集、页面类型和基础页面配置。
3. 从用户下一条消息的 `<techcc_dataset>` 中读取结构化数据集。
4. 读取 `primarySourceId`、`sources`、`relations` 和 `page` 后，立即实现，不再追问已经在配置器中确认的数据集、字段、页面类型、排序或操作。`page.type` 为 `crud` 时，按已确认的列表字段、排序和操作生成后台页；为 `custom` 时，以 `page.name` 和数据集为边界完成专用页面。每个 source 的 `fields` 描述展示、筛选和排序能力；relations 为空时，各 source 作为独立数据源使用。
5. 读取当前项目已配置的 Backend Demo 测试 endpoint，由 endpoint 推导现有后台入口；例如 `http://localhost:8009/api` 对应后台入口 `http://localhost:8009`。先调用 `mcp__tech-cc-hub-browser__browser_open_page` 在右侧 BrowserView 打开该现有后台，再通过项目已有 Backend Demo/PageSpec 注入机制把页面注入现有后台并检查结果。
6. 禁止手写独立 HTML、禁止新建静态站点、禁止启动替代性预览端口，禁止用脱离目标后台的临时页面冒充注入结果。目标后台不可访问或项目 Skill/注入协议不可用时，必须报告阻塞，不能自行降级为独立页面。
7. 需要联合数据时，优先复用目标项目现有接口和查询模式，按 relation 的 `fromSourceId/fromField`、`toSourceId/toField` 与 `joinType` 实现，不臆造关联键。
8. 生成或修改页面时，继续遵守当前业务项目已有技术栈、目录、组件和项目级 Skill；不要因为数据集配置引入新的前后端框架。

## 边界

- 数据集不包含测试地址或接口地址。目标项目接口发现与联调属于项目配置，不属于数据集。
- Woo 只作为数据库结构元数据来源，不声称它返回业务表原始行。
- 不要求用户提供 Woo token，不输出或保存访问令牌。
- 不用长问卷替代内嵌配置器。
- 不向用户展示 Generation Pack、锁文件、技术栈指纹等内部实现。
- 配置器不可用时，才回退到 Woo repository/entity/detail 只读工具，并明确说明无法提供内嵌选择体验。
