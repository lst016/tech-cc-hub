# DBM 查询接口规范

本文件定义 `game-data-query` 在一个 BrowserView 单次运行器内编排的三个 DBM HTTP 接口。所有结论均来自对 DBM 页面的实际抓包验证，不得凭经验改动；接口行为如有变化，应重新抓包更新本文件，而不是猜测。

> 基础域名：`https://dbmanage.987ht.net`
> 目标数据库类型：StarRocks（项目库 `hsmj_ads` 为主，`hsmj_dws` 等同库实例下的库通过 `db_name` 切换）

---

## 1. 接口总览

| 步骤 | 方法 | 路径 | 作用 |
|------|------|------|------|
| 鉴权 | GET | `/dbquery/api/auth/user/` | 校验当前 token 是否有效 |
| 提交查询 | POST | `/dbquery/api/sql/lab/query/submit/` | 提交 SQL，返回 `job_id` |
| 轮询结果 | GET | `/dbquery/api/sql/lab/query/{job_id}/` | 轮询执行状态与结果 |

三个接口共用相同的请求头规范。

---

## 2. 请求头规范（关键）

所有业务接口请求必须携带以下两个请求头，缺一不可：

```
authorization: <token>          # 从 localStorage.authorization 取，原样带上
query-session-id: <32位hex>     # 每次提交查询新生成，随机 hex 字符串
```

### 关键坑：缺 `query-session-id` 会返回 406

实测：缺 `query-session-id` 头时，submit 接口返回：

```json
{"detail": "请手动提交执行sql"}
```

HTTP 状态码 `406 Not Acceptable`。

这是纯 HTTP 直连最容易踩的坑——必须自己生成一个 32 位 hex 的 `query-session-id` 随请求带上。同一查询的 submit 和 poll 是否共用同一 session-id 未做强约束，但建议 submit 时生成后，poll 阶段可沿用同一值，避免触发任何会话一致性校验。

### 生成 session-id 的方式

在 `browser_eval` 注入的脚本里，前端可用：

```javascript
// 32 位 hex（16 字节）
const sessionId = Array.from({length:32}, () =>
  Math.floor(Math.random()*16).toString(16)
).join('');
```

> 注意：`browser_eval` 注入的脚本运行在页面上下文，`Math.random()` 可用（workflow 脚本里不可用是另一回事，这里是页面 JS）。

---

## 3. 接口 1：鉴权 `GET /dbquery/api/auth/user/`

**用途**：在执行查询前校验 token 是否有效，避免提交一个注定失败的查询。

**请求头**：仅需 `authorization`，不需要 `query-session-id`。

**响应**：
- `200`：token 有效，`data` 含用户信息（`user_id` 等）。
- `401`：token 无效或过期 → **阻塞**，提示用户到 DBM 页面刷新登录态。

**判定**：只要非 200，即视为 token 失效，不要重试业务接口，直接阻塞。

---

## 4. 接口 2：提交查询 `POST /dbquery/api/sql/lab/query/submit/`

### 请求体（JSON）

```json
{
  "account_hash_id": "cf11656a767c458378106beb7d54cdfe",
  "project_id": "146",
  "db_name": "hsmj_ads",
  "db_hash_id": "03dcfd002f587f33f41e742088dc0c48",
  "sql": "SELECT ...",
  "limit": "1000",
  "implementation_plan_json": "[{\"sql\":\"SELECT ...\",\"need_confirm\":false,\"sql_type\":\"SELECT\",\"content\":\"\"}]"
}
```

| 字段 | 说明 | 取值来源 |
|------|------|----------|
| `account_hash_id` | 账号哈希标识 | `connection_config.md` 固定值 |
| `project_id` | 项目 ID | `connection_config.md` 固定值 `"146"` |
| `db_name` | 目标库名 | 按当前查询的库填写（`hsmj_ads` / `hsmj_dws` 等） |
| `db_hash_id` | 库哈希标识 | `connection_config.md` 固定值 |
| `sql` | 要执行的 SQL | 由生成阶段产出 |
| `limit` | 结果行数上限 | 字符串，默认 `"1000"` |
| `implementation_plan_json` | 执行计划 JSON 字符串 | 见下文，与 `sql` 同步 |

### `implementation_plan_json` 构造规则

这是一个**字符串化的 JSON 数组**（不是对象），每个元素对应一条 SQL：

```json
[
  {
    "sql": "<与 sql 字段完全相同的 SQL 文本>",
    "need_confirm": false,
    "sql_type": "SELECT",
    "content": ""
  }
]
```

构造时把同一份 SQL 字符串塞进 `sql` 字段和数组元素的 `sql` 字段，`need_confirm=false`、`sql_type="SELECT"`、`content=""`。单条查询就是长度为 1 的数组。**不要省略这个字段**，否则可能被判定为非法提交。

