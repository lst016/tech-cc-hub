// 飞书项目官方 MCP 客户端：面板只读汇总（待办 / 今日 / 逾期）。
// 不自研服务端；复用用户在全局 mcpServers 里配置的官方 endpoint。
// 待填项（bug 备注 / 任务类型 / 延期原因）无对等数据，不查询。

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { loadGlobalRuntimeConfig } from "../config-store.js";
import { parseExternalMcpServers } from "../external-mcp-servers.js";
import {
  FEISHU_PROJECT_BOARD_CAPABILITIES,
  FEISHU_PROJECT_MCP_CONFIG_URL,
  FEISHU_PROJECT_MCP_ENDPOINT_DEFAULT,
  type BoardTaskItem,
  type BoardTaskSummary,
} from "./task-board-types.js";
import { buildRequirementDetailResult, type BoardTaskRequirementDetail } from "./task-requirement-detail.js";

const REQUEST_TIMEOUT_MS = Number.parseInt(process.env.FEISHU_PROJECT_MCP_TIMEOUT_MS ?? "60000", 10) || 60_000;

type ResolvedFeishuMcp =
  | { kind: "http" | "sse"; name: string; url: string; headers?: Record<string, string> }
  | { kind: "stdio"; name: string; command: string; args: string[]; env?: Record<string, string> };

let cachedClient: Client | null = null;
let cachedKey: string | null = null;
let connecting: Promise<Client> | null = null;

export function resetFeishuProjectMcpClient(): void {
  if (!cachedClient) return;
  const client = cachedClient;
  cachedClient = null;
  cachedKey = null;
  void client.close().catch(() => {});
}

export function resolveFeishuProjectMcpConfig(): ResolvedFeishuMcp | null {
  const servers = parseExternalMcpServers(loadGlobalRuntimeConfig());
  for (const [name, server] of Object.entries(servers)) {
    if (isFeishuProjectServerName(name)) {
      return toResolved(name, server);
    }
    if ((server.type === "http" || server.type === "sse") && isFeishuProjectUrl(server.url)) {
      return toResolved(name, server);
    }
  }

  // 允许环境变量直连（本地调试）
  const envUrl = process.env.FEISHU_PROJECT_MCP_URL?.trim();
  if (envUrl) {
    return {
      kind: "http",
      name: "feishu-project-env",
      url: envUrl.replace(/\/$/, ""),
    };
  }
  return null;
}

function toResolved(
  name: string,
  server: ReturnType<typeof parseExternalMcpServers>[string],
): ResolvedFeishuMcp {
  if (server.type === "http" || server.type === "sse") {
    return {
      kind: server.type,
      name,
      url: server.url.replace(/\/$/, ""),
      headers: server.headers,
    };
  }
  return {
    kind: "stdio",
    name,
    command: server.command,
    args: server.args ?? [],
    env: server.env,
  };
}

function isFeishuProjectServerName(name: string): boolean {
  return /feishu[-_]?project|meego|飞书项目|lark[-_]?project/i.test(name);
}

function isFeishuProjectUrl(url: string): boolean {
  return /project\.feishu\.cn\/mcp/i.test(url) || /mcp_server\/v1/i.test(url);
}

function configCacheKey(config: ResolvedFeishuMcp): string {
  if (config.kind === "stdio") {
    return `stdio:${config.command}:${(config.args ?? []).join(" ")}`;
  }
  return `${config.kind}:${config.url}:${JSON.stringify(config.headers ?? {})}`;
}

async function getClient(): Promise<Client> {
  const config = resolveFeishuProjectMcpConfig();
  if (!config) {
    throw new FeishuProjectConfigError("未配置飞书项目 MCP");
  }
  const key = configCacheKey(config);
  if (cachedClient && cachedKey === key) return cachedClient;
  if (cachedClient) resetFeishuProjectMcpClient();
  if (connecting) return connecting;

  connecting = (async () => {
    const client = new Client({ name: "tech-cc-hub-feishu-project-board", version: "1.0.0" });
    if (config.kind === "stdio") {
      const transport = new StdioClientTransport({
        command: config.command,
        args: config.args,
        env: config.env,
      });
      await client.connect(transport);
    } else if (config.kind === "sse") {
      const headers = config.headers ?? {};
      const transport = new SSEClientTransport(new URL(config.url), {
        eventSourceInit: { headers } as ConstructorParameters<typeof EventSource>[1] & {
          headers?: Record<string, string>;
        },
        requestInit: { headers },
      });
      await client.connect(transport);
    } else {
      const transport = new StreamableHTTPClientTransport(new URL(config.url), {
        requestInit: config.headers ? { headers: config.headers } : undefined,
      });
      await client.connect(transport);
    }
    cachedClient = client;
    cachedKey = key;
    connecting = null;
    return client;
  })();

  try {
    return await connecting;
  } catch (error) {
    connecting = null;
    cachedClient = null;
    cachedKey = null;
    throw error;
  }
}

