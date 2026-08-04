import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

import { toTextToolResult } from "./tool-result.js";

export const DBMANAGE_TOOL_NAMES = [
  "dbm_session_status",
  "dbm_query",
  "dbm_session_keepalive",
] as const;

const DBMANAGE_MCP_SERVER_NAME = "tech-cc-hub-dbmanage";
const DBMANAGE_MCP_SERVER_VERSION = "1.0.0";
const DBMANAGE_SQL_LAB_URL = "https://dbmanage.987ht.net/dbquery/sqllab/MTQ2/a373ec995c1c1bde6f6894ce5e048ad4?db_type=starrocks";
const DBMANAGE_BASE_URL = "https://dbmanage.987ht.net";
const DEFAULT_DB_NAME = "hsmj_ads";
const MAX_LIMIT = 50_000;
const DBMANAGE_KEEPALIVE_INTERVAL_MS = 5 * 60 * 1000;

export type DbmanageBrowserHost = {
  open: (sessionId: string, url: string) => unknown;
  evaluateJavaScript: (sessionId: string, expression: string) => Promise<{
    success: boolean;
    result?: { value?: unknown };
    error?: string;
  }>;
};

let browserHost: DbmanageBrowserHost | null = null;

export function setDbmanageBrowserHost(host: DbmanageBrowserHost | null): void {
  browserHost = host;
}

function getBrowserHost(): DbmanageBrowserHost {
  if (!browserHost) throw new Error("DBM 浏览器工作台尚未初始化。");
  return browserHost;
}

function validateReadOnlySql(sql: string): string | null {
  const normalized = sql.trim();
  if (!normalized) return "SQL 不能为空。";
  if (normalized.length > 100_000) return "SQL 不能超过 100000 个字符。";
  if (/;\s*\S/.test(normalized.replace(/;\s*$/, ""))) return "只支持单条 SQL。";
  if (!/^(?:SELECT|WITH)\b/i.test(normalized)) return "仅支持 SELECT 或 WITH 查询。";
  if (/\b(?:INSERT|UPDATE|DELETE|MERGE|ALTER|DROP|CREATE|TRUNCATE|GRANT|REVOKE|CALL|SET|USE)\b/i.test(normalized)) {
    return "查询中包含不允许的写入或管理语句。";
  }
  return null;
}

function runDbmanageExpression(config: Record<string, unknown>): string {
  const input = JSON.stringify(config);
  const baseUrl = JSON.stringify(DBMANAGE_BASE_URL);
  const defaultDbName = JSON.stringify(DEFAULT_DB_NAME);
  return `(() => {
    const input = ${input};
    const baseUrl = ${baseUrl};
    const fail = (stage, code, extra = {}) => ({ ok: false, stage, code, ...extra });
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const run = async () => {
      const token = localStorage.getItem("authorization");
      if (!token) return fail("token", "no_token");
      if (location.origin !== baseUrl || !location.pathname.startsWith("/dbquery") || /\\/v2\\/login/.test(location.pathname)) {
        return fail("page", /\\/v2\\/login/.test(location.pathname) ? "login_route" : "not_dbm_page");
      }
      const auth = await fetch(baseUrl + "/dbquery/api/auth/user/", { headers: { authorization: token } });
      if (!auth.ok) return fail("auth", "invalid_session", { httpStatus: auth.status });
      if (input.mode === "status") return { ok: true, stage: "auth", authenticated: true };
      const sql = input.sql || "";
      const limit = input.limit || 1000;
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      const querySessionId = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
      const headers = { authorization: token, "query-session-id": querySessionId, "Content-Type": "application/json" };
      const body = {
        account_hash_id: "a373ec995c1c1bde6f6894ce5e048ad4",
        project_id: "146",
        db_name: input.dbName || ${defaultDbName},
        db_hash_id: "cc40ac9db1debd898e845233dadc9ba6",
        sql,
        limit: String(limit),
        implementation_plan_json: JSON.stringify([{ sql, need_confirm: false, sql_type: "SELECT", content: "" }]),
      };
      const submitted = await fetch(baseUrl + "/dbquery/api/sql/lab/query/submit/", { method: "POST", headers, body: JSON.stringify(body) });
      const submittedData = await submitted.json().catch(() => null);
      const submitStatus = submittedData && (submittedData.status_code ?? submittedData.status);
      const jobId = submittedData && submittedData.data && submittedData.data.job_id;
      if (!submitted.ok || submitStatus !== 200 || !jobId) {
        return fail("submit", "submit_failed", { httpStatus: submitted.status, originalError: submittedData && (submittedData.detail || submittedData.message) || "DBM did not return job_id" });
      }
      const startedAt = Date.now();
      while (Date.now() - startedAt <= 60_000) {
        const response = await fetch(baseUrl + "/dbquery/api/sql/lab/query/" + encodeURIComponent(jobId) + "/", { headers: { authorization: token, "query-session-id": querySessionId } });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data || !data.data || typeof data.data.status !== "number") return fail("poll", "poll_failed", { httpStatus: response.status });
        if (data.data.status === 100) { await wait(900); continue; }
        if (data.data.status !== 200) return fail("poll", "terminal_status", { dbmStatus: data.data.status });
        const result = data.data.results && data.data.results[0];
        if (!result || result.status !== 200 || result.error) return fail("poll", "query_failed", { dbmStatus: result && result.status, originalError: result && result.error, errorInfo: result && result.error_info });
        const columns = Array.isArray(result.columns) ? result.columns.map((column) => String(column && column.label || "")) : [];
        const blocked = /token|password|secret|authorization|credential|api[_\\s-]?key|private[_\\s-]?key|access[_\\s-]?key|(?:^|[_\\s-])key(?:$|[_\\s-])/i;
        const masked = /email|e[_\\s-]?mail|phone|mobile|tel(?:ephone)?|id[_\\s-]?card|identity|passport/i;
        const allowedIndexes = columns.map((label, index) => ({ label, index })).filter(({ label }) => !blocked.test(label));
        return {
          ok: true,
          stage: "complete",
          elapsedMs: Date.now() - startedAt,
          rowCount: Array.isArray(result.results) ? result.results.length : 0,
          columns: allowedIndexes.map(({ label }) => label),
          rows: (Array.isArray(result.results) ? result.results : []).map((row) => allowedIndexes.map(({ label, index }) => masked.test(label) ? "***" : row[String(index)] ?? "")),
          fieldPolicy: { excludedColumns: columns.filter((label) => blocked.test(label)), maskedColumns: columns.filter((label) => masked.test(label)) },
        };
      }
      return fail("timeout", "poll_timeout");
    };
    return run();
  })()`;
}

