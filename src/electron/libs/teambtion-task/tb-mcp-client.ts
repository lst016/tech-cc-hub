// src/electron/libs/teambtion-task/tb-mcp-client.ts
// -----------------------------------------------------------------------------
// teambtion-task-mcp 客户端封装。主进程通过 SSE 连接 dev 端点，调用 _authed 工具
// 查询当前登录人的任务/待填项。WOO 凭据由 woo-auth-accessor 注入到 SSE header，
// token 全程不进渲染进程、不进大模型上下文。未登录直接报错，由 UI 提示登录。
// -----------------------------------------------------------------------------
// 设计原因：面板只读展示需要聚合多类查询（今日/逾期/待填），逐条走聊天框体验差；
// 在主进程起一个 MCP 客户端聚合查询，渲染进程一次 IPC 拿到完整结构。
// -----------------------------------------------------------------------------

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";

import { getWooAuthCredentials } from "../woo/woo-auth-accessor.js";
import { WOO_AUTH_HEADER_ACCESS_TOKEN, WOO_AUTH_HEADER_UNIVERSAL_USER_ID } from "../woo/woo-auth-accessor.js";
import { buildRequirementDetailResult, type BoardTaskRequirementDetail } from "./task-requirement-detail.js";

// 默认连 Teambtion 测试环境；本地调试可用 TB_MCP_SSE_URL=http://127.0.0.1:8081/sse 覆盖。
const TB_MCP_SSE_URL_DEFAULT = "http://tbtest.pocketcity.com/sse";
const TB_MCP_SSE_URL = (process.env.TB_MCP_SSE_URL?.trim() || TB_MCP_SSE_URL_DEFAULT).replace(/\/$/, "");
const REQUEST_TIMEOUT_MS = Number.parseInt(process.env.TB_MCP_TIMEOUT_MS ?? "60000", 10) || 60_000;

export type TbTaskItem = {
  taskId?: string;
  taskContent?: string;
  isDone?: boolean;
  executorName?: string;
  projectId?: string;
  projectName?: string;
  taskTypeName?: string;
  taskStatusName?: string;
  dueDate?: string;
  startDate?: string;
  sprintId?: string;
  sprintName?: string;
  priority?: number;
  viewUrl?: string;
};

export type TbPendingGroup = {
  kind: "bug-remarks" | "task-types" | "deadline-reasons" | "web-page-types";
  label: string;
  count: number;
  items: TbTaskItem[];
  message?: string;
};

export type TbTaskSummary = {
  authed: boolean;
  success: boolean;
  message?: string;
  /** TaskCheckTypeEnum.EXECUTING — 今天需要执行的任务列表 */
  executing: TbTaskItem[];
  today: TbTaskItem[];
  overdue: TbTaskItem[];
  pending: TbPendingGroup[];
};

// _authed 工具返回的 content 是 text，里面是 JSON 字符串。解析失败按原始文本兜底。
type ToolCallResult = {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
};

// _authed 工具正常返回（HTTP 200、callTool 不抛）时，body 里可能仍是
// { success:false, authed:false, message:"..." }（如 universalUserId 没绑执行人）。
// 这类不是连接错误，是服务器级"未授权"，要把 message 透传给 UI。
type AuthedToolResult = {
  success?: boolean;
  authed?: boolean;
  message?: string;
  items?: unknown[];
  count?: number;
};

function isConnectionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "SseError") return true;
  const msg = error.message.toLowerCase();
  return /non-200|sse error|504|502|503|econnreset|socket|hang up|timeout|fetch failed|network|aborted/i.test(msg);
}

function asAuthedResult(value: unknown): AuthedToolResult {
  const record = normalizeToolPayload(value);
  return record ? (record as AuthedToolResult) : {};
}

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseToolText(result: unknown): unknown {
  const r = result as ToolCallResult | undefined;
  if (!r || !Array.isArray(r.content)) return null;
  const textItem = r.content.find((item) => item && item.type === "text" && typeof item.text === "string");
  if (!textItem?.text) return null;

  // Spring AI / 部分 MCP 实现会把工具返回的 JSON 字符串再包一层 JSON string，
  // 导致第一次 parse 后仍是 string；最多解包几层直到得到对象/数组。
  let parsed: unknown = textItem.text;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof parsed !== "string") break;
    const trimmed = parsed.trim();
    if (!trimmed) break;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { raw: textItem.text };
    }
  }
  return parsed;
}

