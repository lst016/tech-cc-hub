import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { getFeishuMcpConfigFromHub } from "./hub-transport.mjs";
import {
  emptyFeishuSummary,
  FEISHU_PROJECT_BOARD_CAPABILITIES,
  FEISHU_PROJECT_MCP_CONFIG_URL,
  FEISHU_PROJECT_MCP_ENDPOINT_DEFAULT,
} from "./types.mjs";

const REQUEST_TIMEOUT_MS = Number.parseInt(process.env.FEISHU_PROJECT_MCP_TIMEOUT_MS ?? "60000", 10) || 60_000;

let cachedClient = null;
let cachedKey = null;

function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

function asText(value) {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function pickText(record, keys) {
  if (!record) return undefined;
  for (const key of keys) {
    const direct = asText(record[key]);
    if (direct) return direct;
    const nested = asRecord(record[key]);
    if (nested) {
      const nestedText = asText(nested.value) || asText(nested.label) || asText(nested.text) || asText(nested.name);
      if (nestedText) return nestedText;
    }
  }
  return undefined;
}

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
      return textItem.text;
    }
  }
  return parsed;
}

function extractItems(payload) {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return [];
  for (const key of ["items", "list", "data", "todos", "work_items", "workItems", "results"]) {
    if (Array.isArray(record[key])) return record[key];
    const nested = asRecord(record[key]);
    if (nested) {
      for (const nestedKey of ["items", "list", "data"]) {
        if (Array.isArray(nested[nestedKey])) return nested[nestedKey];
      }
    }
  }
  return [];
}

function mapWorkItem(raw) {
  const record = asRecord(raw);
  if (!record) return null;
  const workItemInfo = asRecord(record.work_item_info) ?? asRecord(record.workItemInfo);
  const subTaskInfo = asRecord(record.sub_task_info) ?? asRecord(record.subTaskInfo);
  const nodeInfo = asRecord(record.node_info) ?? asRecord(record.nodeInfo);
  const stateInfo = asRecord(record.state_info) ?? asRecord(record.stateInfo);
  const parentWorkItemId = pickText(record, ["taskId", "work_item_id", "workItemId", "id"])
    || (workItemInfo ? pickText(workItemInfo, ["work_item_id", "workItemId", "id"]) : undefined);
  const workItemName = pickText(record, ["taskContent", "name", "title"])
    || (workItemInfo ? pickText(workItemInfo, ["work_item_name", "workItemName", "name", "title"]) : undefined);
  const subTaskId = subTaskInfo ? pickText(subTaskInfo, ["id", "sub_task_id", "subTaskId"]) : undefined;
  const subTaskName = subTaskInfo ? pickText(subTaskInfo, ["name", "title"]) : undefined;
  const isSubTask = Boolean(subTaskId || subTaskName);
  const taskId = isSubTask ? (subTaskId || parentWorkItemId) : parentWorkItemId;
  const taskContent = isSubTask ? (subTaskName || workItemName) : workItemName;
  if (!taskId && !taskContent) return null;
  const typeKey = pickText(record, ["sourceTypeKey", "work_item_type_key", "workItemTypeKey", "type_key"])
    || (workItemInfo ? pickText(workItemInfo, ["work_item_type_key", "type_key", "type"]) : undefined);
  return {
    taskId,
    taskContent,
    projectId: pickText(record, ["projectId", "project_key", "projectKey", "simple_name"])
      || (workItemInfo ? pickText(workItemInfo, ["project_key", "projectKey", "simple_name"]) : undefined),
    projectName: pickText(record, ["projectName", "project_name", "space_name"])
      || (workItemInfo ? pickText(workItemInfo, ["project_name", "space_name"]) : undefined),
    taskTypeName: pickText(record, ["taskTypeName", "work_item_type_name", "type_name"]) || typeKey,
    taskStatusName: pickText(record, ["taskStatusName", "status", "state"])
      || (stateInfo ? pickText(stateInfo, ["state_name", "name"]) : undefined),
    sprintName: nodeInfo ? pickText(nodeInfo, ["node_name", "nodeName", "name"]) : undefined,
    dueDate: pickText(record, ["dueDate", "due_date", "deadline"]),
    startDate: pickText(record, ["startDate", "start_date"]),
    viewUrl: pickText(record, ["viewUrl", "url", "web_url"]),
    sourceTypeKey: typeKey,
  };
}

