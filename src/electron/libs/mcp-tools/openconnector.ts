import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

import { getEmbeddedConnectorRuntimeManager } from "../connector-center/embedded-runtime-accessor.js";
import { WantaCloudAgentConnector } from "../wanta-cloud/agent-connector.js";
import { toTextToolResult } from "./tool-result.js";

const OPENCONNECTOR_MCP_SERVER_NAME = "tech-cc-hub-openconnector";
const OPENCONNECTOR_MCP_SERVER_VERSION = "2.0.0";
const defaultWantaCloudConnector = new WantaCloudAgentConnector();

type WantaCloudConnectorClient = Pick<
  WantaCloudAgentConnector,
  "isAvailable" | "listApps" | "searchActions" | "inspectActions" | "callAction"
>;

type ConnectorBackend = "openconnector-cloud" | "embedded-openconnector";

async function invokeOpenConnector(pathname: string, init?: { method?: string; body?: unknown }): Promise<unknown> {
  const runtime = getEmbeddedConnectorRuntimeManager();
  if (!runtime) throw new Error("内置 OpenConnector 运行时尚未初始化。");
  const response = await runtime.request(pathname, init);
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try { body = JSON.parse(text); } catch { body = text; }
  }
  if (!response.ok) {
    const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
    throw new Error(typeof record.message === "string" ? record.message : `OpenConnector request failed: HTTP ${response.status}`);
  }
  if (body && typeof body === "object" && (body as Record<string, unknown>).success === true && "data" in (body as Record<string, unknown>)) {
    return (body as { data: unknown }).data;
  }
  return body;
}

async function invokeActiveConnector<T>(wantaCloudConnector: WantaCloudConnectorClient, input: {
  cloud: () => Promise<T>;
  local: () => Promise<T>;
}): Promise<{ backend: ConnectorBackend; output: T }> {
  if (await wantaCloudConnector.isAvailable()) {
    return { backend: "openconnector-cloud", output: await input.cloud() };
  }
  return { backend: "embedded-openconnector", output: await input.local() };
}

export const OPENCONNECTOR_TOOL_NAMES = [
  "openconnector_list_apps",
  "openconnector_search_actions",
  "openconnector_inspect_actions",
  "openconnector_call_action",
] as const;

export function getOpenConnectorMcpServer(input: {
  wantaCloudConnector?: WantaCloudConnectorClient;
} = {}): McpSdkServerConfigWithInstance {
  const wantaCloudConnector = input.wantaCloudConnector ?? defaultWantaCloudConnector;
  const listAppsHandler = tool(
    "openconnector_list_apps",
    "列出当前 OpenConnector 云端工作区已连接的平台和账号；云端未登录时兼容本机 OpenConnector。只有在用户询问连接状态或明确要求验证连接器时调用。",
    { service: z.string().trim().min(1).optional().describe("可选服务标识，例如 gmail") },
    async ({ service }) => {
      try {
        const result = await invokeActiveConnector(wantaCloudConnector, {
          cloud: async () => await wantaCloudConnector.listApps(service),
          local: async () => {
            const apps = await invokeOpenConnector("/api/connections");
            return Array.isArray(apps) && service
              ? apps.filter((app) => app && typeof app === "object" && (app as { service?: unknown }).service === service)
              : apps;
          },
        });
        return toTextToolResult({ action: "openconnector_list_apps", success: true, ...result });
      } catch (error) {
        return toTextToolResult({ action: "openconnector_list_apps", success: false, error: error instanceof Error ? error.message : "读取连接器账号失败" }, true);
      }
    },
  );

  const searchActionsHandler = tool(
    "openconnector_search_actions",
    "按自然语言搜索当前 OpenConnector 云端连接器动作。找到动作后必须先 inspect，再调用 call；不要根据名称猜测参数。",
    { query: z.string().trim().min(1).describe("动作搜索描述") },
    async ({ query }) => {
      try {
        const result = await invokeActiveConnector(wantaCloudConnector, {
          cloud: async () => await wantaCloudConnector.searchActions(query),
          local: async () => await invokeOpenConnector(`/v1/actions/search?q=${encodeURIComponent(query)}`),
        });
        return toTextToolResult({ action: "openconnector_search_actions", success: true, ...result });
      } catch (error) {
        return toTextToolResult({ action: "openconnector_search_actions", success: false, error: error instanceof Error ? error.message : "搜索连接器动作失败" }, true);
      }
    },
  );

  const inspectActionsHandler = tool(
    "openconnector_inspect_actions",
    "读取一个或多个 OpenConnector 动作的真实输入输出 JSON Schema。执行前必须调用。",
    { actions: z.array(z.string().trim().min(1)).min(1).describe("动作 ID 列表，格式为 <service>.<action>") },
    async ({ actions }) => {
      try {
        const result = await invokeActiveConnector(wantaCloudConnector, {
          cloud: async () => await wantaCloudConnector.inspectActions(actions),
          local: async () => await Promise.all(actions.map(async (actionId) => ({
            actionId,
            detail: await invokeOpenConnector(`/v1/actions/${encodeURIComponent(actionId)}`),
          }))),
        });
        return toTextToolResult({ action: "openconnector_inspect_actions", success: true, ...result });
      } catch (error) {
        return toTextToolResult({ action: "openconnector_inspect_actions", success: false, error: error instanceof Error ? error.message : "读取动作 Schema 失败" }, true);
      }
    },
  );

  const callActionHandler = tool(
    "openconnector_call_action",
    "执行已通过 inspect 确认参数的 OpenConnector 动作。写入、发送、创建、删除、授权、支付和未知风险动作必须先取得用户明确确认。",
    {
      service: z.string().trim().min(1).describe("服务标识"),
      action: z.string().trim().min(1).describe("动作名称，不含 service 前缀"),
      params: z.record(z.string(), z.unknown()).optional().describe("严格符合 inputSchema 的参数"),
      connectionName: z.string().trim().min(1).optional().describe("来自 list_apps 的连接名称"),
    },
    async ({ service, action, params, connectionName }) => {
      try {
        const result = await invokeActiveConnector(wantaCloudConnector, {
          cloud: async () => await wantaCloudConnector.callAction({ service, action, params, connectionName }),
          local: async () => await invokeOpenConnector(`/v1/actions/${encodeURIComponent(`${service}.${action}`)}`, {
            method: "POST",
            body: { input: params ?? {}, ...(connectionName ? { connectionName } : {}) },
          }),
        });
        return toTextToolResult({ action: "openconnector_call_action", success: true, ...result });
      } catch (error) {
        return toTextToolResult({ action: "openconnector_call_action", success: false, error: error instanceof Error ? error.message : "执行连接器动作失败" }, true);
      }
    },
  );

  return createSdkMcpServer({
    name: OPENCONNECTOR_MCP_SERVER_NAME,
    version: OPENCONNECTOR_MCP_SERVER_VERSION,
    tools: [listAppsHandler, searchActionsHandler, inspectActionsHandler, callActionHandler],
  });
}