function asItems(value: unknown): TbTaskItem[] {
  const record = normalizeToolPayload(value);
  if (!record) return [];
  const candidates = [record.items, record.tasks, record.data, record.list];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate.filter((item): item is TbTaskItem => Boolean(item) && typeof item === "object");
    }
  }
  return [];
}

function normalizeToolPayload(value: unknown): Record<string, unknown> | null {
  let current = value;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current === "string") {
      try {
        current = JSON.parse(current);
        continue;
      } catch {
        return null;
      }
    }
    if (current && typeof current === "object" && !Array.isArray(current)) {
      return current as Record<string, unknown>;
    }
    return null;
  }
  return null;
}

function settledErrorMessage(result: PromiseSettledResult<unknown>): string | null {
  if (result.status !== "rejected") return null;
  return messageFrom(result.reason);
}

let cachedClient: Client | null = null;
let connecting: Promise<Client> | null = null;

function buildTransport(): SSEClientTransport {
  const credentials = getWooAuthCredentials();
  const headers: Record<string, string> = credentials
    ? {
        [WOO_AUTH_HEADER_UNIVERSAL_USER_ID]: credentials.universalUserId,
        [WOO_AUTH_HEADER_ACCESS_TOKEN]: credentials.accessToken,
      }
    : {};

  // eventsource 的 headers 通过 eventSourceInit 传入；POST 用 requestInit。
  return new SSEClientTransport(new URL(TB_MCP_SSE_URL), {
    eventSourceInit: {
      // SSE 库 (eventsource) 通过 headers 字段附加自定义头。
      headers,
    } as ConstructorParameters<typeof EventSource>[1] & { headers?: Record<string, string> },
    requestInit: { headers },
  });
}