function isFeishuDefectItem(item) {
  const typeKey = String(item?.sourceTypeKey || "").toLowerCase();
  const typeName = String(item?.taskTypeName || "").toLowerCase();
  return typeKey === "issue" || /缺陷|bug|issue/.test(typeName);
}

function configKey(config) {
  if (config.kind === "stdio") return `stdio:${config.command}:${(config.args || []).join(" ")}`;
  return `${config.kind}:${config.url}`;
}

async function getClient() {
  const config = await getFeishuMcpConfigFromHub();
  if (!config) return null;
  const key = configKey(config);
  if (cachedClient && cachedKey === key) return cachedClient;
  if (cachedClient) {
    void cachedClient.close().catch(() => {});
    cachedClient = null;
  }

  const client = new Client({ name: "task-board-plugin-feishu", version: "1.0.0" });
  if (config.kind === "stdio") {
    await client.connect(new StdioClientTransport({
      command: config.command,
      args: config.args || [],
      env: { ...process.env, ...(config.env || {}) },
    }));
  } else if (config.kind === "sse") {
    await client.connect(new SSEClientTransport(new URL(config.url), {
      eventSourceInit: { headers: config.headers || {} },
      requestInit: { headers: config.headers || {} },
    }));
  } else {
    await client.connect(new StreamableHTTPClientTransport(new URL(config.url), {
      requestInit: { headers: config.headers || {} },
    }));
  }
  cachedClient = client;
  cachedKey = key;
  return client;
}

async function callTool(name, args) {
  const client = await getClient();
  if (!client) throw new Error("飞书项目 MCP 未配置");
  const result = await client.callTool({ name, arguments: args }, undefined, {
    timeout: REQUEST_TIMEOUT_MS,
    resetTimeoutOnProgress: false,
  });
  return parseToolText(result);
}

async function listTodoAction(action) {
  const payload = await callTool("list_todo", { type: action });
  return extractItems(payload).map(mapWorkItem).filter(Boolean);
}

