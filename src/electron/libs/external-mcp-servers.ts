import type { McpServerConfig } from "@anthropic-ai/claude-agent-sdk";

type ExternalMcpStdioServer = {
  type: "stdio";
  command: string;
  args?: string[];
  env?: Record<string, string>;
};

type ExternalMcpHttpServer = {
  type: "http";
  url: string;
  headers?: Record<string, string>;
};

// Legacy HTTP+SSE transport (older MCP servers, e.g. Spring AI SSE with /sse + /mcp/message).
// Distinct from Streamable HTTP ("http"): client opens a long-lived GET /sse, server pushes an
// endpoint event with a sessionId, then the client POSTs to that session-scoped message endpoint.
type ExternalMcpSseServer = {
  type: "sse";
  url: string;
  headers?: Record<string, string>;
};

type ExternalMcpServer = ExternalMcpStdioServer | ExternalMcpHttpServer | ExternalMcpSseServer;
type ExternalMcpParseOptions = {
  projectDir?: string;
};

export type ExternalMcpServerInfo = {
  name: string;
  type: "external";
  transport: "stdio" | "http" | "sse";
  command: string;
  args: string[];
  url?: string;
  envKeys: string[];
  enabled: boolean;
};

export function getExternalMcpServers(
  config: unknown,
  options: ExternalMcpParseOptions = {},
): Record<string, McpServerConfig> {
  return parseExternalMcpServers(config, options) as Record<string, McpServerConfig>;
}

export function parseExternalMcpServers(
  config: unknown,
  options: ExternalMcpParseOptions = {},
): Record<string, ExternalMcpServer> {
  const servers: Record<string, ExternalMcpServer> = {};

  for (const [name, value] of Object.entries(getRawMcpServers(config))) {
    const parsed = parseExternalMcpServer(value, options);
    if (!parsed) {
      continue;
    }
    servers[name] = parsed;
  }

  return servers;
}

export function listExternalMcpServerInfos(config: unknown): ExternalMcpServerInfo[] {
  return Object.entries(getRawMcpServers(config))
    .map((entry): ExternalMcpServerInfo | null => {
      const [name, value] = entry;
      const parsed = parseExternalMcpServer(value);
      if (!parsed) {
        return null;
      }

      if (parsed.type === "http" || parsed.type === "sse") {
        return {
          name,
          type: "external" as const,
          transport: parsed.type,
          command: "",
          args: [],
          url: parsed.url,
          envKeys: [],
          enabled: true,
        };
      }

      return {
        name,
        type: "external" as const,
        transport: "stdio" as const,
        command: parsed.command,
        args: parsed.args ?? [],
        envKeys: Object.keys(parsed.env ?? {}),
        enabled: true,
      };
    })
    .filter((info): info is ExternalMcpServerInfo => info !== null);
}

export function isConfiguredExternalMcpTool(toolName: string, config: unknown): boolean {
  const serverNames = Object.keys(parseExternalMcpServers(config));
  if (serverNames.length === 0) {
    return false;
  }

  return serverNames.some((serverName) => (
    toolName.startsWith(`mcp__${serverName}__`) ||
    toolName.startsWith(`${serverName}__`) ||
    toolName.startsWith(`${serverName}:`) ||
    toolName.startsWith(`${serverName}/`)
  ));
}

function parseExternalMcpServer(value: unknown, options: ExternalMcpParseOptions = {}): ExternalMcpServer | null {
  if (!isRecord(value) || value.enabled === false) {
    return null;
  }

  const declaredType = typeof value.type === "string" ? value.type.trim().toLowerCase() : "";
  const url = typeof value.url === "string" ? value.url.trim() : "";
  // 官方飞书项目等远程 MCP 常只写 url+headers、省略 type；有 url 时默认按 http 解析。
  const transportType = declaredType === "http" || declaredType === "sse"
    ? declaredType
    : (url && !declaredType ? "http" : "");

  if (transportType === "http" || transportType === "sse") {
    if (!url) {
      console.warn(`[external-mcp] Skipping ${transportType.toUpperCase()} MCP server without url.`);
      return null;
    }

    const headers = parseStringMap(value.headers);
    return {
      type: transportType,
      url,
      ...(headers ? { headers } : {}),
    };
  }

  const command = typeof value.command === "string" ? value.command.trim() : "";
  if (!command) {
    return null;
  }

  return {
    type: "stdio",
    command,
    args: Array.isArray(value.args) ? value.args.filter((arg): arg is string => typeof arg === "string") : [],
    env: withClaudeProjectDirEnv(parseStringMap(value.env), options.projectDir),
  };
}

function withClaudeProjectDirEnv(
  env: Record<string, string> | undefined,
  projectDir: string | undefined,
): Record<string, string> | undefined {
  const normalizedProjectDir = projectDir?.trim();
  if (!normalizedProjectDir) return env;
  return { CLAUDE_PROJECT_DIR: normalizedProjectDir, ...(env ?? {}) };
}

function getRawMcpServers(config: unknown): Record<string, unknown> {
  if (!isRecord(config) || !isRecord(config.mcpServers)) {
    return {};
  }
  return config.mcpServers;
}

function parseStringMap(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const entries = Object.entries(value).filter((entry): entry is [string, string] => (
    typeof entry[1] === "string"
  ));

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
