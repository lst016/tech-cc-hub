# Woo MCP

Woo MCP 是 Tech CC Hub 的默认内置 MCP。它直接调用 Woo HTTP API，并复用侧边栏 Woo 登录产生的加密用户会话；用户不需要为 MCP 单独配置 Token。

## 能力范围

| Tool | Woo API | 用途 |
| --- | --- | --- |
| `woo_get_current_user` | `GET /api/v1/account/current` | 获取当前 Woo 用户，不返回凭据 |
| `woo_list_metadata_repositories` | `GET /api/manage/metadata/repository/list` | 列出元数据仓库和目录树 |
| `woo_list_metadata_entities` | `GET /api/manage/metadata/entity/list?folderId=...` | 列出目录内的表和视图 |
| `woo_get_metadata_entity_detail` | `GET /api/manage/metadata/entity/detail?id=...` | 获取字段、主键和索引详情 |
| `woo_search_metadata` | 组合上述只读接口 | 跨元数据源搜索表/视图名称和注释 |

Woo MCP 只读取数据库结构元数据，不读取数据库业务行。所有 Woo `LargeLong` ID 都按字符串传递，避免 JavaScript 数值精度损失。

## 认证与安全边界

1. `WooAuthManager` 从系统安全存储恢复 Woo 会话。
2. MCP 请求复用用户 access token；过期时使用已加密保存的 refresh token 刷新并重试一次。
3. 调用 `/api/manage/**` 时自动附加当前公开客户端的 `WOO-PROJECTID`，让 Woo 在对应项目域内鉴权和读取元数据。
4. Token 只存在于 Electron 主进程请求头中，不写入 MCP 返回值、日志、配置或 Agent 上下文。
5. MCP 只暴露固定的 Woo 只读端点，不提供任意 URL 或任意 API 代理。
6. 未登录或会话失效时返回 `WOO_LOGIN_REQUIRED`，用户从侧边栏 Woo 账号入口重新登录。

## 配置

默认部署使用 `WooAuthManager.DEFAULT_WOO_AUTH_CONFIG`。受控运行环境可以同时设置：

- `WOO_BASE_URL`
- `WOO_CLIENT_ID`
- `WOO_METADATA_PROJECT_ID`（可选；Woo Manage 元数据所属项目与登录客户端不同时使用）

前两个字段必须成对配置。默认发行配置使用 Tech CC Hub 的公开登录客户端，并把元数据项目指向已经由 Ligu 同步的 Woo 项目。Woo MCP 本身不需要 client secret。

## 验证

Woo MCP 测试覆盖：

- 内置 MCP 注册、默认启用和旧配置迁移；
- Woo 登录会话复用、刷新与跨域路径拒绝；
- 五个工具的注册、过滤、错误契约和大整数 ID；
- Woo Manage 元数据端点及响应归一化；
- 跨仓库目录的元数据搜索。

已登录 Woo 的桌面环境可以运行 `npm run qa:woo-mcp`，它会只读验证当前用户、仓库列表、实体列表和实体详情四段真实链路。
