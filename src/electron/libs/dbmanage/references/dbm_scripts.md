# DBM 单次查询运行器

## 1. 文档定位

本文件说明本 Skill 本地脚本的调用顺序和安全边界。DBM HTTP 接口字段看 `dbm_api_spec.md`，固定连接标识看 `connection_config.md`。

---

## 2. 当前主路径

正常查询固定使用：

```text
run_dbm_query_and_format_from_live_browser_post.js
  → Windows: run_dbm_query_and_format.ps1 → dbm_query_fallback.ps1
  → macOS/Linux: run_dbm_query_and_format.js → dbm_query_fallback.js
  → validate_sql_against_dictionary.js → format_dbm_result.js
```

入口根据 `process.platform` 自动选择 Windows PowerShell 或 macOS/Linux Node.js adapter。两端必须等价支持所有入口参数（包括 `--allow-table`、`--allow-field`）、执行 lint、通过环境变量接收 token、返回相同结构的 envelope，并从原始结果生成同一 CSV/预览格式；不允许新增第二套业务工作流。

含义：

1. `run_dbm_query_and_format_from_live_browser_post.js`：启动本地 loopback 接收器，只接收 BrowserView 页面现取的 token。
2. `run_dbm_query_and_format.ps1`：wrapper，先 lint，再调用 DBM 查询脚本，再格式化结果。
3. `validate_sql_against_dictionary.js`：提交前字典校验；失败表示 SQL 尚未提交 DBM。
4. `dbm_query_fallback.ps1`：通过 HTTP 直连 DBM，完成鉴权、submit、poll，原始结果落盘。
5. `format_dbm_result.js`：从 raw result 文件生成 Markdown / CSV；CSV 默认写入当前工作区 `查询结果` 文件夹。

---

## 3. 主路径调用形态

```powershell
node "<skill>\scripts\run_dbm_query_and_format_from_live_browser_post.js" `
  --sql "<已替换参数的SQL>" `
  --limit 1000 `
  --account-hash-id "<account_hash_id>" `
  --project-id "<project_id>" `
  --db-hash-id "<db_hash_id>" `
  --db-name "<db_name>" `
  --output-mode auto `
  --port 18765 `
  --receive-timeout-sec 45 `
  --validate-auth
```

若使用用户明确指定但资料库未登记的表/字段，追加：

```powershell
--allow-table "<表名>" --allow-field "<字段名>"
```

随后在 DBM BrowserView 页面上下文中执行极小 JS：只读取 `localStorage.authorization` 并 POST 到 `http://127.0.0.1:<port>/token`。返回值只允许包含布尔状态，例如 `{tokenPresent, tokenPosted, ok}`，不得返回 token。

---

## 4. 安全边界

必须遵守：

- token 只从当前 DBM 页面 `localStorage.authorization` 现取现用。
- token 不写文件、不回显、不进命令行参数、不进工具返回值。
- SQL 提交前必须先过 lint。
- `implementation_plan_json` 与 `sql` 使用同一份 SQL 字符串。
- submit / poll 使用同一个 32 位 hex `query-session-id`。
- DBM 成败以 `results[0].status` 和 `results[0].error` 判定，不以 `message` 判定。
- 原始结果只落到 `.tech\artifacts\db-query\raw_result_*.json`。
- CSV 工件只由 `format_dbm_result.js --file` 从 raw result 生成，默认在当前工作区 `查询结果` 文件夹。

---

## 5. 禁用 / 调试路径

以下脚本不作为正常查询主路径：

| 脚本 | 定位 |
|---|---|
| `run_dbm_query_and_format_from_browser_result_post.js` | 历史兼容 / 人工调试路径；不得替代主路径交付 CSV |
| `run_dbm_query_and_format_from_browser_profile.js` | 旧 profile token 诊断工具；必须加 `--diagnostic-profile-query`，正常查询禁用 |
| `dbm_query_runner.js` | 浏览器内快速预览 / 调试；不得替代 CSV 工件交付 |

禁止行为：

- 不用 DBM 前端 SQL 编辑器输入 SQL、点击查询或下载 CSV。
- 不从页面表格扒结果。
- 不让浏览器把完整 rows/CSV POST 到本地接收器转存。
- 不把完整 rows/CSV 写入 `sessionStorage`、`localStorage` 或工具返回值。

---

## 6. 失败返回约定

成功 envelope 至少包含：

```json
{"ok": true, "stage": "complete", "query": {}, "format": {}}
```

失败 envelope 至少包含：

```json
{"ok": false, "stage": "lint|page|token|auth|submit|poll|format|timeout|wrapper", "code": "...", "originalError": "..."}
```

失败信息不得包含 authorization、token、请求头、完整 rows 或 CSV 文本。