### 请求头

```
authorization: <token>
query-session-id: <本次新生成的32位hex>
Content-Type: application/json
```

### 响应

```json
{
  "status_code": 200,
  "data": {
    "job_id": "<job_id 字符串>"
  }
}
```

- 外层 `status_code==200`（兼容旧响应的 `status==200`）且 `data.job_id` 存在 → 提交成功，进入轮询。
- 其他情况 → 按错误码处理（见第 7 节）。

---

## 5. 接口 3：轮询结果 `GET /dbquery/api/sql/lab/query/{job_id}/`

**请求头**：`authorization` + `query-session-id`（建议沿用 submit 时的值）。

**路径参数**：`{job_id}` 用上一步拿到的 `job_id` 替换。

### 响应结构

```json
{
  "status": 200,
  "data": {
    "status": 200,
    "results": [
      {
        "name": "结果1",
        "id": "<结果集id>",
        "message": "",
        "status": 200,
        "results": [
          {"0": 11}
        ],
        "columns": [
          {
            "label": "pure_http_test",
            "value": "0",
            "column_type": "INT",
            "column_comment": "",
            "width": 170,
            "align": "right",
            "is_quota": true,
            "bi_column_type": "number"
          }
        ],
        "cost_time": 0.201,
        "limit": 1000,
        "start_time": "2026-07-10 11:20:32.627620"
      }
    ]
  }
}
```

### 状态判定（重点，两层）

判定分两层，不要混淆：

**第一层：执行是否结束，看 `data.status`**

| `data.status` | 含义 | 动作 |
|---------------|------|------|
| `100` | 运行中 | 继续轮询 |
| `200` | 执行结束 | 进入第二层判定 |

**以 `data.status==200` 作为"执行结束、可以看结果了"的唯一信号**。`data.status` 只告诉你查询跑完了，不告诉你成功还是失败。

**第二层：这一条 SQL 成功还是失败，看 `results[0].status` + `results[0].error`**

执行结束后进入 `data.results[0]`，再用 `results[0].status` 判成败（详见下节"结果解析"）。`data.status==200` 但 `results[0].status==400` 是正常情况——查询跑完了，但 SQL 本身报错。

### 结果解析（实测校正）

完成（`data.status==200`）后，进入 `data.results[0]`。**成功与失败的判定看 `results[0].status` 和 `results[0].error`，不是看 `message`**——实测失败时 `message` 往往是空的，错误文本在 `error` 字段里。

- **成功**：`results[0].status == 200` 且 `results[0].error` 为空（或不存在）。
  - 列定义在 `columns[]`，数据行在 `results[]`（空数组表示无结果行，但仍算成功）。
  - `results[0].message` 为空。
- **失败**：`results[0].status == 400`（或非 200），`results[0].error` 非空，内容是数据库返回的错误文本，例如：
  - `(5502, "Getting analyzing error. Detail message: Unknown table 'hsmj_ads.user_info'.")`
  - `Unknown column 'xxx' in 'field list'`
  - `1064 You have an error in your SQL syntax...`
- **辅助字段 `results[0].error_info`**：DBM 自己给的中文错误摘要，结构为 `{reason, explain}`，例如 `{reason: "表名拼写错误，或表确实不存在", explain: "表不存在"}`。自愈定位错误时可优先读这个快速分类，再用 `error` 里的原始文本定位具体字段/表名。

判定顺序建议：先看 `results[0].status`，再看 `results[0].error`，最后用 `error_info.reason` 辅助。`message` 字段不可作为成败判据。

### 列与行映射

- 表头 = `columns[].label`
- 数据行 = `results[]`，每行是一个对象，键是列在结果中的序号字符串（`"0"`、`"1"`、`"2"`...），值是该列的值。
- 序号与 `columns[]` 的顺序一一对应：`columns[0]` 对应行里的 `"0"`，`columns[1]` 对应 `"1"`，依此类推。

> 注意：行对象的键是字符串序号，不是列名。渲染表格时要按 `columns` 顺序取 `row[String(index)]`。

---

## 6. 轮询策略

1. submit 成功拿到 `job_id` 后，立即 poll 一次。
2. `data.status==100` → 等待后继续 poll。单次等待建议 `800ms~1200ms`（在 `browser_eval` 里用 `await new Promise(r=>setTimeout(r, 900))`）。
3. `data.status==200` → 停止轮询，解析结果。
4. **总超时**：累计等待超过 `60 秒` 仍未完成 → 停止，返回"查询超时"并附最后一次状态，**阻塞确认**（不要无限轮询）。
5. 查询行数本身受 submit 的 `limit` 控制，默认 1000；若用户需要更多，在生成阶段显式写 `LIMIT`，但 submit 的 `limit` 字段仍填一个合理上限（如 `"1000"` 或 `"50000"`），以平台不报错为准。