export class FeishuProjectConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeishuProjectConfigError";
  }
}

type ToolCallResult = {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
};

function parseToolText(result: unknown): unknown {
  const r = result as ToolCallResult | undefined;
  if (!r || !Array.isArray(r.content)) return null;
  const textItem = r.content.find((item) => item && item.type === "text" && typeof item.text === "string");
  if (!textItem?.text) return null;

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

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  const client = await getClient();
  const result = await client.callTool({ name, arguments: args }, undefined, {
    timeout: REQUEST_TIMEOUT_MS,
    resetTimeoutOnProgress: false,
  });
  if ((result as ToolCallResult).isError) {
    const text = parseToolText(result);
    const message =
      (text && typeof text === "object" && "raw" in text && typeof (text as { raw: unknown }).raw === "string"
        ? (text as { raw: string }).raw
        : null)
      || (typeof text === "string" ? text : null)
      || `飞书项目 MCP 工具 ${name} 返回错误`;
    throw new Error(message);
  }
  return parseToolText(result);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asText(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function pickText(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const direct = asText(record[key]);
    if (direct) return direct;
    // 常见嵌套：{ name: { value / label / text } }
    const nested = asRecord(record[key]);
    if (nested) {
      const nestedText = asText(nested.value) || asText(nested.label) || asText(nested.text) || asText(nested.name);
      if (nestedText) return nestedText;
    }
  }
  return undefined;
}

function extractItems(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return [];
  const candidates = [
    record.items,
    record.list,
    record.data,
    record.todos,
    record.work_items,
    record.workItems,
    record.results,
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
    const nested = asRecord(candidate);
    if (nested) {
      const nestedList = nested.items || nested.list || nested.data;
      if (Array.isArray(nestedList)) return nestedList;
    }
  }
  // list_todo 偶发 { list: { data: [...] } }
  const listObj = asRecord(record.list);
  if (listObj) {
    for (const key of ["data", "items", "list", "records"]) {
      if (Array.isArray(listObj[key])) return listObj[key] as unknown[];
    }
  }
  return [];
}

function mapWorkItem(raw: unknown): BoardTaskItem | null {
  const record = asRecord(raw);
  if (!record) return null;

  const workItemInfo = asRecord(record.work_item_info) ?? asRecord(record.workItemInfo);
  // list_todo 里节点子任务会挂 sub_task_info；父工作项仍在 work_item_info
  const subTaskInfo = asRecord(record.sub_task_info) ?? asRecord(record.subTaskInfo);
  const schedule = asRecord(record.schedule);
  const nodeInfo = asRecord(record.node_info) ?? asRecord(record.nodeInfo);
  const stateInfo = asRecord(record.state_info) ?? asRecord(record.stateInfo);

  const parentWorkItemId = pickText(record, [
    "taskId",
    "work_item_id",
    "workItemId",
    "id",
    "ID",
  ]) || (workItemInfo
    ? pickText(workItemInfo, ["work_item_id", "workItemId", "id", "ID"])
    : undefined);

  const workItemName = pickText(record, [
    "taskContent",
    "name",
    "title",
    "工作项名称",
    "名称",
  ]) || (workItemInfo
    ? pickText(workItemInfo, ["work_item_name", "workItemName", "name", "title"])
    : undefined);
  const nodeName = nodeInfo
    ? pickText(nodeInfo, ["node_name", "nodeName", "name"])
    : undefined;

  const subTaskId = subTaskInfo
    ? pickText(subTaskInfo, ["id", "sub_task_id", "subTaskId", "work_item_id", "workItemId"])
    : undefined;
  const subTaskName = subTaskInfo
    ? pickText(subTaskInfo, ["name", "title", "sub_task_name", "subTaskName"])
    : undefined;
  const isSubTask = Boolean(subTaskId || subTaskName);

  // 子任务行：用子任务自身 id/名称，避免被父需求 id 去重吞掉
  const taskId = isSubTask ? (subTaskId || parentWorkItemId) : parentWorkItemId;
  const taskContent = isSubTask
    ? (subTaskName || workItemName || nodeName)
    : (workItemName || nodeName);
  if (!taskId && !taskContent) return null;

  const projectId = pickText(record, [
    "projectId",
    "project_key",
    "projectKey",
    "simple_name",
    "simpleName",
    "space_id",
  ]);
  const projectName = pickText(record, [
    "projectName",
    "project_name",
    "space_name",
    "spaceName",
    "空间名称",
  ]);
  const dueDate = pickText(record, [
    "dueDate",
    "due_date",
    "deadline",
    "截止日期",
    "排期结束",
    "end_time",
    "endTime",
  ]) || (schedule ? pickText(schedule, ["end_time", "endTime", "due_date", "dueDate"]) : undefined);
  const startDate = pickText(record, [
    "startDate",
    "start_date",
    "开始日期",
    "start_time",
    "startTime",
  ]) || (schedule ? pickText(schedule, ["start_time", "startTime", "start_date", "startDate"]) : undefined);
  const parentTypeKey = pickText(record, [
    "taskTypeName",
    "work_item_type",
    "workItemType",
    "type",
    "类型",
  ]) || (workItemInfo
    ? pickText(workItemInfo, ["work_item_type_key", "workItemTypeKey", "type"])
    : undefined);
  const rawTypeKey = isSubTask ? "sub_task" : parentTypeKey;
  const taskTypeName = mapFeishuWorkItemTypeLabel(rawTypeKey);
  const viewUrl = pickText(record, [
    "viewUrl",
    "url",
    "link",
    "detail_url",
    "detailUrl",
  ]) || buildFeishuWorkItemUrl(projectId, rawTypeKey, taskId);
  const executorName = pickText(record, [
    "executorName",
    "assignee",
    "owner",
    "负责人",
    "current_owner",
  ]);

  // 状态优先用 state_info；节点放到 sprintName，对应面板「迭代/节点」列
  const resolvedStatus = pickText(record, [
    "taskStatusName",
    "status",
    "状态",
    "work_item_status",
    "state",
  ])
    || (stateInfo
      ? pickText(stateInfo, ["start_state_key_name", "end_state_key_name", "state_name", "name"])
      : undefined)
    || undefined;

  // 子任务：节点列展示父工作项名，便于区分同名子任务
  const sprintName = isSubTask
    ? (nodeName || (workItemName && workItemName !== taskContent ? workItemName : undefined))
    : nodeName;

  return {
    taskId,
    taskContent,
    projectId,
    projectName,
    dueDate,
    startDate,
    taskStatusName: resolvedStatus || undefined,
    taskTypeName,
    sourceTypeKey: rawTypeKey,
    sprintName,
    viewUrl,
    executorName,
    isDone: false,
  };
}

function mapFeishuWorkItemTypeLabel(typeKey?: string): string | undefined {
  if (!typeKey) return undefined;
  switch (typeKey) {
    case "story":
      return "需求";
    case "issue":
    case "bug":
      return "缺陷";
    case "task":
    case "sub_task":
      return "子任务";
    default:
      // 自定义类型 key 很长时不直接展示原始 hash
      return /^[a-f0-9]{16,}$/i.test(typeKey) ? "工作项" : typeKey;
  }
}

function buildFeishuWorkItemUrl(
  projectKey?: string,
  typeKey?: string,
  workItemId?: string,
): string | undefined {
  const project = projectKey?.trim();
  const type = typeKey?.trim() || "story";
  const id = workItemId?.trim();
  if (!project || !id) return undefined;
  return `https://project.feishu.cn/${encodeURIComponent(project)}/${encodeURIComponent(type)}/detail/${encodeURIComponent(id)}`;
}

function mapItems(payload: unknown): BoardTaskItem[] {
  const items: BoardTaskItem[] = [];
  const seen = new Set<string>();
  for (const raw of extractItems(payload)) {
    const item = mapWorkItem(raw);
    if (!item) continue;
    const record = asRecord(raw);
    const nodeInfo = record
      ? (asRecord(record.node_info) ?? asRecord(record.nodeInfo))
      : null;
    const nodeStateKey = nodeInfo
      ? pickText(nodeInfo, ["node_state_key", "nodeStateKey", "node_key", "nodeKey"])
      : undefined;
    // 同一父工作项可对应多个节点待办 / 多个子任务，不能只用 work_item_id 去重
    const key = [
      item.taskId?.trim() || `content:${item.taskContent || ""}`,
      item.sourceTypeKey || "",
      item.sprintName || "",
      nodeStateKey || "",
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  return items;
}

function isSameLocalDay(value: string | undefined, now = new Date()): boolean {
  if (!value) return false;
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) {
    // 纯日期 YYYY-MM-DD
    const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return false;
    return (
      Number(m[1]) === now.getFullYear()
      && Number(m[2]) === now.getMonth() + 1
      && Number(m[3]) === now.getDate()
    );
  }
  const d = new Date(ts);
  return (
    d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate()
  );
}

async function listTodoAction(action: "todo" | "overdue" | "this_week"): Promise<BoardTaskItem[]> {
  const payload = await callTool("list_todo", {
    page_num: 1,
    action,
  });
  return mapItems(payload);
}

function collectTextValues(value: unknown, depth = 0): string[] {
  if (depth > 4 || value == null) return [];
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return [String(value)];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectTextValues(item, depth + 1));
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const preferredKeys = [
      "text",
      "value",
      "label",
      "name",
      "content",
      "description",
      "desc",
      "field_value",
      "fieldValue",
    ];
    const preferred: string[] = [];
    for (const key of preferredKeys) {
      if (key in record) preferred.push(...collectTextValues(record[key], depth + 1));
    }
    if (preferred.length > 0) return preferred;
    return Object.values(record).flatMap((item) => collectTextValues(item, depth + 1));
  }
  return [];
}

