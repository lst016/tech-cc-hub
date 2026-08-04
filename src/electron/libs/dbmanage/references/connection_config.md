# 连接配置

## 1. 文档定位

本文件只存放 DBM HTTP 查询所需的固定连接标识，以及登录态边界。接口细节看 `dbm_api_spec.md`，脚本调用看 `dbm_scripts.md`。

---

## 2. 固定连接标识

| 字段 | 值 | 说明 |
|---|---|---|
| `account_hash_id` | `a373ec995c1c1bde6f6894ce5e048ad4` | 当前 BrowserView SQL Lab 的账号哈希 |
| `project_id` | `146` | 项目 ID，字符串 |
| `db_hash_id` | `cc40ac9db1debd898e845233dadc9ba6` | `hsmj_ads` 数据源连接标识 |
| `db_name`（默认） | `hsmj_ads` | DBM submit 的默认上下文库 |
| `sqllab_url` | `https://dbmanage.987ht.net/dbquery/sqllab/MTQ2/a373ec995c1c1bde6f6894ce5e048ad4?db_type=starrocks` | 当前应打开并取 token 的 DBM SQL Lab 页面 |

说明：

- 当前 DBM 查询必须使用上表 `sqllab_url` 对应的新实例；不要再默认使用旧实例 hash。
- SQL 里的物理表仍必须写全限定名，如 `hsmj_ods.user_info`、`hsmj_dws.dws_user_game_total_di`。
- `db_name` 只决定 DBM 的默认上下文；跨库访问依赖 SQL 里的 `库.表`。
- 若 SQL 主表来自特定库，可把 `db_name` 切到该库；跨库 SQL 一般可保留默认 `hsmj_ads`。

---

## 3. Token 获取规则

token 来源：DBM 页面 `localStorage.authorization`。

正常查询走 live token bridge：

1. 启动 `run_dbm_query_and_format_from_live_browser_post.js` 的本地 loopback 接收器。
2. 在 DBM BrowserView 页面内读取 `localStorage.authorization`。
3. 将 token POST 到 `http://127.0.0.1:<port>/token`。
4. token 只进入本地桥进程内存，再通过环境变量 `DBM_AUTH_TOKEN` 传给 wrapper。

禁止：

- 不回显 token。
- 不写入文件 / 日志 / 记忆 / 计划。
- 不放进命令行参数。
- 不放进工具返回值或聊天文本。
- 不主动加工 token；localStorage 里是什么格式就原样使用。

---

## 4. 执行前置条件

执行查询前必须满足：

1. BrowserView URL 为当前 `sqllab_url`，即 `https://dbmanage.987ht.net/dbquery/sqllab/MTQ2/a373ec995c1c1bde6f6894ce5e048ad4?db_type=starrocks`。
2. 页面已登录，`localStorage.authorization` 非空。
3. 鉴权接口 `GET /dbquery/api/auth/user/` 返回 200。

任一不满足，都不进入 submit 阶段。

如果当前页面不是当前 `sqllab_url`，可先按 `SKILL.md` 自动打开当前 DBM SQL Lab 页面；但不自动登录。

---

## 5. 阻塞边界

以下情况直接阻塞并等待用户处理：

- BrowserView 无法访问 DBM。
- 未登录或 token 不可读。
- token 返回 401 / 403。
- 服务端 5xx / 网络错误经 runner 内部重试一次仍失败。
- 查询超时。
- SQL 或 lint 问题需要用户确认。

阻塞时必须给出失败原因、当前 SQL（如已有）、已尝试动作和明确下一步建议。

---

## 6. 配置变更指引

若更换 DBM 账号、项目、库实例或默认上下文库，更新第 2 节对应字段，尤其是 `db_hash_id` 与 `sqllab_url` 必须保持同一个实例 hash。更新后用轻量 SQL 验证连通性，例如：

```sql
SELECT 11 AS pure_http_test
LIMIT 1000;
```
