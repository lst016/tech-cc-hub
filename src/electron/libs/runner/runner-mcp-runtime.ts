import {
  filterEnabledBuiltinMcpServerNames,
  withAlwaysEnabledBuiltinMcpServers,
  type BuiltinMcpServerName,
} from "../../../shared/builtin-mcp-registry.js";
import { getBuiltinMcpServers } from "../builtin-mcp-servers.js";
import type { FigmaRestToolMode } from "../mcp-tools/figma-rest.js";

export type RunnerBuiltinMcpServerContext = {
  sessionId: string;
  cwd?: string;
  figmaToolMode?: FigmaRestToolMode;
};

type ResolveRunnerBuiltinMcpServerNamesOptions = {
  prompt?: string;
};

const EXPLICIT_WOO_DATASET_REQUEST_PATTERN = /\b(?:mcp__tech-cc-hub-woo__)?woo_configure_dataset\b/i;
const CONFIRMED_BACKEND_DATASET_PATTERN = /<techcc_dataset\b[^>]*>[\s\S]*?<\/techcc_dataset>/i;

/**
 * 效率策略只负责挑选“可能需要”的工具包；这里再按用户开关过滤，
 * 同时补回必须随会话存在的基础设施 MCP（例如能力目录）。
 */
export function resolveRunnerBuiltinMcpServerNames(
  serverNames: readonly BuiltinMcpServerName[],
  config: unknown,
  options: ResolveRunnerBuiltinMcpServerNamesOptions = {},
): BuiltinMcpServerName[] {
  const candidateServerNames = withAlwaysEnabledBuiltinMcpServers(serverNames);
  const enabledServerNames = new Set(filterEnabledBuiltinMcpServerNames(
    candidateServerNames,
    config,
  ));

  // Clicking the bundled backend flow is an explicit request to use this one
  // tool. Honor it for the current turn without changing the user's persisted
  // MCP settings or enabling unrelated Woo metadata work.
  const prompt = options.prompt ?? "";
  if (
    candidateServerNames.includes("tech-cc-hub-woo")
    && EXPLICIT_WOO_DATASET_REQUEST_PATTERN.test(prompt)
  ) {
    enabledServerNames.add("tech-cc-hub-woo");
  }

  // A confirmed dataset submission explicitly requires the preview loop. Keep
  // BrowserView available for this turn without changing persisted settings.
  if (
    candidateServerNames.includes("tech-cc-hub-browser")
    && CONFIRMED_BACKEND_DATASET_PATTERN.test(prompt)
  ) {
    enabledServerNames.add("tech-cc-hub-browser");
  }

  return candidateServerNames.filter((serverName) => enabledServerNames.has(serverName));
}

/**
 * 每次 MCP 连接重建都生成新实例，避免把上一轮会话的连接状态带入本轮。
 */
export function buildRunnerBuiltinMcpServers(
  context: RunnerBuiltinMcpServerContext,
  enabledServerNames: readonly BuiltinMcpServerName[],
) {
  return getBuiltinMcpServers(context, enabledServerNames);
}

/**
 * 仅在工具包集合真正变化时重连 MCP，避免追加消息时产生无意义的重连。
 */
export function builtinMcpServerSetsEqual(
  left: ReadonlySet<BuiltinMcpServerName>,
  right: ReadonlySet<BuiltinMcpServerName>,
): boolean {
  if (left.size !== right.size) {
    return false;
  }

  for (const serverName of left) {
    if (!right.has(serverName)) {
      return false;
    }
  }

  return true;
}