async function getClient(): Promise<Client> {
  if (cachedClient) return cachedClient;
  if (connecting) return connecting;

  connecting = (async () => {
    if (!getWooAuthCredentials()) {
      throw new TbAuthError("未登录 WOO 账号，无法查询任务。请先登录。");
    }
    const client = new Client({ name: "tech-cc-hub-task-board", version: "1.0.0" });
    await client.connect(buildTransport());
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

// 凭据版本变化（登录/刷新/登出）时清掉缓存的客户端，下次查询重连带新 header。
export function resetTbMcpClient(): void {
  if (!cachedClient) return;
  const client = cachedClient;
  cachedClient = null;
  void client.close().catch(() => {});
}

async function callAuthedTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const client = await getClient();
  const result = await client.callTool({ name, arguments: args }, undefined, {
    timeout: REQUEST_TIMEOUT_MS,
    resetTimeoutOnProgress: false,
  });
  return parseToolText(result);
}

export class TbAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TbAuthError";
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function pickString(record: Record<string, unknown> | null, keys: string[]): string | undefined {
  if (!record) return undefined;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/**
 * 登录态拉取单任务详情（get_task_info_authed），用于执行前注入需求正文。
 * MCP 未部署新工具或失败时，返回 thin 详情（仅标题），不抛错阻断执行。
 */
export async function fetchTbTaskRequirementDetail(input: {
  taskId: string;
  title?: string;
  viewUrl?: string;
}): Promise<BoardTaskRequirementDetail> {
  const taskId = input.taskId.trim();
  const fallbackTitle = (input.title || "").trim() || "（无标题任务）";

  if (!getWooAuthCredentials()) {
    return buildRequirementDetailResult({
      provider: "tb",
      taskId,
      title: fallbackTitle,
      fetched: false,
      fields: {
        viewUrl: input.viewUrl,
        rawError: "未登录 WOO，无法拉取任务详情",
      },
      requirementBody: fallbackTitle,
    });
  }

  try {
    const payload = await callAuthedTool("get_task_info_authed", { taskId });
    const root = asRecord(payload);
    if (!root) {
      return buildRequirementDetailResult({
        provider: "tb",
        taskId,
        title: fallbackTitle,
        fetched: false,
        fields: { viewUrl: input.viewUrl, rawError: "详情响应为空" },
        requirementBody: fallbackTitle,
      });
    }

    if (root.authed === false) {
      return buildRequirementDetailResult({
        provider: "tb",
        taskId,
        title: fallbackTitle,
        fetched: false,
        fields: {
          viewUrl: input.viewUrl,
          rawError: pickString(root, ["message"]) || "登录态无效",
        },
        requirementBody: fallbackTitle,
      });
    }

    if (root.found === false) {
      return buildRequirementDetailResult({
        provider: "tb",
        taskId,
        title: fallbackTitle,
        fetched: false,
        fields: {
          viewUrl: input.viewUrl,
          rawError: pickString(root, ["message"]) || "任务不存在",
        },
        requirementBody: fallbackTitle,
      });
    }

    const task = asRecord(root.task) ?? root;
    const title = pickString(task, ["taskContent", "title", "name"]) || fallbackTitle;
    const note = pickString(task, ["note"]);
    const remark = pickString(task, ["remark"]);
    const risk = pickString(task, ["risk"]);
    const taskReqPerson = pickString(task, ["taskReqPerson"]);
    const viewUrl = pickString(task, ["recordShareUrl", "viewUrl"]) || input.viewUrl;

    return buildRequirementDetailResult({
      provider: "tb",
      taskId,
      title,
      fetched: true,
      fields: {
        note,
        remark,
        risk,
        taskReqPerson,
        viewUrl,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[teambtion-task] get_task_info_authed failed:", message);
    return buildRequirementDetailResult({
      provider: "tb",
      taskId,
      title: fallbackTitle,
      fetched: false,
      fields: {
        viewUrl: input.viewUrl,
        rawError: message,
      },
      requirementBody: fallbackTitle,
    });
  }
}

export async function fetchTbTaskSummary(): Promise<TbTaskSummary> {
  if (!getWooAuthCredentials()) {
    throw new TbAuthError("未登录 WOO 账号，无法查询任务。请先登录。");
  }

  console.log("[teambtion-task] fetching summary via MCP...", { url: TB_MCP_SSE_URL, timeoutMs: REQUEST_TIMEOUT_MS });

  // 五个 _authed 查询并发。callTool 本身在 HTTP 200 时不抛——即使服务端返回
  // { success:false, authed:false } 也算 resolved。真正的 504/网络断会 reject。
  const querySpecs = [
    {
      key: "executing",
      label: "今天需要执行的任务列表",
      run: () => callAuthedTool("list_executing_tasks_authed", {}),
    },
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
    {
      key: "bug-remarks",
      label: "待填 Bug 备注",
      run: () => callAuthedTool("list_pending_bug_remarks_authed", {}),
    },
    {
      key: "task-types",
      label: "待填任务类型",
      run: () => callAuthedTool("list_pending_task_types_authed", {}),
    },
    {
      key: "deadline-reasons",
      label: "待填延期原因",
      run: () => callAuthedTool("list_pending_deadline_reasons_authed", {}),
    },
  ] as const;

  const settled = await Promise.allSettled(querySpecs.map((spec) => spec.run()));
  const [executing, today, overdue, bugRemarks, taskTypes, deadlineReasons] = settled;

  const failureMessages = settled
    .map((result, index) => {
      const message = settledErrorMessage(result);
      return message ? `${querySpecs[index].label}: ${message}` : null;
    })
    .filter((message): message is string => Boolean(message));

  // 1) 真正的连接级错误（504 / SSE 断 / timeout）：重连一次，下次查询带新 transport。
  //    避免一次 504 把缓存客户端永久卡死。
  const anyConnectionError = settled.some(
    (r) => r.status === "rejected" && isConnectionError((r as PromiseRejectedResult).reason),
  );
  if (anyConnectionError) {
    resetTbMcpClient();
  }

  // 2) 服务端级未授权：所有查询都 resolved，但 body 里 authed=false / success=false
  //    （universalUserId 没绑到执行人）。这时 callTool 不抛，要解析 body 判断。
  const resolved = settled.filter(
    (r): r is PromiseFulfilledResult<unknown> => r.status === "fulfilled",
  );
  const allUnauthedBody = resolved.length > 0 && resolved.every((r) => {
    const a = asAuthedResult(r.value);
    return a.success === false && a.authed === false;
  });
  if (allUnauthedBody) {
    const withMsg = resolved.map((r) => asAuthedResult(r.value)).find((a) => a.message);
    const message = withMsg?.message ?? "WOO 登录态身份解析失败：无法根据 universalUserId 解析到对应执行人。";
    console.warn("[teambtion-task] summary unauthorized:", message);
    return {
      authed: false,
      success: false,
      message,
      executing: [],
      today: [],
      overdue: [],
      pending: [],
    };
  }

  // 3) 全部查询失败：不再伪装成 success + 空列表，避免 UI 看起来像“没请求”。
  if (failureMessages.length === settled.length) {
    const firstReason = executing.status === "rejected" ? executing.reason : failureMessages[0];
    const message = anyConnectionError
      ? `teambtion-task MCP 连接失败：${messageFrom(firstReason)}。请稍后重试，或检查网络/VPN。`
      : `teambtion-task MCP 查询失败：${failureMessages[0]}`;
    console.warn("[teambtion-task] summary failed:", message);
    return {
      authed: true,
      success: false,
      message,
      executing: [],
      today: [],
      overdue: [],
      pending: [],
    };
  }

  const executingItems = executing.status === "fulfilled" ? asItems(executing.value) : [];
  const todayItems = today.status === "fulfilled" ? asItems(today.value) : [];
  const overdueItems = overdue.status === "fulfilled" ? asItems(overdue.value) : [];

  const pending: TbPendingGroup[] = [];
  if (bugRemarks.status === "fulfilled") {
    const v = asAuthedResult(bugRemarks.value);
    const items = asItems(v);
    pending.push({
      kind: "bug-remarks",
      label: "待填 Bug 备注",
      count: typeof v.count === "number" ? v.count : items.length,
      items,
      message: v.message,
    });
  }
  if (taskTypes.status === "fulfilled") {
    const v = asAuthedResult(taskTypes.value);
    const items = asItems(v);
    pending.push({
      kind: "task-types",
      label: "待填任务类型",
      count: typeof v.count === "number" ? v.count : items.length,
      items,
      message: v.message,
    });
  }
  if (deadlineReasons.status === "fulfilled") {
    const v = asAuthedResult(deadlineReasons.value);
    const items = asItems(v);
    pending.push({
      kind: "deadline-reasons",
      label: "待填延期原因",
      count: typeof v.count === "number" ? v.count : items.length,
      items,
      message: v.message,
    });
  }

  // 部分失败且没有任何有效数据：按失败处理，避免“全 0”假成功。
  const pendingCount = pending.reduce((sum, group) => sum + group.count, 0);
  const hasAnyData =
    executingItems.length > 0 || todayItems.length > 0 || overdueItems.length > 0 || pendingCount > 0;
  if (failureMessages.length > 0 && !hasAnyData) {
    const message = `teambtion-task MCP 部分查询失败且未返回任务：${failureMessages[0]}`;
    console.warn("[teambtion-task] summary partial failure without data:", message);
    return {
      authed: true,
      success: false,
      message,
      executing: [],
      today: [],
      overdue: [],
      pending: [],
    };
  }

  const partialMessage = failureMessages.length > 0
    ? `部分查询失败：${failureMessages.join("；")}`
    : undefined;

  console.log("[teambtion-task] summary ok", {
    executing: executingItems.length,
    today: todayItems.length,
    overdue: overdueItems.length,
    pending: pendingCount,
    partialFailures: failureMessages.length,
  });

  return {
    authed: true,
    success: true,
    message: partialMessage,
    executing: executingItems,
    today: todayItems,
    overdue: overdueItems,
    pending,
  };
}
