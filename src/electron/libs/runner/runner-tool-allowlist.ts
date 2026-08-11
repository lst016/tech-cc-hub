import { isConfiguredExternalMcpTool } from "../external-mcp-servers.js";

/**
 * Agent 限制与会话限制同时存在时取交集；未启用 Agent 限制时只使用 Agent 显式名单。
 */
export function buildEffectiveAllowedToolSet(
  sessionAllowedTools: string | undefined,
  agentAllowedTools: string[] | undefined,
  enforceAgentPolicy: boolean,
): Set<string> | null {
  const parsedSessionTools = parseAllowedTools(sessionAllowedTools);
  const parsedAgentTools = parseAllowedToolList(agentAllowedTools);

  if (enforceAgentPolicy) {
    if (parsedSessionTools && parsedSessionTools.size > 0 && parsedAgentTools && parsedAgentTools.size > 0) {
      return new Set(Array.from(parsedSessionTools).filter((tool) => parsedAgentTools.has(tool)));
    }
    return parsedAgentTools && parsedAgentTools.size > 0 ? parsedAgentTools : parsedSessionTools;
  }

  return parsedAgentTools && parsedAgentTools.size > 0 ? parsedAgentTools : null;
}

/**
 * 内置工具实际调用名会带 MCP 前缀，因此同时匹配 SDK 名称和三种常见分隔符格式。
 */
export function isRunnerToolAlwaysAllowed(
  toolName: string,
  globalRuntimeConfig: unknown,
  alwaysAllowedTools: ReadonlySet<string>,
  builtinMcpToolNames: readonly string[],
): boolean {
  if (alwaysAllowedTools.has(toolName) || isConfiguredExternalMcpTool(toolName, globalRuntimeConfig)) {
    return true;
  }

  return builtinMcpToolNames.some((allowedToolName) => (
    toolName.endsWith(`__${allowedToolName}`)
    || toolName.endsWith(`:${allowedToolName}`)
    || toolName.endsWith(`/${allowedToolName}`)
  ));
}

function parseAllowedTools(value: string | undefined): Set<string> | null {
  return value?.trim() ? parseAllowedToolList(value.split(",")) : null;
}

function parseAllowedToolList(value: string[] | undefined): Set<string> | null {
  const parsed = (value ?? []).map((tool) => tool.trim()).filter(Boolean);
  return parsed.includes("*") || parsed.length === 0 ? null : new Set(parsed);
}
