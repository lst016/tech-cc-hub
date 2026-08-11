import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";

import { listBuiltinMcpCapabilities } from "../../../shared/builtin-mcp-registry.js";
import { loadGlobalRuntimeConfig } from "../config-store.js";
import { toTextToolResult } from "./tool-result.js";

export const CAPABILITY_CATALOG_TOOL_NAMES = ["list_builtin_capabilities"] as const;

const CAPABILITY_CATALOG_SERVER_NAME = "tech-cc-hub-capability-catalog";
const CAPABILITY_CATALOG_SERVER_VERSION = "1.0.0";

const CAPABILITY_CATALOG_INPUT_SCHEMA = {
  serverNames: z.array(z.string().trim().min(1)).max(20).optional(),
  includeToolNames: z.boolean().optional(),
};

export function getCapabilityCatalogMcpServer(): McpSdkServerConfigWithInstance {
  const listCapabilities = tool(
    "list_builtin_capabilities",
    "Authoritative inventory of Tech CC Hub built-in MCP capabilities. Use this before answering which built-in MCPs, tools, or features are available. Returns enabled or disabled state, on-demand availability, tool counts, and authentication requirements. Do not use ToolSearch or claude mcp list as an inventory source.",
    CAPABILITY_CATALOG_INPUT_SCHEMA,
    async (input) => {
      const requestedNames = input.serverNames?.map((name) => name.trim()).filter(Boolean) ?? [];
      const capabilities = listBuiltinMcpCapabilities(loadGlobalRuntimeConfig(), {
        serverNames: requestedNames,
        includeToolNames: input.includeToolNames === true,
      });
      const returnedNames = new Set<string>(capabilities.map((capability) => capability.name));
      const unknownServerNames = requestedNames.filter((name) => !returnedNames.has(name));
      const enabledCapabilities = capabilities.filter((capability) => capability.enabled);

      return toTextToolResult({
        action: "list_builtin_capabilities",
        source: "tech-cc-hub built-in MCP registry",
        summary: {
          totalPackages: capabilities.length,
          enabledPackages: enabledCapabilities.length,
          disabledPackages: capabilities.length - enabledCapabilities.length,
          enabledToolCount: enabledCapabilities.reduce((total, capability) => total + capability.toolCount, 0),
        },
        capabilities,
        ...(unknownServerNames.length > 0 ? { unknownServerNames } : {}),
      });
    },
  );

  return createSdkMcpServer({
    name: CAPABILITY_CATALOG_SERVER_NAME,
    version: CAPABILITY_CATALOG_SERVER_VERSION,
    alwaysLoad: true,
    tools: [listCapabilities],
  });
}