async function execute(sessionId: string, config: Record<string, unknown>): Promise<unknown> {
  const host = getBrowserHost();
  const state = host.open(sessionId, DBMANAGE_SQL_LAB_URL);
  const result = await host.evaluateJavaScript(sessionId, runDbmanageExpression(config));
  if (!result.success) return { ok: false, stage: "browser", code: "evaluation_failed", originalError: result.error, state };
  return result.result?.value ?? { ok: false, stage: "protocol", code: "missing_browser_result" };
}

function isFailed(result: unknown): boolean {
  return !(typeof result === "object" && result !== null && (result as { ok?: unknown }).ok === true);
}

export function getDbmanageMcpServer(sessionId: string): McpSdkServerConfigWithInstance {
  const statusTool = tool(
    "dbm_session_status",
    "检查当前 BrowserView 中 DBM SQL Lab 的登录态。仅验证授权，不返回 token 或用户敏感信息。",
    {},
    async () => {
      const result = await execute(sessionId, { mode: "status" });
      return toTextToolResult(result, isFailed(result));
    },
  );
  const queryTool = tool(
    "dbm_query",
    "在 DBM StarRocks 中执行一条已验证的只读 SQL。仅在表、字段和业务口径已经由游戏数据字典或用户明确确认时调用；默认最大 1000 行，不返回 token，并自动隐藏凭据字段及掩码 PII。",
    {
      sql: z.string().trim().min(1).max(100_000).describe("一条完整的 SELECT/WITH SQL；物理表必须带库名。"),
      limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe("结果行数上限，默认 1000，最大 50000。"),
      dbName: z.string().trim().min(1).max(128).optional().describe("DBM 默认上下文库，默认 hsmj_ads。跨库表仍须在 SQL 中写全限定名。"),
    },
    async (input) => {
      const sqlError = validateReadOnlySql(input.sql);
      if (sqlError) return toTextToolResult({ ok: false, stage: "lint", code: "read_only_sql_required", originalError: sqlError }, true);
      const result = await execute(sessionId, { mode: "query", sql: input.sql, limit: input.limit ?? 1000, dbName: input.dbName ?? DEFAULT_DB_NAME });
      return toTextToolResult(result, isFailed(result));
    },
  );
  const keepaliveTool = tool(
    "dbm_session_keepalive",
    "执行一次 DBM 登录态保活检查。该工具只访问 DBM 鉴权端点来保持/验证当前 BrowserView 会话；不会自动登录、刷新页面或输出 token。",
    {},
    async () => {
      const result = await execute(sessionId, { mode: "status" });
      return toTextToolResult(result, isFailed(result));
    },
  );
  return createSdkMcpServer({
    name: DBMANAGE_MCP_SERVER_NAME,
    version: DBMANAGE_MCP_SERVER_VERSION,
    tools: [statusTool, queryTool, keepaliveTool],
  });
}