---

## 7. 错误码与自愈决策表

这是错误自愈的核心。遇到错误时按此表决策：能自动修的修完重跑，不能修的立即阻塞。

| 错误信号 | 原因 | 自愈动作 | 是否阻塞 |
|----------|------|----------|----------|
| submit 返回 `406 "请手动提交执行sql"` | 缺 `query-session-id` 头 | 补上随机 32 位 hex 头重试 | 否（自动） |
| auth 或业务接口返回 `401` | token 失效/过期 | —— | **是**，提示用户刷新 DBM 登录态 |
| `403` | 无权限访问该库/表 | —— | **是**，提示无权限 |
| `404` | 接口路径变了或 job_id 失效 | 重新 submit 拿新 job_id 再 poll 一次 | 仅重试 1 次，仍失败则阻塞 |
| `500/502/504` | 服务端/网关临时错误 | 间隔 2s 重试一次 | 仅重试 1 次，仍失败则阻塞 |
| `results[0].error` 含 `1064 ... syntax error` | SQL 语法错误 | 定位报错位置修 SQL 重跑 | 否（自动，计入重试上限） |
| `results[0].error` 含 `Unknown column 'xxx'` | 字段名错误/不存在 | 回查字段字典改正确字段名重跑 | 否（自动，计入重试上限） |
| `results[0].error` 含 `Table '...' doesn't exist` / `Unknown table` | 表名错误或库写错 | 回查表名/库名重跑 | 否（自动，计入重试上限） |
| `results[0].error` 含 `Column 'xxx' is ambiguous` | JOIN 两表同名字段未限定 | 给该字段加表别名限定重跑 | 否（自动，计入重试上限） |
| `results[0].error` 含 `Function xxx is not defined` / `Unknown function` | 用了 StarRocks 不支持的函数 | 换等价函数重跑 | 否（自动，计入重试上限） |
| `results[0].error` 含 `Out of memory` / `Query exceeded memory limit` | 查询太重 | 如有 LIMIT 收紧、去掉宽表全字段，重跑一次 | 重试 1 次，仍失败则阻塞 |
| `results[0].error` 含 `Timeout` / `Query timeout` | 执行超时 | 缩小时间范围或加 LIMIT 重跑 | 重试 1 次，仍失败则阻塞 |
| `results` 为空数组且 `results[0].error` 为空 | 查询成功但无数据 | 正常返回"无数据"，不重试 | 否 |
| 网络层 fetch 抛错（DNS/断网） | 网络/页面问题 | 运行器内重试 1 次 | 仍失败则阻塞 |
| 其他未列出的 `results[0].error` | 未知 | —— | **是**，把原始错误报给用户确认 |

### 自愈重试上限

- SQL 语义/字段/表名类错误（可自动修）：**最多重试 2 次**。修完若仍失败，停止自愈，把最后一次错误和 SQL 一起报给用户确认。
- 服务端/网络类错误：**最多重试 1 次**。
- 鉴权/权限类错误：**不重试，直接阻塞**。

每次自愈重试必须基于错误文本**精准定位并实际修改 SQL**，不能原样重发。如果是字段错就改字段，语法错就改语法——盲重试不计入有效重试。

---

## 8. 注入执行方式

所有 HTTP 调用通过 `browser_eval` 在 DBM 页面上下文里执行 `fetch`，而不是用独立 HTTP 工具。原因：

1. 能自动复用页面已有的 cookie/token 上下文，避免跨域和鉴权问题。
2. token 直接从 `localStorage` 现取，不落盘、不回显。

运行器调用与返回 envelope 详见 `dbm_scripts.md` 和 `SKILL.md`。一次 `browser_eval` 调用在页面中依次编排鉴权（需要时）、submit 与 poll；运行器必须：

- 从 `localStorage.getItem('authorization')` 现取 token，取不到返回不含 token 的 `stage:'token'` 失败 envelope。
- 构造并复用同一个随机 32 位 hex `query-session-id`。
- `fetch` 时带 `authorization` 和 `query-session-id` 两个头（鉴权接口除外）。
- 成功时仅返回规范化的结果集；失败时返回 stage、状态与原始错误，不能回传 token、请求头或请求体。SQL 语义修复仍由 Skill 在运行器外完成。

---

## 9. 已验证的最小样例

以下 SQL 曾用本接口链路实测通过，返回 `11`：

```sql
SELECT 11 AS pure_http_test
```

- submit 返回 `data.job_id`。
- poll 在 1 秒内 `data.status` 由 `100` 变 `200`。
- `data.results[0].columns[0].label == "pure_http_test"`，`data.results[0].results[0]["0"] == 11`。

这是接口联通性的基线。任何对接口规范的改动，都应先用这条 SQL 重新验证。