export async function fetchFeishuSummary() {
  const config = await getFeishuMcpConfigFromHub().catch(() => null);
  if (!config) {
    return emptyFeishuSummary({
      needsConfigGuide: true,
      configGuideUrl: FEISHU_PROJECT_MCP_CONFIG_URL,
      message: `尚未配置飞书项目 MCP。示例：{ "type": "http", "url": "${FEISHU_PROJECT_MCP_ENDPOINT_DEFAULT}", "headers": { "X-Mcp-Token": "..." } }`,
    });
  }

  try {
    const settled = await Promise.allSettled([
      listTodoAction("todo"),
      listTodoAction("overdue"),
      listTodoAction("this_week"),
    ]);
    const failureMessages = settled
      .map((result, index) => {
        if (result.status !== "rejected") return null;
        const labels = ["待办", "逾期", "本周待办"];
        return `${labels[index]}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`;
      })
      .filter(Boolean);

    if (failureMessages.length === settled.length) {
      cachedClient = null;
      cachedKey = null;
      return emptyFeishuSummary({
        success: false,
        message: `飞书项目 MCP 查询失败：${failureMessages[0]}`,
        needsConfigGuide: /auth|oauth|401|403|未授权|登录|token/i.test(failureMessages[0]),
        configGuideUrl: FEISHU_PROJECT_MCP_CONFIG_URL,
      });
    }

    const todoRaw = settled[0].status === "fulfilled" ? settled[0].value : [];
    const overdueRaw = settled[1].status === "fulfilled" ? settled[1].value : [];
    const weekItems = settled[2].status === "fulfilled" ? settled[2].value : [];
    const executing = [];
    const defects = [];
    const seenDefect = new Set();
    for (const item of todoRaw) {
      if (isFeishuDefectItem(item)) {
        const key = item.taskId || `content:${item.taskContent || ""}`;
        if (seenDefect.has(key)) continue;
        seenDefect.add(key);
        defects.push(item);
      } else {
        executing.push(item);
      }
    }
    for (const item of [...overdueRaw, ...weekItems]) {
      if (!isFeishuDefectItem(item)) continue;
      const key = item.taskId || `content:${item.taskContent || ""}`;
      if (seenDefect.has(key)) continue;
      seenDefect.add(key);
      defects.push(item);
    }

    return {
      provider: "feishu-project",
      capabilities: FEISHU_PROJECT_BOARD_CAPABILITIES,
      authed: true,
      success: true,
      message: failureMessages.length ? `部分查询失败：${failureMessages.join("；")}` : undefined,
      executing,
      today: weekItems.filter((item) => !isFeishuDefectItem(item)),
      overdue: overdueRaw.filter((item) => !isFeishuDefectItem(item)),
      defects,
      pending: [],
    };
  } catch (error) {
    return emptyFeishuSummary({
      success: false,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

function collectTextValues(value, depth = 0) {
  if (depth > 4 || value == null) return [];
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (typeof value === "number" || typeof value === "boolean") return [String(value)];
  if (Array.isArray(value)) return value.flatMap((item) => collectTextValues(item, depth + 1));
  if (typeof value !== "object") return [];
  const record = value;
  const preferredKeys = ["text", "value", "label", "name", "content", "description", "desc", "field_value", "fieldValue"];
  const preferred = preferredKeys.flatMap((key) => key in record ? collectTextValues(record[key], depth + 1) : []);
  return preferred.length ? preferred : Object.values(record).flatMap((item) => collectTextValues(item, depth + 1));
}

function extractDescription(brief) {
  const direct = pickText(brief, ["description", "desc", "detail", "content", "需求描述", "描述"]);
  if (direct) return direct;
  const fields = brief?.fields || brief?.field_values || brief?.fieldValues || brief?.data;
  if (Array.isArray(fields)) {
    for (const item of fields) {
      const record = asRecord(item);
      const key = record ? pickText(record, ["field_key", "fieldKey", "key", "name", "label"]) || "" : "";
      if (/desc|description|detail|需求|描述|说明|content|正文/i.test(key)) {
        const values = collectTextValues(record.field_value ?? record.fieldValue ?? record.value ?? record);
        if (values.length) return values.join("\n");
      }
    }
  } else if (asRecord(fields)) {
    for (const [key, value] of Object.entries(fields)) {
      if (/desc|description|detail|需求|描述|说明|content|正文/i.test(key)) {
        const values = collectTextValues(value);
        if (values.length) return values.join("\n");
      }
    }
  }
  return "";
}

function commentsPreview(payload) {
  const items = extractItems(payload).slice(0, 5);
  const lines = items.map((item) => {
    const record = asRecord(item);
    if (!record) return "";
    const author = pickText(record, ["user_name", "userName", "name", "author", "operator"]) || "未知";
    const content = collectTextValues(record.content ?? record.comment ?? record.text ?? record.message).join(" ").trim();
    return content ? `- ${author}: ${content.slice(0, 240)}${content.length > 240 ? "…" : ""}` : "";
  }).filter(Boolean);
  return lines.join("\n");
}

export async function fetchFeishuRequirementBody(task) {
  const title = String(task?.taskContent || "").trim() || "（无标题任务）";
  const taskId = String(task?.taskId || "").trim();
  if (!taskId) return title;
  try {
    const projectKey = String(task?.projectId || "").trim();
    const brief = asRecord(await callTool("get_workitem_brief", {
      work_item_id: taskId,
      fields: ["_all"],
      ...(projectKey ? { project_key: projectKey } : {}),
      ...(task?.viewUrl ? { url: task.viewUrl } : {}),
    })) || {};
    const comments = await callTool("list_workitem_comments", {
      work_item_id: taskId,
      ...(projectKey ? { project_key: projectKey } : {}),
      page_size: 5,
    }).catch(() => null);
    const description = extractDescription(brief);
    const preview = commentsPreview(comments);
    const sections = [`# ${title}`, ""];
    if (description) sections.push("## 需求描述", description, "");
    if (preview) sections.push("## 近期评论", preview, "");
    if (task.viewUrl) sections.push("## 链接", task.viewUrl, "");
    return sections.join("\n").trim() || title;
  } catch {
    return title;
  }
}
