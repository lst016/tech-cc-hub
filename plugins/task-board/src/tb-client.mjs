import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { getWooCredentialsFromHub } from "./hub-transport.mjs";
import { emptyTbSummary, TB_BOARD_CAPABILITIES, TB_MCP_SSE_URL_DEFAULT } from "./types.mjs";

const TB_MCP_SSE_URL = (process.env.TB_MCP_SSE_URL?.trim() || TB_MCP_SSE_URL_DEFAULT).replace(/\/$/, "");
const REQUEST_TIMEOUT_MS = Number.parseInt(process.env.TB_MCP_TIMEOUT_MS ?? "60000", 10) || 60_000;
const WOO_AUTH_HEADER_UNIVERSAL_USER_ID = "X-Woo-Universal-User-Id";
const WOO_AUTH_HEADER_ACCESS_TOKEN = "X-Woo-Access-Token";

let cachedClient = null;
let connecting = null;

function parseToolText(result) {
  if (!result || !Array.isArray(result.content)) return null;
  const textItem = result.content.find((item) => item?.type === "text" && typeof item.text === "string");
  if (!textItem?.text) return null;
  let parsed = textItem.text;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof parsed !== "string") break;
    try {
      parsed = JSON.parse(parsed.trim());
    } catch {
      return { raw: textItem.text };
    }
  }
  return parsed;
}

function asItems(value) {
  const record = value && typeof value === "object" && !Array.isArray(value) ? value : null;
  if (!record) return [];
  for (const key of ["items", "tasks", "data", "list"]) {
    if (Array.isArray(record[key])) {
      return record[key].filter((item) => item && typeof item === "object");
    }
  }
  return [];
}

function asAuthedResult(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

async function getClient(credentials) {
  if (cachedClient) return cachedClient;
  if (connecting) return connecting;
  connecting = (async () => {
    const headers = {
      [WOO_AUTH_HEADER_UNIVERSAL_USER_ID]: credentials.universalUserId,
      [WOO_AUTH_HEADER_ACCESS_TOKEN]: credentials.accessToken,
    };
    const transport = new SSEClientTransport(new URL(TB_MCP_SSE_URL), {
      eventSourceInit: { headers },
      requestInit: { headers },
    });
    const client = new Client({ name: "task-board-plugin", version: "1.0.0" });
    await client.connect(transport);
    cachedClient = client;
    connecting = null;
    return client;
  })();
  try {
    return await connecting;
  } catch (error) {
    connecting = null;
    cachedClient = null;
    throw error;
  }
}

export function resetTbClient() {
  if (!cachedClient) return;
  const client = cachedClient;
  cachedClient = null;
  void client.close().catch(() => {});
}

async function callAuthedTool(name, args = {}) {
  const credentials = await getWooCredentialsFromHub();
  if (!credentials) throw new Error("未登录 WOO 账号，无法查询任务。请先登录。");
  const client = await getClient(credentials);
  const result = await client.callTool({ name, arguments: args }, undefined, {
    timeout: REQUEST_TIMEOUT_MS,
    resetTimeoutOnProgress: false,
  });
  return parseToolText(result);
}

export async function fetchTbSummary() {
  const credentials = await getWooCredentialsFromHub().catch(() => null);
  if (!credentials) {
    return emptyTbSummary("未登录 WOO 账号，无法查询任务。请先登录。");
  }

  const querySpecs = [
    { key: "executing", label: "今天需要执行的任务列表", run: () => callAuthedTool("list_executing_tasks_authed", {}) },
    {
      key: "today",
      label: "今日截止",
      run: () => callAuthedTool("search_tasks_live_authed", {
        isDone: "false",
        timeField: "dueDate",
        timeWindow: "today",
        overdue: "false",
        orderBy: "dueDate_asc",
        limit: 50,
      }),
    },
    {
      key: "overdue",
      label: "逾期未完成",
      run: () => callAuthedTool("search_tasks_live_authed", {
        isDone: "false",
        timeField: "dueDate",
        timeWindow: "all",
        overdue: "true",
        orderBy: "dueDate_desc",
        limit: 50,
      }),
    },
    { key: "bug-remarks", label: "待填 Bug 备注", run: () => callAuthedTool("list_pending_bug_remarks_authed", {}) },
    { key: "task-types", label: "待填任务类型", run: () => callAuthedTool("list_pending_task_types_authed", {}) },
    { key: "deadline-reasons", label: "待填延期原因", run: () => callAuthedTool("list_pending_deadline_reasons_authed", {}) },
  ];

  const settled = await Promise.allSettled(querySpecs.map((spec) => spec.run()));
  const failureMessages = settled
    .map((result, index) => (result.status === "rejected"
      ? `${querySpecs[index].label}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`
      : null))
    .filter(Boolean);

  if (settled.some((result) => result.status === "rejected")) resetTbClient();

  const resolved = settled.filter((result) => result.status === "fulfilled");
  const allUnauthed = resolved.length > 0 && resolved.every((result) => {
    const body = asAuthedResult(result.value);
    return body.success === false && body.authed === false;
  });
  if (allUnauthed) {
    const message = resolved.map((result) => asAuthedResult(result.value).message).find(Boolean)
      || "WOO 登录态身份解析失败。";
    return emptyTbSummary(message, { authed: false, success: false });
  }

  if (failureMessages.length === settled.length) {
    return emptyTbSummary(`teambtion-task MCP 查询失败：${failureMessages[0]}`, { authed: true, success: false });
  }

  const valueAt = (index) => (settled[index].status === "fulfilled" ? asItems(settled[index].value) : []);
  const pending = [
    { kind: "bug-remarks", label: "待填 Bug 备注", items: valueAt(3) },
    { kind: "task-types", label: "待填任务类型", items: valueAt(4) },
    { kind: "deadline-reasons", label: "待填延期原因", items: valueAt(5) },
  ]
    .map((group) => ({ ...group, count: group.items.length }))
    .filter((group) => group.count > 0);

  return {
    provider: "tb",
    capabilities: TB_BOARD_CAPABILITIES,
    authed: true,
    success: true,
    message: failureMessages.length ? `部分查询失败：${failureMessages.join("；")}` : undefined,
    executing: valueAt(0),
    today: valueAt(1),
    overdue: valueAt(2),
    defects: [],
    pending,
  };
}

export async function fetchTbRequirementBody(task) {
  const taskId = String(task?.taskId || "").trim();
  const fallback = String(task?.taskContent || "").trim() || "（无标题任务）";
  if (!taskId) return fallback;
  try {
    const payload = await callAuthedTool("get_task_info_authed", { taskId });
    const root = payload && typeof payload === "object" ? payload : null;
    const taskRecord = root?.task && typeof root.task === "object" ? root.task : root;
    if (!taskRecord) return fallback;
    const title = taskRecord.taskContent || taskRecord.title || fallback;
    const parts = [`# ${title}`, ""];
    if (taskRecord.note) parts.push("## 需求 / 任务描述", String(taskRecord.note), "");
    if (taskRecord.remark || taskRecord.risk) {
      parts.push("## 备注与风险");
      if (taskRecord.remark) parts.push(`- 备注: ${taskRecord.remark}`);
      if (taskRecord.risk) parts.push(`- 风险: ${taskRecord.risk}`);
      parts.push("");
    }
    return parts.join("\n").trim() || fallback;
  } catch {
    return fallback;
  }
}