function extractFeishuDescription(brief: Record<string, unknown>): string | undefined {
  const direct = pickText(brief, [
    "description",
    "desc",
    "detail",
    "content",
    "需求描述",
    "描述",
  ]);
  if (direct) return direct;

  const fields = brief.fields ?? brief.field_values ?? brief.fieldValues ?? brief.data;
  if (!fields) return undefined;

  if (Array.isArray(fields)) {
    for (const item of fields) {
      const record = asRecord(item);
      if (!record) continue;
      const key = pickText(record, ["field_key", "fieldKey", "key", "name", "label"])?.toLowerCase() || "";
      if (/desc|description|detail|需求|描述|说明|content|正文/.test(key)) {
        const texts = collectTextValues(record.field_value ?? record.fieldValue ?? record.value ?? record);
        if (texts.length > 0) return texts.join("\n");
      }
    }
  } else {
    const record = asRecord(fields);
    if (record) {
      for (const [key, value] of Object.entries(record)) {
        if (/desc|description|detail|需求|描述|说明|content|正文/i.test(key)) {
          const texts = collectTextValues(value);
          if (texts.length > 0) return texts.join("\n");
        }
      }
    }
  }
  return undefined;
}

function formatCommentsPreview(payload: unknown): string | undefined {
  const items = extractItems(payload);
  if (items.length === 0) {
    const record = asRecord(payload);
    const nested = record
      ? extractItems(record.comments ?? record.list ?? record.data ?? record.items)
      : [];
    if (nested.length === 0) return undefined;
    return formatCommentLines(nested.slice(0, 5));
  }
  return formatCommentLines(items.slice(0, 5));
}

