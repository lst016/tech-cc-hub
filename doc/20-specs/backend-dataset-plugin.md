# 后台数据集内置插件

## 定位

`techcc-backend-dataset` 是 Tech CC Hub 随应用打包的内置插件。它不提供独立后台页面，而是由 Agent 在当前聊天消息中打开数据集配置卡。用户只完成项目、测试地址、实体和字段选择，确认后结构化数据集会自动作为下一条消息交回同一个 Agent。

插件由四部分组成：

- Woo MCP 工具 `woo_configure_dataset`：让 Agent 发起配置。
- 聊天渲染器 `BackendDatasetConfigCard`：在工具结果位置显示交互卡片。
- Electron 数据集服务：验证测试地址、复用 Woo 登录读取元数据、保存配置。
- 项目可复制 Skill：约束 Agent 使用内嵌配置器并消费确认结果。

## 用户流程

1. 用户要求配置数据集或基于 Woo 数据生成后台页面。
2. Agent 调用 `woo_configure_dataset`。
3. 聊天区直接出现数据集卡片。
4. 用户选择 Woo 项目，为该项目填写测试地址并点击“测试并保存”。
5. 用户选择仓库、文件夹、表或视图，调整字段的显示、筛选和排序能力。
6. 用户点击“确认并交给 Agent”。
7. 卡片保存数据集，并把 `<techcc_dataset>` JSON 发回当前 Agent；Agent继续按当前业务项目技术栈实现页面。

同一个 Woo 项目只保存一个已验证测试地址。重新测试成功后覆盖旧地址，不保存 Woo token。

## 项目测试地址接口

插件请求：

```http
GET {testBaseUrl}/.well-known/techcc-dataset.json
Accept: application/json
```

响应必须是严格 JSON：

```json
{
  "schemaVersion": 1,
  "projectId": "942177d5ad0a41cea83f53095818655b",
  "projectName": "Ligu"
}
```

要求：

- `projectId` 必须与用户当前选择的 Woo 项目完全一致，否则不保存地址。
- 正式地址使用 HTTPS；本机和 RFC1918 私网开发地址可使用 HTTP。
- 地址不能带账号、密码、查询参数或 URL 片段。
- 不跟随重定向，响应上限 128 KiB，请求默认 8 秒超时。

## Woo 数据边界

仓库、目录、表、视图和字段都通过当前 Tech CC Hub 加密保存的 Woo 登录会话读取。管理域请求会显式携带用户所选项目的 `WOO-PROJECTID`，不会把访问令牌返回渲染进程或 Agent。

当前 Woo 接口提供数据库结构元数据，不提供业务表原始行。插件因此只配置页面结构所需的数据集；需要真实行预览或运行时查询时，由目标后台已有接口承担。

## 项目级 Skill

内置 Skill 位于：

`plugins/backend-dataset/skills/techcc-backend-dataset`

业务项目需要增加自身页面规范时，可把该目录复制到项目的 `.codex/skills/`、`.claude/skills/` 或 `.agents/skills/`，再追加项目特有约束。插件本身仍由 Tech CC Hub 内置，用户无需安装。

## 视觉验收记录

- 设计基准：`assets/backend-dataset-inline-concept.png`。
- 实际渲染：`assets/backend-dataset-inline-render.png`，由真实 `BackendDatasetConfigCard` 和 mock IPC 数据通过 Vite + Playwright 截取。
- 一致项：聊天消息内嵌、Woo 连接状态、项目与测试地址、仓库/文件夹/实体、字段显示/筛选/排序、确认后交回 Agent。
- 有意调整：成品压缩了留白以适配聊天宽度，并增加“取消”按钮，避免用户只能确认；未引入独立工作区或折叠入口。
- 窄屏验收：640 px 视口下页面与卡片横向溢出均为 0。