function formatCommentLines(items: unknown[]): string | undefined {
  const lines: string[] = [];
  for (const item of items) {
    const record = asRecord(item);
    if (!record) continue;
    const author = pickText(record, ["user_name", "userName", "name", "author", "operator"]) || "未知";
    const content = collectTextValues(
      record.content ?? record.comment ?? record.text ?? record.message,
    ).join(" ").trim();
    if (!content) continue;
    lines.push(`- ${author}: ${content.slice(0, 240)}${content.length > 240 ? "…" : ""}`);
  }
  return lines.length > 0 ? lines.join("\n") : undefined;
}

/**
 * 拉取飞书工作项概况 + 近期评论，用于执行前注入需求正文。
 * 失败不抛错，返回 thin 详情以便 UI 走补充框。
 */
export async function fetchFeishuTaskRequirementDetail(input: {
  taskId: string;
  title?: string;
  projectId?: string;
  sourceTypeKey?: string;
  viewUrl?: string;
}): Promise<BoardTaskRequirementDetail> {
  const taskId = input.taskId.trim();
  const fallbackTitle = (input.title || "").trim() || "（无标题任务）";
  const projectKey = (input.projectId || "").trim();

  if (!resolveFeishuProjectMcpConfig()) {
    return buildRequirementDetailResult({
      provider: "feishu-project",
      taskId,
      title: fallbackTitle,
      fetched: false,
      fields: {
        viewUrl: input.viewUrl,
        rawError: "未配置飞书项目 MCP",
      },
      requirementBody: fallbackTitle,
    });
  }

  try {
    const briefArgs: Record<string, unknown> = {
      work_item_id: taskId,
      fields: ["_all"],
    };
    if (projectKey) briefArgs.project_key = projectKey;
    if (input.viewUrl?.trim()) briefArgs.url = input.viewUrl.trim();

    const [briefPayload, commentsPayload] = await Promise.all([
      callTool("get_workitem_brief", briefArgs),
      callTool("list_workitem_comments", {
        work_item_id: taskId,
        ...(projectKey ? { project_key: projectKey } : {}),
        page_size: 5,
      }).catch(() => null),
    ]);

    const briefRoot = asRecord(briefPayload) ?? {};
    const workItem = asRecord(briefRoot.work_item_info)
      ?? asRecord(briefRoot.workItemInfo)
      ?? asRecord(briefRoot.data)
      ?? briefRoot;
    const mapped = mapWorkItem(briefRoot) ?? mapWorkItem(workItem);
    const title = mapped?.taskContent
      || pickText(workItem, ["work_item_name", "workItemName", "name", "title"])
      || fallbackTitle;
    const description = extractFeishuDescription(briefRoot) || extractFeishuDescription(workItem);
    const commentsPreview = commentsPayload ? formatCommentsPreview(commentsPayload) : undefined;
    const viewUrl = mapped?.viewUrl || input.viewUrl;

    return buildRequirementDetailResult({
      provider: "feishu-project",
      taskId,
      title,
      fetched: true,
      fields: {
        description,
        commentsPreview,
        viewUrl,
      },
    });
  } catch (error) {
    resetFeishuProjectMcpClient();
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[feishu-project] requirement detail failed:", message);
    return buildRequirementDetailResult({
      provider: "feishu-project",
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

function emptySummary(partial: Partial<BoardTaskSummary>): BoardTaskSummary {
  return {
    provider: "feishu-project",
    capabilities: FEISHU_PROJECT_BOARD_CAPABILITIES,
    authed: false,
    success: false,
    executing: [],
    today: [],
    overdue: [],
    defects: [],
    pending: [],
    ...partial,
  };
}

function isFeishuDefectItem(item: BoardTaskItem): boolean {
  const typeKey = (item.sourceTypeKey || "").trim().toLowerCase();
  if (typeKey === "issue" || typeKey === "bug") return true;
  const label = (item.taskTypeName || "").trim();
  return label === "缺陷" || /^bug$/i.test(label);
}

function splitFeishuTodoAndDefects(items: BoardTaskItem[]): {
  executing: BoardTaskItem[];
  defects: BoardTaskItem[];
} {
  const executing: BoardTaskItem[] = [];
  const defects: BoardTaskItem[] = [];
  const seenDefect = new Set<string>();
  for (const item of items) {
    if (isFeishuDefectItem(item)) {
      const key = item.taskId?.trim() || `content:${item.taskContent || ""}`;
      if (seenDefect.has(key)) continue;
      seenDefect.add(key);
      defects.push(item);
    } else {
      executing.push(item);
    }
  }
  return { executing, defects };
}

export async function fetchFeishuProjectTaskSummary(): Promise<BoardTaskSummary> {
  const config = resolveFeishuProjectMcpConfig();
  if (!config) {
    return emptySummary({
      needsConfigGuide: true,
      configGuideUrl: FEISHU_PROJECT_MCP_CONFIG_URL,
      message: `尚未配置飞书项目 MCP。请先在配置页完成授权，并在全局 mcpServers 中添加（示例：{ "type": "http", "url": "${FEISHU_PROJECT_MCP_ENDPOINT_DEFAULT}", "headers": { "X-Mcp-Token": "..." } }）。仅写 url 也可识别。`,
    });
  }

  console.log("[feishu-project-task] fetching summary via MCP...", {
    name: config.name,
    kind: config.kind,
    timeoutMs: REQUEST_TIMEOUT_MS,
  });

  try {
    const settled = await Promise.allSettled([
      listTodoAction("todo"),
      listTodoAction("overdue"),
      listTodoAction("this_week"),
    ]);

    const [todoResult, overdueResult, weekResult] = settled;
    const failureMessages = settled
      .map((result, index) => {
        if (result.status !== "rejected") return null;
        const labels = ["待办", "逾期", "本周待办"];
        const message = result.reason instanceof Error ? result.reason.message : String(result.reason);
        return `${labels[index]}: ${message}`;
      })
      .filter((message): message is string => Boolean(message));

    if (failureMessages.length === settled.length) {
      resetFeishuProjectMcpClient();
      const authHint = failureMessages.some((message) => /auth|oauth|401|403|未授权|登录|token/i.test(message));
      return emptySummary({
        authed: !authHint,
        success: false,
        needsConfigGuide: authHint,
        configGuideUrl: authHint ? FEISHU_PROJECT_MCP_CONFIG_URL : undefined,
        message: authHint
          ? `飞书项目 MCP 鉴权失败：${failureMessages[0]}。请按配置说明完成授权。`
          : `飞书项目 MCP 查询失败：${failureMessages[0]}`,
      });
    }

    const todoRaw = todoResult.status === "fulfilled" ? todoResult.value : [];
    const overdueRaw = overdueResult.status === "fulfilled" ? overdueResult.value : [];
    const weekItems = weekResult.status === "fulfilled" ? weekResult.value : [];
    const { executing, defects } = splitFeishuTodoAndDefects(todoRaw);
    // 逾期/本周里若还有未出现在待办里的缺陷，一并并入缺陷区
    const defectKeys = new Set(defects.map((item) => item.taskId?.trim() || `content:${item.taskContent || ""}`));
    for (const item of [...overdueRaw, ...weekItems]) {
      if (!isFeishuDefectItem(item)) continue;
      const key = item.taskId?.trim() || `content:${item.taskContent || ""}`;
      if (defectKeys.has(key)) continue;
      defectKeys.add(key);
      defects.push(item);
    }
    const overdue = overdueRaw.filter((item) => !isFeishuDefectItem(item));
    // 飞书网页「本周到期」对应 list_todo(this_week)；今日有排期的再叠一层兜底
    const todayFromWeek = (weekItems.length > 0 ? weekItems : executing.filter((item) => isSameLocalDay(item.dueDate)))
      .filter((item) => !isFeishuDefectItem(item));

    const partialMessage = failureMessages.length > 0
      ? `部分查询失败：${failureMessages.join("；")}`
      : undefined;

    console.log("[feishu-project-task] summary ok", {
      executing: executing.length,
      today: todayFromWeek.length,
      overdue: overdue.length,
      defects: defects.length,
      partialFailures: failureMessages.length,
    });

    return {
      provider: "feishu-project",
      capabilities: FEISHU_PROJECT_BOARD_CAPABILITIES,
      authed: true,
      success: true,
      message: partialMessage,
      executing,
      today: todayFromWeek,
      overdue,
      defects,
      pending: [],
    };
  } catch (error) {
    resetFeishuProjectMcpClient();
    const message = error instanceof Error ? error.message : String(error);
    const authHint = /auth|oauth|401|403|未授权|登录|token|未配置/i.test(message);
    return emptySummary({
      authed: !authHint,
      success: false,
      needsConfigGuide: authHint || error instanceof FeishuProjectConfigError,
      configGuideUrl: FEISHU_PROJECT_MCP_CONFIG_URL,
      message,
    });
  }
}
